import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AudioLines, Gauge, ListMusic, LoaderCircle, MicVocal, Pause, PictureInPicture2, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, UsersRound, Volume, Volume1, Volume2, VolumeX } from "lucide-react";
import { useJam } from "@/jam/store";
import { useView } from "@/ui/view";
import { navigate } from "@/nav/store";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { useSettings } from "@/settings/store";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/format";
import { openMenu } from "@/ui/menu";
import { useHints } from "@/ui/shortcuts";
import { Artwork } from "./Artwork";
import { ArtistLinks, LikeButton, SPRING } from "./common";
import { artAt } from "@/lib/art";
import { forGlow } from "@/visuals/palette";
import { usePalette } from "@/visuals/usePalette";
import { useLiquid } from "@/visuals/metal/LiquidLayer";
import { MetalButton } from "@/visuals/metal/Metal";
import { setMetalLook, type Colour } from "@/visuals/metal/painter";
import { MomentButton } from "./MomentButton";
import { Slider } from "./Slider";
import { SeekTube } from "./SeekTube";
import { JamPanel, useJamGuest } from "./JamPanel";
import { formatSpeed, isNormalSound, SoundPanel } from "./SoundPanel";
import { spaceLabel } from "./SpaceSound";
import { trackMenu } from "./trackMenu";

// The player: one pill of black glass afloat at the bottom of the window, on every page and over the lyrics. The
// cover, the song, the buttons, the line the song runs along, and what you do to the sound.

/** a borderless glyph button; a soft round highlight appears under it on hover, and a drop of light says it's on */
function Glyph({ children, className, active, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; children: ReactNode; ref?: React.Ref<HTMLButtonElement> }) {
  return (
    <motion.button
      whileTap={{ scale: 0.86 }}
      transition={SPRING}
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-full transition-colors duration-200 disabled:pointer-events-none disabled:opacity-30",
        active ? "bg-white/[0.16] text-ink shadow-[inset_0_0_0_1px_var(--ring)]" : "text-ink-2 hover:bg-white/[0.09] hover:text-ink",
        className,
      )}
      {...(props as object)}
    >
      {children}
    </motion.button>
  );
}

