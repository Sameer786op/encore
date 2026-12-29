import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { protocol } from "electron";
import type { YouTubeQuality } from "@shared/sources";
import { MEDIA_SCHEME } from "@shared/types";
import { readOrStall } from "./deadline";
import { asWav } from "./local/asWav";
import { AUDIO_TYPES } from "./local/local";
import { isAudiusId, type Audius } from "./sources/audius";
import { isStationId, type Stations } from "./sources/stations";
import { forgetAudio, resolveAudio, StreamUnavailableError, type AudioStream } from "./youtube/streams";

// The audio element asks for encore-media://youtube/<videoId>. We resolve the
// real stream here and forward the byte range it asks for, so seeking works,
// the renderer never sees YouTube URLs, and Web Audio can process the sound
// later without CORS trouble. YouTube is asked a few MB at a time, but each
// answer covers the whole range: Chromium takes the length of the first answer
// as the length of the file here, and treated a seek past it as the end of the
// song. Premium audio arrives over SABR instead of a file URL, so it's read
// from memory as it comes in (youtube/premium.ts).
// encore-media://local/<id> plays an indexed music file and
// encore-media://art/<hash>.jpg serves cover art cut out of those files.
// encore-media://audius/<id> plays a song on Audius, read a piece at a time like YouTube's,
// encore-media://station/<id> is a radio station, which goes on until it's let go of, and
// encore-media://cover/… has the covers of those two.

const CHUNK_BYTES = 4 * 1024 * 1024;
/** how long there is to start answering a request for a piece */
const ANSWER_MS = 15_000;
/** how long a piece may go without a byte arriving before the song is given up on and asked for again */
const STALL_MS = 20_000;

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

