import { useLayoutEffect, useRef } from "react";
import type { Track } from "@shared/types";
import { trackMenu } from "@/components/trackMenu";
import { openMenu } from "@/ui/menu";
import { useView } from "@/ui/view";
import { keepSpot } from "./store";

// A place a page keeps free for the playing song's cover, which stands there on the lake behind it, or for the screen
// it becomes while YouTube's own player has the song (components/OfficialTile.tsx stands in it).

/** `at` is where it stands on the window, for a page that knows; without it the spot is found from the layout */
export function SeaSpot({ track, size, width = size, at, pane, className, onPlay }: { track: Track; size: number; width?: number; at?: { x: number; y: number }; pane?: string; className?: string; onPlay?: () => void }) {
  const box = useRef<HTMLButtonElement>(null);
  const spot = useRef<ReturnType<typeof keepSpot> | null>(null);
  const known = useRef(at);
  known.current = at;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const where = () => {
      if (known.current) return { ...known.current, width: el.offsetWidth, height: el.offsetHeight };
      // where it's laid out, not where an animation has it right now
      let x = 0;
      let y = 0;
      for (let over: HTMLElement | null = el; over; over = over.offsetParent as HTMLElement | null) {
        x += over.offsetLeft;
        y += over.offsetTop;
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
    for (let over: HTMLElement | null = el; over && over !== document.body; over = over.parentElement) observer.observe(over);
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
      data-pane={pane}
      onClick={() => (onPlay ? onPlay() : fullscreen ? useView.getState().closeFullscreen() : useView.getState().openFullscreen(true))}
      onContextMenu={(e) => openMenu(e, trackMenu(track))}
      aria-label={onPlay ? `Play ${track.title}` : fullscreen ? "Back to the app" : "Open the full-screen player"}
      className={`pointer-events-auto block shrink-0 rounded-[20px] ${className ?? ""}`}
      style={{ width, height: size }}
    />
  );
}
