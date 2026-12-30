import type { Types } from "youtubei.js";
import type { YouTubeQuality } from "@shared/sources";
import { HELD_BACK, NEEDS_A_MOMENT, NEEDS_ACCOUNT, NO_CONNECTION, TOO_SLOW } from "@shared/types";
import { TimeoutError, withDeadline } from "../deadline";
import { saysNetworkTrouble } from "../trouble";
import { doubtYouTube, getYouTube, trustYouTube } from "./client";
import { hasSignedInAccount, resolvePremium, resolveThroughAccount, type PremiumAudio } from "./premium";

type InnerTubeClient = Types.InnerTubeClient;

export interface AudioStream {
  /** a plain file URL, read a range at a time; absent for Premium audio */
  url?: string;
  /** audio fetched into memory through the person's account over SABR (premium.ts) */
  premium?: PremiumAudio;
  /** that audio is one of Premium's 256 kbps formats */
  premiumQuality?: boolean;
  mimeType: string;
  contentLength: number;
  expiresAt: number;
  loudnessDb?: number;
  client: InnerTubeClient;
  /** "opus" or "mp4a.40.2" */
  codec: string;
  /** average bits per second */
  bitrate: number;
  sampleRate: number;
}

// Clients tried in order. VISIONOS currently serves whole files without a
// proof-of-origin token; the others are kept as fallbacks and are only used
// when their URL passes the full-file check below.
const CLIENTS: InnerTubeClient[] = ["VISIONOS", "ANDROID_VR", "IOS"];

/** refresh a cached URL this long before YouTube says it expires */
const EXPIRY_MARGIN_MS = 10 * 60_000;

// How long each step may take. None of these requests normally takes more
// than a second or two; one that hangs used to leave the song "Loading…" for
// good, with nothing to say so. Past these, the next client is tried, and past
// the last the player is told, so it can ask again or move on.
const INFO_MS = 10_000;
const DECIPHER_MS = 5_000;
const PROBE_MS = 6_000;
const PREMIUM_MS = 15_000;
const RESOLVE_MS = 40_000;
/** after YouTube refused part of a song, a connected account is asked first for this long; the usual way would only be refused again */
const ACCOUNT_FIRST_MS = 30 * 60_000;
let accountFirstUntil = 0;

const cache = new Map<string, AudioStream>();
const inFlight = new Map<string, Promise<AudioStream>>();
let wanted: YouTubeQuality = "best";

/** how much of a song's quality to ask for, where the address of a song doesn't say */
export function setYouTubeQuality(quality: YouTubeQuality): void {
  wanted = quality;
}

/** the same song at another quality is another file: one that's playing goes on with its own, whatever is chosen meanwhile */
const keyOf = (videoId: string, quality: YouTubeQuality): string => (quality === "best" ? videoId : `${videoId}@${quality}`);
/** songs whose audio through the account YouTube broke off, and when: they play the usual way for a while */
const brokeOff = new Map<string, number>();
const BROKE_OFF_MS = 10 * 60_000;
const skipsAccount = (videoId: string): boolean => Date.now() - (brokeOff.get(videoId) ?? -Infinity) < BROKE_OFF_MS;
/** why the last attempt at a song failed, in plain words, for the player to show */
const problems = new Map<string, string>();
const MAX_PROBLEMS = 200;

export class StreamUnavailableError extends Error {}

/** what a failed attempt says when YouTube answered with the start of the file and refused the rest */
export const REFUSED = "only the start of the song";

/** YouTube's "Sign in to confirm you're not a bot" */
const WANTS_A_PERSON = /not a bot/i;
/** after that it's left alone for a moment, longer each time it says so again: asking on and on only makes it surer */
const QUIET_MS = [1_500, 3_000, 6_000, 12_000, 25_000, 50_000];
let quietUntil = 0;
let quietTimes = 0;

/** what YouTube's refusal means for the person listening, or null when there's nothing useful to say */
export function explainProblem(message: string, signedIn: boolean): string | null {
  if (/private/i.test(message)) return "it's private on YouTube";
  if (/confirm your age/i.test(message)) return signedIn ? "it's age-restricted on YouTube" : "it's age-restricted; connect your YouTube Music account in Settings to play it";
  if (WANTS_A_PERSON.test(message)) return NEEDS_A_MOMENT;
  if (/LOGIN_REQUIRED|sign in/i.test(message)) return signedIn ? "YouTube won't play it to this account" : "YouTube only plays it to a signed-in account; connect your YouTube Music account in Settings";
  if (/not available|unavailable|removed|no longer/i.test(message)) return "it isn't available on YouTube any more";
  if (message.includes(REFUSED)) return signedIn ? HELD_BACK : NEEDS_ACCOUNT;
  if (/took more than/i.test(message)) return TOO_SLOW;
  // every attempt failed before YouTube could say anything: the internet is gone, not the song
  if (message.split("; ").every(saysNetworkTrouble)) return NO_CONNECTION;
  return null;
}

