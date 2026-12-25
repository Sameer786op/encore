import { useMemo } from "react";
import { MOODS, type Mood } from "@shared/moods";
import type { AlbumSummary, ArtistSummary, DailyMix, Playlist, Track } from "@shared/types";
import { albumMenu, artistMenu, playAlbum, playRemotePlaylist } from "@/components/Cards";
import { playlistMenu } from "@/components/playlistMenu";
import { trackMenu } from "@/components/trackMenu";
import { useHomeFeed } from "@/feed/homeSections";
import { useFeed } from "@/feed/store";
import { artistNames, plural } from "@/lib/format";
import { useLibrary } from "@/library/store";
import { navigate } from "@/nav/store";
import type { PlayContext, QueueState } from "@/player/queue";
import { usePlayer } from "@/player/store";
import type { MenuEntry } from "@/ui/menu";
import { useView } from "@/ui/view";
import { mixArt, moodArt, mosaicArt, signArt, songArt } from "./art";
import type { Thing } from "./world";

// What stands on the sea: each shelf is a row of songs, mixes, albums, playlists or artists.

export interface SeaItem extends Thing {
  sub: string;
  /** a song; the rest are things you can also open */
  track?: Track;
  mood?: Mood;
  play?: () => void;
  open?: () => void;
  menu?: () => MenuEntry[];
}

export interface Shelf {
  id: string;
  name: string;
  items: SeaItem[];
  /** the cover that's in front the first time */
  start: number;
}

/** songs beyond this on one shelf are left to its page */
const LONGEST = 200;
/** how much of the queue stands before and after the song that's playing */
const BEFORE = 20;
const AFTER = 60;

export const songKey = (track: Track) => `song:${track.id}`;

const lyrics = () => useView.getState().openFullscreen(true);

/** the same song twice on a shelf still gets two covers */
function apart(items: SeaItem[]): SeaItem[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const n = (seen.get(item.key) ?? 0) + 1;
    seen.set(item.key, n);
    return n === 1 ? item : { ...item, key: `${item.key}~${n}` };
  });
}

function songs(tracks: Track[], context: PlayContext): SeaItem[] {
  return apart(
    tracks.slice(0, LONGEST).map((track, i) => ({
      key: songKey(track),
      title: track.title,
      sub: artistNames(track.artists),
      art: songArt(track.artwork),
      track,
      play: () => usePlayer.getState().playTracks(tracks, i, context),
      open: lyrics,
      menu: () => trackMenu(track),
    })),
  );
}

/** the queue around the song that's playing, with that song in front */
export function queueShelf(queue: QueueState): { items: SeaItem[]; at: number } {
  const from = Math.max(0, queue.index - BEFORE);
  const part = queue.items.slice(from, queue.index + AFTER);
  const at = queue.index - from;
  // the song that's playing keeps the plain key; one that comes round again gets a key of its own
  const taken = new Set(part[at] ? [songKey(part[at].track)] : []);
  const items = part.map((item, i): SeaItem => {
    let key = songKey(item.track);
    if (i !== at && taken.has(key)) key = `${key}~${item.uid}`;
    taken.add(key);
    return {
      key,
      title: item.track.title,
      sub: artistNames(item.track.artists),
      art: songArt(item.track.artwork),
      track: item.track,
      play: () => usePlayer.getState().jumpTo(item.uid),
      open: lyrics,
      menu: () => trackMenu(item.track),
    };
  });
  return { items, at };
}

const album = (a: AlbumSummary, sub?: string): SeaItem => ({
  key: `album:${a.id}`,
  title: a.title,
  sub: sub ?? [a.kind ?? "Album", artistNames(a.artists)].filter(Boolean).join(" by "),
  art: { src: a.artwork },
  play: () => void playAlbum(a),
  open: () => navigate({ name: "album", id: a.id }),
  menu: () => albumMenu(a),
});

const artist = (a: ArtistSummary): SeaItem => ({ key: `artist:${a.id}`, title: a.name, sub: "Artist", art: { src: a.artwork }, round: true, open: () => navigate({ name: "artist", id: a.id }), menu: () => artistMenu(a) });

const mixItem = (mix: DailyMix): SeaItem => ({
  key: `mix:${mix.id}`,
  title: mix.title,
  sub: mix.description,
  art: mixArt(mix),
  play: () => usePlayer.getState().playTracks(mix.tracks, 0, { kind: "mix", label: mix.title, id: mix.id }),
  open: () => navigate({ name: "mix", id: mix.id }),
});

const playlist = (p: Playlist): SeaItem => {
  const tracks = p.items.map((i) => i.track);
  return {
    key: `playlist:${p.id}`,
    title: p.name,
    sub: plural(tracks.length, "song"),
    art: mosaicArt(p.id, tracks.map((t) => t.artwork)),
    play: tracks.length ? () => usePlayer.getState().playTracks(tracks, 0, { kind: "playlist", label: p.name, id: p.id }) : undefined,
    open: () => navigate({ name: "playlist", id: p.id }),
    menu: () => playlistMenu(p),
  };
};

