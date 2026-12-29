import type { SourceTrack } from "@shared/types";
import { splitArtists } from "../matching/text";

// Public playlist and album links, read without signing in to anything.

export type ParsedLink =
  | { service: "spotify"; kind: "playlist" | "album" | "track"; id: string }
  | { service: "apple"; kind: "playlist" | "album" | "song"; url: string; songId?: string }
  | { service: "youtube"; kind: "playlist"; id: string }
  | { service: "youtube"; kind: "album"; id: string }
  | { service: "youtube"; kind: "video"; id: string }
  /** a mix YouTube makes as you listen, or someone's liked songs: neither can be read from a link */
  | { service: "youtube"; kind: "mix" | "liked"; id: string };

export interface LinkContents {
  name: string;
  tracks: SourceTrack[];
  /** shown on the import, e.g. when a service only shared part of a playlist */
  note?: string;
}

export class LinkError extends Error {}

/** the link in what was pasted, which is sometimes a whole message: "Check out this playlist on Spotify! https://…" */
export function findLink(raw: string): string {
  const text = raw.trim();
  const uri = /\bspotify:(?:playlist|album|track):[A-Za-z0-9]{22}\b/.exec(text);
  if (uri) return uri[0];
  const url = /https?:\/\/\S+/i.exec(text);
  return url ? url[0].replace(/[)\].,!?'"»]+$/, "") : text;
}

export function parseLink(raw: string): ParsedLink | null {
  const text = findLink(raw);
  const spotifyUri = /^spotify:(playlist|album|track):([A-Za-z0-9]{22})$/.exec(text);
  if (spotifyUri) return { service: "spotify", kind: spotifyUri[1] as "playlist", id: spotifyUri[2] };

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);

  if (host === "open.spotify.com" || host === "play.spotify.com") {
    // /intl-de/playlist/<id> and /embed/playlist/<id> both happen
    const at = path.findIndex((p) => p === "playlist" || p === "album" || p === "track");
    const id = path[at + 1];
    if (at >= 0 && id && /^[A-Za-z0-9]{22}$/.test(id)) return { service: "spotify", kind: path[at] as "playlist", id };
    return null;
  }

  if (host === "music.apple.com" || host === "itunes.apple.com") {
    const kind = path.find((p) => p === "playlist" || p === "album" || p === "song");
    if (!kind) return null;
    const songId = url.searchParams.get("i") ?? undefined;
    url.protocol = "https:";
    return { service: "apple", kind: kind as "playlist", url: url.toString(), songId: kind === "album" ? songId : undefined };
  }

  if (host === "music.youtube.com" || host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    const list = url.searchParams.get("list");
    // Liked Music (LM) and liked videos (LL) only show to their owner
    if (list === "LM" || list === "LL") return { service: "youtube", kind: "liked", id: list };
    // personal mixes (RD...) are generated on the fly, not saved playlists, except YouTube Music's curated RDCLAK lists
    if (list && (!list.startsWith("RD") || list.startsWith("RDCLAK"))) return { service: "youtube", kind: "playlist", id: list };
    if (path[0] === "browse" && path[1]) {
      if (path[1].startsWith("MPREb_")) return { service: "youtube", kind: "album", id: path[1] };
      if (path[1].startsWith("VL")) return { service: "youtube", kind: "playlist", id: path[1].slice(2) };
    }
    const video = host === "youtu.be" ? path[0] : url.searchParams.get("v");
    if (video && /^[\w-]{11}$/.test(video)) return { service: "youtube", kind: "video", id: video };
    if (list) return { service: "youtube", kind: "mix", id: list };
    return null;
  }
  return null;
}

const SHORT_HOSTS = /^(?:spotify\.link|spotify\.app\.link|spoti\.fi)$/i;

/** Spotify's share sheet sometimes gives a spotify.link short link; the page it leads to holds the full link */
export async function expandShortLink(link: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  if (!SHORT_HOSTS.test(url.hostname)) return link;
  const full = /https:\/\/open\.spotify\.com\/(?:[\w-]+\/)?(?:playlist|album|track)\/[A-Za-z0-9]{22}/.exec(await fetchPage(url.toString()))?.[0];
  if (!full) throw new LinkError("Couldn't follow that Spotify short link. In Spotify, use Share → Copy link and paste that instead.");
  return full;
}

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

