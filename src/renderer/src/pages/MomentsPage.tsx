import { useMemo } from "react";
import { motion } from "motion/react";
import { Ellipsis, Play, Sparkles, X } from "lucide-react";
import type { SongMoment } from "@shared/types";
import { Artwork } from "@/components/Artwork";
import { CollectionHeader } from "@/components/CollectionHeader";
import { ArtistLinks, BigPlayButton, EmptyState, ShuffleButton } from "@/components/common";
import { GlowCover } from "@/components/GlowCover";
import { PlayingBars } from "@/components/PlayingBars";
import { trackMenu } from "@/components/trackMenu";
import { useLibrary } from "@/library/store";
import { currentItem } from "@/player/queue";
import { MOMENTS_CONTEXT, usePlayer } from "@/player/store";
import { cn } from "@/lib/cn";
import { formatTime, plural } from "@/lib/format";
import { openMenu } from "@/ui/menu";

// Song Moments: the best part of each song you marked, and the Moments mix that plays them one after
// another, each flowing into the next.

/** where in its song a moment sits: the song as a thin line, the moment lit on it, and the playhead while it plays */
function WhereInSong({ moment, playing }: { moment: SongMoment; playing: boolean }) {
  const duration = moment.track.durationMs > 0 ? moment.track.durationMs / 1000 : moment.end;
  const left = (moment.start / duration) * 100;
  const width = Math.max(1.5, ((moment.end - moment.start) / duration) * 100);
  return (
    <div className="relative h-[18px] w-full" aria-hidden>
      <span className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/[0.12] moss:bg-black/[0.08]" />
      <span
        className="absolute top-1/2 h-[9px] -translate-y-1/2 rounded-full bg-[linear-gradient(90deg,var(--ramp-1),var(--ramp-2),var(--ramp-3))] shadow-[0_0_14px_-2px_rgb(var(--accent-rgb)/0.55)]"
        style={{ left: `${left}%`, width: `${width}%` }}
      />
      {playing && <Playhead duration={duration} />}
    </div>
  );
}

/** follows the song as it plays; only the row that's playing has one, so only it updates */
function Playhead({ duration }: { duration: number }) {
  const position = usePlayer((s) => s.position);
  return (
    <span
      className="absolute top-1/2 size-[11px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink shadow-[0_0_0_2px_rgb(var(--backdrop-tint)/0.6),0_2px_6px_rgb(0_0_0/0.35)] transition-[left] duration-200 ease-linear"
      style={{ left: `${Math.min(100, (position / duration) * 100)}%` }}
    />
  );
}

function MomentRow({ moment, index, current, paused, onPlay }: { moment: SongMoment; index: number; current: boolean; paused: boolean; onPlay: () => void }) {
  const { track } = moment;
  const length = Math.round(moment.end - moment.start);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ type: "spring", stiffness: 380, damping: 34, delay: Math.min(index, 12) * 0.025 }}
      role="row"
      tabIndex={0}
      onDoubleClick={onPlay}
      onKeyDown={(e) => e.key === "Enter" && onPlay()}
      onContextMenu={(e) => openMenu(e, trackMenu(track))}
      className={cn(
        "group grid grid-cols-[28px_minmax(0,1.3fr)_minmax(120px,1fr)_auto_auto] items-center gap-4 rounded-[14px] px-3 py-[5px] outline-none transition-colors duration-200 hover:bg-[var(--row-hover)] focus-visible:bg-[var(--row-hover)]",
        current && "bg-[linear-gradient(90deg,rgb(var(--accent-rgb)/0.16),rgb(var(--accent-rgb)/0.03)_55%,transparent)] shadow-[inset_0_0_0_1px_rgb(var(--accent-rgb)/0.16)]",
      )}
    >
      <div className="relative grid h-10 place-items-center font-display text-[12.5px] tabular-nums text-ink-3">
        <span className="group-hover:hidden">{current ? <PlayingBars paused={paused} /> : index + 1}</span>
        <button onClick={onPlay} aria-label={`Play the Moments mix from "${track.title}"`} className="pressable hidden text-ink group-hover:block">
          <Play className="size-[15px]" fill="currentColor" strokeWidth={0} />
        </button>
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <Artwork src={track.artwork} className="size-10 rounded-[10px] shadow-[0_0_0_1px_var(--ring),0_4px_10px_-4px_rgb(0_0_0/calc(0.5*var(--shadow-k)))]" />
        <div className="min-w-0">
          <div className={cn("truncate text-[13.5px] font-semibold leading-snug", current ? "text-accent-ink" : "text-ink")}>{track.title}</div>
          <ArtistLinks artists={track.artists} className="block text-[12.5px] leading-snug text-ink-2" />
        </div>
      </div>
      <WhereInSong moment={moment} playing={current} />
      <div className="w-[118px] text-right font-display leading-tight tabular-nums">
        <div className="text-[12.5px] text-ink-2">
          {formatTime(moment.start)} to {formatTime(moment.end)}
        </div>
        <div className="text-[11px] font-semibold text-ink-3">{length} seconds</div>
      </div>
      <div className="flex items-center gap-0.5">
        <button
          onClick={() => void useLibrary.getState().removeMoment(track)}
          aria-label={`Remove the moment in "${track.title}"`}
          title="Remove the moment"
          className="pressable rounded-full p-1.5 text-ink-2 opacity-0 hover:bg-white/10 hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
        >
          <X className="size-4" />
        </button>
        <button
          onClick={(e) => openMenu(e, trackMenu(track))}
          aria-label={`More options for "${track.title}"`}
          className="pressable rounded-full p-1.5 text-ink-2 opacity-0 hover:bg-white/10 hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
        >
          <Ellipsis className="size-4" />
        </button>
      </div>
    </motion.div>
  );
}

