import { useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { BellOff, BellRing, BookmarkPlus, Check, ChevronLeft, ChevronRight, Heart, ListMusic, LoaderCircle, Play, Plus, RadioTower, Shuffle } from "lucide-react";
import type { Mood } from "@shared/moods";
import type { AlbumSummary, ArtistSummary, DailyMix, HomeSection, Playlist, RemotePlaylist, Station, Track } from "@shared/types";
import { ACCOUNT_NAMES } from "@shared/types";
import { keepMix } from "@/feed/keep";
import { useLibrary } from "@/library/store";
import { navigate } from "@/nav/store";
import { usePlayer } from "@/player/store";
import { currentItem, type PlayContext } from "@/player/queue";
import { noteStations, stationsContext } from "@/stations/store";
import { cn } from "@/lib/cn";
import { artistNames, plural } from "@/lib/format";
import { openMenu, type MenuEntry } from "@/ui/menu";
import { toast } from "@/ui/toast";
import { Artwork, Mosaic } from "./Artwork";
import { GlowCover } from "./GlowCover";
import { LitCover, MixCover, MoodCover } from "./MixCover";
import { useMoodMix } from "./MoodPicker";
import { PlayingBars } from "./PlayingBars";
import { LikeButton, SectionTitle } from "./common";
import { ServiceIcon } from "./ServiceIcon";
import { warmUp } from "./TrackList";
import { queueEntries, trackMenu } from "./trackMenu";
import { playlistMenu } from "./playlistMenu";
import { albumCache, remotePlaylistCache } from "@/pages/albumCache";

function HoverPlay({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <motion.button
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      initial={false}
      whileTap={{ scale: 0.88 }}
      transition={{ type: "spring", stiffness: 520, damping: 30 }}
      // invisible, not just transparent, until the card is hovered: a page of cards has a hundred and more of these
      className="molten invisible absolute bottom-2.5 right-2.5 grid size-10 scale-75 place-items-center rounded-full opacity-0 transition-[opacity,scale,filter,visibility] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] hover:brightness-105 group-hover:visible group-hover:scale-100 group-hover:opacity-100 group-focus-visible:visible group-focus-visible:scale-100 group-focus-visible:opacity-100"
    >
      <Play className="ml-px size-4" fill="currentColor" strokeWidth={0} />
    </motion.button>
  );
}

/** cover art on a card */
const COVER =
  "aspect-square w-full shadow-[0_0_0_1px_var(--ring)]";
const ART = cn(COVER, "rounded-[18px]");
/** the cover and its play button rise together on hover */
const LIFT = "relative transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-safe:group-hover:-translate-y-1 motion-safe:group-focus-visible:-translate-y-1";
// lines tall enough for the marks over Hindi letters, which cutting a line short would cut off too
const TITLE = "mt-2 truncate font-display text-[14px] font-semibold leading-[1.45] tracking-[-0.02em]";
const LINE = "truncate text-[13px] leading-[1.45] text-ink-2";

function CardShell({ children, onClick, onContextMenu, onPointerEnter, className }: { children: ReactNode; onClick: () => void; onContextMenu?: (e: React.MouseEvent) => void; onPointerEnter?: () => void; className?: string }) {
  return (
    <motion.div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      onContextMenu={onContextMenu}
      onPointerEnter={onPointerEnter}
      whileTap={{ scale: 0.97 }}
      transition={{ type: "spring", stiffness: 500, damping: 34 }}
      className={cn("group w-full rounded-[22px] p-2 pb-1.5 outline-none focus-visible:bg-[var(--row-hover)]", className)}
    >
      {children}
    </motion.div>
  );
}

export function TrackCard({ track, list, index, context }: { track: Track; list: Track[]; index: number; context: PlayContext }) {
  const play = () => usePlayer.getState().playTracks(list, index, context);
  return (
    <CardShell onClick={play} onContextMenu={(e) => openMenu(e, trackMenu(track))} onPointerEnter={() => warmUp(track)}>
      <div className={LIFT}>
        <Artwork src={track.artwork} className={ART} />
        <HoverPlay onClick={play} label={`Play ${track.title}`} />
      </div>
      <div className={TITLE}>{track.title}</div>
      <div className={LINE}>{artistNames(track.artists)}</div>
    </CardShell>
  );
}

/** a radio station, with what it broadcasts at on its cover; Next goes on to the one after it in `list` */
export function StationCard({ station, list, index, label }: { station: Station; list: Station[]; index: number; label: string }) {
  const { track, kbps, country } = station;
  const on = usePlayer((s) => currentItem(s.queue)?.track.id === track.id);
  const status = usePlayer((s) => (currentItem(s.queue)?.track.id === track.id ? s.status : "idle"));
  const play = () => {
    noteStations(list);
    // the second press of a double-click mustn't stop what the first one started
    if (status === "loading") return;
    if (on) return usePlayer.getState().togglePlay();
    usePlayer.getState().playTracks(list.map((s) => s.track), index, stationsContext(label));
  };
  const sounding = status === "playing" || status === "loading";
  return (
    <CardShell onClick={play} onContextMenu={(e) => openMenu(e, trackMenu(track))} onPointerEnter={() => (noteStations([station]), warmUp(track))}>
      <div className={LIFT}>
        <Artwork src={track.artwork} className={ART} fallback={<RadioTower className="size-1/3" strokeWidth={1.5} />} />
        <LikeButton track={track} className="absolute right-2.5 top-2.5 size-8 bg-black/70 text-snow opacity-0 transition-opacity hover:text-snow focus-visible:opacity-100 group-hover:opacity-100 aria-pressed:text-accent aria-pressed:opacity-100" />
        {kbps > 0 && <span className="absolute bottom-2.5 left-2.5 rounded-full bg-black/75 px-2.5 py-[5px] text-[11.5px] font-bold leading-none tabular-nums text-snow">{kbps} kbps</span>}
        {on && sounding ? (
          <span className="molten absolute bottom-2.5 right-2.5 grid size-10 place-items-center rounded-full">
            {status === "loading" ? <LoaderCircle className="size-4 animate-spin" /> : <PlayingBars className="text-on-lava [&>*]:![background:currentColor]" />}
          </span>
        ) : (
          <HoverPlay onClick={play} label={`Play ${track.title}`} />
        )}
      </div>
      <div className={TITLE}>{track.title}</div>
      <div className={LINE}>{country ?? "Live radio"}</div>
    </CardShell>
  );
}

export async function playAlbum(album: AlbumSummary, shuffle = false): Promise<void> {
  try {
    const details = await albumCache.get(album.id);
    const player = usePlayer.getState();
    if (shuffle && !player.queue.shuffle) player.toggleShuffle();
    const start = shuffle ? Math.floor(Math.random() * details.tracks.length) : 0;
    player.playTracks(details.tracks, start, { kind: "album", label: details.title, id: details.id });
  } catch {
    toast(`Couldn't load "${album.title}"`, { kind: "error" });
  }
}

export function albumMenu(album: AlbumSummary): MenuEntry[] {
  const saved = useLibrary.getState().savedAlbumIds.has(album.id);
  return [
    { label: "Play", icon: Play, onSelect: () => void playAlbum(album) },
    { label: "Shuffle play", icon: Shuffle, onSelect: () => void playAlbum(album, true) },
    "divider",
    saved
      ? { label: "Remove from Your Library", icon: Check, onSelect: () => void useLibrary.getState().setAlbumSaved(album, false) }
      : { label: "Save to Your Library", icon: Plus, onSelect: () => void useLibrary.getState().setAlbumSaved(album, true) },
  ];
}

export function artistMenu(artist: ArtistSummary): MenuEntry[] {
  const following = useLibrary.getState().followedIds.has(artist.id);
  return [
    following
      ? { label: "Unfollow", icon: BellOff, onSelect: () => void useLibrary.getState().setFollowing(artist, false) }
      : { label: "Follow", icon: BellRing, onSelect: () => void useLibrary.getState().setFollowing(artist, true) },
  ];
}

export function AlbumCard({ album, subtitle, badge }: { album: AlbumSummary; subtitle?: string; badge?: string }) {
  const line = subtitle ?? [album.kind ?? (album.year ? undefined : "Album"), album.year, artistNames(album.artists)].filter(Boolean).join(" • ");
  return (
    <CardShell onClick={() => navigate({ name: "album", id: album.id })} onContextMenu={(e) => openMenu(e, albumMenu(album))}>
      <div className={LIFT}>
        <Artwork src={album.artwork} className={ART} />
        {badge && <span className="molten absolute left-2.5 top-2.5 rounded-full px-2.5 py-1 text-[11.5px] font-bold leading-none">{badge}</span>}
        <HoverPlay onClick={() => void playAlbum(album)} label={`Play ${album.title}`} />
      </div>
      <div className={TITLE}>{album.title}</div>
      <div className={LINE}>{line}</div>
    </CardShell>
  );
}

export async function playRemotePlaylist(playlist: RemotePlaylist): Promise<void> {
  try {
    const details = await remotePlaylistCache.get(playlist.id);
    usePlayer.getState().playTracks(details.tracks, 0, { kind: "home", label: details.title, id: `ytplaylist:${details.id}` });
  } catch {
    toast(`Couldn't load "${playlist.title}"`, { kind: "error" });
  }
}

/** a YouTube Music playlist, such as a chart */
export function RemotePlaylistCard({ playlist }: { playlist: RemotePlaylist }) {
  return (
    <CardShell onClick={() => navigate({ name: "ytplaylist", id: playlist.id })}>
      <div className={LIFT}>
        <Artwork src={playlist.artwork} className={ART} />
        <HoverPlay onClick={() => void playRemotePlaylist(playlist)} label={`Play ${playlist.title}`} />
      </div>
      <div className={TITLE}>{playlist.title}</div>
      <div className={LINE}>{playlist.subtitle ?? "Playlist"}</div>
    </CardShell>
  );
}

export function MixCard({ mix }: { mix: DailyMix }) {
  const play = () => usePlayer.getState().playTracks(mix.tracks, 0, { kind: "mix", label: mix.title, id: mix.id });
  const menu = (): MenuEntry[] => [{ label: "Save as a playlist", icon: BookmarkPlus, onSelect: () => keepMix(mix) }, ...queueEntries(mix.tracks, mix.title)];
  return (
    <CardShell onClick={() => navigate({ name: "mix", id: mix.id })} onContextMenu={(e) => openMenu(e, menu())}>
      <div className={LIFT}>
        <MixCover mix={mix} className={ART} />
        <HoverPlay onClick={play} label={`Play ${mix.title}`} />
      </div>
      <div className={TITLE}>{mix.title}</div>
      <div className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-ink-2">{mix.description}</div>
    </CardShell>
  );
}

/** your own songs of one mood */
export function MoodSongsCard({ mood, tracks, art }: { mood: Mood; tracks: Track[]; art?: string }) {
  const play = () => usePlayer.getState().playTracks(tracks, 0, { kind: "mix", label: `Your ${mood.name} songs`, id: `yours-${mood.id}` });
  return (
    <CardShell onClick={() => navigate({ name: "mood-songs", id: mood.id })}>
      <div className={LIFT}>
        <LitCover name={mood.name} colors={mood.colors} art={art} className={ART} />
        <HoverPlay onClick={play} label={`Play your ${mood.name} songs`} />
      </div>
      <div className={TITLE}>{mood.name}</div>
      <div className={LINE}>{plural(tracks.length, "song")}</div>
    </CardShell>
  );
}

/** a playlist made for you, offered among your own: one press keeps it */
export function SuggestedCard({ mix }: { mix: DailyMix }) {
  return (
    <div>
      <MixCard mix={mix} />
      <button onClick={() => keepMix(mix)} aria-label={`Keep ${mix.title}`} className="glass-control pressable ml-1 mt-1.5 inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold hover:brightness-125">
        <Plus className="size-3.5" strokeWidth={2.5} /> Keep
      </button>
    </div>
  );
}

/** a mood that isn't a mix yet: making one plays it */
export function MoodCard({ mood, line = "A mix from your songs" }: { mood: Mood; line?: string }) {
  const { start, building } = useMoodMix();
  const making = building?.id === mood.id;
  return (
    <CardShell onClick={() => void start(mood)}>
      <div className={LIFT}>
        <MoodCover mood={mood} className={ART} />
        {making && (
          <span className="absolute inset-0 grid place-items-center rounded-[18px] bg-black/55 text-snow">
            <LoaderCircle className="size-7 animate-spin" />
          </span>
        )}
      </div>
      <div className={TITLE}>{mood.name}</div>
      <div className={LINE}>{making ? "Making your mix…" : line}</div>
    </CardShell>
  );
}

export function ArtistCard({ artist, subtitle = "Artist" }: { artist: ArtistSummary; subtitle?: string }) {
  return (
    <CardShell onClick={() => navigate({ name: "artist", id: artist.id })} onContextMenu={(e) => openMenu(e, artistMenu(artist))}>
      <div className={cn(LIFT, "isolate")}>
        <Artwork src={artist.artwork} className={cn(COVER, "rounded-full")} />
      </div>
      <div className={cn(TITLE, "text-center")}>{artist.name}</div>
      <div className={cn(LINE, "text-center")}>{subtitle}</div>
    </CardShell>
  );
}

export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  const tracks = playlist.items.map((i) => i.track);
  const play = () => {
    if (tracks.length === 0) return toast("This playlist is empty");
    usePlayer.getState().playTracks(tracks, 0, { kind: "playlist", label: playlist.name, id: playlist.id });
  };
  return (
    <CardShell onClick={() => navigate({ name: "playlist", id: playlist.id })} onContextMenu={(e) => openMenu(e, playlistMenu(playlist))}>
      <div className={LIFT}>
        <Mosaic sources={tracks.map((t) => t.artwork)} className={ART} fallback={<ListMusic className="size-1/3" strokeWidth={1.5} />} />
        {tracks.length > 0 && <HoverPlay onClick={play} label={`Play ${playlist.name}`} />}
      </div>
      <div className={TITLE}>{playlist.name}</div>
      <div className={cn(LINE, "flex items-center gap-1.5")}>
        {playlist.synced && <ServiceIcon service={playlist.synced.service} plain className="size-3 shrink-0" />}
        <span className="truncate">{playlist.synced ? ACCOUNT_NAMES[playlist.synced.service] : "Playlist"} • {plural(tracks.length, "song")}</span>
      </div>
    </CardShell>
  );
}

