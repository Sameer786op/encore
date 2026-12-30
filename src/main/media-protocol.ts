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
import { isNetworkTrouble, pauseBefore, rest } from "./trouble";
import { forgetAudio, resolveAudio, StreamUnavailableError, type AudioStream } from "./youtube/streams";

// The audio element asks for encore-media://youtube/<videoId>. We resolve the
// real stream here and forward the byte range it asks for, so seeking works,
// the renderer never sees YouTube URLs, and Web Audio can process the sound
// later without CORS trouble. YouTube is asked for a piece at a time, but each
// answer covers the whole range: Chromium takes the length of the first answer
// as the length of the file here, and treated a seek past it as the end of the
// song. When the connection breaks, the song goes on from the same byte over a
// new one, and the audio element never knows. Premium audio arrives over SABR instead of a file URL, so it's read
// from memory as it comes in (youtube/premium.ts).
// encore-media://local/<id> plays an indexed music file and
// encore-media://art/<hash>.jpg serves cover art cut out of those files.
// encore-media://audius/<id> plays a song on Audius, read a piece at a time like YouTube's,
// encore-media://station/<id> is a radio station, which goes on until it's let go of, and
// encore-media://cover/… has the covers of those two.

/**
 * How much of a song is fetched in one go, about a minute of it. A piece is taken in as fast as it comes and the next one asked
 * for once there's room: YouTube hangs up after half a minute on a connection that's only read as fast as the song plays.
 */
const PIECE_BYTES = 1024 * 1024;
/** how long there is to start answering a request for a piece */
const ANSWER_MS = 15_000;
/** how long a piece may go without a byte arriving before it's asked for again */
const STALL_MS = 8_000;
/** how long a song waits for a lost connection to come back before the player is told */
const PATIENCE_MS = 60_000;
/** how often a song may be refused, or broken off by its server, without any more of it coming */
const MAX_REFUSALS = 3;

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
 * bytes themselves may take as long as the connection needs, and piecewise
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

/** an address that isn't honoured: YouTube's run out, and a computer Audius keeps a song on can go away */
class RefusedError extends Error {}
/** the song is only to be had as another file now, which can't carry on where this one stopped */
export class AnotherFileError extends Error {}

export interface Pieces {
  url: string;
  /** the first and the last byte wanted */
  start: number;
  end: number;
  signal: AbortSignal;
  /** the first bytes, where they're here already */
  head?: Uint8Array;
  /** where the same file is now, after the address was refused or the connection broke */
  renew?(refused: boolean): Promise<string>;
  /** it was no use: the player hears of it now */
  gaveUp?(): void;
  pieceBytes?: number;
  stallMs?: number;
  patienceMs?: number;
  /** the first wait before another go; each one after is twice as long */
  againMs?: number;
}

