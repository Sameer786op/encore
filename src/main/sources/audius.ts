import { AUDIUS_KBPS, AUDIUS_PAGE } from "@shared/sources";
import { MEDIA_SCHEME, NO_CONNECTION, trackId, type ArtistDetails, type StreamQuality, type Track } from "@shared/types";
import { onTheInternet } from "./address";
import { firstFrame, tagLength } from "./mp3";
import { firstToWork } from "./race";

// Songs from Audius: music its artists put up themselves, which any music player may stream without paying for it (its Open
// Music License, openaudiofoundation.org/open-music-license.pdf, clause 1.2). Reading takes no account and no key, and every
// song is an MP3 at 320 kbps.

const API = "https://api.audius.co/v1";
/** the API likes to know what kind of app is asking */
const APP_NAME = "desktop-music-player";
const ANSWER_MS = 10_000;
/** without a key it takes about ten questions a second, so they set out this far apart */
const APART_MS = 120;
/** how much of a song is asked for to look it over: enough to read its real bitrate from, and three seconds to start playing with */
const HEAD_BYTES = 128 * 1024;
/** how long the way to a song's file is used again before asking for a new one; they run out after two hours */
const KEEP_MS = 40 * 60_000;
/** a song's file is on several computers: how long one gets to answer before the next is asked too */
const NEXT_FILE_MS = 700;
const NEXT_COVER_MS = 1200;
/** what's popular changes slowly */
const POPULAR_MS = 15 * 60_000;

type Loose = Record<string, any>;

/** where a song's file is right now, and what it is */
export interface SongFile {
  url: string;
  contentLength: number;
  mimeType: string;
  kbps: number;
  sampleRate: number;
  at: number;
  /** its first bytes, which were read to look it over */
  head: Uint8Array;
}

export class AudiusError extends Error {}
/** the song isn't there any more */
class GoneError extends AudiusError {}

const ID = /^[A-Za-z0-9]{3,16}$/;
export const isAudiusId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
/** Audius's artists have pages in the app like YouTube Music's, told apart by the start of their id */
export const AUDIUS_ARTIST = "audius:";

