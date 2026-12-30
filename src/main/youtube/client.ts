import { rm } from "node:fs/promises";
import { join } from "node:path";
import vm from "node:vm";
import { Innertube, Log, Platform, UniversalCache } from "youtubei.js";
import { withDeadline } from "../deadline";

Log.setLevel(Log.Level.ERROR);

// youtubei.js needs to run snippets of YouTube's player script to decipher
// stream URLs. Run them in an isolated context with no access to Node.
Platform.shim.eval = (data) =>
  vm.runInNewContext(`(function () {\n${data.output}\n})()`, Object.create(null), { timeout: 5_000 });

const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** starting a session downloads YouTube's player script; past this, something is stuck */
const SESSION_START_MS = 25_000;

let cacheDir: string | undefined;
/** a session that has handed over songs gets this many failures in a row before a new one takes its place */
const DOUBTS = 3;
let current: { client: Promise<Innertube>; createdAt: number; provenAt: number; doubts: number } | null = null;

export function configureYouTube(options: { cacheDir: string }): void {
  cacheDir = options.cacheDir;
  // the visitor older versions saved here and came back as every time (see createYouTube)
  void rm(join(cacheDir, "innertube_session_data"), { force: true }).catch(() => undefined);
}

/**
 * A new session with YouTube's player script, which deciphers stream URLs. The script is cached on disk; the session
 * isn't. The library would save that too, and then every start, and every "new" session after a broken one, was the
 * same visitor for months: whatever YouTube had decided about it stuck (until December 2026 a listener whose first
 * visit was refused whole songs was refused them for good), and everything they played hung together.
 */
export function createYouTube(): Promise<Innertube> {
  return Innertube.create({
    retrieve_player: true,
    enable_session_cache: false,
    cache: cacheDir ? new UniversalCache(true, cacheDir) : undefined,
  });
}

/**
 * One shared session, recreated after it breaks, or when it's hours old and hasn't handed over a song lately; a start that
 * hangs is dropped, not waited on for ever. One that works is kept for as long as it does: YouTube refuses whole songs to
 * about every fourth new visitor, so a new session in the middle of an evening could end the music.
 */
export function getYouTube(): Promise<Innertube> {
  if (current && Date.now() - Math.max(current.createdAt, current.provenAt) < SESSION_MAX_AGE_MS) return current.client;
  const client = withDeadline(createYouTube(), SESSION_START_MS, "Starting a YouTube session");
  current = { client, createdAt: Date.now(), provenAt: 0, doubts: 0 };
  client.catch(() => {
    if (current?.client === client) current = null;
  });
  return client;
}

export function resetYouTube(): void {
  current = null;
}

/** this session handed over a whole song */
export function trustYouTube(): void {
  if (!current) return;
  current.provenAt = Date.now();
  current.doubts = 0;
}

/** a song failed in a way that may be the session's doing */
export function doubtYouTube(): void {
  if (current && (!current.provenAt || ++current.doubts >= DOUBTS)) current = null;
}