/** the reason the last attempt at this song failed, for the player's message; null once it plays again */
export function problemWith(videoId: string): string | null {
  return problems.get(videoId) ?? null;
}

function rememberProblem(videoId: string, message: string): void {
  const reason = explainProblem(message, hasSignedInAccount());
  if (!reason) return;
  problems.delete(videoId);
  problems.set(videoId, reason);
  if (problems.size > MAX_PROBLEMS) problems.delete(problems.keys().next().value!);
}

interface LooseFormat {
  itag?: number;
  mime_type?: string;
  bitrate?: number;
  average_bitrate?: number;
  audio_sample_rate?: number;
  content_length?: number;
  has_audio?: boolean;
  has_video?: boolean;
  is_drc?: boolean;
  loudness_db?: number;
  decipher(player: unknown): Promise<string>;
}

/** the most that counts as "about 128 kbps" */
const ABOUT_128 = 142_000;

export function pickAudioFormat<T extends Pick<LooseFormat, "has_audio" | "has_video" | "is_drc" | "mime_type" | "bitrate" | "audio_sample_rate">>(formats: T[], quality: YouTubeQuality = "best"): T | undefined {
  const all = formats.filter((f) => f.has_audio && !f.has_video && !f.is_drc && f.mime_type);
  const light = quality === "128" ? all.filter((f) => (f.bitrate ?? 0) <= ABOUT_128) : [];
  const audio = light.length ? light : all;
  // Chromium plays both Opus/WebM and AAC/MP4; take the highest bitrate, then the higher sample rate.
  // Without Premium that's Opus at about 130-160 kbps, 48 kHz (itag 251), ahead of AAC at 128 kbps (itag 140).
  return audio.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0) || (b.audio_sample_rate ?? 0) - (a.audio_sample_rate ?? 0))[0];
}

/** the file's length, once its last bytes were answered too: a URL that only serves the start is useless, and the start
 *  (about a megabyte) can be more than half of a short song */
async function servesWholeFile(url: string, knownLength?: number): Promise<number | null> {
  let total = knownLength ?? 0;
  if (!total) {
    const head = await fetch(url, { headers: { range: "bytes=0-1" }, signal: AbortSignal.timeout(PROBE_MS) });
    await head.body?.cancel();
    if (head.status !== 206) return null;
    total = Number(head.headers.get("content-range")?.split("/")[1] ?? 0);
    if (!total) return null;
  }
  const probe = await fetch(url, { headers: { range: `bytes=${Math.max(0, total - 2)}-${total - 1}` }, signal: AbortSignal.timeout(PROBE_MS) });
  await probe.body?.cancel();
  if (probe.status === 403) throw new RefusedError(`YouTube sends ${REFUSED}`);
  return probe.status === 206 ? total : null;
}

class UnplayableError extends Error {}
class RefusedError extends Error {}

async function resolveWithClient(videoId: string, client: InnerTubeClient, quality: YouTubeQuality): Promise<AudioStream | null> {
  const yt = await getYouTube();
  const info = await withDeadline(yt.getBasicInfo(videoId, { client }), INFO_MS, `Asking YouTube (${client}) about the song`);
  const status = info.playability_status?.status;
  if (status && status !== "OK") throw new UnplayableError(`${status}: ${info.playability_status?.reason ?? "unavailable"}`);
  const formats = (info.streaming_data?.adaptive_formats ?? []) as unknown as LooseFormat[];
  const format = pickAudioFormat(formats, quality);
  if (!format) return null;
  const url = await withDeadline(format.decipher(yt.session.player), DECIPHER_MS, "Working out the song's URL");
  const total = await servesWholeFile(url, format.content_length);
  if (!total) return null;
  const expiresAt = info.streaming_data?.expires?.getTime?.() ?? Date.now() + 5 * 60 * 60_000;
  return {
    url,
    mimeType: format.mime_type!.split(";")[0],
    contentLength: total,
    expiresAt,
    loudnessDb: format.loudness_db ?? info.player_config?.audio_config?.loudness_db,
    client,
    codec: /codecs="([^"]+)"/.exec(format.mime_type!)?.[1] ?? format.mime_type!.split(";")[0],
    bitrate: format.average_bitrate ?? format.bitrate ?? 0,
    sampleRate: Number(format.audio_sample_rate ?? 0),
  };
}

