import { useCallback, useState, type ReactNode } from "react";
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
import { LiquidGlass } from "./LiquidGlass";
import { MomentButton } from "./MomentButton";
import { Slider } from "./Slider";
import { WaveSeek } from "./WaveSeek";
import { JamPanel, useJamGuest } from "./JamPanel";
import { formatSpeed, isNormalSound, SoundPanel } from "./SoundPanel";
import { spaceLabel } from "./SpaceSound";
import { trackMenu } from "./trackMenu";

/** a borderless glyph button; a soft round highlight appears under it on hover */
function Glyph({ children, className, active, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; children: ReactNode; ref?: React.Ref<HTMLButtonElement> }) {
  return (
    <motion.button
      whileTap={{ scale: 0.86 }}
      transition={SPRING}
      className={cn(
        "grid size-9 place-items-center rounded-full transition-colors duration-200 disabled:pointer-events-none disabled:opacity-30",
        active ? "bg-accent/15 text-accent-ink" : "text-ink/90 hover:bg-white/[0.08] hover:text-ink",
        className,
      )}
      {...(props as object)}
    >
      {children}
    </motion.button>
  );
}

export function Transport() {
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
    <div className="flex items-center gap-0.5 @max-[820px]:self-center">
      <Glyph onClick={toggleShuffle} disabled={guest} active={shuffle} aria-label={shuffle ? "Turn shuffle off" : "Turn shuffle on"} aria-pressed={shuffle} title={hostOnly ?? hint("shuffle", "Shuffle")} className="size-8">
        <Shuffle className="size-[15px]" strokeWidth={2.3} />
      </Glyph>
      <Glyph onClick={previous} disabled={!hasTrack || skipLocked} aria-label="Previous" title={skipLocked ? hostOnly : hint("previous", "Previous")}>
        <SkipBack className="size-[19px]" fill="currentColor" strokeWidth={1.5} />
      </Glyph>
      <motion.button
        whileTap={{ scale: 0.88 }}
        transition={SPRING}
        onClick={togglePlay}
        disabled={!hasTrack}
        aria-label={playing || loading ? "Pause" : "Play"}
        title={hint("playPause", "Play/Pause")}
        className="mx-1 grid size-[46px] place-items-center @max-[820px]:size-10 rounded-full bg-ink text-bg shadow-[0_8px_22px_-6px_rgb(0_0_0/calc(0.6*var(--shadow-k))),inset_0_1px_0.5px_rgb(255_255_255/0.5)] transition-[filter,opacity] duration-200 hover:brightness-110 disabled:opacity-35"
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
      </motion.button>
      <Glyph onClick={next} disabled={!hasTrack || skipLocked} aria-label="Next" title={skipLocked ? hostOnly : hint("next", "Next")}>
        <SkipForward className="size-[19px]" fill="currentColor" strokeWidth={1.5} />
      </Glyph>
      <Glyph onClick={cycleRepeat} disabled={guest} active={repeat !== "off"} aria-label={`Repeat: ${repeat}`} title={hostOnly ?? hint("repeat", "Repeat")} className="size-8">
        <RepeatIcon className="size-[15px]" strokeWidth={2.3} />
      </Glyph>
    </div>
  );
}

/** the song: its cover in a ring that breathes while it plays, the title and the artist */
function NowPlaying() {
  const hint = useHints();
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.status === "playing");

  return (
    <div className="flex w-[clamp(150px,22cqw,270px)] min-w-0 shrink-0 items-center gap-3 @max-[640px]:w-auto">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.button
          key={track?.id ?? "none"}
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
          onClick={() => track && useView.getState().openFullscreen()}
          aria-label="Open the full-screen player"
          title={hint("nowPlaying", "Full-screen player")}
          className="group/art relative block shrink-0 p-[5px]"
        >
          <span aria-hidden className={cn("absolute inset-0 rounded-[15px] border border-[var(--ring)]", playing && "animate-ring")} />
          {track ? (
            <Artwork src={track.artwork} className="size-[46px] rounded-[11px] shadow-[0_4px_12px_rgb(0_0_0/calc(0.4*var(--shadow-k)))] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover/art:scale-[1.06]" />
          ) : (
            <span className="grid size-[46px] place-items-center rounded-[11px] bg-white/[0.06] text-ink-3">
              <AudioLines className="size-5" />
            </span>
          )}
        </motion.button>
      </AnimatePresence>

      {track ? (
        <div className="flex min-w-0 flex-1 items-center gap-1 @max-[640px]:hidden" onContextMenu={(e) => openMenu(e, trackMenu(track))}>
          <div className="min-w-0 flex-1 leading-tight">
            <button
              onClick={() => track.album?.id && navigate({ name: "album", id: track.album.id })}
              className={cn("block max-w-full truncate text-left font-display text-[14.5px] font-semibold tracking-[-0.02em] text-ink", track.album?.id && "hover:underline hover:decoration-white/40 hover:underline-offset-2")}
            >
              {track.title}
            </button>
            <ArtistLinks artists={track.artists} className="mt-0.5 block text-[12px] font-semibold text-ink-3" />
          </div>
          <MomentButton track={track} className="shrink-0" />
          <LikeButton track={track} className="shrink-0" size="size-[15px]" />
        </div>
      ) : (
        <div className="min-w-0 flex-1 leading-tight @max-[640px]:hidden">
          <div className="font-display text-[14px] font-semibold text-ink-2">Not playing</div>
          <div className="mt-0.5 truncate text-[12px] font-semibold text-ink-3">Pick a song to start</div>
        </div>
      )}
    </div>
  );
}