/** a range of a song's file, fetched a piece at a time as it's read, and carried on with from the same byte when something breaks */
export function piecewise(pieces: Pieces): ReadableStream<Uint8Array> {
  const { start, end, signal, head, renew, pieceBytes = PIECE_BYTES, stallMs = STALL_MS, patienceMs = PATIENCE_MS, againMs = 400 } = pieces;
  let { url } = pieces;
  let at = start;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let room: (() => void) | null = null;
  // nobody listens any more: the player went elsewhere in the song, or on to another one
  const over = new AbortController();
  const stop = () => {
    over.abort();
    room?.();
    void reader?.cancel().catch(() => undefined);
    reader = null;
  };
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });

  let tries = 0;
  let refusals = 0;
  let troubleSince = 0;
  /** what went wrong, and whether it's worth another go; waits a little before that */
  const goOnAfter = async (error: unknown): Promise<boolean> => {
    void reader?.cancel().catch(() => undefined);
    reader = null;
    if (over.signal.aborted) return false;
    const refused = error instanceof RefusedError;
    const lost = !refused && isNetworkTrouble(error);
    troubleSince ||= Date.now();
    if (!lost && ++refusals >= MAX_REFUSALS) return false;
    if (Date.now() - troubleSince >= patienceMs) return false;
    // a break in a song that was coming in fine is mended at once
    if (tries++ > 0) await rest(pauseBefore(tries - 1, againMs), over.signal);
    if (over.signal.aborted) return false;
    if (!renew) return true;
    try {
      url = await renew(refused);
      return true;
    } catch (again) {
      // it can't be had any more, or not as this file; when only the connection is gone there may be another go
      if (again instanceof AnotherFileError || !isNetworkTrouble(again)) throw again;
      return goOnAfter(again);
    }
  };

  const run = async (controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> => {
    if (head?.length) {
      controller.enqueue(head);
      at += head.length;
    }
    while (at <= end || reader) {
      try {
        if (!reader) {
          while ((controller.desiredSize ?? 0) <= 0 && !over.signal.aborted) await new Promise<void>((resolve) => (room = resolve));
          if (over.signal.aborted) return;
          const answer = await fetchRange(url, at, Math.min(end, at + pieceBytes - 1), over.signal, ANSWER_MS);
          if (answer.status !== 206 || !answer.body) {
            await answer.body?.cancel();
            throw new RefusedError(`${new URL(url).hostname} answered ${answer.status}${at > start ? " part-way through" : ""}`);
          }
          reader = answer.body.getReader();
        }
        const from = at;
        for (;;) {
          const next = await readOrStall(reader, stallMs);
          if (over.signal.aborted) return;
          if (next === "stalled") throw new Error(`${new URL(url).hostname} stopped sending for ${stallMs / 1000} s part-way through`);
          if (next.done) break;
          // never more than was asked for, whatever a server sends
          const value = next.value.subarray(0, end + 1 - at);
          at += value.byteLength;
          if (value.byteLength) controller.enqueue(value);
          tries = refusals = troubleSince = 0;
        }
        reader = null;
        if (at === from) throw new Error(`${new URL(url).hostname} answered with nothing`);
      } catch (error) {
        if (over.signal.aborted) return;
        const again = await goOnAfter(error).catch((why: unknown) => {
          throw new Error(`${String(error instanceof Error ? error.message : error)}; ${why instanceof Error ? why.message : String(why)}`, { cause: why });
        });
        if (over.signal.aborted) return;
        if (!again) throw error;
      }
    }
    controller.close();
  };

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        run(controller)
          .catch((error: unknown) => {
            console.warn(`[media] ${error instanceof Error ? error.message : String(error)}`);
            pieces.gaveUp?.();
            try {
              controller.error(error);
            } catch {
              // nobody was listening any more
            }
          })
          .finally(() => signal.removeEventListener("abort", stop));
      },
      pull() {
        room?.();
      },
      cancel: stop,
    },
    new ByteLengthQueuingStrategy({ highWaterMark: pieceBytes }),
  );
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

/**
 * Requests whose song was given up on a moment ago. Chromium asks for a broken file again by itself, up to thirty times and
 * without a word to the player: it's told no at once, so the player learns of it and can do something better.
 */
const givenUp = new Map<string, number>();
const GIVEN_UP_MS = 20_000;

function wasGivenUp(address: string): boolean {
  for (const [known, at] of givenUp) if (Date.now() - at > GIVEN_UP_MS) givenUp.delete(known);
  return givenUp.has(address);
}

async function handleYouTube(request: Request, videoId: string, quality: YouTubeQuality, fresh: boolean): Promise<Response> {
  const stream = await resolveAudio(videoId, { fresh, quality });
  const range = parseRange(request.headers.get("range"), stream.contentLength);
  if (!range) {
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${stream.contentLength}` } });
  }
  const { start, end } = range;
  const headers = streamHeaders(stream, start, end);
  if (stream.premium) return new Response(stream.premium.read(start, end), { status: 206, headers });

  const body = piecewise({
    url: stream.url!,
    start,
    end,
    signal: request.signal,
    renew: async (refused) => {
      // the address ran out or was revoked; a connection that broke says nothing against it
      if (refused) forgetAudio(videoId, quality);
      const now = await resolveAudio(videoId, { quality });
      if (!now.url || now.contentLength !== stream.contentLength || now.mimeType !== stream.mimeType) throw new AnotherFileError("the song is another file now");
      return now.url;
    },
    gaveUp: () => givenUp.set(request.url, Date.now()),
  });
  return new Response(body, { status: 206, headers });
}

async function handleAudius(request: Request, audius: Audius, id: string, fresh: boolean): Promise<Response> {
  const file = await audius.file(id, { fresh });
  const range = parseRange(request.headers.get("range"), file.contentLength);
  if (!range) return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.contentLength}` } });
  const { start, end } = range;
  const body = piecewise({
    url: file.url,
    start,
    end,
    signal: request.signal,
    // the start is here already: it plays from that while the rest is on its way
    head: start < file.head.length ? file.head.slice(start, Math.min(end + 1, file.head.length)) : undefined,
    renew: async () => {
      // the way to it has run out, or that computer went away: from wherever it is now
      const now = await audius.file(id, { fresh: true });
      if (now.contentLength !== file.contentLength) throw new AnotherFileError("the song is another file now");
      return now.url;
    },
    gaveUp: () => givenUp.set(request.url, Date.now()),
  });
  return new Response(body, { status: 206, headers: streamHeaders(file, start, end) });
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
    if (wasGivenUp(request.url)) return new Response(null, { status: 502 });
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
