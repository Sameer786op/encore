import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { motion } from "motion/react";
import { useNav, type Route } from "@/nav/store";
import { usePlayer } from "@/player/store";
import { QUEUE_SPACE } from "@/sea/SeaStage";
import { heroHeight, useSea } from "@/sea/store";
import { cn } from "@/lib/cn";

// A page: the whole window between the strip along the top and the player. Every page but Home lies on plain ground;
// Home leaves the lake in sight at its top, and its rows slide up over it.

/** how far down each page you've been on was: going back, and opening the window from the tray, come back to that place */
const tops = new WeakMap<Route, number>();
/** how long a page may take to grow back to where it was, while its songs are on their way */
const GROW_MS = 2500;

/** whether the page you're on was further down when you left it */
export const comesBack = () => {
  const { stack, index } = useNav.getState();
  return (tops.get(stack[index]) ?? 0) > 0;
};

const MOVES = ["wheel", "pointerdown", "keydown"] as const;

/** a place's name in the strip, pressed while you're there, goes back to the top of it */
export const TO_TOP = "vyse:to-top";

export function Page({ page, children }: { page: string; children: ReactNode }) {
  const here = useNav((s) => s.stack[s.index]);
  const home = useNav((s) => s.route.name === "home");
  const queueOpen = usePlayer((s) => s.queueOpen);
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  const settle = (top: number) => {
    tops.set(here, top);
    setScrolled(top > 24);
    const under = home && top > heroHeight(window.innerHeight) - 90;
    const touched = home && top > 24;
    const before = useSea.getState();
    if (before.under !== under || before.touched !== touched) useSea.setState({ under, touched });
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const wanted = tops.get(here) ?? 0;
    el.scrollTop = wanted;
    settle(el.scrollTop);
    if (el.scrollTop >= wanted - 1) return;
    // not long enough yet: again as it grows, unless you move it yourself first
    const grown = new ResizeObserver(() => {
      el.scrollTop = wanted;
      if (el.scrollTop >= wanted - 1) stop();
    });
    const stop = () => {
      grown.disconnect();
      clearTimeout(timer);
      for (const kind of MOVES) el.removeEventListener(kind, stop);
    };
    const timer = setTimeout(stop, GROW_MS);
    grown.observe(el.firstElementChild!);
    for (const kind of MOVES) el.addEventListener(kind, stop, { passive: true });
    return stop;
  }, [here]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const up = () => scroller.current?.scrollTo({ top: 0, behavior: "smooth" });
    window.addEventListener(TO_TOP, up);
    return () => window.removeEventListener(TO_TOP, up);
  }, []);

  return (
    <main className={cn("pointer-events-auto absolute inset-0", !home && "ground")}>
      <div ref={scroller} onScroll={(e) => settle(e.currentTarget.scrollTop)} className="absolute inset-x-0 bottom-[var(--dock)] top-0 isolate overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
        <motion.div
          key={page}
          initial={home ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ opacity: { duration: 0.24, ease: "easeOut" }, y: { type: "spring", stiffness: 260, damping: 32, mass: 0.8 } }}
          // the queue lies over the right of the page, which makes room for it
          className={cn("relative min-h-full", !home && "pb-[calc(24px+var(--tile-room,0px))] pr-[var(--queue-room)] transition-[padding] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]")}
          style={{ "--queue-room": `${queueOpen ? QUEUE_SPACE - 12 : 0}px` } as CSSProperties}
        >
          {children}
        </motion.div>
      </div>
      {/* the page darkens as it goes under the strip */}
      <div aria-hidden className={cn("pointer-events-none absolute inset-x-0 top-0 h-[92px] bg-gradient-to-b from-bg from-55% to-transparent transition-opacity duration-300", scrolled ? "opacity-100" : "opacity-0")} />
    </main>
  );
}
