import { resolveSrv } from "node:dns/promises";
import { STATION_KINDS, type StationKind } from "@shared/sources";
import { MEDIA_SCHEME, NO_CONNECTION, STATION_ELSEWHERE, STATION_SLOW, trackId, type Station, type StationNow, type StreamQuality } from "@shared/types";
import { readOrStall, withDeadline } from "../deadline";
import { onTheInternet } from "./address";
import { firstFrame } from "./mp3";
import { firstToWork } from "./race";
import { songOf } from "./songOf";
import { stationCover } from "./stationCover";

// Radio stations that are on the air. Radio Browser (radio-browser.info), a free directory kept up by volunteers, says where
// each one's stream is and at how many kbps it broadcasts; the sound then comes straight from the station. Many stations
// also say which song is on: the words come mixed in with the sound every so many bytes, and are taken out on the way.

const SERVERS = ["de1.api.radio-browser.info", "fi1.api.radio-browser.info"];
/** the directory likes to know what kind of app is asking */
const APP = "desktop-music-player/1.0";
const ANSWER_MS = 9000;
const NEXT_SERVER_MS = 2500;
/** a station that sends nothing for this long is gone */
const QUIET_MS = 15_000;
/** a station that broke off is tuned in to again after each of these; the player has about ten seconds in hand */
const AGAIN_MS = [300, 1000, 2500, 5000];
/** and is steady again once this much has come */
const STEADY_BYTES = 400_000;
/** one that sends less than half of what it takes to play it, over this much waiting for it, isn't going to play */
const SLOW_AFTER_MS = 10_000;
/** how long a station someone points at is kept ready */
const READY_MS = 9000;
const LOGO_MS = 8000;
/** a logo that takes longer than this is there next time; until then the station has a cover made for it */
const LOGO_WAIT_MS = 1600;
const LOGO_BYTES = 700_000;
/** how many characters of covers are kept */
const COVERS_KEPT = 14_000_000;
const KEEP_MS = 15 * 60_000;
const SHOWN = 60;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isStationId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** a station as the directory lists it */
interface Listed {
  stationuuid?: string;
  name?: string;
  url?: string;
  url_resolved?: string;
  homepage?: string;
  favicon?: string;
  tags?: string;
  countrycode?: string;
  codec?: string;
  bitrate?: number;
  hls?: number;
  lastcheckok?: number;
}

interface Known {
  name: string;
  url: string;
  codec: string;
  kbps: number;
}

export class StationError extends Error {}

/** a connection to a station, with what it has said so far */
interface Tuned {
  sound: ReadableStream<Uint8Array>;
  mimeType: string;
  quality: StreamQuality;
  song: string | null;
}

let countries: Intl.DisplayNames | undefined;
export function countryName(code: string | undefined): string | undefined {
  if (!code || !/^[A-Z]{2}$/.test(code)) return undefined;
  try {
    countries ??= new Intl.DisplayNames(["en"], { type: "region" });
    const name = countries.of(code);
    return name && name !== code ? name : undefined;
  } catch {
    return undefined;
  }
}

