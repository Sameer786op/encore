import { Disc3, FolderOpen, Globe, Heart, HeartOff, Link, ListEnd, ListPlus, ListStart, MicVocal, Plus, Radio, Search } from "lucide-react";
import { isLive, type Track } from "@shared/types";
import { useLibrary } from "@/library/store";
import { navigate } from "@/nav/store";
import { isJamGuest, usePlayer } from "@/player/store";
import { asHeard, findSong, heartLabel, isHearted, toggleHeart, useStations } from "@/stations/store";
import { youtubeMusicLink } from "@/lib/format";
import type { MenuEntry } from "@/ui/menu";
import { momentEntries } from "@/moments/menu";
import { openModal } from "@/ui/modal";
import { toast } from "@/ui/toast";

export function addToPlaylistEntries(tracks: Track[]): MenuEntry[] {
  const { snapshot, addToPlaylist } = useLibrary.getState();
  return [
    { label: "New playlist…", icon: Plus, onSelect: () => openModal({ kind: "create-playlist", tracks }) },
    "divider",
    // synced playlists change only on the service they come from
    ...snapshot.playlists.filter((p) => !p.synced).map((p) => ({ label: p.name, onSelect: () => void addToPlaylist(p, tracks) })),
  ];
}

export function queueEntries(tracks: Track[], label: string): MenuEntry[] {
  const player = usePlayer.getState();
  return [
    {
      label: "Play next",
      icon: ListStart,
      onSelect: () => {
        player.playNext(tracks);
        if (!isJamGuest()) toast(tracks.length === 1 ? `"${label}" will play next` : `${label} will play next`);
      },
    },
    {
      label: "Add to queue",
      icon: ListEnd,
      onSelect: () => {
        player.addToQueue(tracks);
        if (!isJamGuest()) toast(tracks.length === 1 ? `Added "${label}" to the queue` : `Added ${label} to the queue`);
      },
    },
  ];
}

/** a radio station's menu: it isn't a song, so there's nothing to queue or put in a playlist, but the song it's playing can be found */
function stationMenu(track: Track): MenuEntry[] {
  const kept = isHearted(track);
  const shown = asHeard(track, useStations.getState().now);
  const { link } = track;
  return [
    ...(shown !== track ? [{ label: "Find this song", icon: Search, onSelect: () => findSong(shown.title) }] : []),
    { label: heartLabel(track, kept), icon: kept ? HeartOff : Heart, onSelect: () => toggleHeart(track) },
    ...(link ? [{ label: "Open its website", icon: Globe, onSelect: () => void window.open(link.replace(/^http:/, "https:")) }] : []),
  ];
}

/** a song's page on the web, where it has one */
const linkOf = (track: Track): string | undefined => (track.source === "youtube" ? youtubeMusicLink(track) : track.link);

/** the menu for a single song, wherever it appears */
export function trackMenu(track: Track, extras: MenuEntry[] = []): MenuEntry[] {
  if (isLive(track)) return stationMenu(track);
  const link = linkOf(track);
  const library = useLibrary.getState();
  const liked = library.likedIds.has(track.id);
  const artist = track.artists.find((a) => a.id);
  return [
    ...queueEntries([track], track.title),
    { label: "Start radio", icon: Radio, onSelect: () => void usePlayer.getState().startRadio(track) },
    "divider",
    {
      label: liked ? "Remove from Liked Songs" : "Add to Liked Songs",
      icon: liked ? HeartOff : Heart,
      onSelect: () => void library.setLiked(track, !liked),
    },
    { label: "Add to playlist", icon: ListPlus, submenu: addToPlaylistEntries([track]) },
    ...momentEntries(track, library.momentsById.get(track.id)),
    ...extras,
    "divider",
    ...(track.album?.id ? [{ label: "Go to album", icon: Disc3, onSelect: () => navigate({ name: "album", id: track.album!.id! }) }] : []),
    ...(artist?.id ? [{ label: "Go to artist", icon: MicVocal, onSelect: () => navigate({ name: "artist", id: artist.id! }) }] : []),
    ...(track.source === "local" ? [{ label: "Show in folder", icon: FolderOpen, onSelect: () => void window.encore.local.showInFolder(track.id) }] : []),
    ...(link
      ? [
          {
            label: "Copy link",
            icon: Link,
            onSelect: () =>
              void navigator.clipboard.writeText(link).then(
                () => toast("Link copied"),
                () => toast("Couldn't copy the link", { kind: "error" }),
              ),
          },
        ]
      : []),
  ];
}