export async function fetchPage(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) throw new LinkError("That link doesn't exist anymore, or it's private.");
  if (!res.ok) throw new LinkError(`The page answered with an error (${res.status}). Try again in a minute.`);
  return res.text();
}

// ---- Spotify: the embed player page carries up to 100 tracks as JSON ----

interface SpotifyEntity {
  name?: string;
  title?: string;
  subtitle?: string;
  duration?: number;
  uri?: string;
  /** a song's page names its artists here instead of in the subtitle */
  artists?: { name?: string }[];
  trackList?: { title?: string; subtitle?: string; duration?: number; uri?: string }[];
}

export const SPOTIFY_EMBED_LIMIT = 100;
/** the ids of the playlists Spotify makes itself */
const SPOTIFYS_OWN = /playlist:37i9dQZ/;
const COPY_INSTEAD = "Or open it in the Spotify app on this computer, press Ctrl+A and Ctrl+C, and paste here.";

export function spotifyFromEmbed(html: string, kind: "playlist" | "album" | "track"): LinkContents {
  const json = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  const page = json ? (JSON.parse(json) as { props?: { pageProps?: { status?: number; state?: { data?: { entity?: SpotifyEntity } } } } }).props?.pageProps : undefined;
  const entity = page?.state?.data?.entity;
  if (!entity) {
    // it says "Page not found" for a private playlist and for one that's gone alike
    if (page?.status === 404 && kind === "playlist") throw new LinkError(`Spotify only shows this playlist to its owner: it's private, or it was deleted. In Spotify, open it, press ··· and choose Make public, then paste the link again. ${COPY_INSTEAD}`);
    throw new LinkError(page?.status === 404 ? "Spotify doesn't have that one anymore. Check that the link is copied whole." : "Spotify didn't answer as it should. Try again in a minute.");
  }
  const name = entity.name ?? entity.title ?? "Spotify playlist";
  if (kind === "playlist" && !entity.trackList?.length) {
    // Your Top Songs, Discover Weekly, a Daily Mix: made for one person, and empty for everyone else
    if (SPOTIFYS_OWN.test(entity.uri ?? "")) throw new LinkError(`Spotify makes “${name}” for one listener, and its link shows no songs to anyone else. In Spotify, add its songs to a new playlist and paste that one's link. ${COPY_INSTEAD}`);
    throw new LinkError(`“${name}” has no songs in it yet.`);
  }

  if (kind === "track") {
    const artists = (entity.artists ?? []).map((a) => a.name?.trim() ?? "").filter(Boolean);
    return { name, tracks: [{ title: name, artists: artists.length > 0 ? artists : splitArtists(entity.subtitle ?? ""), durationMs: entity.duration, externalId: entity.uri }] };
  }
  const tracks = (entity.trackList ?? [])
    .filter((t) => t.title)
    .map((t): SourceTrack => ({
      title: t.title!,
      // the embed lists credits as "A, B"
      artists: (t.subtitle ?? "").split(/,\s*/).map((a) => a.trim()).filter(Boolean),
      album: kind === "album" ? name : undefined,
      durationMs: t.duration,
      externalId: t.uri,
    }));
  const note =
    kind === "playlist" && tracks.length >= SPOTIFY_EMBED_LIMIT
      ? "Spotify only shares the first 100 songs of a playlist this way. For the whole thing, open it in the Spotify app, press Ctrl+A and Ctrl+C, and paste that on the Import page. Your Spotify data export and an Exportify CSV work too."
      : undefined;
  return { name, tracks, note };
}

export async function readSpotify(link: Extract<ParsedLink, { service: "spotify" }>): Promise<LinkContents> {
  return spotifyFromEmbed(await fetchPage(`https://open.spotify.com/embed/${link.kind}/${link.id}`), link.kind);
}

// ---- songs copied out of Spotify: its computer app gives a link for each ----

/** more than this at once would keep Spotify's pages busy for minutes */
export const MOST_COPIED = 1000;
/** how many songs' pages are asked for at the same time */
const AT_ONCE = 4;

