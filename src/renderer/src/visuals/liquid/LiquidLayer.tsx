import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { currentItem } from "@/player/queue";
import { usePlayer } from "@/player/store";
import { artAt } from "@/lib/art";
import { blend, FLIGHT, flightAt, floodAt, openingAt, OPENING_END, POUR, runFrames, SPLASH, splash, Spring, stepAll, stepBead, type Bead, type Point } from "./motion";
import { liquidFailed, liquidReady, onLiquid, paintLiquid, shrinkLiquid, wakeLiquid, type LiquidScene } from "./painter";

// The lava that moves over the whole window: the logo when Vyse Music opens, which floods the window and runs away into
// the player while its play shape becomes the play button, and a song's cover flying from where you clicked into the
// player. Nothing of it exists while nothing moves, and it never catches the mouse.

interface Flight {
  id: number;
  from: Point;
  art: string;
}

interface LiquidStore {
  /** a cover is on its way: the player keeps showing the last one until it lands */
  flight: Flight | null;
  /** counts landings, so the player's cover can give under each */
  landings: number;
  opened: boolean;
  /** the logo has let go: what's under it comes up */
  poured: boolean;
}

export const useLiquid = create<LiquidStore>(() => ({ flight: null, landings: 0, opened: false, poured: false }));

/** where the player shows its cover, for flights to land on */
export const COVER_SPOT = "data-cover-spot";
/** what the logo's play shape runs to: the play button, or the welcome screen's main button */
export const PANE = "data-pane";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** a song that starts this soon after a click came from it */
const CLICK_MS = 900;

/** sends covers flying: watches where you click and which song starts */
export function connectFlights(): () => void {
  let press: { at: Point; when: number } | null = null;
  const onDown = (e: PointerEvent) => {
    const from = e.target as Element | null;
    // the player's own buttons change the song where it is; the queue is right beside it
    press = from?.closest?.("footer, [data-no-flight]") ? null : { at: { x: e.clientX, y: e.clientY }, when: performance.now() };
  };
  window.addEventListener("pointerdown", onDown, { capture: true, passive: true });
  let next = 1;
  const stop = usePlayer.subscribe((s, before) => {
    if (s.queue === before.queue) return;
    const track = currentItem(s.queue)?.track;
    if (!track || track.id === currentItem(before.queue)?.track.id) return;
    const click = press;
    press = null;
    if (!click || performance.now() - click.when > CLICK_MS || !track.artwork || !liquidReady() || document.hidden || calm()) return;
    useLiquid.setState({ flight: { id: next++, from: click.at, art: artAt(track.artwork, 180) } });
  });
  return () => {
    window.removeEventListener("pointerdown", onDown, { capture: true });
    stop();
  };
}

const rectOf = (selector: string) => document.querySelector(selector)?.getBoundingClientRect() ?? null;

/** a bead of a splash: every other one is clear water */
const beadDrop = (b: Bead, i: number) => ({ x: b.x, y: b.y, w: b.radius, h: b.radius, r: b.radius, stretch: [b.vx / 900, b.vy / 900] as [number, number], water: i % 2 === 0 });

