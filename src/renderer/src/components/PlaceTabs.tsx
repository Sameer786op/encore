import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { runFrames, splash, Spring, stepAll, stepBead, type Bead, type Blob } from "@/visuals/liquid/motion";
import { liquidReady, onLiquid, paintLiquid } from "@/visuals/liquid/painter";

// The places along the top. A drop of lava lies under the one you're at; it runs to the next one with a bead on its
// tail, and throws up a little water as it lands.

/** room round the names for the lava's glow, and for the water it throws up as it lands on the first or the last of them */
const PAD = { x: 54, y: 54 };
/** how long the drop takes to come to rest */
const RUN_S = 1.2;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Place {
  id: string;
  label: string;
  /** something new is waiting there: what it is */
  dot?: string | false;
  onGo: () => void;
}

export function PlaceTabs({ places, at }: { places: Place[]; at: string }) {
  const nav = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<Box | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const [painted, setPainted] = useState(false);

  const box = (): Box | null => {
    const el = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    return el ? { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2, w: el.offsetWidth / 2, h: el.offsetHeight / 2 } : null;
  };
  const paint = (drops: (Blob & { water?: boolean })[]) => {
    const el = nav.current;
    if (!el) return;
    setPainted(paintLiquid(canvas.current, { width: el.offsetWidth + PAD.x * 2, height: el.offsetHeight + PAD.y * 2, left: -PAD.x, top: -PAD.y, drops, hot: 1, reach: 28, shadow: 0, glow: 0.36 }));
  };
  const rest = () => {
    last.current = box();
    paint(last.current ? [{ ...last.current, r: last.current.h }] : []);
  };

  useLayoutEffect(() => {
    const from = last.current;
    const to = box();
    stop.current?.();
    stop.current = null;
    if (!from || !to || !liquidReady() || matchMedia("(prefers-reduced-motion: reduce)").matches) return rest();
    last.current = to;
    const spring = (a: number, b: number, stiffness: number, damping: number) => {
      const s = new Spring(a, stiffness, damping);
      s.target = b;
      return s;
    };
    // a long way to go would carry it well past the name it stops at, and over the edge of the picture it's painted in
    const far = Math.min(4, Math.max(0, Math.abs(to.x - from.x) - 180) / 66);
    const drop = { x: spring(from.x, to.x, 330, 25 + far), w: spring(from.w, to.w, 330, 25), h: spring(from.h, to.h, 330, 17) };
    drop.h.speed = -Math.min(260, Math.abs(to.x - from.x) * 1.6);
    const tail = spring(from.x, to.x, 120, 18);
    let t = 0;
    let beads: Bead[] | null = null;
    stop.current = runFrames((dt) => {
      t += dt;
      stepAll([...Object.values(drop), tail], dt);
      // it has got there: the way it came is where the water goes on to
      if (!beads && Math.abs(drop.x.value - to.x) < 10) {
        const way = Math.sign(to.x - from.x);
        beads = splash({ x: to.x + way * to.w * 0.7, y: to.y - to.h * 0.5 }, 4, 150, { x: to.x, y: to.y });
        for (const b of beads) Object.assign(b, { vx: b.vx * 0.5 + way * 90, radius: 1.8 + (b.radius % 3) });
      }
      beads = beads && beads.filter((b) => stepBead(b, dt));
      const h = Math.max(4, drop.h.value);
      const behind = Math.min(1, Math.abs(tail.value - to.x) / 40);
      paint([
        { x: drop.x.value, y: to.y, w: Math.max(4, drop.w.value), h, r: h },
        ...(behind > 0.1 ? [{ x: tail.value, y: to.y, w: to.h * 0.52 * behind, h: to.h * 0.52 * behind, r: to.h * 0.52 * behind }] : []),
        ...(beads ?? []).map((b) => ({ x: b.x, y: b.y, w: b.radius, h: b.radius, r: b.radius, water: true })),
      ]);
      if (t < RUN_S) return true;
      stop.current = null;
      rest();
      return false;
    });
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const again = () => !stop.current && rest();
    const watch = onLiquid(again);
    const size = new ResizeObserver(again);
    if (nav.current) size.observe(nav.current);
    window.addEventListener("resize", again);
    return () => {
      watch();
      size.disconnect();
      window.removeEventListener("resize", again);
      stop.current?.();
      stop.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // a name turns dark when the lava gets to it, not when it's pressed: on the bare page it couldn't be read
  const tab = ({ id, label, dot, onGo }: Place): ReactNode => (
    <button
      key={id}
      onClick={onGo}
      aria-label={label}
      aria-current={id === at ? "page" : undefined}
      aria-description={dot || undefined}
      title={dot || undefined}
      className={cn("relative h-[38px] whitespace-nowrap rounded-full px-[18px] text-[15px] font-bold transition-colors", id === at ? "text-on-lava delay-[130ms] duration-150" : "text-ink-2 duration-75 hover:text-ink", id === at && !painted && "molten")}
    >
      {label}
      {dot && id !== at && <span aria-hidden className="absolute right-2 top-1.5 size-2 rounded-full bg-accent" />}
    </button>
  );
  return (
    <nav ref={nav} aria-label="Places" className="no-drag relative flex items-center gap-1.5">
      <canvas ref={canvas} aria-hidden className="pointer-events-none absolute max-w-none" style={{ left: -PAD.x, top: -PAD.y, width: `calc(100% + ${PAD.x * 2}px)`, height: `calc(100% + ${PAD.y * 2}px)` }} />
      {places.map(tab)}
    </nav>
  );
}