/** a station's name as people would write it: "90s-tamil-melodies" is "90s Tamil Melodies" */
export function stationName(listed: string | undefined): string {
  let name = (listed ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (!/\s/.test(name) && /[-_].*[-_]/.test(name)) name = name.replace(/[-_]+/g, " ");
  name = name.replace(/\s+/g, " ").replace(/^[\s#_*~|.\-]+|[\s_*~|\-]+$/g, "");
  if (/\s/.test(name) && name === name.toLowerCase()) name = name.replace(/(^|\s)(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
  return name.slice(0, 80);
}

/** a listed station as the app knows them, or null for one the player can't play: off the air, or in a form it doesn't know */
export function toStation(raw: Listed): (Station & { url: string }) | null {
  const id = raw.stationuuid;
  const name = stationName(raw.name);
  const codec = raw.codec === "MP3" ? "MP3" : raw.codec === "AAC" || raw.codec === "AAC+" ? "AAC" : null;
  const url = onTheInternet(raw.url_resolved) ? raw.url_resolved : raw.url;
  if (!isStationId(id) || !name || !codec || raw.hls || raw.lastcheckok === 0 || !onTheInternet(url)) return null;
  const kbps = Number(raw.bitrate) >= 16 && Number(raw.bitrate) <= 640 ? Math.round(Number(raw.bitrate)) : 0;
  const country = countryName(raw.countrycode);
  const logo = onTheInternet(raw.favicon) && raw.favicon.length < 400 ? raw.favicon : "";
  return {
    url,
    codec,
    kbps,
    country,
    track: {
      id: trackId("station", id),
      source: "station",
      sourceId: id,
      title: name,
      artists: [{ name: country ? `Live radio, ${country}` : "Live radio" }],
      durationMs: 0,
      artwork: `${MEDIA_SCHEME}://cover/station/${id}?${new URLSearchParams({ n: name, ...(logo ? { i: logo } : {}) })}`,
      ...(onTheInternet(raw.homepage) ? { link: raw.homepage } : {}),
    },
  };
}

/** the same station is often listed several times over: the most listened to stays */
function once<T extends Station>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter(({ track }) => {
    const key = track.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || track.id;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

/** takes the notes about the song out of a station's sound: one comes every `gap` bytes, its length first, in sixteens */
export function withoutNotes(sound: ReadableStream<Uint8Array>, gap: number, onNote: (note: Uint8Array) => void, quietMs = QUIET_MS): ReadableStream<Uint8Array> {
  const reader = sound.getReader();
  let left = gap > 0 ? gap : Infinity;
  let note: Uint8Array | null = null;
  let got = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const next = await readOrStall(reader, quietMs);
        if (next === "stalled") {
          void reader.cancel().catch(() => undefined);
          controller.error(new StationError(`Nothing came for ${quietMs / 1000} s`));
          return;
        }
        if (next.done) return controller.close();
        const bytes = next.value;
        let sent = false;
        for (let at = 0; at < bytes.length; ) {
          if (note) {
            const n: number = Math.min(note.length - got, bytes.length - at);
            note.set(bytes.subarray(at, at + n), got);
            got += n;
            at += n;
            if (got < note.length) continue;
            onNote(note);
            note = null;
            left = gap;
          } else if (left === 0) {
            const length = bytes[at++] * 16;
            got = 0;
            note = length ? new Uint8Array(length) : null;
            if (!length) left = gap;
          } else {
            const n = Math.min(left, bytes.length - at);
            controller.enqueue(bytes.subarray(at, at + n));
            sent = true;
            left -= n;
            at += n;
          }
        }
        if (sent) return;
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

/** the words of a note; older stations write them the Windows way */
export function noteText(note: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(note);
  } catch {
    text = new TextDecoder("windows-1252").decode(note);
  }
  return /StreamTitle='([\s\S]*?)';(?:\s*\w+=|\s*\0*$)/.exec(text)?.[1] ?? "";
}

/** reads the real bitrate and sample rate off the first piece of an MP3 stream as it goes by */
function measured(sound: ReadableStream<Uint8Array>, tuned: Tuned, found: () => void): ReadableStream<Uint8Array> {
  let looked = false;
  return sound.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(piece, controller) {
        controller.enqueue(piece);
        if (looked || piece.length < 2000) return;
        looked = true;
        const frame = firstFrame(piece);
        if (!frame) return;
        // one whose bitrate goes up and down says its usual one itself
        tuned.quality = { codec: "mp3", kbps: tuned.quality.kbps || frame.kbps, sampleRate: frame.sampleRate };
        found();
      },
    }),
  );
}

export class Stations {
  private readonly known = new Map<string, Known>();
  private readonly lists = new Map<string, { at: number; list: Promise<Station[]> }>();
  private readonly problems = new Map<string, string>();
  private readonly covers = new Map<string, string>();
  private coversSize = 0;
  private servers: Promise<string[]> | null = null;
  private now: StationNow | null = null;
  /** the connection that's listened to, and the one that's ready in case */
  private on: Tuned | null = null;
  private ready: { id: string; tuned: Promise<Tuned>; control: AbortController; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(
    /** something changed about the station that's on: its song, or what it really broadcasts at */
    private readonly changed: (now: StationNow) => void,
    private readonly get: typeof fetch = (...args) => fetch(...args),
    private readonly findServers: () => Promise<string[]> = async () => (await resolveSrv("_api._tcp.radio-browser.info")).map((r) => r.name),
    private readonly slowAfterMs = SLOW_AFTER_MS,
  ) {}

  /** the directory's computers come and go; its own list says which there are today */
  private names(): Promise<string[]> {
    this.servers ??= withDeadline(this.findServers(), 2500, "Finding the station directory")
      .then((found) => [...new Set([...found.filter((n) => /^[a-z0-9-]+\.api\.radio-browser\.info$/.test(n)), ...SERVERS])])
      .catch(() => SERVERS);
    return this.servers;
  }

  private async ask(path: string): Promise<unknown> {
    const names = await this.names();
    return firstToWork(
      names.slice(0, 4),
      async (name, signal) => {
        const answer = await this.get(`https://${name}/json/${path}`, { headers: { "user-agent": APP }, signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]) });
        if (!answer.ok) throw new StationError(`The station directory answered ${answer.status}`);
        return (await answer.json()) as unknown;
      },
      NEXT_SERVER_MS,
    );
  }

  private take(raw: unknown): Station[] {
    if (!Array.isArray(raw)) return [];
    return once((raw as Listed[]).flatMap((r) => toStation(r) ?? [])).map(({ url, ...station }) => {
      const { sourceId, title } = station.track;
      this.known.delete(sourceId);
      this.known.set(sourceId, { name: title, url, codec: station.codec, kbps: station.kbps });
      if (this.known.size > 3000) this.known.delete(this.known.keys().next().value!);
      return station;
    });
  }

  /** a list, kept a quarter of an hour; one that failed is asked for again next time */
  private list(query: Record<string, string>): Promise<Station[]> {
    const path = `stations/search?${new URLSearchParams({ order: "clickcount", reverse: "true", hidebroken: "true", limit: "110", ...query })}`;
    const kept = this.lists.get(path);
    if (kept && Date.now() - kept.at < KEEP_MS) return kept.list;
    const list = this.ask(path).then((raw) => this.take(raw).slice(0, SHOWN));
    this.lists.set(path, { at: Date.now(), list });
    if (this.lists.size > 60) this.lists.delete(this.lists.keys().next().value!);
    list.catch(() => this.lists.get(path)?.list === list && this.lists.delete(path));
    return list;
  }

  async browse(kind: StationKind, country: string | null): Promise<Station[]> {
    const tag = STATION_KINDS.find((k) => k.id === kind)?.tag;
    if (tag) return this.list({ tag, ...(kind === "hits" ? { tagExact: "true" } : {}) });
    if (kind === "best") return this.list({ bitrateMin: "320", bitrateMax: "320" });
    const near = country ? await this.list({ countrycode: country }) : [];
    // a country the directory hardly knows: the world's most listened to instead
    return near.length >= 6 ? near : [...near, ...(await this.list({})).filter((s) => !near.some((n) => n.track.id === s.track.id))];
  }

  /** stations with these words in their name, then ones of that kind ("jazz") */
  async search(query: string): Promise<Station[]> {
    const words = query.trim().replace(/\s+/g, " ").slice(0, 80);
    if (words.length < 2) return [];
    const [named, tagged] = await Promise.all([this.list({ name: words }), words.length > 2 ? this.list({ tag: words.toLowerCase() }).catch(() => []) : []]);
    return once([...named, ...tagged]).slice(0, SHOWN);
  }

  private async find(id: string): Promise<Known> {
    const known = this.known.get(id);
    if (known) return known;
    // one saved earlier, or left playing when the app closed
    this.take(await this.ask(`stations/byuuid/${id}`));
    const found = this.known.get(id);
    if (!found) throw new StationError("The directory doesn't have it any more");
    return found;
  }

  private tell(id: string, change: Partial<StationNow>): void {
    const before = this.now?.id === id ? this.now : { id, song: null };
    const now: StationNow = { ...before, ...change };
    if (this.now?.id === id && now.song === before.song && now.quality?.kbps === before.quality?.kbps && now.quality?.sampleRate === before.quality?.sampleRate) return;
    this.now = now;
    this.changed(now);
  }

  /** one connection to a station: its sound without the notes about its songs, until either side lets go */
  private async connect(id: string, signal: AbortSignal): Promise<Tuned> {
    const control = new AbortController();
    const stop = () => control.abort(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    try {
      const station = await this.find(id);
      const asking = this.get(station.url, { headers: { "icy-metadata": "1", "user-agent": APP }, signal: control.signal });
      const { ok, status, headers, body } = await withDeadline(asking, ANSWER_MS, station.name);
      const said = headers.get("content-type") ?? "";
      if (!ok || !body) throw new StationError(status === 451 || status === 403 ? STATION_ELSEWHERE : "it isn't on the air right now");
      if (/^(?:text|application\/(?:json|vnd\.apple|x-mpegurl))/i.test(said)) throw new StationError("it isn't on the air right now");
      const mimeType = /mpeg|mp3/i.test(said) ? "audio/mpeg" : station.codec === "AAC" || /aac/i.test(said) ? "audio/aac" : "audio/mpeg";
      const tuned: Tuned = { sound: body, mimeType, song: null, quality: { codec: mimeType === "audio/aac" ? "mp4a.40.2" : "mp3", kbps: saidKbps(headers) || station.kbps, sampleRate: 0 } };
      const heard = () => this.on === tuned && this.tell(id, { song: tuned.song, quality: tuned.quality });
      const sound = withoutNotes(body, Number(headers.get("icy-metaint")) || 0, (note) => {
        tuned.song = songOf(noteText(note), station.name);
        heard();
      });
      tuned.sound = mimeType === "audio/mpeg" ? measured(sound, tuned, heard) : sound;
      return tuned;
    } catch (error) {
      control.abort();
      throw error;
    }
  }

  /** someone is pointing at a station: it's tuned in to already, as many take seconds to answer */
  warm(id: string): void {
    if (this.ready?.id === id) return;
    this.letGo();
    const control = new AbortController();
    const tuned = this.connect(id, control.signal);
    tuned.catch(() => undefined);
    this.ready = { id, tuned, control, timer: setTimeout(() => this.letGo(), READY_MS) };
  }

  private letGo(): void {
    const { ready } = this;
    if (!ready) return;
    this.ready = null;
    clearTimeout(ready.timer);
    void ready.tuned.then((tuned) => tuned.sound.cancel()).catch(() => undefined);
    ready.control.abort();
  }

  /** the connection that was made ready, if it was this station's and worked */
  private async takeReady(id: string, signal: AbortSignal): Promise<Tuned | null> {
    const { ready } = this;
    if (ready?.id !== id) return null;
    this.ready = null;
    clearTimeout(ready.timer);
    signal.addEventListener("abort", () => ready.control.abort(), { once: true });
    return ready.tuned.catch(() => null);
  }

  /** tunes in: a station's sound for as long as it's listened to */
  async open(id: string, signal: AbortSignal): Promise<{ sound: ReadableStream<Uint8Array>; mimeType: string }> {
    // pointed at one, but chose another
    if (this.ready?.id !== id) this.letGo();
    const tuned =
      (await this.takeReady(id, signal)) ??
      (await this.connect(id, signal).catch(async (error: unknown) => {
        if (!signal.aborted) this.problems.set(id, await this.reason(error));
        throw error;
      }));
    this.problems.delete(id);
    // the directory puts stations people really listen to first
    void this.ask(`url/${id}`).catch(() => undefined);
    this.on = tuned;
    this.now = null;
    this.tell(id, { song: tuned.song, quality: tuned.quality });
    return { sound: this.steady(id, tuned.sound, signal), mimeType: tuned.mimeType };
  }

  /**
   * The same sound, tuned in to again when the station breaks off. The player has some seconds in hand by then, so a short
   * break isn't heard at all; it only learns of one that lasts.
   */
  private steady(id: string, first: ReadableStream<Uint8Array>, signal: AbortSignal): ReadableStream<Uint8Array> {
    let reader = first.getReader();
    let breaks = 0;
    let since = 0;
    let ever = false;
    let over = false;
    const giveUp = (controller: ReadableStreamDefaultController<Uint8Array>) => {
      over = true;
      this.problems.set(id, STATION_SLOW);
      void reader.cancel().catch(() => undefined);
      controller.error(new StationError(STATION_SLOW));
    };
    // what came lately, and how long it was waited for
    let came = 0;
    let waited = 0;
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        for (;;) {
          const asked = Date.now();
          const next = await reader.read().catch(() => null);
          if (over) return;
          if (next && !next.done) {
            ever = true;
            since += next.value.length;
            if (since > STEADY_BYTES) breaks = 0;
            came += next.value.length;
            // the computer may have slept meanwhile
            waited += Math.min(Date.now() - asked, QUIET_MS);
            if (waited > this.slowAfterMs) {
              const needed = ((this.on?.quality.kbps || 48) / 8) * waited;
              if (came < needed / 2) return giveUp(controller);
              came /= 2;
              waited /= 2;
            }
            return controller.enqueue(next.value);
          }
          // one that answered but never sent a thing won't the next time either
          if (!ever) return giveUp(controller);
          if (breaks >= AGAIN_MS.length || signal.aborted) return controller.error(new StationError("It broke off, and didn't come back"));
          await new Promise((resolve) => setTimeout(resolve, AGAIN_MS[breaks++]));
          if (over) return;
          since = came = waited = 0;
          const again = await this.connect(id, signal).catch(() => null);
          if (over) return void again?.sound.cancel().catch(() => undefined);
          if (!again) continue;
          this.on = again;
          reader = again.sound.getReader();
        }
      },
      cancel: (reason) => {
        over = true;
        return reader.cancel(reason);
      },
    });
  }

  private async reason(error: unknown): Promise<string> {
    if (error instanceof StationError) return error.message;
    // nothing of the internet answers, or just this station?
    const online = await this.get("https://www.youtube.com/generate_204", { method: "HEAD", signal: AbortSignal.timeout(5000) }).then(
      () => true,
      () => false,
    );
    return online ? "it isn't answering right now" : NO_CONNECTION;
  }

  /** why a station couldn't play, in plain words */
  problemWith(id: string): string | null {
    return this.problems.get(id) ?? null;
  }

  quality(id: string): StreamQuality | null {
    if (this.now?.id === id && this.now.quality) return this.now.quality;
    const station = this.known.get(id);
    return station?.kbps ? { codec: station.codec === "AAC" ? "mp4a.40.2" : "mp3", kbps: station.kbps, sampleRate: 0 } : null;
  }

  /** the station's cover: its logo when that's a good one, or its name on a pool of lava */
  async cover(id: string, name: string, logo: string | null): Promise<string> {
    const kept = this.covers.get(id);
    if (kept) return kept;
    const title = name.slice(0, 80) || "Live radio";
    if (!onTheInternet(logo)) return this.keepCover(id, stationCover(title, null));
    const own = this.logo(logo).then(
      (bytes) => this.keepCover(id, stationCover(title, bytes)),
      () => this.keepCover(id, stationCover(title, null)),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const made = new Promise<string>((resolve) => (timer = setTimeout(() => resolve(stationCover(title, null)), LOGO_WAIT_MS)));
    return Promise.race([own, made]).finally(() => clearTimeout(timer));
  }

  private keepCover(id: string, cover: string): string {
    this.coversSize += cover.length - (this.covers.get(id)?.length ?? 0);
    this.covers.delete(id);
    this.covers.set(id, cover);
    while (this.coversSize > COVERS_KEPT) {
      const [oldest, old] = this.covers.entries().next().value!;
      this.covers.delete(oldest);
      this.coversSize -= old.length;
    }
    return cover;
  }

  private async logo(url: string): Promise<Uint8Array | null> {
    const answer = await this.get(url, { signal: AbortSignal.timeout(LOGO_MS) });
    if (!answer.ok || !answer.body || Number(answer.headers.get("content-length") ?? 0) > LOGO_BYTES) {
      await answer.body?.cancel();
      return null;
    }
    const pieces: Uint8Array[] = [];
    let size = 0;
    for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) {
      size += piece.length;
      if (size > LOGO_BYTES) return null;
      pieces.push(piece);
    }
    return new Uint8Array(Buffer.concat(pieces));
  }
}

/** the bitrate in a station's answer: "320", or "320, 320" from one that says it twice */
export function saidKbps(headers: Headers): number {
  const said = Number((headers.get("icy-br") ?? "").split(",")[0].trim());
  return said >= 16 && said <= 640 ? Math.round(said) : 0;
}
