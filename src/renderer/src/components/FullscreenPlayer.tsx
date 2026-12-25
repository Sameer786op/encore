import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, Expand, Info, MicVocal, SunMedium } from "lucide-react";
import type { Track } from "@shared/types";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { KaraokeStage } from "@/lyrics/Karaoke";
import { LyricsView } from "@/lyrics/LyricsView";
import { useSettings, type Settings } from "@/settings/store";
import { EDGE_PRESETS, edgeLook } from "@/visuals/edgeColors";
import { EdgeLight } from "@/visuals/EdgeLight";
import { FlowBackground } from "@/visuals/FlowBackground";
import { forGlow, type RGB } from "@/visuals/palette";
import { usePalette } from "@/visuals/usePalette";
import { useHints } from "@/ui/shortcuts";
import { useView } from "@/ui/view";
import { artAt } from "@/lib/art";
import { cn } from "@/lib/cn";
import { Tile } from "./home/Tile";
import { SideColumn } from "./nowplaying/Side";
import { EnergyProbe, Readings, READINGS_H, SongName, StageCover, SONG_H } from "./nowplaying/Stage";
import { SeaSpot } from "@/sea/SeaSpot";
import { useAtSea } from "@/sea/store";

// The full-screen player: the shelf sinks into the sea and the song that's playing stands there alone, with its name
// under it, the lyrics beside it, and the artist and what's next at the side. The player stays where it is. Where
// there's no sea, the cover grows out of the player's own over a plain ground.

const GAP = 8;
/** the strip along the top, which moves the window */
const TOP = 56;
/** narrower than this, the artist and Up next only show when the queue is opened */
const WIDE = 1180;
const SPRING = { type: "spring", stiffness: 260, damping: 27, mass: 0.9 } as const;

const clamp = (min: number, value: number, max: number) => Math.round(Math.min(max, Math.max(min, value)));
const rgb = ([r, g, b]: RGB, alpha: number) => `rgb(${r} ${g} ${b} / ${alpha})`;

function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

/** the player bar's height with its gaps, as the stylesheet has it */
const dock = () => {
  const bar = document.querySelector('[data-pane="player"]')?.getBoundingClientRect();
  return bar ? Math.round(window.innerHeight - bar.top + GAP) : 108;
};

/** Windows 11 rounds a window's corners, except when it fills the screen */
function useWindowRadius(): number {
  const [square, setSquare] = useState(false);
  useEffect(() => {
    let alive = true;
    void window.encore.window.getState().then((state) => alive && setSquare(state.maximized || state.fullScreen));
    const stop = window.encore.window.onState((state) => setSquare(state.maximized || state.fullScreen));
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return square ? 0 : 8;
}

/** the line of light round the window, while the lyrics show; it adds light in the dark theme and lies on top in the light one */
function WindowEdgeLight({ palette }: { palette: RGB[] }) {
  const edge = useSettings((s) => s.edgeLight);
  const radius = useWindowRadius();
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.16 } }}
      transition={{ duration: 0.6, ease: "easeOut" }}
      className="pointer-events-none absolute inset-0 z-20 mix-blend-plus-lighter moss:mix-blend-normal"
    >
      <EdgeLight {...edgeLook(edge, palette)} speed={edge.speed} glow={edge.glow} pulse={edge.pulse} radius={radius} />
    </motion.div>
  );
}

function edgeColours(edge: Settings["edgeLight"]): string {
  if (edge.colors === "rainbow") return "in every colour";
  if (edge.colors === "artwork") return "in the cover's colours";
  if (edge.colors === "custom") return "in your colours";
  return `in ${(EDGE_PRESETS.find((p) => p.id === edge.colors)?.name ?? "Neon").toLowerCase()}`;
}

/** a switch in the strip along the top */
function TopSwitch({ name, icon, on, title, onToggle }: { name: string; icon: ReactNode; on: boolean; title: string; onToggle: () => void }) {
  return (
    <button onClick={onToggle} aria-pressed={on} title={title} className={cn("pressable inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold", on ? "chrome" : "glass-control text-ink-2 hover:text-ink")}>
      {icon}
      <span className="max-[1100px]:hidden">{name}</span>
    </button>
  );
}

