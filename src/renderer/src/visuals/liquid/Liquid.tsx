import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";
import { runFrames, Spring, stepAll } from "./motion";
import { onLiquid, paintLiquid, paintStill, type LiquidScene } from "./painter";

// Pieces of lava that sit in the page. Each is a small canvas painted once, over the plain lava of styles.css, which
// shows until this is ready (or for good, where there's no WebGL).

/** room round a shape for its soft edge and the light it throws */
const PAD = 18;
const GLOW = 0.36;

/** a canvas that paints `scene` and paints it again when the look, the size or the screen's scale changes */
export function LiquidCanvas({ scene, left, top, className, onPainted }: { scene: LiquidScene; left: number; top: number; className?: string; onPainted?: (yes: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(scene);
  useLayoutEffect(() => {
    const draw = () => {
      if (paintStill(canvas.current, scene)) onPainted?.(true);
    };
    draw();
    window.addEventListener("resize", draw);
    const stop = onLiquid(draw);
    return () => {
      window.removeEventListener("resize", draw);
      stop();
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvas} aria-hidden className={cn("pointer-events-none absolute max-w-none", className)} style={{ left, top, width: scene.width, height: scene.height }} />;
}

/** a rounded shape of lava, standing still */
export function LiquidShape({ w, h, r, hot = 1, className }: { w: number; h: number; r: number; hot?: number; className?: string }) {
  const [painted, setPainted] = useState(false);
  return (
    <span aria-hidden className={cn("pointer-events-none relative block shrink-0", className)} style={{ width: w, height: h }}>
      {!painted && <span className="molten absolute inset-0" style={{ borderRadius: r }} />}
      <LiquidCanvas scene={{ width: w + PAD * 2, height: h + PAD * 2, drops: [{ x: PAD + w / 2, y: PAD + h / 2, w: w / 2, h: h / 2, r }], hot, shadow: 0, glow: GLOW }} left={-PAD} top={-PAD} onPainted={setPainted} />
    </span>
  );
}

/** lava that fills the button it's put in, however wide that is: `<LiquidFill r={25} />` as its first child */
export function LiquidFill({ r, hot = 1 }: { r: number; hot?: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [painted, setPainted] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize((s) => (s?.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={box} aria-hidden className="pointer-events-none absolute inset-0 -z-[1]">
      {!painted && <span className="molten absolute inset-0" style={{ borderRadius: r }} />}
      {size && size.w > 0 && (
        <LiquidCanvas
          scene={{ width: size.w + PAD * 2, height: size.h + PAD * 2, drops: [{ x: PAD + size.w / 2, y: PAD + size.h / 2, w: size.w / 2, h: size.h / 2, r: Math.min(r, size.h / 2) }], hot, shadow: 0, glow: GLOW }}
          left={-PAD}
          top={-PAD}
          onPainted={setPainted}
        />
      )}
    </span>
  );
}

/**
 * The play button: a drop of lava that's round while the music waits and squares off while it plays. It gives
 * under a press, wobbles back, and its light follows the pointer. It's only drawn while it moves.
 */
export function LiquidButton({ size, square, disabled, children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { size: number; square: boolean; children: ReactNode }) {
  const still = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [painted, setPainted] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const [springs] = useState(() => ({ wide: new Spring(1, 420, 17), tall: new Spring(1, 420, 17), corner: new Spring(square ? 0.62 : 1, 260, 20), light: new Spring(0, 90, 16) }));

  const paint = () => {
    const half = size / 2;
    const w = half * springs.wide.value;
    const h = half * springs.tall.value;
    const at = half + PAD;
    if (paintLiquid(canvas.current, { width: size + PAD * 2, height: size + PAD * 2, drops: [{ x: at, y: at, w, h, r: Math.min(w, h) * Math.min(1, springs.corner.value) }], shadow: 0, hot: 1, glow: GLOW, spin: springs.light.value })) setPainted(true);
  };
  const move = () => {
    if (still) {
      for (const s of Object.values(springs)) s.set(s.target);
      return paint();
    }
    stop.current ??= runFrames((dt) => {
      stepAll(Object.values(springs), dt);
      const done = Object.values(springs).every((s) => s.settled(0.004));
      if (done) {
        for (const s of Object.values(springs)) s.set(s.target);
        stop.current = null;
      }
      paint();
      return !done;
    });
  };

  useLayoutEffect(paint, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const again = onLiquid(paint);
    window.addEventListener("resize", paint);
    return () => {
      again();
      window.removeEventListener("resize", paint);
      stop.current?.();
      stop.current = null;
    };
  }, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  // the change of shape comes with a small wobble
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    springs.corner.target = square ? 0.62 : 1;
    springs.wide.speed += square ? 5 : -4;
    springs.tall.speed -= square ? 5 : -4;
    move();
  }, [square]); // eslint-disable-line react-hooks/exhaustive-deps

  const press = (down: boolean) => {
    springs.wide.target = down ? 1.05 : 1;
    springs.tall.target = down ? 0.84 : 1;
    move();
  };
  return (
    <button
      {...props}
      disabled={disabled}
      onPointerDown={() => press(true)}
      onPointerUp={() => press(false)}
      onPointerMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        springs.light.target = ((e.clientX - box.left) / box.width - 0.5) * 0.7;
        move();
      }}
      onPointerLeave={() => {
        springs.light.target = 0;
        press(false);
      }}
      className={cn("relative isolate grid shrink-0 place-items-center text-on-lava transition-opacity duration-200 disabled:opacity-35", className)}
      style={{ width: size, height: size }}
    >
      {!painted && <span aria-hidden className="molten absolute inset-0 -z-[1]" style={{ borderRadius: size }} />}
      <canvas ref={canvas} aria-hidden className="pointer-events-none absolute -z-[1] max-w-none" style={{ left: -PAD, top: -PAD, width: size + PAD * 2, height: size + PAD * 2 }} />
      {children}
    </button>
  );
}
