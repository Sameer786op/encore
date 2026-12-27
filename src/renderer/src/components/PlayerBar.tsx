import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AudioLines, Ellipsis, LoaderCircle, Pause, PictureInPicture2, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, SlidersVertical, Sparkles, UsersRound, Volume, Volume1, Volume2, VolumeX } from "lucide-react";
import { isLive, type Track } from "@shared/types";
import { useJam } from "@/jam/store";
import { useView } from "@/ui/view";
import { navigate } from "@/nav/store";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { useSettings } from "@/settings/store";
import { findSong, useAsHeard } from "@/stations/store";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/format";
import { openMenu } from "@/ui/menu";
import { useHints } from "@/ui/shortcuts";
import { Artwork } from "./Artwork";
import { ArtistLinks, LikeButton, SPRING } from "./common";
import { artAt } from "@/lib/art";
import { forGlow } from "@/visuals/palette";
import { usePalette } from "@/visuals/usePalette";
import { useLiquid } from "@/visuals/liquid/LiquidLayer";
import { LiquidButton } from "@/visuals/liquid/Liquid";
import { setLiquidLook, type Colour } from "@/visuals/liquid/painter";
import { useMoments } from "@/moments/store";
import { Slider } from "./Slider";
import { Bitrate } from "./Bitrate";
import { LiveTube, SeekTube } from "./SeekTube";
import { JamPanel, useJamGuest } from "./JamPanel";
import { formatSpeed, isNormalSound, SoundPanel } from "./SoundPanel";
import { spaceLabel } from "./SpaceSound";
import { trackMenu } from "./trackMenu";
import { ServiceIcon } from "./ServiceIcon";
import { openModal } from "@/ui/modal";
import { useOfficial } from "@/player/official";

// The player, along the bottom of the window on every page and under the lyrics: the song, the three buttons that
// matter, the line it runs along, and Lyrics and Queue by name. Everything else is behind the dots, by name too.

/** a borderless glyph button; a soft round highlight appears under it on hover, and a drop of light says it's on */
function Glyph({ children, className, active, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; children: ReactNode; ref?: React.Ref<HTMLButtonElement> }) {
  return (
    <motion.button
      whileTap={{ scale: 0.86 }}
      transition={SPRING}
      className={cn(
        "grid size-[42px] shrink-0 place-items-center rounded-full transition-colors duration-200 disabled:pointer-events-none disabled:opacity-30",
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
  const hasTrack = usePlayer((s) => s.queue.index >= 0);
  const { togglePlay, next, previous } = usePlayer.getState();
  const playing = status === "playing";
  const loading = status === "loading";
  const hint = useHints();
  // in someone else's Jam, the host chooses what plays, unless it lets everyone skip
  const guest = useJamGuest();
  const control = useJam((s) => s.control);
  const skipLocked = guest && !control;
  const hostOnly = "The host chooses what plays in this Jam";

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Glyph onClick={previous} disabled={!hasTrack || skipLocked} aria-label="Previous" title={skipLocked ? hostOnly : hint("previous", "Previous")}>
        <SkipBack className="size-[19px]" fill="currentColor" strokeWidth={1.5} />
      </Glyph>
      <LiquidButton
        size={52}
        square={playing || loading}
        onClick={togglePlay}
        disabled={!hasTrack}
        aria-label={playing || loading ? "Pause" : "Play"}
        title={hint("playPause", "Play/Pause")}
        data-pane="play"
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
              <LoaderCircle className="size-[22px] animate-spin" />
            ) : playing ? (
              <Pause className="size-[22px]" fill="currentColor" strokeWidth={0} />
            ) : (
              <Play className="ml-0.5 size-[22px]" fill="currentColor" strokeWidth={0} />
            )}
          </motion.span>
        </AnimatePresence>
      </LiquidButton>
      <Glyph onClick={next} disabled={!hasTrack || skipLocked} aria-label="Next" title={skipLocked ? hostOnly : hint("next", "Next")}>
        <SkipForward className="size-[19px]" fill="currentColor" strokeWidth={1.5} />
      </Glyph>
    </div>
  );
}

