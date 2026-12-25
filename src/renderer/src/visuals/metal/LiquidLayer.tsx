import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useDoor } from "@/accounts/door";
import { currentItem } from "@/player/queue";
import { usePlayer } from "@/player/store";
import { artAt } from "@/lib/art";
import { blend, FLIGHT, flightAt, openingAt, OPENING_END, POUR, runFrames, splash, Spring, stepAll, stepBead, type Bead, type Blob, type Point } from "./liquid";
import { metalFailed, metalReady, onMetal, paintMetal, shrinkMetal, wakeMetal, type MetalScene } from "./painter";

// The metal that moves over the whole window: the logo when Vyse Music opens, which pours itself into the player
// and the sea, and a song's cover flying from where you clicked into the player. Nothing of it exists while
// nothing moves, and it never catches the mouse.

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
/** the panes the logo pours into */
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
    if (!click || performance.now() - click.when > CLICK_MS || !track.artwork || !metalReady() || document.hidden || calm()) return;
    useLiquid.setState({ flight: { id: next++, from: click.at, art: artAt(track.artwork, 180) } });
  });
  return () => {
    window.removeEventListener("pointerdown", onDown, { capture: true });
    stop();
  };
}

const rectOf = (selector: string) => document.querySelector(selector)?.getBoundingClientRect() ?? null;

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
      const drops: Blob[] = [];
      if (t >= FLIGHT && !landed) {
        landed = true;
        beads = splash({ x: area.to.x, y: end.top + 6 }, 4, 300, area.to);
      }
      if (landed) rim = Math.max(0, rim - dt * 4);
      const half = at.half + 4 * rim;
      const corner = blend(18, half, at.round);
      if (rim > 0) drops.push({ x: at.x, y: at.y, w: half, h: half, r: corner, stretch: at.stretch });
      beads = beads.filter((b) => stepBead(b, dt));
      for (const b of beads) drops.push({ x: b.x, y: b.y, w: b.radius, h: b.radius, r: b.radius, stretch: [b.vx / 900, b.vy / 900] });
      paintMetal(canvas.current, { ...area, drops, shadow: 0.35 });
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
      setTimeout(shrinkMetal, 400);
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

/** waits this long for the metal before opening without it */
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
      const k = Math.max(width, height) / 844;
      let t = 0;
      // one part of the logo runs down into the player, the other falls flat onto the sea
      let panes: { box: Record<"x" | "y" | "w" | "h" | "r", Spring> }[] = [];
      const pour = () => {
        const pool = { x: width * 0.29, y: height * 0.7, width: width * 0.42, height: 5 };
        // the welcome screen has words where the sea would be
        const places = [rectOf(`[${PANE}="player"]`), useDoor.getState().door === "open" ? null : pool];
        panes = places.flatMap((rect, i) => {
          if (!rect) return [];
          const stiff = [150, 118][i];
          const spring = (from: number, to: number, c = 21) => {
            const s = new Spring(from, stiff, c);
            s.target = to;
            return s;
          };
          return [{ box: { x: spring(middle.x, rect.x + rect.width / 2), y: spring(middle.y, rect.y + rect.height / 2), w: spring(26, rect.width / 2), h: spring(26, rect.height / 2), r: spring(110, rect.height / 2, 26) } }];
        });
      };
      return runFrames((dt) => {
        const before = t;
        t += dt * SPEED;
        if (before < POUR && t >= POUR) {
          pour();
          setNight(false);
          useLiquid.setState({ poured: true });
        }
        for (const p of panes) stepAll(Object.values(p.box), dt * SPEED);
        const at = openingAt(t);
        const scene: MetalScene = { width, height, metal: panes.length ? at.metal : 0, spin: at.spin, time: t };
        if (!at.gone) {
          scene.logo = { ...middle, size: 300, ringsOff: at.ringsOff, disc: at.disc, rings: at.rings, playOff: at.playOff };
          scene.drops = at.beads.map((b) => ({ x: middle.x + b.x * k, y: middle.y + b.y * k, w: b.radius, h: b.radius, r: b.radius }));
        }
        scene.bars = panes.map(({ box }) => {
          const w = Math.max(1, box.w.value);
          const h = Math.max(1, box.h.value);
          const rush = Math.min(1, (Math.abs(box.x.speed) + Math.abs(box.y.speed)) / 900);
          return { x: box.x.value, y: box.y.value, w, h, r: Math.max(1, Math.min(box.r.value, w, h)), reach: 9 + rush * 60 };
        });
        paintMetal(canvas.current, scene, Math.min(1.25, window.devicePixelRatio));
        if (t < OPENING_END) return true;
        over = true;
        onDone();
        return false;
      });
    };
    const ready = () => (metalReady() ? start() : metalFailed() && leave());
    const unwatch = onMetal(ready);
    wakeMetal();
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
      setTimeout(shrinkMetal, 400);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="absolute inset-0 transition-opacity duration-[240ms]" style={{ opacity: leaving ? 0 : 1 }}>
      <div className="absolute inset-0 bg-bg transition-opacity duration-500 ease-out" style={{ opacity: night ? 1 : 0 }} />
      <canvas ref={canvas} className="absolute inset-0 size-full" />
    </div>
  );
}

/** the window's own layer of liquid metal, above everything */
export function LiquidLayer() {
  const flight = useLiquid((s) => s.flight);
  const opened = useLiquid((s) => s.opened);
  const still = calm();
  useEffect(() => {
    if (still) useLiquid.setState({ opened: true, poured: true });
    wakeMetal();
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