/** where we are in the song, on the waveform */
function Seek() {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 @max-[820px]:flex-none @max-[820px]:gap-2">
      <span className="w-9 shrink-0 text-right font-display text-[12px] tabular-nums text-ink-2 @max-[820px]:text-[11px]">{formatTime(position)}</span>
      <WaveSeek className="h-[34px] min-w-0 flex-1 @max-[820px]:h-[16px]" />
      <span className="w-9 shrink-0 font-display text-[12px] tabular-nums text-ink-3 @max-[820px]:text-[11px]">{formatTime(duration)}</span>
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
        className={cn("relative size-8", on && count > 1 && "w-auto gap-1 px-2")}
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
      <Glyph onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} title={hint("mute", "Mute")} className="size-8">
        <Icon className="size-[17px]" />
      </Glyph>
      <Slider value={shown * 100} max={100} label="Volume" onChange={(v) => setVolume(v / 100)} step={5} formatValue={(v) => `${Math.round(v)}%`} className="hidden w-[88px] @min-[1040px]:flex" />
    </div>
  );
}

export function PlayerBar({ right }: { right: number }) {
  const queueOpen = usePlayer((s) => s.queueOpen);
  const setQueueOpen = usePlayer((s) => s.setQueueOpen);
  const hasTrack = usePlayer((s) => s.queue.index >= 0);
  const lyricsOpen = useView((s) => s.fullscreen && s.lyrics);
  const miniOpen = useView((s) => s.miniOpen);
  const inset = { left: "calc(var(--sidebar-w) + 8px)", right };
  const hint = useHints();

  return (
    <>
      {/* the page darkens a little as it slides under the player */}
      <div aria-hidden className="pointer-events-none absolute bottom-0 z-20 h-28 bg-gradient-to-t from-[rgb(var(--backdrop-tint)/0.75)] via-[rgb(var(--backdrop-tint)/0.3)] to-transparent" style={inset} />
      <div className="pointer-events-none absolute bottom-3 z-30 flex justify-center px-3" style={inset}>
        <LiquidGlass
          area="player"
          as="footer"
          radius={24}
          sheen
          className="@container pointer-events-auto flex h-[74px] w-full max-w-[1320px] items-center gap-3 pl-2 pr-3 @min-[1000px]:gap-4"
        >
          {/* a faint ember glow behind the song, in Ember */}
          <span aria-hidden className="ember-only pointer-events-none absolute inset-0 -z-[1] rounded-[24px] bg-[radial-gradient(38%_170%_at_0%_50%,rgb(var(--accent-rgb)/0.2),transparent_70%)]" />
          <NowPlaying />
          {/* side by side; in a narrow player the waveform tucks under the buttons */}
          <div className="flex min-w-0 flex-1 items-center gap-3 @min-[1000px]:gap-4 @max-[820px]:flex-col @max-[820px]:items-stretch @max-[820px]:gap-0.5">
            <Transport />
            <Seek />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <JamButton />
            <SoundButton />
            <Glyph
              onClick={() => (lyricsOpen ? useView.getState().closeFullscreen() : useView.getState().openFullscreen(true))}
              disabled={!hasTrack}
              active={lyricsOpen}
              aria-label="Lyrics"
              aria-pressed={lyricsOpen}
              title={hint("lyrics", "Lyrics")}
              className="size-8"
            >
              <MicVocal className="size-[17px]" />
            </Glyph>
            <Glyph
              onClick={() => void (miniOpen ? window.encore.mini.close() : window.encore.mini.open())}
              active={miniOpen}
              aria-label="Mini player"
              aria-pressed={miniOpen}
              title={hint("mini", "Mini player")}
              className="size-8"
            >
              <PictureInPicture2 className="size-[17px]" />
            </Glyph>
            <Glyph onClick={() => setQueueOpen(!queueOpen)} active={queueOpen} aria-label="Queue" aria-pressed={queueOpen} title={hint("queue", "Queue")} className="size-8">
              <ListMusic className="size-[17px]" />
            </Glyph>
            <VolumeControl />
          </div>
        </LiquidGlass>
      </div>
    </>
  );
}
