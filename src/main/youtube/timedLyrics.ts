import type { LyricLine, Lyrics } from "@shared/types";
import { getYouTube } from "./client";

// YouTube Music's own lyrics (from LyricFind or Musixmatch), timed. A song's "Lyrics" tab is a page of
// its own; asked for as YouTube Music on iPhone, the page has each line with when it starts and ends,
// for that very recording, the way the app shows them. Music videos and some songs only have the
// words. The same as the iPhone app's YouTubeLyrics.swift.

/** a line that only marks a pause in the singing (as in lrc.ts) */
const INTERLUDE = "♪";

const IOS_MUSIC = {
  name: "IOS_MUSIC",
  id: 26,
  version: "8.10.4",
  userAgent: "com.google.ios.youtubemusic/8.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
  fields: { osName: "iOS", osVersion: "18.3.2.22D82", platform: "MOBILE", deviceMake: "Apple", deviceModel: "iPhone16,2" },
};

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => !!v && typeof v === "object";

/** every value under `key`, anywhere in the answer */
function findAll(node: unknown, key: string, out: unknown[] = []): unknown[] {
  if (Array.isArray(node)) for (const item of node) findAll(item, key, out);
  else if (isObject(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (k === key) out.push(v);
      findAll(v, key, out);
    }
  }
  return out;
}

const runsText = (v: unknown): string =>
  isObject(v) && Array.isArray(v.runs) ? v.runs.map((r) => (isObject(r) && typeof r.text === "string" ? r.text : "")).join("") : typeof v === "string" ? v : "";

const number = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** the browse id of the "Lyrics" tab in the answer to `next` */
export function lyricsPageId(next: unknown): string | null {
  for (const endpoint of findAll(next, "browseEndpoint")) {
    const id = isObject(endpoint) ? endpoint.browseId : null;
    if (typeof id === "string" && id.startsWith("MPLYt")) return id;
  }
  return null;
}

/** "Source: LyricFind" -> "LyricFind" */
export function credit(message: string): string | undefined {
  const name = message.replace(/^\s*source:\s*/i, "").trim();
  return name || undefined;
}

/** the lyrics on the page: timed when it has the times, words alone when not, or null when it has neither */
export function lyricsFromPage(page: unknown): Lyrics | null {
  const timed = findAll(page, "timedLyricsData").find((v) => Array.isArray(v) && v.length > 0) as unknown[] | undefined;
  if (timed) {
    const provider = credit(runsText(findAll(page, "sourceMessage")[0]));
    const synced: LyricLine[] = [];
    const words: string[] = [];
    let allTimed = true;
    for (const row of timed) {
      if (!isObject(row)) continue;
      const text = runsText(row.lyricLine).trim();
      words.push(text);
      const cue = isObject(row.cueRange) ? row.cueRange : {};
      const start = number(cue.startTimeMilliseconds);
      if (start === null) {
        allTimed = false;
        continue;
      }
      synced.push({ time: start / 1000, text: text && text !== "♪" ? text : INTERLUDE });
    }
    const plain = words.filter((w) => w && w !== "♪").join("\n").trim();
    if (allTimed && synced.some((l) => l.text !== INTERLUDE)) {
      synced.sort((a, b) => a.time - b.time);
      return { source: "youtube", synced, plain: plain || null, timing: "exact", ...(provider ? { provider } : {}) };
    }
    return plain ? { source: "youtube", synced: null, plain, ...(provider ? { provider } : {}) } : null;
  }
  // the page as YouTube Music on the web has it: the words, and where they're from
  const shelf = findAll(page, "musicDescriptionShelfRenderer")[0];
  if (isObject(shelf)) {
    const plain = runsText(shelf.description).trim();
    const provider = credit(runsText(shelf.footer));
    return plain ? { source: "youtube", synced: null, plain, ...(provider ? { provider } : {}) } : null;
  }
  return null;
}

/** POSTs to youtubei/v1/`endpoint` as YouTube Music on iPhone */
async function callAsIosMusic(endpoint: string, body: Loose, visitorData: string, country: string): Promise<unknown> {
  const context = {
    client: {
      hl: "en",
      gl: country,
      visitorData,
      clientName: IOS_MUSIC.name,
      clientVersion: IOS_MUSIC.version,
      ...IOS_MUSIC.fields,
      utcOffsetMinutes: -new Date().getTimezoneOffset(),
    },
  };
  const res = await fetch(`https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false&alt=json`, {
    method: "POST",
    headers: {
      accept: "*/*",
      "accept-language": "*",
      origin: "https://www.youtube.com",
      "user-agent": IOS_MUSIC.userAgent,
      "x-goog-visitor-id": visitorData,
      "x-youtube-client-name": String(IOS_MUSIC.id),
      "x-youtube-client-version": IOS_MUSIC.version,
      "content-type": "application/json",
    },
    body: JSON.stringify({ context, ...body }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`YouTube answered ${res.status} to ${endpoint}`);
  return res.json();
}

/** a song's lyrics on YouTube Music: timed when it has the times, words alone when not, or null */
export async function youtubeLyrics(videoId: string): Promise<Lyrics | null> {
  const yt = await getYouTube();
  const next = (await yt.actions.execute("/next", { client: "YTMUSIC", videoId, isAudioOnly: true })) as unknown as { data?: unknown };
  const browseId = lyricsPageId(next.data);
  if (!browseId) return null;
  const client = (yt.session.context as { client?: { visitorData?: string; gl?: string } }).client ?? {};
  try {
    const page = await callAsIosMusic("browse", { browseId }, client.visitorData ?? "", client.gl ?? "US");
    const lyrics = lyricsFromPage(page);
    if (lyrics) return lyrics;
  } catch {
    // the web's page below still has the words
  }
  const page = (await yt.actions.execute("/browse", { client: "YTMUSIC", browseId })) as unknown as { data?: unknown };
  return lyricsFromPage(page.data);
}
