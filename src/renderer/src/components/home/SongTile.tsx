import { motion } from "motion/react";
import { LoaderCircle, Pause, Play } from "lucide-react";
import type { Track } from "@shared/types";
import { Artwork, SharpCover } from "@/components/Artwork";
import { ArtistLinks } from "@/components/common";
import { PlayingBars } from "@/components/PlayingBars";
import { trackMenu } from "@/components/trackMenu";
import { usePlayer } from "@/player/store";
import { artAt } from "@/lib/art";
import { artistNames } from "@/lib/format";
import { openMenu } from "@/ui/menu";
import { useView } from "@/ui/view";
import { MetalButton } from "@/visuals/metal/Metal";

// A song on Home's wall. The big one is what's playing (or what played last); play another and the two change
// places, each growing or shrinking into the other's spot with its cover on it all the way.

export function SongTile({ track, big, live, onPlay }: { track: Track; big: boolean; live: boolean; onPlay: () => void }) {
  const small = track.artwork ? artAt(track.artwork, 400) : undefined;
  const sharp = track.artwork ? artAt(track.artwork, 800) : undefined;
  const label = big && live ? "Open the full-screen player" : `Play ${track.title} by ${artistNames(track.artists)}`;
  return (
    <div onContextMenu={(e) => openMenu(e, trackMenu(track))} className="group/song relative size-full overflow-hidden rounded-[22px] text-snow">
      <div className="absolute inset-0 transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover/song:scale-[1.04]">
        <Artwork src={small} className="size-full" />
        {big && sharp !== small && <SharpCover src={sharp} />}
      </div>
      <span aria-hidden className="absolute inset-0 rounded-[22px] shadow-[inset_0_0_0_1px_var(--ring)]" />
      {/* the small covers' names come up as you point at them */}
      {!big && (
        <span className="absolute inset-x-0 bottom-0 translate-y-2 bg-[linear-gradient(180deg,transparent,rgb(0_0_0/0.88)_55%)] px-3.5 pb-3 pt-12 opacity-0 transition-[opacity,translate] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover/song:translate-y-0 group-hover/song:opacity-100 group-focus-within/song:translate-y-0 group-focus-within/song:opacity-100">
          <b className="block truncate font-display text-[14px] font-semibold tracking-[-0.015em]">{track.title}</b>
          <small className="block truncate text-[12px] font-medium text-snow/75">{artistNames(track.artists)}</small>
        </span>
      )}
      <button onClick={() => (big && live ? useView.getState().openFullscreen() : onPlay())} aria-label={label} className="absolute inset-0 cursor-pointer rounded-[22px] -outline-offset-2" />
      {big && <BigWords track={track} live={live} onResume={onPlay} />}
    </div>
  );
}

function BigWords({ track, live, onResume }: { track: Track; live: boolean; onResume: () => void }) {
  const status = usePlayer((s) => s.status);
  const playing = live && status === "playing";
  const loading = live && status === "loading";
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.35, delay: 0.2 } }} className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_42%,rgb(0_0_0/0.86))]">
      <div className="absolute inset-x-5 bottom-5 flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-[12.5px] font-semibold text-snow/80">
            {live && <PlayingBars paused={!playing} className="h-3" />}
            {live ? (playing ? "Playing now" : loading ? "Loading" : "Paused") : "Pick up where you left off"}
          </span>
          <h2 title={track.title} className="mt-1.5 line-clamp-2 pb-[0.06em] font-display text-[clamp(22px,2.1vw,32px)] font-bold leading-[1.08] tracking-[-0.035em]">
            {track.title}
          </h2>
          <ArtistLinks artists={track.artists} className="pointer-events-auto mt-1 block text-[14px] font-medium text-snow/80" />
        </div>
        <MetalButton size={54} square={playing || loading} onClick={() => (live ? usePlayer.getState().togglePlay() : onResume())} aria-label={playing || loading ? `Pause ${track.title}` : `Play ${track.title}`} className="pointer-events-auto">
          {loading ? <LoaderCircle className="size-[22px] animate-spin" /> : playing ? <Pause className="size-[22px]" fill="currentColor" strokeWidth={0} /> : <Play className="ml-0.5 size-[22px]" fill="currentColor" strokeWidth={0} />}
        </MetalButton>
      </div>
    </motion.div>
  );
}