function Switches() {
  const edge = useSettings((s) => s.edgeLight);
  const details = useSettings((s) => s.songDetails);
  const update = useSettings((s) => s.update);
  const karaoke = usePlayer((s) => s.karaoke !== null);
  const setKaraoke = usePlayer((s) => s.setKaraoke);
  const hint = useHints();
  return (
    <>
      <TopSwitch name="Karaoke" icon={<MicVocal className="size-4" />} on={karaoke} title={hint("karaoke", karaoke ? "Leave karaoke" : "Karaoke: takes the voice out and shows the words big")} onToggle={() => setKaraoke(karaoke ? null : "none")} />
      <TopSwitch
        name="Song details"
        icon={<Info className="size-4" />}
        on={details}
        title={details ? "Hide the finish rate, bass, loudness and stream quality" : "Show the finish rate, bass, loudness and stream quality"}
        onToggle={() => update({ songDetails: !details })}
      />
      <TopSwitch
        name="Edge light"
        icon={<SunMedium className="size-4" />}
        on={edge.enabled}
        title={edge.enabled ? `Edge light is on, ${edgeColours(edge)}. Turn it off` : "Light the window's edge while the lyrics show"}
        onToggle={() => update({ edgeLight: { ...edge, enabled: !edge.enabled } })}
      />
    </>
  );
}

/** what's behind it all: black with a breath of the cover's colour, or the cover's colours flowing */
function Scenery({ track, palette }: { track: Track | null; palette: RGB[] }) {
  const background = useSettings((s) => s.background);
  const [tint] = forGlow(palette, 1);
  if (background === "artwork") {
    return (
      <>
        <FlowBackground colors={palette} className="absolute inset-0" />
        {track?.artwork && <img src={track.artwork} alt="" referrerPolicy="no-referrer" className="absolute inset-0 size-full scale-125 object-cover opacity-[0.18] mix-blend-soft-light blur-3xl" />}
        {/* washed out in the light theme, so dark words read */}
        <div className="moss-only absolute inset-0 bg-[rgb(var(--backdrop-tint)/0.6)]" />
      </>
    );
  }
  return <motion.div initial={false} animate={{ background: `radial-gradient(75% 85% at 22% 34%, ${rgb(tint, 0.2)}, transparent 72%)` }} transition={{ duration: 1.2, ease: "easeOut" }} className="absolute inset-0" />;
}