/** every shelf with something on it, what's playing first */
export function useShelves(): { shelves: Shelf[]; isNew: boolean; refreshing: boolean; refresh: () => Promise<void> } {
  const snapshot = useLibrary((s) => s.snapshot);
  const loaded = useLibrary((s) => s.loaded);
  const feed = useFeed((s) => s.feed);
  const moodMixes = useFeed((s) => s.moodMixes);
  const queue = usePlayer((s) => s.queue);
  const { sections, refreshing, refresh } = useHomeFeed();

  const playing = useMemo(() => queueShelf(queue), [queue]);
  const recent = useMemo(() => {
    const tracks = new Map<string, Track>();
    for (const entry of snapshot.history) {
      if (!tracks.has(entry.track.id)) tracks.set(entry.track.id, entry.track);
      if (tracks.size === 60) break;
    }
    return songs([...tracks.values()], { kind: "history", label: "Recently played", id: "history" });
  }, [snapshot.history]);
  const liked = useMemo(() => songs(snapshot.liked.map((l) => l.track), { kind: "liked", label: "Liked Songs", id: "liked" }), [snapshot.liked]);
  const lists = useMemo((): SeaItem[] => {
    const heart: SeaItem = { key: "liked", title: "Liked Songs", sub: plural(snapshot.liked.length, "song"), art: signArt("heart"), play: () => usePlayer.getState().playTracks(useLibrary.getState().snapshot.liked.map((l) => l.track), 0, { kind: "liked", label: "Liked Songs", id: "liked" }), open: () => navigate({ name: "liked" }) };
    return [...(snapshot.liked.length ? [heart] : []), ...snapshot.playlists.map(playlist)];
  }, [snapshot.liked, snapshot.playlists]);
  const made = useMemo(() => {
    const mixes = [...moodMixes, ...(feed?.mixes ?? [])].map(mixItem);
    const moods = MOODS.filter((m) => !moodMixes.some((x) => x.mood === m.id)).map((mood): SeaItem => ({ key: `mood:${mood.id}`, title: mood.name, sub: "A mix from your songs, tuned by YouTube Music", art: moodArt(mood), mood }));
    // a mood mix is made from songs you know
    return mixes.length || snapshot.history.length ? [...mixes, ...moods] : [];
  }, [feed, moodMixes, snapshot.history.length]);
  const fromFeed = useMemo(() => {
    const context = (label: string, id: string): PlayContext => ({ kind: "home", label, id: `feed:${id}` });
    return {
      releases: (feed?.newReleases ?? []).map((r) => album(r.album, `${r.isNew ? "New " : ""}${(r.album.kind ?? "Album").toLowerCase()} by ${r.artist.name}`.replace(/^./, (c) => c.toUpperCase()))),
      repeat: songs(feed?.onRepeat ?? [], context("On repeat", "on-repeat")),
      artists: (feed?.topArtists ?? []).map(artist),
      again: songs(feed?.rediscover ?? [], context("Forgotten favourites", "rediscover")),
    };
  }, [feed]);
  const world = useMemo(
    () =>
      (sections ?? []).map((section, i): Shelf => ({
        id: `world:${i}:${section.title}`,
        name: section.title,
        start: 0,
        items: apart([
          ...songs(section.tracks, { kind: "home", label: section.title, id: `home:${section.title}` }),
          ...section.albums.map((a) => album(a)),
          ...section.playlists.map((p): SeaItem => ({ key: `yt:${p.id}`, title: p.title, sub: p.subtitle ?? "Playlist", art: { src: p.artwork }, play: () => void playRemotePlaylist(p), open: () => navigate({ name: "ytplaylist", id: p.id }) })),
        ]),
      })),
    [sections],
  );

  const shelves = useMemo(() => {
    const middle = (items: SeaItem[]) => Math.min(3, Math.floor(items.length / 2));
    const own: Shelf[] = [
      { id: "playing", name: "Playing", items: playing.items, start: playing.at },
      { id: "recent", name: "Recently played", items: recent, start: 0 },
      { id: "made", name: "Made for you", items: made, start: middle(made) },
      { id: "releases", name: "New releases for you", items: fromFeed.releases, start: middle(fromFeed.releases) },
      { id: "repeat", name: "On repeat", items: fromFeed.repeat, start: middle(fromFeed.repeat) },
      { id: "liked", name: "Liked Songs", items: liked, start: 0 },
      { id: "lists", name: "Your playlists", items: lists, start: middle(lists) },
      { id: "artists", name: "Your top artists", items: fromFeed.artists, start: middle(fromFeed.artists) },
      { id: "again", name: "Forgotten favourites", items: fromFeed.again, start: middle(fromFeed.again) },
    ];
    return [...own, ...world].filter((s) => s.items.length > 0);
  }, [playing, recent, made, fromFeed, liked, lists, world]);

  const isNew = loaded && snapshot.history.length === 0 && snapshot.liked.length === 0 && snapshot.playlists.length === 0 && !feed?.hasHistory;
  return { shelves, isNew, refreshing, refresh };
}
