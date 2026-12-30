import { SabrStream } from "googlevideo/sabr-stream";
import { buildSabrFormat, EnabledTrackTypes, Logger, LogLevel } from "googlevideo/utils";
import { Constants, type Innertube } from "youtubei.js";
import { readOrStall } from "../deadline";
import { isNetworkTrouble, patientFetch, pauseBefore, rest } from "../trouble";

// YouTube Premium members get 256 kbps audio: Opus (itag 774) and AAC (itag 141).
// YouTube hands it to the person's own account through its TV app, which is how
// Vyse Music signs in (accounts/google.ts), but the TV app gets no plain file
// URLs: it streams over SABR, YouTube's newer streaming protocol, which
// googlevideo speaks. Each song is fetched into memory when it starts, the way a
// browser buffers it, and the audio element reads it from there through
// media-protocol.ts. Nothing is written to disk.

Logger.getInstance().setLogLevels(LogLevel.ERROR);

/** Opus first, then AAC; both are about 256 kbps */
const PREMIUM_ITAGS = [774, 141];
/** songs in a row without Premium formats before deciding the account has no Premium, until the sign-in changes */
const MISSES_BEFORE_GIVING_UP = 3;
/** after the sign-in fails to load, wait this long before trying it again */
const SIGN_IN_RETRY_MS = 60_000;
/** tries for each piece before giving up, so a refused stream falls back to the usual one in a few seconds */
const MAX_RETRIES = 3;
/** memory kept for songs already fetched; the two most recent stay whatever their size */
const KEEP_BYTES = 192 * 1024 * 1024;
const KEEP_SONGS = 2;
/** songs downloading at once: the one playing and the next; skipping through songs mustn't pile up downloads behind them */
const KEEP_FETCHING = 2;
/** how long a song's audio may stop arriving before it's fetched afresh; SABR notices a dead connection and waits for a lost one
 *  itself, keeping its place, so this is for when it hangs */
const STALL_MS = 75_000;
/** how long a song waits for a lost connection to come back before it's given up on */
const PATIENCE_MS = 60_000;
/** how often YouTube may break a song off without sending any more of it before it's played the usual way */
const MAX_BREAKS = 3;

const TV_CLIENT = { clientName: Number(Constants.CLIENT_NAME_IDS.TVHTML5), clientVersion: Constants.CLIENTS.TV.VERSION };

interface Source {
  stream: ReadableStream<ArrayBufferView>;
  abort(): void;
}

/** the songs holding memory, least recently read first */
export class Pool {
  private readonly songs = new Set<PremiumAudio>();

  constructor(
    private readonly keepBytes = KEEP_BYTES,
    private readonly keepSongs = KEEP_SONGS,
    private readonly keepFetching = KEEP_FETCHING,
  ) {}

  use(song: PremiumAudio): void {
    this.songs.delete(song);
    this.songs.add(song);
    let total = 0;
    for (const s of this.songs) total += s.contentLength;
    for (const oldest of this.songs) {
      if (total <= this.keepBytes || this.songs.size <= this.keepSongs) break;
      this.songs.delete(oldest);
      total -= oldest.contentLength;
      oldest.drop();
    }
    // only the newest songs keep downloading; the connection stays free for the one playing
    let fetching = 0;
    for (const s of [...this.songs].reverse()) {
      if (!s.fetching) continue;
      if (++fetching <= this.keepFetching) continue;
      this.songs.delete(s);
      s.drop();
    }
  }

  forget(song: PremiumAudio): void {
    this.songs.delete(song);
  }
}

const shared = new Pool();

/** YouTube sent something else than it said it would: asking again wouldn't change that */
class WrongAudioError extends Error {}

/**
 * One song's audio, fetched once into memory and read back in ranges as it arrives. When the connection breaks, the song is
 * fetched again and carries on from the byte it had got to, so the player only ever sees it take a little longer.
 */
export class PremiumAudio {
  private state: "idle" | "fetching" | "done" | "failed" | "dropped" = "idle";
  private bytes: Uint8Array | null = null;
  private received = 0;
  private failure: Error | null = null;
  private source: Source | null = null;
  private waiting: (() => void)[] = [];
  /** ends the wait before another go once nobody needs the song */
  private readonly over = new AbortController();

  constructor(
    readonly contentLength: number,
    private readonly open: () => Source,
    private readonly pool: Pool = shared,
    private readonly stallMs = STALL_MS,
    private readonly patienceMs = PATIENCE_MS,
    private readonly againMs = 400,
  ) {}

  /** the fetch broke off, so this song should be played the usual way */
  get failed(): boolean {
    return this.state === "failed";
  }

  /** the connection was what broke it off, not YouTube: the same way is still the right one */
  get lost(): boolean {
    return this.state === "failed" && isNetworkTrouble(this.failure);
  }

  /** its audio is still coming in */
  get fetching(): boolean {
    return this.state === "fetching";
  }

