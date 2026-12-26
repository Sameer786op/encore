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
let current: { client: Promise<Innertube>; createdAt: number } | null = null;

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

/** one shared session, recreated every few hours or after it breaks; a start that hangs is dropped, not waited on for ever */
export function getYouTube(): Promise<Innertube> {
  if (current && Date.now() - current.createdAt < SESSION_MAX_AGE_MS) return current.client;
  const client = withDeadline(createYouTube(), SESSION_START_MS, "Starting a YouTube session");
  current = { client, createdAt: Date.now() };
  client.catch(() => {
    if (current?.client === client) current = null;
  });
  return client;
}

export function resetYouTube(): void {
  current = null;
}
