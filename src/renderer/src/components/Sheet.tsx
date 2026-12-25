import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { navigate, useNav } from "@/nav/store";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { QUEUE_SPACE } from "@/sea/SeaStage";
import { SeaSpot } from "@/sea/SeaSpot";
import { useAtSea } from "@/sea/store";
import { cn } from "@/lib/cn";

// Every page but Home: a pane of glass over the sea. In a window with the room for it, the song that's playing stands
// on the sea beside it.

const TOP = 60;
const GAP = 12;

function useWindow(): { width: number; height: number } {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const measure = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return size;
}

/** the page keeps its scroll while the app is in the tray, so it comes back at the same place */
const scrolls = { index: -1, top: 0 };

export function Sheet({ page, children }: { page: string; children: ReactNode }) {
  const index = useNav((s) => s.index);
  const length = useNav((s) => s.stack.length);
  const queueOpen = usePlayer((s) => s.queueOpen);
  const track = useCurrentTrack();
  const atSea = useAtSea();
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const { width, height } = useWindow();
  // with the sea switched off Home is a page like the others, and has nowhere further to go back to
  const atHome = useNav((s) => s.route.name === "home");
  const right = queueOpen ? QUEUE_SPACE : GAP;
  const beside = atSea && !!track && width - right >= 1180 ? Math.round(Math.min(430, (width - right) * 0.285)) : 0;
  const size = Math.round(Math.min(beside - 86, height * 0.44));

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = scrolls.index === index ? scrolls.top : 0;
    scrolls.index = index;
    setScrolled(el.scrollTop > 8);
  }, [index]);

  const arrow = (label: string, icon: ReactNode, onClick: () => void, off: boolean) => (
    <button onClick={onClick} disabled={off} aria-label={label} title={label} className="pressable grid size-9 place-items-center rounded-full text-ink hover:bg-white/[0.1] disabled:text-ink-3 disabled:opacity-50 disabled:hover:bg-transparent">
      {icon}
    </button>
  );
  return (
    <>
      {beside > 0 && track && (
        <div className="absolute left-0 grid place-items-center" style={{ top: TOP, bottom: "var(--dock)", width: beside + GAP, paddingBottom: height * 0.07 }}>
          <SeaSpot track={track} size={size} />
        </div>
      )}
      <motion.main
        initial={{ opacity: 0, y: 60, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 29, mass: 0.9, opacity: { duration: 0.18 } }}
        className="glass pointer-events-auto absolute overflow-hidden rounded-[28px] transition-[left,right] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{ top: TOP, bottom: "calc(var(--dock) + 4px)", left: beside ? beside + GAP : GAP, right }}
      >
        <div
          ref={scroller}
          onScroll={(e) => {
            scrolls.top = e.currentTarget.scrollTop;
            setScrolled(e.currentTarget.scrollTop > 8);
          }}
          className="absolute inset-0 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]"
        >
          <motion.div
            key={page}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ opacity: { duration: 0.24, ease: "easeOut" }, y: { type: "spring", stiffness: 260, damping: 32, mass: 0.8 } }}
            className="relative min-h-full pb-[calc(24px+var(--tile-room,0px))]"
          >
            {children}
          </motion.div>
        </div>
        {/* the page darkens as it goes under the buttons */}
        <div aria-hidden className={cn("pointer-events-none absolute inset-x-0 top-0 h-[76px] bg-gradient-to-b from-[rgb(var(--glass-rgb)/0.96)] via-[rgb(var(--glass-rgb)/0.6)] to-transparent transition-opacity duration-300", scrolled ? "opacity-100" : "opacity-0")} />
        <div className="absolute left-3 top-3 flex items-center gap-0.5">
          {arrow("Go back", <ChevronLeft className="size-5" strokeWidth={2.2} />, () => useNav.getState().back(), index === 0)}
          {arrow("Go forward", <ChevronRight className="size-5" strokeWidth={2.2} />, () => useNav.getState().forward(), index >= length - 1)}
        </div>
        {!atHome && <div className="absolute right-4 top-3">{arrow("Back to Home", <X className="size-[18px]" strokeWidth={2.2} />, () => navigate({ name: "home" }), false)}</div>}
      </motion.main>
    </>
  );
}