function parseRange(header: string | null, total: number): { start: number; end: number } | null {
  if (!header) return { start: 0, end: total - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  let start: number;
  let end: number;
  if (match[1] === "") {
    // suffix range: the last N bytes
    const suffix = Number(match[2]);
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? total - 1 : Math.min(Number(match[2]), total - 1);
  }
  if (start > end || start >= total) return null;
  return { start, end };
}

/**
 * A range of a song's file. The time limit covers the answer's headers only: the
 * bytes themselves may take as long as the connection needs, and [piecewise]
 * notices when they stop coming.
 */
export async function fetchRange(url: string, start: number, end: number, signal: AbortSignal, answerMs = ANSWER_MS): Promise<Response> {
  const control = new AbortController();
  const onAbort = () => control.abort(signal.reason);
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => control.abort(new Error(`${new URL(url).hostname} didn't answer within ${answerMs / 1000} s`)), answerMs);
  try {
    return await fetch(url, { headers: { range: `bytes=${start}-${end}` }, signal: control.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** the first piece's bytes, then the rest of the range up to end, fetched a piece at a time as they're read */
export function piecewise(
  first: ReadableStream<Uint8Array>,
  url: string,
  from: number,
  end: number,
  signal: AbortSignal,
  pieceBytes = CHUNK_BYTES,
  stallMs = STALL_MS,
): ReadableStream<Uint8Array> {
  let reader = first.getReader();
  let at = from;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const next = await readOrStall(reader, stallMs);
        if (next === "stalled") {
          // the connection went quiet; the audio element sees an error and asks again
          void reader.cancel().catch(() => undefined);
          controller.error(new Error(`${new URL(url).hostname} stopped sending for ${stallMs / 1000} s part-way through`));
          return;
        }
        const { done, value } = next;
        if (!done) {
          at += value.byteLength;
          controller.enqueue(value);
          return;
        }
        if (at > end) {
          controller.close();
          return;
        }
        const upstream = await fetchRange(url, at, Math.min(end, at + pieceBytes - 1), signal, Math.min(ANSWER_MS, stallMs));
        if (upstream.status !== 206 || !upstream.body) {
          await upstream.body?.cancel();
          // the audio element sees an error and asks again with a fresh URL
          controller.error(new Error(`${new URL(url).hostname} answered ${upstream.status} part-way through`));
          return;
        }
        reader = upstream.body.getReader();
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

function streamHeaders(stream: Pick<AudioStream, "mimeType" | "contentLength">, start: number, end: number): Record<string, string> {
  return {
    "content-type": stream.mimeType,
    "content-length": String(end - start + 1),
    "content-range": `bytes ${start}-${end}/${stream.contentLength}`,
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  };
}

async function handleYouTube(request: Request, videoId: string, quality: YouTubeQuality, fresh: boolean, retried = false): Promise<Response> {
  const stream = await resolveAudio(videoId, { fresh, quality });
  const range = parseRange(request.headers.get("range"), stream.contentLength);
  if (!range) {
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${stream.contentLength}` } });
  }
  const { start, end } = range;
  const headers = streamHeaders(stream, start, end);
  if (stream.premium) return new Response(stream.premium.read(start, end), { status: 206, headers });

  const url = stream.url!;
  const firstEnd = Math.min(end, start + CHUNK_BYTES - 1);
  const upstream = await fetchRange(url, start, firstEnd, request.signal);
  if ((upstream.status === 403 || upstream.status === 410) && !retried) {
    // the URL expired or was revoked; resolve a new one once
    await upstream.body?.cancel();
    forgetAudio(videoId, quality);
    return handleYouTube(request, videoId, quality, true, true);
  }
  if (upstream.status !== 206 || !upstream.body) {
    await upstream.body?.cancel();
    return new Response(null, { status: 502 });
  }
  return new Response(piecewise(upstream.body, url, start, end, request.signal), { status: 206, headers });
}

async function handleAudius(request: Request, audius: Audius, id: string, fresh: boolean): Promise<Response> {
  const file = await audius.file(id, { fresh });
  const range = parseRange(request.headers.get("range"), file.contentLength);
  if (!range) return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.contentLength}` } });
  const { start, end } = range;
  const headers = streamHeaders(file, start, end);
  if (start < file.head.length) {
    // the start is here already: it plays from that while the rest is on its way
    const upTo = Math.min(end + 1, file.head.length);
    const rest = upTo <= end ? fetchRange(file.url, upTo, Math.min(end, upTo + CHUNK_BYTES - 1), request.signal) : null;
    return new Response(piecewise(followedBy(file.head.slice(start, upTo), rest), file.url, start, end, request.signal), { status: 206, headers });
  }
  const upstream = await fetchRange(file.url, start, Math.min(end, start + CHUNK_BYTES - 1), request.signal).catch((error: unknown) => {
    if (request.signal.aborted || fresh) throw error;
    return null;
  });
  if (upstream?.status !== 206 || !upstream.body) {
    await upstream?.body?.cancel();
    // the way to it has run out, or that computer went away: once more, from wherever it is now
    return fresh ? new Response(null, { status: 502 }) : handleAudius(request, audius, id, true);
  }
  return new Response(piecewise(upstream.body, file.url, start, end, request.signal), { status: 206, headers });
}

/** bytes that are here already, then the ones on their way */
export function followedBy(bytes: Uint8Array, rest: Promise<Response> | null): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  // one that fails is told of when it's needed, not before
  rest?.catch(() => undefined);
  return new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(bytes),
    async pull(controller) {
      if (!reader) {
        const answer = await rest;
        if (!answer) return controller.close();
        if (answer.status !== 206 || !answer.body) {
          await answer.body?.cancel();
          return controller.error(new Error(`The rest answered ${answer.status}`));
        }
        reader = answer.body.getReader();
      }
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      if (reader) return reader.cancel(reason);
      void rest?.then((answer) => answer.body?.cancel()).catch(() => undefined);
    },
  });
}

/** a station has no length and can't be sought in: its sound simply comes, for as long as it's listened to */
async function handleStation(request: Request, stations: Stations, id: string): Promise<Response> {
  const { sound, mimeType } = await stations.open(id, request.signal);
  return new Response(sound, { status: 200, headers: { "content-type": mimeType, "cache-control": "no-store", "access-control-allow-origin": "*" } });
}

/** the covers of Audius's songs and of radio stations; `path` starts with whose it is */
async function handleCover(request: Request, sources: MediaSources, path: string, params: URLSearchParams): Promise<Response> {
  const headers = { "cache-control": "max-age=604800", "access-control-allow-origin": "*" };
  const [whose, id] = path.split("/");
  if (whose === "station") {
    if (!isStationId(id)) return new Response(null, { status: 404 });
    return new Response(await sources.stations.cover(id, params.get("n") ?? "", params.get("i")), { headers: { ...headers, "content-type": "image/svg+xml" } });
  }
  const picture = await sources.audius.cover(path, (params.get("h") ?? "").split(","), request.signal);
  if (!picture) return new Response(null, { status: 404 });
  return new Response(picture.body, { headers: { ...headers, "content-type": picture.headers.get("content-type") ?? "image/jpeg" } });
}