  /** the memory was given back or the fetch broke off; fetch the song again to play it */
  get spent(): boolean {
    return this.state === "failed" || this.state === "dropped";
  }

  /** bytes start to end, inclusive, handed over as they arrive */
  read(start: number, end: number): ReadableStream<Uint8Array> {
    this.begin();
    this.pool.use(this);
    let at = start;
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        while (at >= this.received && this.state === "fetching") await new Promise<void>((resolve) => this.waiting.push(resolve));
        if (!this.bytes || at >= this.received) {
          controller.error(this.failure ?? new Error("The song's audio was let go"));
          return;
        }
        const until = Math.min(end + 1, this.received);
        controller.enqueue(this.bytes.slice(at, until));
        at = until;
        if (at > end) controller.close();
      },
    });
  }

  /** gives the memory back; reads still waiting stop with an error */
  drop(): void {
    if (this.state === "fetching") this.source?.abort();
    this.over.abort();
    this.state = "dropped";
    this.bytes = null;
    this.pool.forget(this);
    this.wake();
  }

  private begin(): void {
    if (this.state !== "idle") return;
    this.state = "fetching";
    this.bytes = new Uint8Array(this.contentLength);
    void this.fetchAll();
  }

  private async fetchAll(): Promise<void> {
    let breaks = 0;
    let troubleSince = 0;
    while (this.state === "fetching") {
      const before = this.received;
      try {
        await this.fetchOnce();
      } catch (error) {
        if (this.state !== "fetching") break;
        const why = error instanceof Error ? error : new Error(String(error));
        if (this.received > before) breaks = troubleSince = 0;
        breaks++;
        troubleSince ||= Date.now();
        const over = why instanceof WrongAudioError || (isNetworkTrouble(why) ? Date.now() - troubleSince >= this.patienceMs : breaks > MAX_BREAKS);
        console.warn(`[premium] ${why.message}${over ? "" : `, going on from ${this.received} of ${this.contentLength}`}`);
        if (over) {
          this.failure = why;
          this.state = "failed";
        } else await rest(pauseBefore(breaks, this.againMs), this.over.signal);
      }
    }
    this.wake();
  }

  /** the song from its start, of which the part that's here already is passed over */
  private async fetchOnce(): Promise<void> {
    const source = (this.source = this.open());
    try {
      const reader = source.stream.getReader();
      let at = 0;
      for (;;) {
        const next = await readOrStall(reader, this.stallMs);
        if (this.state !== "fetching") return;
        if (next === "stalled") throw new Error(`The audio stopped arriving for ${this.stallMs / 1000} s`);
        if (next.done) break;
        const value = new Uint8Array(next.value.buffer, next.value.byteOffset, next.value.byteLength);
        if (at + value.length > this.contentLength) throw new WrongAudioError("More audio arrived than YouTube said there would be");
        at += value.length;
        if (at <= this.received) continue;
        this.bytes!.set(value.subarray(value.length - (at - this.received)), this.received);
        this.received = at;
        if (at === this.contentLength) this.state = "done";
        this.wake();
      }
      if (this.received !== this.contentLength) throw new Error(`The audio stopped at ${at} of ${this.contentLength} bytes`);
    } catch (error) {
      source.abort();
      throw error;
    } finally {
      this.source = null;
    }
  }

  private wake(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const wake of waiting) wake();
  }
}

export interface PremiumStream {
  audio: PremiumAudio;
  mimeType: string;
  contentLength: number;
  expiresAt: number;
  loudnessDb?: number;
  codec: string;
  bitrate: number;
  sampleRate: number;
  /** one of Premium's 256 kbps formats, rather than the usual audio streamed through the account */
  premiumQuality: boolean;
}

type Session = () => Promise<Innertube>;

let signedIn: Session | null = null;
let connected: () => boolean = () => false;
let current: Innertube | null = null;
let misses = 0;
let hasPremium = false;
let retryAt = 0;

/** where the signed-in YouTube Music session comes from, and whether there's a sign-in to make one with */
export function usePremiumAccount(session: Session, isConnected: () => boolean): void {
  signedIn = session;
  connected = isConnected;
}

/** whether a YouTube Music account is connected at all */
export function hasSignedInAccount(): boolean {
  return signedIn !== null && connected();
}

/** what the TV app is told about a song: its formats and where to stream them from */
async function playerInfo(yt: Innertube, videoId: string) {
  // the session's own player script matters: YouTube checks the URL's "n" challenge against the
  // script version the request names, and without one it refuses about one song in five
  const player = yt.session.player;
  // why the account got nothing is for whoever reads the log; it says nothing about whose account it is
  const nothing = (why: string) => (console.warn(`[account] ${videoId}: ${why.replace(/\s+/g, " ").slice(0, 200)}`), null);
  if (!player) return nothing("no player script");
  const info = await yt.getBasicInfo(videoId, { client: "TV" });
  const answer = info.playability_status;
  if (answer?.status !== "OK") return nothing(`${answer?.status ?? "no answer"}: ${answer?.reason ?? "no reason given"}`);
  const data = info.streaming_data;
  const ustreamer = info.player_config?.media_common_config?.media_ustreamer_request_config?.video_playback_ustreamer_config;
  if (!data?.server_abr_streaming_url || !ustreamer) return nothing(`nowhere to stream from (${data?.adaptive_formats?.length ?? 0} formats, address ${!!data?.server_abr_streaming_url}, settings ${!!ustreamer})`);
  const url = await player.decipher(data.server_abr_streaming_url);
  return { info, data, url, ustreamer };
}