async function resolveFresh(videoId: string, quality: YouTubeQuality): Promise<AudioStream> {
  // with a YouTube Music account that has Premium, its 256 kbps audio comes first
  if (!skipsAccount(videoId) && quality === "best") {
    const premium = await withDeadline(resolvePremium(videoId), PREMIUM_MS, "Premium audio").catch((error: unknown) => {
      console.warn(`[premium] ${videoId}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      return null;
    });
    if (premium) {
      const { audio, ...format } = premium;
      return { ...format, premium: audio, client: "TV" };
    }
  }
  // Without Premium, the account's own audio is the usual audio; it's for the songs, and the times, YouTube
  // turns the usual clients away. Asked once at most; for a song that broke off that way before, only when nothing else is left.
  let askedAccount = false;
  const throughAccount = async (lastResort = false): Promise<AudioStream | null> => {
    if (askedAccount || (!lastResort && skipsAccount(videoId)) || !hasSignedInAccount()) return null;
    askedAccount = true;
    const found = await withDeadline(resolveThroughAccount(videoId), PREMIUM_MS, "Audio through the account").catch((error: unknown) => {
      console.warn(`[account] ${videoId}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      return null;
    });
    if (!found) return null;
    const { audio, ...format } = found;
    return { ...format, premium: audio, client: "TV" };
  };
  if (Date.now() < accountFirstUntil) {
    const stream = await throughAccount();
    if (stream) return stream;
  }
  const failures: string[] = [];
  let refusal: string | null = null;
  let heldBack = false;
  if (Date.now() < quietUntil) {
    const stream = await throughAccount(true);
    if (stream) return stream;
    rememberProblem(videoId, "not a bot");
    throw new StreamUnavailableError(`YouTube asked for a moment before ${videoId}`);
  }
  for (const client of CLIENTS) {
    try {
      const stream = await resolveWithClient(videoId, client, quality);
      if (stream) {
        trustYouTube();
        quietTimes = 0;
        return stream;
      }
      failures.push(`${client}: no usable audio`);
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      if (error instanceof UnplayableError) refusal ??= message;
      else if (error instanceof TimeoutError) refusal ??= message;
      failures.push(`${client}: ${message}`);
      if (WANTS_A_PERSON.test(message)) {
        // it says the same to the other clients
        quietUntil = Date.now() + QUIET_MS[Math.min(quietTimes++, QUIET_MS.length - 1)];
        break;
      }
      if (error instanceof RefusedError) {
        // the other clients are refused the same way, so don't keep the song waiting for them
        accountFirstUntil = Date.now() + ACCOUNT_FIRST_MS;
        const stream = await throughAccount(true);
        if (stream) return stream;
        heldBack = true;
        break;
      }
    }
  }
  // YouTube refuses some songs to anyone who isn't signed in, age-restricted ones above all;
  // a connected account can still get them, the way its TV app would
  const viaAccount = await throughAccount(true);
  if (viaAccount) return viaAccount;
  // when YouTube answered and didn't even say the video is gone, the session itself may be stale; a lost connection says
  // nothing about it, and a new visitor may be refused where this one wasn't
  const videoIsUnplayable = failures.some((f) => /UNPLAYABLE|LOGIN_REQUIRED|unavailable|not available/i.test(f) && !/took more than/.test(f));
  // (a refusal is YouTube's answer, not a broken session, and coming back as somebody else to get another one would be
  // dodging it: the song goes on in YouTube's own player instead)
  if (!videoIsUnplayable && !heldBack && !failures.every(saysNetworkTrouble)) doubtYouTube();
  rememberProblem(videoId, refusal ?? failures.join("; "));
  throw new StreamUnavailableError(`No playable audio for ${videoId} (${failures.join("; ")})`);
}

export function resolveAudio(videoId: string, options: { fresh?: boolean; quality?: YouTubeQuality } = {}): Promise<AudioStream> {
  const quality = options.quality ?? wanted;
  const key = keyOf(videoId, quality);
  let cached = cache.get(key);
  // the player asks afresh after a song fails; when that song came through the account and YouTube broke it off, play it the
  // usual way instead. When only the connection was lost, the account is still the way to it
  if (cached?.premium && (options.fresh || cached.premium.failed) && !cached.premium.lost) brokeOff.set(videoId, Date.now());
  if (cached?.premium?.spent) {
    cache.delete(key);
    cached = undefined;
  }
  if (!options.fresh && cached && cached.expiresAt - Date.now() > EXPIRY_MARGIN_MS) return Promise.resolve(cached);
  if (options.fresh) cache.delete(key);

  const pending = inFlight.get(key);
  if (pending) return pending;
  const promise = withDeadline(resolveFresh(videoId, quality), RESOLVE_MS, "Finding the song's audio")
    .then((stream) => {
      cache.set(key, stream);
      problems.delete(videoId);
      return stream;
    })
    .catch((error: unknown) => {
      // a session this slow is best started afresh for the next song
      if (!(error instanceof StreamUnavailableError)) {
        doubtYouTube();
        rememberProblem(videoId, error instanceof Error ? error.message : String(error));
      }
      throw error;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

export function forgetAudio(videoId: string, quality: YouTubeQuality = wanted): void {
  cache.delete(keyOf(videoId, quality));
}