const IMAGE_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
/** cover art hosts we fetch on the UI's behalf */
const IMAGE_HOSTS = /(^|\.)(googleusercontent\.com|ytimg\.com|ggpht\.com)$/;

/** cover art from YouTube, re-served with CORS headers so the UI can read its colours */
async function proxyImage(target: string, signal: AbortSignal): Promise<Response> {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (url.protocol !== "https:" || !IMAGE_HOSTS.test(url.hostname)) return new Response(null, { status: 403 });
  const upstream = await fetch(url, { signal });
  if (!upstream.ok) return new Response(null, { status: upstream.status });
  return new Response(upstream.body, {
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "image/jpeg",
      "cache-control": "max-age=86400",
      "access-control-allow-origin": "*",
    },
  });
}

/** serve part of a file on disk, honouring the Range header */
async function serveFile(request: Request, path: string, contentType: string): Promise<Response> {
  // Apple Lossless and AIFF are made into a WAV as they're read
  const wav = await asWav(path);
  const size = wav?.size ?? (await stat(path)).size;
  const range = parseRange(request.headers.get("range"), size);
  if (!range) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  const partial = request.headers.has("range");
  const body = wav ? wav.read(range.start, range.end) : (Readable.toWeb(createReadStream(path, { start: range.start, end: range.end })) as ReadableStream);
  return new Response(body, {
    status: partial ? 206 : 200,
    headers: {
      "content-type": wav ? "audio/wav" : contentType,
      "content-length": String(range.end - range.start + 1),
      ...(partial ? { "content-range": `bytes ${range.start}-${range.end}/${size}` } : {}),
      "accept-ranges": "bytes",
      "access-control-allow-origin": "*",
    },
  });
}

export interface MediaSources {
  /** the file behind an indexed local track, or null */
  localPath(id: string): string | null;
  artworkDir: string;
  /** where Settings → Appearance keeps the wallpaper */
  wallpaperDir: string;
  wallpaperTypes: Record<string, string>;
  audius: Audius;
  stations: Stations;
}

export function handleMediaProtocol(sources: MediaSources): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const url = new URL(request.url);
    const id = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    try {
      if (url.hostname === "youtube" && /^[\w-]{11}$/.test(id)) {
        return await handleYouTube(request, id, url.searchParams.get("q") === "128" ? "128" : "best", url.searchParams.has("fresh"));
      }
      if (url.hostname === "local" && /^[a-f0-9]{40}$/.test(id)) {
        const path = sources.localPath(id);
        if (!path) return new Response(null, { status: 404 });
        return await serveFile(request, path, AUDIO_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream");
      }
      if (url.hostname === "audius" && isAudiusId(id)) {
        return await handleAudius(request, sources.audius, id, url.searchParams.has("fresh"));
      }
      if (url.hostname === "station" && isStationId(id)) {
        return await handleStation(request, sources.stations, id);
      }
      if (url.hostname === "cover") {
        return await handleCover(request, sources, id, url.searchParams);
      }
      if (url.hostname === "image") {
        return await proxyImage(url.searchParams.get("u") ?? "", request.signal);
      }
      if (url.hostname === "art" && /^[a-f0-9]{40}\.(jpg|png|webp)$/.test(id)) {
        return await serveFile(request, join(sources.artworkDir, id), IMAGE_TYPES[extname(id)]);
      }
      if (url.hostname === "wallpaper" && /^[a-f0-9]{40}\.[a-z]{3,4}$/.test(id) && sources.wallpaperTypes[extname(id)]) {
        return await serveFile(request, join(sources.wallpaperDir, id), sources.wallpaperTypes[extname(id)]);
      }
      return new Response(null, { status: 404 });
    } catch (error) {
      if (request.signal.aborted) return new Response(null, { status: 499 });
      const status = error instanceof StreamUnavailableError ? 404 : 502;
      console.warn(`[media] ${url.hostname}/${id}: ${error instanceof Error ? error.message : String(error)}`);
      return new Response(null, { status });
    }
  });
}