function Transport() {
  const status = usePlayer((s) => s.status);
  const shuffle = usePlayer((s) => s.queue.shuffle);
  const repeat = usePlayer((s) => s.queue.repeat);
  const hasTrack = usePlayer((s) => s.queue.index >= 0);
  const { togglePlay, next, previous, toggleShuffle, cycleRepeat } = usePlayer.getState();
  const playing = status === "playing";
  const loading = status === "loading";
  const RepeatIcon = repeat === "one" ? Repeat1 : Repeat;
  const hint = useHints();
  // in someone else's Jam, the host chooses what plays, unless it lets everyone skip;
  // shuffle and repeat are always the host's
  const guest = useJamGuest();
  const control = useJam((s) => s.control);
  const hostOnly = guest ? (control ? "Only the host can change this in a Jam" : "The host chooses what plays in this Jam") : undefined;
  const skipLocked = guest && !control;

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Glyph onClick={toggleShuffle} disabled={guest} active={shuffle} aria-label={shuffle ? "Turn shuffle off" : "Turn shuffle on"} aria-pressed={shuffle} title={hostOnly ?? hint("shuffle", "Shuffle")} className="size-8">
        <Shuffle className="size-[15px]" strokeWidth={2.3} />
      </Glyph>
      <Glyph onClick={previous} disabled={!hasTrack || skipLocked} aria-label="Previous" title={skipLocked ? hostOnly : hint("previous", "Previous")}>
        <SkipBack className="size-[19px]" fill="currentColor" strokeWidth={1.5} />
      </Glyph>
      <MetalButton
        size={46}
        square={playing || loading}
        onClick={togglePlay}
        disabled={!hasTrack}
        aria-label={playing || loading ? "Pause" : "Play"}
        title={hint("playPause", "Play/Pause")}
        className="mx-1.5"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={loading ? "loading" : playing ? "pause" : "play"}
            initial={{ opacity: 0, scale: 0.4, filter: "blur(3px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.4, filter: "blur(3px)" }}
            transition={{ type: "spring", stiffness: 600, damping: 32, filter: { duration: 0.16, ease: "easeOut" } }}
            className="grid place-items-center"
          >
            {loading ? (
              <LoaderCircle className="size-[20px] animate-spin" />
            ) : playing ? (
              <Pause className="size-[19px]" fill="currentColor" strokeWidth={0} />
            ) : (
              <Play className="ml-0.5 size-[19px]" fill="currentColor" strokeWidth={0} />
            )}
          </motion.span>
        </AnimatePresence>
      </MetalButton>
      <Glyph onClick={next} disabled={!hasTrack || skipLocked} aria-label="Next" title={skipLocked ? hostOnly : hint("next", "Next")}>
        <SkipForward className="size-[19px]" fill="currentColor" strokeWidth={1.5} />
      </Glyph>
      <Glyph onClick={cycleRepeat} disabled={guest} active={repeat !== "off"} aria-label={`Repeat: ${repeat}`} title={hostOnly ?? hint("repeat", "Repeat")} className="size-8">
        <RepeatIcon className="size-[15px]" strokeWidth={2.3} />
      </Glyph>
    </div>
  );
}

/** the cover's colours, for the metal to reflect */
function useCoverRoom(artwork: string | undefined): void {
  const palette = usePalette(artwork ? artAt(artwork, 180) : undefined);
  useEffect(() => {
    const [a, b] = artwork ? forGlow(palette, 2) : [];
    const part = (c: number[] | undefined): Colour => (c ? [c[0] / 255, c[1] / 255, c[2] / 255] : [0.16, 0.18, 0.24]);
    setMetalLook({ room: [part(a), part(b ?? a)] });
  }, [palette, artwork]);
}

/** the cover: it gives as a flying one lands on it, and opens and closes the full-screen player */
function Cover() {
  const hint = useHints();
  const track = useCurrentTrack();
  const flying = useLiquid((s) => s.flight !== null);
  const landings = useLiquid((s) => s.landings);
  const fullscreen = useView((s) => s.fullscreen);
  // a cover on its way arrives before the picture changes
  const [shown, setShown] = useState(track);
  useEffect(() => {
    if (!flying) setShown(track);
  }, [flying, track]);
  useCoverRoom(shown?.artwork);

  return (
    <motion.button
      data-cover-spot
      whileTap={{ scale: 0.95 }}
      transition={SPRING}
      onClick={() => track && (fullscreen ? useView.getState().closeFullscreen() : useView.getState().openFullscreen())}
      onContextMenu={(e) => track && openMenu(e, trackMenu(track))}
      aria-label={fullscreen ? "Leave the full-screen player" : "Open the full-screen player"}
      title={hint("nowPlaying", fullscreen ? "Back to the app" : "Full-screen player")}
      className="group/art relative block size-[54px] shrink-0 rounded-[16px]"
    >
      <motion.span key={landings} initial={landings ? { scaleX: 1.08, scaleY: 0.88 } : false} animate={{ scaleX: 1, scaleY: 1 }} transition={{ type: "spring", stiffness: 520, damping: 13 }} className="absolute inset-0 overflow-hidden rounded-[16px] bg-white/[0.06]">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={shown?.id ?? "none"}
            initial={{ opacity: 0, scale: 1.12 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="absolute inset-0 grid place-items-center text-ink-3"
          >
            {shown ? <Artwork src={shown.artwork} className="size-full transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover/art:scale-[1.07]" /> : <AudioLines className="size-6" />}
          </motion.span>
        </AnimatePresence>
      </motion.span>
      <span aria-hidden className="absolute inset-0 rounded-[16px] shadow-[inset_0_0_0_1px_var(--ring)]" />
    </motion.button>
  );
}

function Song() {
  const track = useCurrentTrack();
  if (!track) {
    return (
      <div className="min-w-0 leading-tight">
        <div className="font-display text-[15px] font-semibold text-ink-2">Not playing</div>
        <div className="mt-0.5 truncate text-[13px] font-medium text-ink-3">Pick a song to start</div>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-0.5" onContextMenu={(e) => openMenu(e, trackMenu(track))}>
      <div className="min-w-0 leading-tight">
        <button
          onClick={() => {
            if (!track.album?.id) return;
            useView.getState().closeFullscreen();
            navigate({ name: "album", id: track.album.id });
          }}
          title={track.title}
          className={cn("block max-w-full truncate text-left font-display text-[15px] font-semibold tracking-[-0.02em] text-ink", track.album?.id && "hover:underline hover:decoration-white/40 hover:underline-offset-2")}
        >
          {track.title}
        </button>
        <ArtistLinks artists={track.artists} className="mt-0.5 block text-[13px] font-medium text-ink-2" />
      </div>
      <LikeButton track={track} className="ml-1.5 shrink-0" size="size-[17px]" />
      <MomentButton track={track} className="shrink-0 @max-[1080px]:hidden" />
    </div>
  );
}

/** where we are in the song */
function Seek() {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  return (
    <div className="flex min-w-[120px] flex-1 items-center gap-2.5">
      <span className="w-9 shrink-0 text-right font-display text-[12px] tabular-nums text-ink-2">{formatTime(position)}</span>
      <SeekTube className="min-w-0 flex-1" />
      <span className="w-9 shrink-0 font-display text-[12px] tabular-nums text-ink-3">{formatTime(duration)}</span>
    </div>
  );
}

/** opens speed, key lock, reverb and spatial sound; shows the speed while it isn't normal, or 8D while that's on */
function SoundButton() {
  const sound = useSettings((s) => s.sound);
  const space = useSettings((s) => s.space);
  const pure = useSettings((s) => s.pureSound);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const spaced = space.mode !== "off";
  const changed = (!pure && !isNormalSound(sound)) || spaced;
  const showSpeed = !pure && sound.speed !== 1;
  const show8d = !showSpeed && (space.mode === "8d" || space.mode === "both");
  const says = [pure ? "Pure sound" : !isNormalSound(sound) ? formatSpeed(sound.speed) : "", spaced ? spaceLabel(space) : ""].filter(Boolean);
  return (
    <>
      <Glyph
        ref={setAnchor}
        onClick={() => setOpen(!open)}
        active={changed || pure || open}
        aria-label={`Speed and sound${says.length ? `: ${says.join(", ")}` : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Speed & sound"
        className={showSpeed || show8d ? "w-auto px-2" : undefined}
      >
        {showSpeed ? (
          <span className="text-[11.5px] font-semibold tabular-nums">{formatSpeed(sound.speed)}</span>
        ) : show8d ? (
          <span className="text-[11.5px] font-semibold">8D</span>
        ) : (
          <Gauge className="size-[17px]" />
        )}
      </Glyph>
      <SoundPanel anchor={anchor} open={open} onClose={close} />
    </>
  );
}

/** start or join a Jam; while in one, how many are in it */
function JamButton() {
  const status = useJam((s) => s.status);
  const count = useJam((s) => s.people.length);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const on = status !== "off";
  return (
    <>
      <Glyph
        ref={setAnchor}
        onClick={() => setOpen(!open)}
        active={on || open}
        aria-label={on ? `Jam, ${count} ${count === 1 ? "person" : "people"}` : "Jam"}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Jam: listen together"
        className={cn("relative", on && count > 1 && "w-auto gap-1 px-2")}
      >
        <span className="flex items-center gap-1">
          <UsersRound className="size-[17px]" />
          {on && count > 1 && <span className="text-[11.5px] font-semibold tabular-nums">{count}</span>}
        </span>
        {status === "joining" || status === "reconnecting" ? <LoaderCircle aria-hidden className="absolute -right-0.5 -top-0.5 size-3 animate-spin text-accent-ink" /> : null}
      </Glyph>
      <JamPanel anchor={anchor} open={open} onClose={close} />
    </>
  );
}

function VolumeControl() {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const { setVolume, toggleMute } = usePlayer.getState();
  const shown = muted ? 0 : volume;
  const Icon = shown === 0 ? VolumeX : shown < 0.34 ? Volume : shown < 0.67 ? Volume1 : Volume2;
  const hint = useHints();
  return (
    <div className="flex items-center gap-1">
      <Glyph onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} title={hint("mute", "Mute")}>
        <Icon className="size-[17px]" />
      </Glyph>
      <Slider value={shown * 100} max={100} label="Volume" onChange={(v) => setVolume(v / 100)} step={5} formatValue={(v) => `${Math.round(v)}%`} className="hidden w-[76px] @min-[1120px]:flex" />
    </div>
  );
}

export function PlayerBar() {
  const queueOpen = usePlayer((s) => s.queueOpen);
  const setQueueOpen = usePlayer((s) => s.setQueueOpen);
  const hasTrack = usePlayer((s) => s.queue.index >= 0);
  const fullscreen = useView((s) => s.fullscreen);
  const lyricsOpen = useView((s) => s.fullscreen && s.lyrics);
  const miniOpen = useView((s) => s.miniOpen);
  const hint = useHints();

  return (
    <footer data-pane="player" data-glass-area="player" className="glass @container absolute bottom-4 left-1/2 z-40 flex h-[var(--player-h)] w-[min(1240px,calc(100vw-40px))] -translate-x-1/2 items-center rounded-full shadow-[inset_0_0_0_1px_var(--glass-rim),0_24px_50px_-18px_rgb(0_0_0/calc(0.85*var(--shadow-k)))]">
      <div className="flex h-full w-full items-center gap-4 pl-[10px] pr-4 @max-[1080px]:gap-2.5">
        <Cover />
        <div className="w-[clamp(120px,19cqw,240px)] shrink-0">
          <Song />
        </div>
        <Transport />
        <Seek />
        <div className="flex shrink-0 items-center">
          <Glyph
            onClick={() => (fullscreen ? useView.getState().setLyrics(!lyricsOpen) : useView.getState().openFullscreen(true))}
            disabled={!hasTrack}
            active={lyricsOpen}
            aria-label="Lyrics"
            aria-pressed={lyricsOpen}
            title={hint("lyrics", "Lyrics")}
          >
            <MicVocal className="size-[18px]" />
          </Glyph>
          <Glyph onClick={() => setQueueOpen(!queueOpen)} active={queueOpen} aria-label="Queue" aria-pressed={queueOpen} title={hint("queue", "Queue")}>
            <ListMusic className="size-[18px]" />
          </Glyph>
          <SoundButton />
          <JamButton />
          <Glyph onClick={() => void (miniOpen ? window.encore.mini.close() : window.encore.mini.open())} active={miniOpen} aria-label="Mini player" aria-pressed={miniOpen} title={hint("mini", "Mini player")}>
            <PictureInPicture2 className="size-[17px]" />
          </Glyph>
          <VolumeControl />
        </div>
      </div>
    </footer>
  );
}