/** a column that slides open beside the cover, which gives it room as it goes */
function Column({ shown, width, children }: { shown: boolean; width: number; children: ReactNode }) {
  return (
    <motion.div initial={false} animate={{ width: shown ? width + GAP : 0 }} transition={SPRING} className="relative h-full shrink-0">
      <AnimatePresence initial={false}>
        {shown && (
          <motion.div initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.18 } }} transition={SPRING} className="absolute inset-y-0 right-0" style={{ width }}>
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function Fullscreen() {
  const track = useCurrentTrack();
  const context = usePlayer((s) => s.queue.context);
  const showLyrics = useView((s) => s.lyrics);
  const karaoke = usePlayer((s) => s.karaoke !== null);
  const queueOpen = usePlayer((s) => s.queueOpen);
  const setQueueOpen = usePlayer((s) => s.setQueueOpen);
  const edgeLight = useSettings((s) => s.edgeLight.enabled);
  const details = useSettings((s) => s.songDetails);
  const { closeFullscreen } = useView.getState();
  // the same small copy the player bar reads its colours from, so they're known already
  const palette = usePalette(track?.artwork ? artAt(track.artwork, 180) : undefined);
  const { width, height } = useWindowSize();
  const hint = useHints();
  const still = useReducedMotion();
  const atSea = useAtSea();
  // the app behind is gone by the time it has faded
  useEffect(() => {
    if (!atSea) return;
    const timer = setTimeout(() => useView.getState().settled(), 170);
    return () => clearTimeout(timer);
  }, [atSea]);
  const [bottom, setBottom] = useState(dock);
  useLayoutEffect(() => setBottom(dock()), [height]);

  // the cover is as big as the height allows, and leaves the lyrics enough room to be read
  const inner = width - GAP * 2;
  const side = clamp(280, width * 0.21, 340);
  const showSide = width >= WIDE || queueOpen;
  const room = inner - (showSide ? side + GAP : 0);
  const tall = height - TOP - bottom - SONG_H - GAP - (details ? READINGS_H + GAP : 0);
  const size = clamp(200, Math.min(tall, showLyrics ? Math.min(room * 0.56, room - 340 - GAP) : room), 900);
  const lyricsWidth = Math.max(300, room - size - GAP);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeFullscreen]);
  // karaoke lives in here: leaving the full-screen player gives the song its voice back
  useEffect(() => () => usePlayer.getState().setKaraoke(null), []);

  const rise = still ? {} : { initial: { opacity: 0, y: 46, scale: 0.97 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 30, scale: 0.98, transition: { duration: 0.14, ease: "easeIn" as const } } };
  return (
    <div role="dialog" aria-label="Now playing" className="fixed inset-0 z-30 overflow-hidden text-ink">
      {/* the ground comes in first and leaves last, so the two screens never show through each other */}
      {!atSea && <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.2, delay: 0.14 } }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        onAnimationComplete={() => useView.getState().settled()}
        className="absolute inset-0 bg-bg"
      >
        <Scenery track={track} palette={palette} />
      </motion.div>}

      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.2, delay: 0.1 }} className="drag absolute inset-x-0 top-0 z-10 flex items-center gap-3 pl-3 pr-[150px]" style={{ height: TOP }}>
        <button onClick={closeFullscreen} aria-label="Close full-screen player" title="Close (Esc)" className="glass-control pressable no-drag grid size-9 shrink-0 place-items-center rounded-full text-ink">
          <ChevronDown className="size-5" strokeWidth={2.2} />
        </button>
        <p className="min-w-0 truncate text-[13.5px] font-medium text-ink-2">
          Playing from <b className="font-semibold text-ink">{context?.label ?? "your queue"}</b>
        </p>
        <div className="no-drag ml-auto flex shrink-0 items-center gap-1.5">
          {track && <Switches />}
          <button onClick={() => void window.encore.app.toggleFullScreen()} aria-label="Full screen" title={hint("fullScreen", "Full screen")} className="glass-control pressable grid size-9 place-items-center rounded-full text-ink-2 hover:text-ink">
            <Expand className="size-4" />
          </button>
        </div>
      </motion.div>

      <EnergyProbe />
      {track && karaoke ? (
        <div className="absolute z-[1] flex" style={{ inset: `${TOP}px ${GAP}px ${bottom}px` }}>
          <KaraokeStage key="karaoke" track={track} />
        </div>
      ) : track ? (
        <div className="absolute z-[1] flex" style={{ inset: `${TOP}px ${GAP}px ${bottom}px` }}>
          <div className="flex h-full min-w-0 flex-1 flex-col items-center justify-center" style={{ gap: GAP }}>
            {atSea ? (
              // the metal round the cover is wider than the cover, and needs its room
              <div className="grid shrink-0 place-items-center" style={{ width: size, height: size }}>
                <SeaSpot track={track} size={Math.round(size * 0.91)} />
              </div>
            ) : (
              <StageCover track={track} size={size} />
            )}
            <motion.div {...rise} transition={{ ...SPRING, delay: 0.03 }} style={{ width: size }}>
              <SongName track={track} />
            </motion.div>
            {details && (
              <motion.div {...rise} transition={{ ...SPRING, delay: 0.06 }} style={{ width: size }}>
                <Readings track={track} />
              </motion.div>
            )}
          </div>
          {/* on the sea the cover crosses this place on its way over: the words come once it has gone by */}
          <motion.div {...rise} transition={{ ...SPRING, delay: atSea ? 0.2 : 0.06 }} className="h-full">
            <Column shown={showLyrics} width={lyricsWidth}>
              <Tile label="Lyrics" className="h-full px-8 pb-5 pt-5">
                <LyricsView track={track} />
              </Tile>
            </Column>
          </motion.div>
          <motion.div {...rise} transition={{ ...SPRING, delay: atSea ? 0.14 : 0.1 }} className="h-full">
            <Column shown={showSide} width={side}>
              <SideColumn track={track} expanded={queueOpen} onToggle={() => setQueueOpen(!queueOpen)} />
            </Column>
          </motion.div>
        </div>
      ) : (
        <div className="absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="font-display text-[28px] font-bold tracking-[-0.03em]">Nothing playing</p>
            <p className="mt-2 text-[14px] font-medium text-ink-2">Pick a song to start</p>
          </div>
        </div>
      )}

      <AnimatePresence>{(showLyrics || karaoke) && edgeLight && <WindowEdgeLight key="edge-light" palette={palette} />}</AnimatePresence>
    </div>
  );
}

export function FullscreenPlayer() {
  const open = useView((s) => s.fullscreen);
  return createPortal(<AnimatePresence>{open && <Fullscreen />}</AnimatePresence>, document.body);
}
