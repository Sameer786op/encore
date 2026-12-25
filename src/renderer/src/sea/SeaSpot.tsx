import { useLayoutEffect, useRef } from "react";
import type { Track } from "@shared/types";
import { trackMenu } from "@/components/trackMenu";
import { openMenu } from "@/ui/menu";
import { useView } from "@/ui/view";
import { keepSpot } from "./store";

// A place a page keeps free for the playing song's cover, which stands there on the sea behind it.

export function SeaSpot({ track, size, className }: { track: Track; size: number; className?: string }) {
  const box = useRef<HTMLButtonElement>(null);
  const spot = useRef<ReturnType<typeof keepSpot> | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const where = () => {
      // where it's laid out, not where an animation has it right now
      let x = 0;
      let y = 0;
      for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) {
        x += at.offsetLeft;
        y += at.offsetTop;
      }
      return { x, y, width: el.offsetWidth, height: el.offsetHeight };
    };
    spot.current = keepSpot(where());
    let last = "";
    const move = () => {
      const to = where();
      const key = JSON.stringify(to);
      if (key === last) return;
      last = key;
      spot.current?.move(to);
    };
    const observer = new ResizeObserver(move);
    // its place changes with what's beside it as well as with its own size
    for (let at: HTMLElement | null = el; at && at !== document.body; at = at.parentElement) observer.observe(at);
    window.addEventListener("resize", move);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", move);
      spot.current?.free();
      spot.current = null;
    };
  }, []);
  const fullscreen = useView((s) => s.fullscreen);
  return (
    <button
      ref={box}
      onClick={() => (fullscreen ? useView.getState().closeFullscreen() : useView.getState().openFullscreen(true))}
      onContextMenu={(e) => openMenu(e, trackMenu(track))}
      aria-label={fullscreen ? "Back to the app" : "Open the full-screen player"}
      className={`pointer-events-auto block shrink-0 rounded-[20px] ${className ?? ""}`}
      style={{ width: size, height: size }}
    />
  );
}
