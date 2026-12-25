import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import type { Track } from "@shared/types";
import { useFeed } from "@/feed/store";
import { useLibrary } from "@/library/store";
import { artistPlays, lastSevenDays, monthMinutes, onRepeat, startOfDay } from "@/lib/listeningStats";
import { plural } from "@/lib/format";
import { navigate } from "@/nav/store";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { Portrait } from "./ArtistPortrait";
import { MixHeadline } from "./MixHeadline";
import { MoodTile } from "./MoodTile";
import { SoundMeters } from "./SoundMeters";
import { SongTile } from "./SongTile";
import { MinutesStat, OnRepeatMeter, WeekColumns } from "./StatTiles";
import { useHomeStats } from "./hooks";
import { packWall, wallColumns, wallOrder, type WallTile } from "./packing";

// The top of Home: a wall of covers and tiles about you, packed edge to edge. What's playing has the big tile.
// Your last songs fill the gaps, a click away from starting. A tile with nothing real to show stays out and a
// cover takes its place.

type Kind = "song" | "mix" | "artist" | "minutes" | "mood" | "week" | "repeat" | "sound";

const GAP = 8;
/** at least this many covers beside the big one, when you've played that many songs */
const COVERS = 7;
const MOVE = { type: "spring", stiffness: 260, damping: 30, mass: 0.9 } as const;
const HISTORY = { kind: "history", label: "Recently played", id: "history" } as const;

/** the songs played last, one each */
function useRecent(limit: number): Track[] {
  const history = useLibrary((s) => s.snapshot.history);
  return useMemo(() => {
    const tracks = new Map<string, Track>();
    for (const entry of history) {
      if (!tracks.has(entry.track.id)) tracks.set(entry.track.id, entry.track);
      if (tracks.size === limit) break;
    }
    return [...tracks.values()];
  }, [history, limit]);
}

/** the wall's songs, the big one first. They keep their places while Home is open: only a song that starts moves */
function useWallSongs(recent: Track[], current: Track | null): Track[] {
  const order = useRef<Track[]>([]);
  return useMemo(() => {
    const known = new Set(order.current.map((t) => t.id));
    const list = order.current.length ? [...order.current, ...recent.filter((t) => !known.has(t.id))] : recent;
    order.current = wallOrder(list, current, 40);
    return order.current;
  }, [recent, current]);
}

export function Wall() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const current = useCurrentTrack();
  const feed = useFeed((s) => s.feed);
  const stats = useHomeStats();
  const recent = useRecent(32);
  const songs = useWallSongs(recent, current);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const artist = feed?.topArtists[0];
  const mix = feed?.mixes[0];
  const numbers = useMemo(() => {
    if (!stats) return null;
    const { plays, tracks, now } = stats;
    return { month: monthMinutes(plays, now), week: lastSevenDays(plays, now), repeat: onRepeat(plays, tracks, now), artistWeek: artist ? artistPlays(plays, tracks, artist, startOfDay(now, 6)).plays : 0 };
  }, [stats, artist]);

  const columns = wallColumns(width);
  const tiles: (WallTile<Kind> | null)[] = [];
  const add = (key: Kind, w: number, h: number, when: unknown) => when && tiles.push({ key, w, h });
  add("song", 2, 2, songs.length > 0);
  add("mix", 2, 1, mix);
  tiles.push(null);
  add("artist", 1, 2, artist);
  tiles.push(null);
  add("minutes", 1, 1, numbers && (numbers.month.minutes > 0 || numbers.month.previous > 0));
  tiles.push(null);
  add("mood", 2, 1, true);
  tiles.push(null);
  add("week", 2, 1, numbers && numbers.week.totalMs > 0);
  tiles.push(null);
  add("sound", 1, 1, current);
  add("repeat", 2, 1, numbers?.repeat);
  const wall = packWall(tiles, columns, COVERS, Math.max(0, songs.length - 1));

  const inside = (kind: Kind, index: number): ReactNode => {
    switch (kind) {
      case "mix":
        return mix && <MixHeadline mix={mix} index={index} />;
      case "artist":
        return (
          artist && (
            <Portrait
              name={artist.name}
              artwork={artist.artwork}
              what="Your top artist"
              line={numbers?.artistWeek ? `${plural(numbers.artistWeek, "play")} this week` : undefined}
              label={`Top artist: ${artist.name}`}
              onOpen={() => navigate({ name: "artist", id: artist.id })}
              className="h-full"
              index={index}
            />
          )
        );
      case "minutes":
        return numbers && <MinutesStat month={numbers.month} index={index} />;
      case "mood":
        return <MoodTile index={index} />;
      case "week":
        return numbers && <WeekColumns week={numbers.week} index={index} />;
      case "sound":
        return <SoundMeters index={index} />;
      case "repeat":
        return numbers?.repeat && <OnRepeatMeter repeat={numbers.repeat} index={index} />;
      case "song":
        return null;
    }
  };

  const big = wall.placed.find((p) => p.key === "song");
  const place = (x: number, y: number, w = 1, h = 1) => ({ gridColumn: `${x + 1} / span ${w}`, gridRow: `${y + 1} / span ${h}` });
  const cell = (width - GAP * (columns - 1)) / columns;
  // each song keeps its key as it changes places, so it grows or shrinks its way there; the big one goes over the rest
  const shown = songs.slice(0, 1 + wall.gaps.length);
  const playFrom = (index: number) => usePlayer.getState().playTracks(shown, index, HISTORY);

  return (
    <div ref={box} className="mt-5">
      {width > 0 && (
        <div className="grid" style={{ gap: GAP, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: cell }}>
          {shown.map((track, i) => {
            const at = i === 0 ? big && place(big.x, big.y, 2, 2) : place(wall.gaps[i - 1].x, wall.gaps[i - 1].y);
            if (!at) return null;
            return (
              <motion.div key={track.id} layout layoutDependency={`${i}/${columns}`} transition={MOVE} initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} className="min-h-0 min-w-0" style={{ ...at, zIndex: i === 0 ? 1 : 0, borderRadius: 22 }}>
                <SongTile track={track} big={i === 0} live={current?.id === track.id} onPlay={() => playFrom(i)} />
              </motion.div>
            );
          })}
          {wall.placed.map((p, i) =>
            p.key === "song" ? null : (
              <div key={p.key} className="min-h-0 min-w-0" style={place(p.x, p.y, p.w, p.h)}>
                {inside(p.key, i)}
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