/** the cover's colours, for the lava's clear coat to reflect */
function useCoverRoom(artwork: string | undefined): void {
  const palette = usePalette(artwork ? artAt(artwork, 180) : undefined);
  useEffect(() => {
    const [a, b] = artwork ? forGlow(palette, 2) : [];
    const part = (c: number[] | undefined): Colour => (c ? [c[0] / 255, c[1] / 255, c[2] / 255] : [0.16, 0.18, 0.24]);
    setLiquidLook({ room: [part(a), part(b ?? a)] });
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

/** YouTube's own player has the song: a small sign says so, and why, to whoever wonders */
function OnYouTube({ track }: { track: Track }) {
  const on = useOfficial((s) => s.track?.id === track.id);
  if (!on) return null;
  return (
    <button onClick={() => openModal({ kind: "connect-youtube", song: track, official: true })} aria-label="Playing in YouTube's player. Why?" title="Playing in YouTube's player. Why?" className="pressable -my-1 mr-1.5 inline-grid shrink-0 place-items-center rounded-full py-1 align-middle">
      <ServiceIcon service="youtube" className="size-[15px]" />
    </button>
  );
}

/** what a radio station is playing, on which station; a press looks the song up, to play it whole and keep it */
function OnAir({ track, shown }: { track: Track; shown: Track }) {
  const known = shown !== track;
  return (
    <div className="min-w-0" onContextMenu={(e) => openMenu(e, trackMenu(track))}>
      <button
        onClick={() => known && findSong(shown.title)}
        title={known ? `Find this song: ${shown.title}` : track.title}
        className={cn("block max-w-full truncate text-left font-display text-[15.5px] leading-[1.4] font-semibold tracking-[-0.02em] text-ink", known && "hover:underline hover:decoration-white/40 hover:underline-offset-2")}
      >
        {shown.title}
      </button>
      <span className="block truncate text-[13.5px] font-medium leading-[1.4] text-ink-2">{known ? track.title : track.artists[0]?.name}</span>
    </div>
  );
}

function Song() {
  const track = useCurrentTrack();
  const shown = useAsHeard(track);
  if (track && shown && isLive(track)) return <OnAir track={track} shown={shown} />;
  if (!track) {
    return (
      <div className="min-w-0 leading-tight">
        <div className="font-display text-[15.5px] font-semibold text-ink-2">Not playing</div>
        <div className="mt-0.5 truncate text-[13px] font-medium text-ink-3">Pick a song to start</div>
      </div>
    );
  }
  return (
    <div className="min-w-0" onContextMenu={(e) => openMenu(e, trackMenu(track))}>
      <div className="min-w-0">
        <button
          onClick={() => {
            if (!track.album?.id) return;
            useView.getState().closeFullscreen();
            navigate({ name: "album", id: track.album.id });
          }}
          title={track.title}
          className={cn("block max-w-full truncate text-left font-display text-[15.5px] leading-[1.4] font-semibold tracking-[-0.02em] text-ink", track.album?.id && "hover:underline hover:decoration-white/40 hover:underline-offset-2")}
        >
          {track.title}
        </button>
        <div className="flex items-center">
          <OnYouTube track={track} />
          <ArtistLinks artists={track.artists} className="block min-w-0 text-[13.5px] font-medium leading-[1.4] text-ink-2" />
        </div>
      </div>
    </div>
  );
}

/** where we are in the song */
function Seek() {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const playing = usePlayer((s) => s.status === "playing");
  const live = isLive(useCurrentTrack());
  return (
    <div className="flex min-w-[120px] flex-1 items-center gap-3">
      {live ? (
        <>
          <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-bold text-ink">
            <span aria-hidden className={cn("size-2 rounded-full bg-accent", playing ? "animate-pulse" : "opacity-40")} />
            Live
          </span>
          <LiveTube className="min-w-0 flex-1" />
        </>
      ) : (
        <>
          <span className="w-9 shrink-0 text-right text-[13px] tabular-nums text-ink-2">{formatTime(position)}</span>
          <SeekTube className="min-w-0 flex-1" />
          <span className="w-9 shrink-0 text-[13px] tabular-nums text-ink-3">{formatTime(duration)}</span>
        </>
      )}
      <Bitrate className="hidden @min-[1100px]:block" />
    </div>
  );
}

/** a control by its name */
function Word({ children, active, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean; children: string }) {
  return (
    <motion.button
      whileTap={{ scale: 0.94 }}
      transition={SPRING}
      aria-label={children}
      aria-pressed={active}
      className={cn("h-[38px] shrink-0 rounded-full px-4 text-[14px] font-bold transition-colors duration-200 disabled:pointer-events-none disabled:opacity-30", active ? "bg-ink/14 text-ink" : "text-ink-2 hover:bg-ink/9 hover:text-ink")}
      {...(props as object)}
    >
      {children}
    </motion.button>
  );
}

const REPEATS = { off: "Off", all: "All songs", one: "This song" } as const;

/** everything you don't need every day, by name and with how it stands; a dot on the button says something is on */
function Extras() {
  const track = useCurrentTrack();
  const shuffle = usePlayer((s) => s.queue.shuffle);
  const repeat = usePlayer((s) => s.queue.repeat);
  const sound = useSettings((s) => s.sound);
  const space = useSettings((s) => s.space);
  const pure = useSettings((s) => s.pureSound);
  const jam = useJam((s) => s.status);
  const people = useJam((s) => s.people.length);
  const marking = useMoments((s) => s.marking !== null);
  const miniOpen = useView((s) => s.miniOpen);
  // shuffle and repeat are always the host's
  const guest = useJamGuest();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [panel, setPanel] = useState<"sound" | "jam" | null>(null);
  const close = useCallback(() => setPanel(null), []);

  const sounds = [pure ? "Pure sound" : !isNormalSound(sound) ? formatSpeed(sound.speed) : "", space.mode !== "off" ? spaceLabel(space) : ""].filter(Boolean);
  const listening = jam === "off" ? "" : `${people} ${people === 1 ? "person" : "people"}`;
  const on = [shuffle ? "Shuffle" : "", repeat !== "off" ? `Repeat: ${REPEATS[repeat].toLowerCase()}` : "", ...sounds, listening && `Jam, ${listening}`].filter(Boolean);
  const open = (e: React.MouseEvent) =>
    openMenu(e, [
      { label: "Shuffle", icon: Shuffle, state: shuffle ? "On" : "Off", disabled: guest, onSelect: () => usePlayer.getState().toggleShuffle() },
      { label: "Repeat", icon: repeat === "one" ? Repeat1 : Repeat, state: REPEATS[repeat], disabled: guest, onSelect: () => usePlayer.getState().cycleRepeat() },
      { label: "Sound", icon: SlidersVertical, state: sounds.join(", ") || "Speed, 8D", onSelect: () => setPanel("sound") },
      { label: "Listen with friends", icon: UsersRound, state: listening, onSelect: () => setPanel("jam") },
      { label: "Mini player", icon: PictureInPicture2, state: miniOpen ? "On" : "", onSelect: () => void (miniOpen ? window.encore.mini.close() : window.encore.mini.open()) },
      { label: marking ? "The best part ends here" : "Mark the best part", icon: Sparkles, disabled: !track || isLive(track), onSelect: () => useMoments.getState().toggleMark() },
    ]);
  return (
    <>
      <Glyph ref={setAnchor} onClick={open} active={panel !== null || marking} aria-label={on.length ? `More (${on.join(", ")})` : "More"} aria-haspopup="menu" title={on.length ? on.join(", ") : "More"} className="relative">
        {jam === "joining" || jam === "reconnecting" ? <LoaderCircle className="size-5 animate-spin" /> : <Ellipsis className="size-[22px]" strokeWidth={2.2} />}
        {(on.length > 0 || marking) && <span aria-hidden className={cn("absolute right-[7px] top-[7px] size-2 rounded-full bg-accent", marking && "animate-pulse")} />}
      </Glyph>
      <SoundPanel anchor={anchor} open={panel === "sound"} onClose={close} />
      <JamPanel anchor={anchor} open={panel === "jam"} onClose={close} />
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
      <Slider value={shown * 100} max={100} label="Volume" onChange={(v) => setVolume(v / 100)} step={5} formatValue={(v) => `${Math.round(v)}%`} className="hidden w-[86px] @min-[1000px]:flex" />
    </div>
  );
}

export function PlayerBar() {
  const track = useCurrentTrack();
  const queueOpen = usePlayer((s) => s.queueOpen);
  const setQueueOpen = usePlayer((s) => s.setQueueOpen);
  const fullscreen = useView((s) => s.fullscreen);
  const lyricsOpen = useView((s) => s.fullscreen && s.lyrics);
  const hint = useHints();

  return (
    <footer data-pane="player" data-glass-area="player" className="player-ground @container absolute inset-x-0 bottom-0 z-40 h-[var(--player-h)]">
      <div className="flex h-full w-full items-center gap-[18px] px-7 @max-[1080px]:gap-3 @max-[1080px]:px-5">
        <Cover />
        <div className="-ml-1 w-[clamp(130px,18cqw,270px)] shrink-0">
          <Song />
        </div>
        {track && <LikeButton track={track} className="-ml-2 size-[42px] shrink-0 hover:bg-ink/9" size="size-[20px]" />}
        <Transport />
        <Seek />
        <div className="flex shrink-0 items-center gap-0.5">
          <Word
            onClick={() => (fullscreen ? useView.getState().setLyrics(!lyricsOpen) : useView.getState().openFullscreen(true))}
            disabled={!track}
            active={lyricsOpen}
            title={hint("lyrics", "Lyrics")}
          >
            Lyrics
          </Word>
          <Word onClick={() => setQueueOpen(!queueOpen)} active={queueOpen} title={hint("queue", "Queue")}>
            Queue
          </Word>
          <VolumeControl />
          <Extras />
        </div>
      </div>
    </footer>
  );
}