/**
 * The songs in a paste that holds a link for each, in order and each once. That's how a playlist nobody else may see, one that
 * Spotify made, or one of more than a hundred songs comes over whole, for anyone. A single link isn't a list.
 */
export function copiedSongs(raw: string): string[] {
  const ids = [...raw.matchAll(/(?:open\.spotify\.com\/(?:[\w-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/g)].map((m) => m[1]);
  return ids.length > 1 ? [...new Set(ids)] : [];
}

export async function readCopiedSongs(ids: string[], read: (url: string) => Promise<string> = fetchPage, rest = 1500): Promise<LinkContents> {
  const wanted = ids.slice(0, MOST_COPIED);
  const found = new Array<SourceTrack | undefined>(wanted.length);
  let next = 0;
  let refused: unknown;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < wanted.length) {
        const at = next++;
        const page = `https://open.spotify.com/embed/track/${wanted[at]}`;
        try {
          // one that doesn't come gets a second go
          const html = await read(page).catch(() => new Promise((r) => setTimeout(r, rest)).then(() => read(page)));
          found[at] = spotifyFromEmbed(html, "track").tracks[0];
        } catch (error) {
          refused = error;
        }
      }
    }),
  );
  const tracks = found.filter((t): t is SourceTrack => t !== undefined);
  if (tracks.length === 0) throw refused instanceof LinkError ? refused : new LinkError("Couldn't read those songs. Check your connection and try again.");
  const missed = wanted.length - tracks.length;
  const notes = [
    missed > 0 && `${missed} of the ${wanted.length} songs couldn't be read.`,
    ids.length > wanted.length && `Only the first ${MOST_COPIED} songs were taken. Paste the rest separately.`,
  ].filter(Boolean);
  return { name: "Songs from Spotify", tracks, note: notes.join(" ") || undefined };
}

// ---- Apple Music: the web page carries the tracklist as JSON ----

interface AppleItem {
  title?: string;
  artistName?: string;
  duration?: number;
  subtitleLinks?: { title?: string }[];
  tertiaryLinks?: { title?: string }[];
  contentDescriptor?: { identifiers?: { storeAdamID?: string } };
  description?: string;
}

export function appleFromPage(html: string, kind: "playlist" | "album" | "song", songId?: string): LinkContents {
  const json = html.match(/<script type="application\/json" id="serialized-server-data">([\s\S]*?)<\/script>/)?.[1];
  if (!json) throw new LinkError("Apple Music didn't share this one. Make sure the playlist is public.");
  const data = JSON.parse(json) as { data?: { data?: { sections?: { itemKind?: string; items?: AppleItem[] }[] } }[] };
  const sections = data.data?.[0]?.data?.sections ?? [];
  const header = sections.find((s) => s.itemKind === "containerDetailHeaderLockup")?.items?.[0];
  const name = header?.title ?? "Apple Music playlist";
  let items = sections.filter((s) => s.itemKind === "trackLockup").flatMap((s) => s.items ?? []);
  if (songId) items = items.filter((i) => i.contentDescriptor?.identifiers?.storeAdamID === songId);

  const tracks = items
    .filter((i) => i.title)
    .map((i): SourceTrack => ({
      title: i.title!,
      artists: i.artistName ? splitArtists(i.artistName) : (i.subtitleLinks ?? []).map((l) => l.title ?? "").filter(Boolean),
      album: kind === "playlist" ? i.tertiaryLinks?.[0]?.title : name,
      durationMs: i.duration,
      externalId: i.contentDescriptor?.identifiers?.storeAdamID,
    }));

  // the footer says e.g. "250 songs, 14 hours"
  const footer = sections.find((s) => s.itemKind === "containerDetailTracklistFooterLockup")?.items?.[0]?.description ?? "";
  const total = Number(footer.match(/^([\d,.]+)\s/)?.[1]?.replace(/[,.]/g, ""));
  const note =
    !songId && total > tracks.length
      ? `Apple Music's page showed ${tracks.length} of ${total} songs. For the whole playlist, import your Apple data export.`
      : undefined;
  return { name: songId ? (tracks[0]?.title ?? name) : name, tracks, note };
}

export async function readApple(link: Extract<ParsedLink, { service: "apple" }>): Promise<LinkContents> {
  return appleFromPage(await fetchPage(link.url), link.kind, link.songId);
}