export function LikedSongsCard({ count, tracks }: { count: number; tracks: Track[] }) {
  const play = () => usePlayer.getState().playTracks(tracks, 0, { kind: "liked", label: "Liked Songs", id: "liked" });
  return (
    <CardShell onClick={() => navigate({ name: "liked" })}>
      <div className={LIFT}>
        <GlowCover tone="liked" icon={<Heart className="size-1/3" fill="currentColor" strokeWidth={0} />} className={ART} />
        {count > 0 && <HoverPlay onClick={play} label="Play Liked Songs" />}
      </div>
      <div className={TITLE}>Liked Songs</div>
      <div className={LINE}>{plural(count, "song")}</div>
    </CardShell>
  );
}

/** a horizontal row of cards with arrow buttons */
export function CardRow({ children }: { children: ReactNode[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const update = () => {
    const el = ref.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 });
  };
  const scroll = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: "smooth" });
  return (
    // whole cards, as many as the page has room for
    <div className="group/row @container relative -mx-2">
      <div ref={ref} onScroll={update} onMouseEnter={update} className="scrollbar-none flex snap-x snap-mandatory overflow-x-auto [--cards:4] @min-[860px]:[--cards:5] @min-[1040px]:[--cards:6] @min-[1220px]:[--cards:7] @min-[1480px]:[--cards:8] @min-[1720px]:[--cards:9] @min-[2000px]:[--cards:11]">
        {children.map((child, i) => (
          <div key={i} className="w-[calc(100%/var(--cards))] shrink-0 snap-start">
            {child}
          </div>
        ))}
      </div>
      {!edges.start && (
        <button
          onClick={() => scroll(-1)}
          aria-label="Scroll left"
          className="absolute left-1 top-[38%] glass-control grid size-9 -translate-y-1/2 place-items-center rounded-full text-ink opacity-0 transition-opacity duration-300 group-hover/row:opacity-100"
        >
          <ChevronLeft className="size-5" />
        </button>
      )}
      {!edges.end && children.length > 4 && (
        <button
          onClick={() => scroll(1)}
          aria-label="Scroll right"
          className="absolute right-1 top-[38%] glass-control grid size-9 -translate-y-1/2 place-items-center rounded-full text-ink opacity-0 transition-opacity duration-300 group-hover/row:opacity-100"
        >
          <ChevronRight className="size-5" />
        </button>
      )}
    </div>
  );
}

/** a row from YouTube Music's own home page: its songs, albums and playlists together */
export function WorldRow({ section }: { section: HomeSection }) {
  return (
    <section aria-label={section.title} className="mt-8 first:mt-0">
      <SectionTitle>{section.title}</SectionTitle>
      <CardRow>
        {[
          ...section.tracks.map((track, i) => <TrackCard key={track.id} track={track} list={section.tracks} index={i} context={{ kind: "home", label: section.title, id: `home:${section.title}` }} />),
          ...section.albums.map((album) => <AlbumCard key={album.id} album={album} />),
          ...section.playlists.map((playlist) => <RemotePlaylistCard key={playlist.id} playlist={playlist} />),
        ]}
      </CardRow>
    </section>
  );
}

export function CardGrid({ children }: { children: ReactNode }) {
  return <div className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(184px,1fr))]">{children}</div>;
}

export function CardSkeletonRow() {
  return (
    <div className="flex gap-3 overflow-hidden">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="w-[164px] shrink-0">
          <div className="skeleton aspect-square rounded-[18px]" />
          <div className="skeleton mt-3 h-3.5 w-3/4 rounded" />
          <div className="skeleton mt-2 h-3 w-1/2 rounded" />
        </div>
      ))}
    </div>
  );
}