function FlightLayer({ flight }: { flight: Flight }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const cover = useRef<HTMLImageElement>(null);
  const [end] = useState(() => rectOf(`[${COVER_SPOT}]`));
  // only the part of the window it crosses is drawn
  const [area] = useState(() => {
    if (!end) return null;
    const to = { x: end.x + end.width / 2, y: end.y + end.height / 2 };
    const left = Math.max(0, Math.min(flight.from.x, to.x) - 90);
    const top = Math.max(0, Math.min(flight.from.y, to.y) - 150);
    return { to, left, top, width: Math.min(window.innerWidth, Math.max(flight.from.x, to.x) + 90) - left, height: Math.min(window.innerHeight, Math.max(flight.from.y, to.y) + 80) - top };
  });

  useEffect(() => {
    const land = () => useLiquid.setState((s) => (s.flight?.id === flight.id ? { flight: null, landings: s.landings + 1 } : s));
    if (!end || !area) return land();
    let t = 0;
    let landed = false;
    let beads: Bead[] = [];
    let rim = 1;
    const stop = runFrames((dt) => {
      t += dt;
      const at = flightAt(flight.from, area.to, end.width, t);
      const drops: LiquidScene["drops"] = [];
      if (t >= FLIGHT && !landed) {
        landed = true;
        beads = splash({ x: area.to.x, y: end.top + 6 }, 4, 300, area.to);
      }
      if (landed) rim = Math.max(0, rim - dt * 4);
      const half = at.half + 4 * rim;
      const corner = blend(18, half, at.round);
      if (rim > 0) drops.push({ x: at.x, y: at.y, w: half, h: half, r: corner, stretch: at.stretch });
      beads = beads.filter((b) => stepBead(b, dt));
      drops.push(...beads.map(beadDrop));
      paintLiquid(canvas.current, { ...area, drops, hot: 0.3, shadow: 0.35, glow: 0.3 });
      const img = cover.current;
      if (img) {
        const inner = Math.max(0, at.half - (landed ? 0 : 3 * at.round));
        img.style.transform = `translate(${at.x - end.width / 2}px, ${at.y - end.height / 2}px) scale(${(inner * 2) / end.width})`;
        img.style.borderRadius = `${blend(14, end.width / 2, at.round)}px`;
        img.style.opacity = "1";
      }
      if (landed && beads.length === 0 && rim === 0) {
        land();
        return false;
      }
      return true;
    });
    return () => {
      stop();
      setTimeout(shrinkLiquid, 400);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!end || !area) return null;
  return (
    <>
      <canvas ref={canvas} className="absolute max-w-none" style={{ left: area.left, top: area.top, width: area.width, height: area.height }} />
      <img ref={cover} src={flight.art} alt="" referrerPolicy="no-referrer" className="absolute left-0 top-0 object-cover opacity-0" style={{ width: end.width, height: end.height }} />
    </>
  );
}

/** waits this long for the lava before opening without it */
const PATIENCE_MS = 1200;
const SPEED = 1.25;

function OpeningLayer({ onDone }: { onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [night, setNight] = useState(true);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let over = false;
    const leave = () => {
      if (over) return;
      over = true;
      setLeaving(true);
      setTimeout(onDone, 260);
    };
    const start = () => {
      if (over || stop) return;
      stop = play();
    };
    const play = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const middle = { x: width / 2, y: height * 0.44 };
      const reach = Math.hypot(width / 2, height * 0.56);
      let t = 0;
      let beads: Bead[] = [];
      // the logo's play shape, once it lets go
      let play: Record<"x" | "y" | "w" | "h", Spring> | null = null;
      return runFrames((dt) => {
        const step = dt * SPEED;
        const before = t;
        t += step;
        if (before < SPLASH && t >= SPLASH) beads = splash(middle, 7, 520, middle);
        if (before < POUR && t >= POUR) {
          setNight(false);
          useLiquid.setState({ poured: true });
          // only now is there a page to find the button on
          const to = rectOf(`[${PANE}="play"]`) ?? rectOf(`[${PANE}="player"]`);
          const spring = (from: number, target: number, stiffness: number, damping: number) => Object.assign(new Spring(from, stiffness, damping), { target });
          const half = to ? { w: to.width / 2, h: to.height / 2 } : { w: 26, h: 26 };
          play = {
            x: spring(middle.x, to ? to.x + half.w : width / 2, 92, 15),
            y: spring(middle.y, to ? to.y + half.h : height - 46, 74, 14),
            w: spring(24, half.w, 190, 19),
            h: spring(24, half.h, 190, 19),
          };
        }
        if (play) stepAll(Object.values(play), step);
        beads = beads.filter((b) => stepBead(b, step));
        const at = openingAt(t, reach);
        const scene: LiquidScene = { width, height, time: t, hot: 0.95, glow: 0.4, shadow: 0.3, drops: beads.map((b, i) => ({ ...beadDrop(b, i), water: true })) };
        if (at.gone) scene.flood = floodAt(at.drained, height);
        else scene.logo = { ...middle, size: 300, ringsOff: at.ringsOff, disc: at.disc, rings: at.rings, playOff: at.playOff };
        if (play) {
          const [w, h] = [Math.max(4, play.w.value), Math.max(4, play.h.value)];
          const rush = [play.x.speed / 1500, play.y.speed / 1500] as [number, number];
          // a drop that's rushing is round; it takes the button's shape as it gets there
          const fast = Math.hypot(...rush) > 0.05;
          scene.drops!.push({ x: play.x.value, y: play.y.value, w: fast ? Math.min(w, h) : w, h: fast ? Math.min(w, h) : h, r: Math.min(w, h), stretch: fast ? rush : undefined });
        }
        paintLiquid(canvas.current, scene, Math.min(1.25, window.devicePixelRatio));
        if (t < OPENING_END) return true;
        leave();
        return false;
      });
    };
    const ready = () => (liquidReady() ? start() : liquidFailed() && leave());
    const unwatch = onLiquid(ready);
    wakeLiquid();
    ready();
    const patience = setTimeout(() => !stop && leave(), PATIENCE_MS);
    // in a hurry: a click or a key goes straight in
    window.addEventListener("pointerdown", leave, { capture: true });
    window.addEventListener("keydown", leave, { capture: true });
    return () => {
      over = true;
      unwatch();
      stop?.();
      clearTimeout(patience);
      window.removeEventListener("pointerdown", leave, { capture: true });
      window.removeEventListener("keydown", leave, { capture: true });
      setTimeout(shrinkLiquid, 400);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="absolute inset-0 transition-opacity duration-[240ms]" style={{ opacity: leaving ? 0 : 1 }}>
      {night && <div className="absolute inset-0 bg-bg bg-[radial-gradient(70%_60%_at_50%_112%,color-mix(in_srgb,var(--lava-2)_46%,transparent),transparent_72%)]" />}
      <canvas ref={canvas} className="absolute inset-0 size-full" />
    </div>
  );
}

/** the window's own layer of lava, above everything */
export function LiquidLayer() {
  const flight = useLiquid((s) => s.flight);
  const opened = useLiquid((s) => s.opened);
  const still = calm();
  useEffect(() => {
    if (still) useLiquid.setState({ opened: true, poured: true });
    wakeLiquid();
  }, [still]);
  const opening = !opened && !still;
  if (!flight && !opening) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[70] overflow-hidden">
      {opening && <OpeningLayer onDone={() => useLiquid.setState({ opened: true, poured: true })} />}
      {flight && <FlightLayer key={flight.id} flight={flight} />}
    </div>
  );
}
