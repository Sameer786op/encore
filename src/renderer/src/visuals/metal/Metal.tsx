import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";
import { runFrames, Spring, stepAll } from "./liquid";
import { onMetal, paintMetal, paintStill, type MetalScene } from "./painter";

// Pieces of liquid metal that sit in the page. Each is a small canvas painted once, over plain chrome that shows
// until the metal is ready (or for good, where there's no WebGL).

/** room round a shape for its soft edge and shadow */
const PAD = 8;
/** enough to read a black icon anywhere on it */
export const LIFT = 0.72;

/** a canvas that paints `scene` and paints it again when the look, the size or the screen's scale changes */
export function MetalCanvas({ scene, left, top, className, onPainted }: { scene: MetalScene; left: number; top: number; className?: string; onPainted?: (yes: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(scene);
  useLayoutEffect(() => {
    const draw = () => {
      if (paintStill(canvas.current, scene)) onPainted?.(true);
    };
    draw();
    window.addEventListener("resize", draw);
    const stop = onMetal(draw);
    return () => {
      window.removeEventListener("resize", draw);
      stop();
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvas} aria-hidden className={cn("pointer-events-none absolute max-w-none", className)} style={{ left, top, width: scene.width, height: scene.height }} />;
}

/** a rounded shape of metal, standing still */
export function MetalShape({ w, h, r, shadow = 0, lift = 0, spin, className }: { w: number; h: number; r: number; shadow?: number; lift?: number; spin?: number; className?: string }) {
  const [painted, setPainted] = useState(false);
  return (
    <span aria-hidden className={cn("pointer-events-none relative block shrink-0", className)} style={{ width: w, height: h }}>
      {!painted && <span className="chrome absolute inset-0" style={{ borderRadius: r }} />}
      <MetalCanvas scene={{ width: w + PAD * 2, height: h + PAD * 2, drops: [{ x: PAD + w / 2, y: PAD + h / 2, w: w / 2, h: h / 2, r }], shadow, lift, spin }} left={-PAD} top={-PAD} onPainted={setPainted} />
    </span>
  );
}

/**
 * The play button: a drop of metal that's round while the music waits and squares off while it plays. It gives
 * under a press, wobbles back, and its light follows the pointer. It's only drawn while it moves.
 */
export function MetalButton({ size, square, disabled, children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { size: number; square: boolean; children: ReactNode }) {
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
    if (paintMetal(canvas.current, { width: size + PAD * 2, height: size + PAD * 2, drops: [{ x: at, y: at, w, h, r: Math.min(w, h) * Math.min(1, springs.corner.value) }], shadow: 0, lift: LIFT, spin: springs.light.value })) setPainted(true);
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
    const again = onMetal(paint);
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
      className={cn("relative isolate grid shrink-0 place-items-center text-[#0a0b0e] transition-opacity duration-200 disabled:opacity-35", className)}
      style={{ width: size, height: size }}
    >
      {!painted && <span aria-hidden className="chrome absolute inset-0 -z-[1]" style={{ borderRadius: size }} />}
      <canvas ref={canvas} aria-hidden className="pointer-events-none absolute -z-[1] max-w-none" style={{ left: -PAD, top: -PAD, width: size + PAD * 2, height: size + PAD * 2 }} />
      {children}
    </button>
  );
}