export function MomentsPage() {
  const moments = useLibrary((s) => s.snapshot.moments);
  const isThis = usePlayer((s) => s.queue.context?.id === MOMENTS_CONTEXT.id);
  const status = usePlayer((s) => s.status);
  const currentId = usePlayer((s) => currentItem(s.queue)?.track.id ?? null);
  const playing = isThis && (status === "playing" || status === "loading");
  const seconds = useMemo(() => moments.reduce((sum, m) => sum + (m.end - m.start), 0), [moments]);

  const playFrom = (index: number) => {
    const player = usePlayer.getState();
    if (isThis && currentId === moments[index]?.track.id) return player.togglePlay();
    if (player.queue.shuffle) player.toggleShuffle();
    player.playMoments(moments, index);
  };
  const play = () => (isThis ? usePlayer.getState().togglePlay() : playFrom(0));
  const shuffle = () => {
    const player = usePlayer.getState();
    if (!player.queue.shuffle) player.toggleShuffle();
    player.playMoments(moments, Math.floor(Math.random() * moments.length));
  };

  return (
    <div className="relative px-8 pb-16 pt-[72px]">
      <CollectionHeader
        art={<GlowCover tone="moments" icon={<Sparkles className="size-1/3" fill="currentColor" strokeWidth={1.2} />} className="size-full" />}
        kind="Mix"
        title="Moments"
        meta={
          <span>
            {moments.length === 0 ? "The best part of each song you mark" : `${plural(moments.length, "moment")}, ${Math.max(1, Math.round(seconds / 60))} min`}
          </span>
        }
        actions={
          moments.length > 0 && (
            <>
              <BigPlayButton playing={playing} loading={isThis && status === "loading"} onClick={play} label="Play the Moments mix" />
              <ShuffleButton onClick={shuffle} />
            </>
          )
        }
      />
      {moments.length === 0 ? (
        <div className="mt-8">
          <EmptyState
            icon={<Sparkles className="size-7" />}
            title="Keep the best part of a song"
            body="While a song plays, press the sparkle next to its name where the best part starts, and again where it ends. The Moments mix plays them all, one after another."
          />
        </div>
      ) : (
        <>
          <div className="mt-8 flex flex-col">
            {moments.map((moment, i) => (
              <MomentRow
                key={moment.track.id}
                moment={moment}
                index={i}
                current={currentId === moment.track.id}
                paused={!(status === "playing" || status === "loading")}
                onPlay={() => playFrom(i)}
              />
            ))}
          </div>
          <p className="mt-6 flex items-center gap-2 px-3 text-[12.5px] font-semibold text-ink-3">
            <Sparkles className="size-3.5" />
            Mark more with the sparkle next to the song that's playing: press it where the best part starts, and again where it ends.
          </p>
        </>
      )}
    </div>
  );
}