/** Premium audio for a song through the person's own sign-in, or null when there's none to be had */
export function resolvePremium(videoId: string): Promise<PremiumStream | null> {
  return resolveSignedIn(videoId, false);
}

/**
 * Whatever audio the person's own sign-in gets for a song, Premium or not: for
 * songs the usual clients are refused, such as age-restricted ones, which
 * YouTube only plays to a signed-in account. In December 2026 an account
 * without Premium got nothing this way ("The page needs to be reloaded").
 */
export function resolveThroughAccount(videoId: string): Promise<PremiumStream | null> {
  return resolveSignedIn(videoId, true);
}

async function resolveSignedIn(videoId: string, anyFormat: boolean): Promise<PremiumStream | null> {
  // checked first, so an account connected a moment ago is used for the very next song
  if (!signedIn || !connected()) {
    retryAt = 0;
    return null;
  }
  if (Date.now() < retryAt) return null;
  let yt: Innertube;
  try {
    yt = await signedIn();
  } catch (error) {
    console.warn(`[account] the sign-in didn't load: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    retryAt = Date.now() + SIGN_IN_RETRY_MS;
    return null;
  }
  if (yt !== current) {
    // a new sign-in, maybe a different account: find out again whether it has Premium
    current = yt;
    misses = 0;
    hasPremium = false;
  }
  if (!anyFormat && !hasPremium && misses >= MISSES_BEFORE_GIVING_UP) return null;

  const player = await playerInfo(yt, videoId);
  if (!player) {
    // an account that gets nothing has no Premium either, and needn't be asked twice for every song
    if (!anyFormat && !hasPremium) misses++;
    return null;
  }
  const formats = player.data.adaptive_formats;
  const usable = (f: (typeof formats)[number]) => Boolean(f.content_length && f.mime_type && f.has_audio && !f.has_video && !f.is_drc);
  let format = PREMIUM_ITAGS.map((itag) => formats.find((f) => f.itag === itag && usable(f))).find(Boolean);
  const premiumQuality = Boolean(format);
  if (format) {
    hasPremium = true;
    misses = 0;
  } else {
    if (!hasPremium) misses++;
    if (!anyFormat) return null;
    // the best of the usual formats, streamed the way the TV app streams them
    format = formats.filter(usable).sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0) || (b.audio_sample_rate ?? 0) - (a.audio_sample_rate ?? 0))[0];
    if (!format) {
      console.warn(`[account] ${videoId}: no whole audio among ${formats.length} formats`);
      return null;
    }
  }

  const chosen = format;
  const open = (): Source => {
    const stream = new SabrStream({
      videoId,
      serverAbrStreamingUrl: player.url,
      videoPlaybackUstreamerConfig: player.ustreamer,
      clientInfo: TV_CLIENT,
      formats: formats.map((f) => buildSabrFormat(f)),
      fetchFunction: patientFetch,
      callbacks: {
        // YouTube can ask for a fresh player response part-way, when the first one has run out
        onReloadPlayerResponse: async () => {
          const again = await playerInfo(await signedIn!(), videoId);
          if (!again) throw new Error("YouTube no longer offers this song");
          return { serverAbrStreamingUrl: again.url, videoPlaybackUstreamerConfig: again.ustreamer };
        },
      },
    });
    // failures reach the audio stream too, where they're handled
    stream.on("error", () => undefined);
    const { audioStream } = stream.start({ audioFormat: chosen.itag, enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY, isPostLiveDvr: false, maxRetries: MAX_RETRIES });
    return { stream: audioStream, abort: () => void stream.abort().catch(() => undefined) };
  };

  const mime = chosen.mime_type!;
  return {
    audio: new PremiumAudio(chosen.content_length!, open),
    mimeType: mime.split(";")[0],
    contentLength: chosen.content_length!,
    expiresAt: player.data.expires?.getTime?.() ?? Date.now() + 5 * 60 * 60_000,
    loudnessDb: chosen.loudness_db ?? player.info.player_config?.audio_config?.loudness_db,
    codec: /codecs="([^"]+)"/.exec(mime)?.[1] ?? mime.split(";")[0],
    bitrate: chosen.average_bitrate ?? chosen.bitrate ?? 0,
    sampleRate: Number(chosen.audio_sample_rate ?? 0),
    premiumQuality,
  };
}