const PICTURE = /^https:\/\/([a-z0-9.-]{4,120})\/content\/([A-Za-z0-9]{16,100})\/(?:150x150|480x480|1000x1000)\.jpg$/i;
const isHost = (host: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host) && onTheInternet(`https://${host}`);
/** the names of the computers in a list of addresses */
const hostsOf = (list: unknown): string[] => (Array.isArray(list) ? list : []).map((address) => String(address).replace(/^https:\/\//, "").replace(/\/.*$/, "")).filter(isHost);

/**
 * A picture's address in the app. Audius keeps each on several computers of its network, any of which can be away, so the
 * app fetches it itself from whichever answers (`fetchCover`); `what` finds it again once none of those named do.
 */
export function coverUrl(what: "tracks" | "users", id: string, picture: Loose | null | undefined, size = "480x480"): string | undefined {
  const match = PICTURE.exec(String(picture?.["480x480"] ?? picture?.["1000x1000"] ?? picture?.["150x150"] ?? ""));
  if (!match) return undefined;
  const hosts = [...new Set([match[1], ...hostsOf(picture?.mirrors)])].slice(0, 4);
  return `${MEDIA_SCHEME}://cover/audius/${what}/${id}/${match[2]}/${size}?h=${hosts.join(",")}`;
}

/** a song as the app knows songs, or null when it can't just be played: hidden, for sale, or taken down */
export function mapSong(raw: Loose): Track | null {
  if (!isAudiusId(raw?.id) || typeof raw.title !== "string" || !raw.title.trim()) return null;
  if (raw.is_delete || raw.is_unlisted || raw.is_stream_gated || raw.is_streamable === false || raw.is_available === false || raw.access?.stream === false) return null;
  const { user } = raw;
  const name = typeof user?.name === "string" ? user.name.trim() : "";
  const link = typeof raw.permalink === "string" && raw.permalink.startsWith("/") ? `https://audius.co${raw.permalink}` : undefined;
  return {
    id: trackId("audius", raw.id),
    source: "audius",
    sourceId: raw.id,
    title: raw.title.replace(/\s+/g, " ").trim().slice(0, 300),
    artists: [{ ...(isAudiusId(user?.id) ? { id: AUDIUS_ARTIST + user.id } : {}), name: name || "Unknown artist" }],
    durationMs: Math.max(0, Number(raw.duration) || 0) * 1000,
    artwork: coverUrl("tracks", raw.id, raw.artwork),
    ...(raw.parental_warning_type === "Explicit" ? { explicit: true } : {}),
    ...(link ? { link } : {}),
  };
}

/** a song's file, and the same one on the other computers that have it */
export function addresses(stream: Loose | null | undefined): string[] {
  if (typeof stream?.url !== "string" || !stream.url.startsWith("https://")) return [];
  const { host, pathname, search } = new URL(stream.url);
  const others = hostsOf(stream.mirrors).filter((h) => h !== host);
  return [stream.url, ...others.slice(0, 3).map((h) => `https://${h}${pathname}${search}`)];
}

const unique = (tracks: Track[]) => [...new Map(tracks.map((t) => [t.id, t])).values()];

export class Audius {
  private readonly files = new Map<string, SongFile>();
  private readonly finding = new Map<string, Promise<SongFile>>();
  /** the addresses that came with a song in a list: straight to its file, without asking the API for the way */
  private readonly direct = new Map<string, string[]>();
  private readonly problems = new Map<string, string>();
  private readonly genres = new Map<string, string>();
  /** how long each song says it is, in seconds */
  private readonly lengths = new Map<string, number>();
  private readonly popular = new Map<string, { at: number; list: Promise<Track[]> }>();
  private turn: Promise<void> = Promise.resolve();

  constructor(private readonly get: typeof fetch = (...args) => fetch(...args)) {}

  private async ask(path: string, params: Record<string, string | number> = {}, again = true): Promise<Loose> {
    const mine = this.turn;
    this.turn = mine.then(() => new Promise((resolve) => setTimeout(resolve, APART_MS)));
    await mine;
    const url = new URL(API + path);
    for (const [key, value] of Object.entries({ ...params, app_name: APP_NAME })) url.searchParams.set(key, String(value));
    const answer = await this.get(url, { signal: AbortSignal.timeout(ANSWER_MS) });
    if (answer.status === 429 && again) {
      // too many at once: a breath, then once more
      await answer.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 1100));
      return this.ask(path, params, false);
    }
    if (answer.status === 404) throw new GoneError("Audius doesn't have it any more");
    if (!answer.ok) throw new AudiusError(`Audius answered ${answer.status}`);
    return (await answer.json()) as Loose;
  }

  /** songs from an answer, remembering the way straight to each file */
  private songs(list: unknown): Track[] {
    if (!Array.isArray(list)) return [];
    return unique(
      (list as Loose[]).flatMap((raw) => {
        const track = mapSong(raw);
        if (!track) return [];
        const direct = addresses(raw.stream);
        if (direct.length) this.keep(this.direct, track.sourceId, direct);
        if (typeof raw.genre === "string" && raw.genre) this.keep(this.genres, track.sourceId, raw.genre);
        if (track.durationMs) this.keep(this.lengths, track.sourceId, track.durationMs / 1000);
        return [track];
      }),
    );
  }

  private keep<T>(map: Map<string, T>, key: string, value: T, most = 600): void {
    map.delete(key);
    map.set(key, value);
    if (map.size > most) map.delete(map.keys().next().value!);
  }

  async search(query: string, offset = 0): Promise<{ tracks: Track[]; more: boolean }> {
    const { data } = await this.ask("/tracks/search", { query, limit: AUDIUS_PAGE, offset });
    return { tracks: this.songs(data), more: Array.isArray(data) && data.length === AUDIUS_PAGE };
  }

  /** what's played most this week, all of it or one genre; songs rather than hour-long sets */
  trending(genre = ""): Promise<Track[]> {
    const kept = this.popular.get(genre);
    if (kept && Date.now() - kept.at < POPULAR_MS) return kept.list;
    const list = this.ask("/tracks/trending", { limit: 60, time: "week", ...(genre ? { genre } : {}) }).then(({ data }) => {
      const songs = this.songs(data);
      const short = songs.filter((t) => t.durationMs < 15 * 60_000);
      return (short.length >= 8 ? short : songs).slice(0, 48);
    });
    this.popular.set(genre, { at: Date.now(), list });
    list.catch(() => this.popular.get(genre)?.list === list && this.popular.delete(genre));
    return list;
  }

  /** songs like this one: what Audius relates to it, its own genre first */
  async similar(track: Track): Promise<Track[]> {
    const genre = this.genres.get(track.sourceId) ?? (await this.ask(`/tracks/${track.sourceId}`).then(({ data }) => (typeof data?.genre === "string" ? (data.genre as string) : undefined), () => undefined));
    const [related, more] = await Promise.all([
      this.ask(`/tracks/${track.sourceId}/related`, { limit: 30 }).then(({ data }) => this.songs(data), () => []),
      genre ? this.ask("/tracks/recommended", { limit: 20, genre }).then(({ data }) => this.songs(data), () => []) : [],
    ]);
    const same = related.filter((t) => this.genres.get(t.sourceId) === genre);
    return unique([...same, ...more, ...related]).filter((t) => t.id !== track.id && t.durationMs < 15 * 60_000).slice(0, 30);
  }

  /** an artist's page: who they are and their songs, most played first */
  async artist(id: string): Promise<ArtistDetails> {
    const [{ data: user }, { data: songs }] = await Promise.all([this.ask(`/users/${id}`), this.ask(`/users/${id}/tracks`, { sort: "plays", limit: 60 })]);
    if (typeof user?.name !== "string") throw new GoneError("Audius doesn't have this artist any more");
    return {
      id: AUDIUS_ARTIST + id,
      name: user.name.trim() || "Unknown artist",
      subtitle: "On Audius, at 320 kbps",
      artwork: coverUrl("users", id, user.profile_picture, "1000x1000"),
      description: typeof user.bio === "string" && user.bio.trim() ? user.bio.trim().slice(0, 2000) : undefined,
      topTracks: this.songs(songs),
      albums: [],
      singles: [],
      related: [],
    };
  }

  /** opens one address: the file's length and real bitrate from its start, or an error when it won't do */
  private async open(url: string, signal: AbortSignal): Promise<SongFile> {
    const range = (from: number, to: number, at = url) => this.get(at, { headers: { range: `bytes=${from}-${to}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]) });
    const answer = await range(0, HEAD_BYTES - 1);
    const total = Number(answer.headers.get("content-range")?.split("/")[1] ?? 0);
    if (answer.status !== 206 || !total) {
      await answer.body?.cancel();
      if (answer.status === 404) throw new GoneError("Audius doesn't have it any more");
      // a computer that sends whole files only can't be sought in
      throw new AudiusError(answer.ok ? "Audius sent the whole file at once" : `Audius answered ${answer.status}`);
    }
    // the last address, once the API has pointed to it
    const file = answer.url || url;
    const head = new Uint8Array(await answer.arrayBuffer());
    const tag = tagLength(head);
    let frame = firstFrame(head, tag);
    if (tag > head.length - 4096 && tag < total) {
      // a big cover in front of the sound: look behind it
      const next = await range(tag, Math.min(total - 1, tag + 8191), file);
      if (next.status === 206) frame = firstFrame(new Uint8Array(await next.arrayBuffer()));
      else await next.body?.cancel();
    }
    return { url: file, contentLength: total, mimeType: "audio/mpeg", kbps: frame?.kbps ?? AUDIUS_KBPS, sampleRate: frame?.sampleRate ?? 0, at: Date.now(), head };
  }

  /** the song's file: straight from the computer named in the list it was in, or else the way the API gives or another that has it */
  private async find(id: string): Promise<SongFile> {
    const [first, ...others] = this.direct.get(id) ?? [];
    const ways = [...(first ? [first] : []), `${API}/tracks/${id}/stream?app_name=${APP_NAME}`, ...others];
    try {
      return await firstToWork(ways, (url, signal) => this.open(url, signal), NEXT_FILE_MS);
    } catch (error) {
      const reasons = error instanceof AggregateError ? (error.errors as unknown[]) : [error];
      this.direct.delete(id);
      const gone = reasons.some((r) => r instanceof GoneError);
      // nothing answered at all: the internet is gone, not the song
      const cutOff = reasons.every((r) => !(r instanceof AudiusError));
      this.keep(this.problems, id, gone ? "it isn't on Audius any more" : cutOff ? NO_CONNECTION : "Audius didn't send it");
      throw reasons.find((r) => r instanceof AudiusError) ?? reasons.at(-1);
    }
  }

  file(id: string, options: { fresh?: boolean } = {}): Promise<SongFile> {
    const kept = this.files.get(id);
    if (kept && !options.fresh && Date.now() - kept.at < KEEP_MS) return Promise.resolve(kept);
    const under = this.finding.get(id);
    if (under) return under;
    const finding = this.find(id)
      .then((file) => {
        // each holds the start of its song, so only the last few
        this.keep(this.files, id, file, 24);
        this.problems.delete(id);
        // a few long sets were cut off as they were put up: that's why, should someone go past where theirs ends
        const seconds = (file.contentLength * 8) / (file.kbps * 1000);
        const minutes = Math.floor(seconds / 60);
        if (seconds < (this.lengths.get(id) ?? 0) * 0.9) this.keep(this.problems, id, `only its first ${minutes > 1 ? `${minutes} minutes` : "minute"} made it to Audius`);
        return file;
      })
      .finally(() => this.finding.delete(id));
    this.finding.set(id, finding);
    return finding;
  }

  async quality(id: string): Promise<StreamQuality | null> {
    const file = await this.file(id).catch(() => null);
    return file && { codec: "mp3", kbps: file.kbps, sampleRate: file.sampleRate };
  }

  /** why a song couldn't play, in plain words */
  problemWith(id: string): string | null {
    return this.problems.get(id) ?? null;
  }

  /** a picture, from the first of its computers that answers; when none does, the API says where it is now */
  async cover(path: string, hosts: string[], signal: AbortSignal): Promise<Response | null> {
    const match = /^audius\/(tracks|users)\/([A-Za-z0-9]{3,16})\/([A-Za-z0-9]{16,100})\/(150x150|480x480|1000x1000)$/.exec(path);
    if (!match) return null;
    const [, what, id, picture, size] = match;
    const from = (list: string[], content: string): Promise<Response | null> =>
      firstToWork(
        list.filter(isHost).slice(0, 4),
        async (host, stop) => {
          const answer = await this.get(`https://${host}/content/${content}/${size}.jpg`, { signal: AbortSignal.any([stop, signal, AbortSignal.timeout(ANSWER_MS)]) });
          if (answer.ok && /^image\//.test(answer.headers.get("content-type") ?? "")) return answer;
          await answer.body?.cancel();
          throw new AudiusError(`No picture there (${answer.status})`);
        },
        NEXT_COVER_MS,
        signal,
      ).catch(() => null);
    const first = await from(hosts, picture);
    if (first || signal.aborted) return first;
    const { data } = await this.ask(`/${what}/${id}`).catch(() => ({ data: null }) as Loose);
    const now = coverUrl(what as "tracks" | "users", id, what === "tracks" ? data?.artwork : data?.profile_picture);
    if (!now) return null;
    const { pathname, searchParams } = new URL(now);
    return from((searchParams.get("h") ?? "").split(","), pathname.split("/")[4]);
  }
}
