import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Import, LoaderCircle, Play, RefreshCw, Search, X } from "lucide-react";
import { useMoodMix } from "@/components/MoodPicker";
import { SEARCH_INPUT_ID } from "@/components/TopBar";
import { cn, isTyping } from "@/lib/cn";
import { navigate } from "@/nav/store";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { newest } from "@/rewind/HighlightsCard";
import { monthName, useRewind } from "@/rewind/store";
import { useMenu } from "@/ui/menu";
import { useModal } from "@/ui/modal";
import { useView } from "@/ui/view";
import { pickCover } from "./SeaStage";
import type { SeaItem, Shelf } from "./shelves";
import { sea, toFront, toShelf, useSea } from "./store";

// What's written over the sea on Home: the shelves' names along the top, the way Zune and Windows Phone set them, and
// under the cover in front what it is and what you can do with it.

const SPRING = { type: "spring", stiffness: 380, damping: 34 } as const;

/** the names of the shelves; the one you're at leads, with the one before it still in sight */
function Shelves({ shelves, at }: { shelves: Shelf[]; at: number }) {
  const row = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const turned = useRef(0);
  useLayoutEffect(() => {
    const el = row.current;
    const place = () => {
      const here = el?.children[at] as HTMLElement | undefined;
      const before = el?.children[at - 1] as HTMLElement | undefined;
      if (!el || !here) return;
      const most = Math.max(0, el.scrollWidth - el.parentElement!.clientWidth + 60);
      setX(-Math.min(most, before ? before.offsetLeft : 0));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [at, shelves]);
  return (
    <div
      onWheel={(e) => {
        turned.current += (e.deltaY || e.deltaX) / 90;
        const by = Math.trunc(turned.current);
        if (!by) return;
        turned.current -= by;
        toShelf(shelves[Math.max(0, Math.min(shelves.length - 1, at + Math.sign(by)))].id);
      }}
      className="pointer-events-auto absolute inset-x-0 top-[58px] overflow-hidden pl-7 [mask-image:linear-gradient(to_right,transparent,black_24px,black_82%,transparent)]"
    >
      <motion.div ref={row} role="tablist" aria-label="Shelves" initial={false} animate={{ x }} transition={SPRING} className="flex w-max gap-7 py-1">
        {shelves.map((shelf, i) => (
          <button
            key={shelf.id}
            role="tab"
            aria-selected={i === at}
            // the arrow keys go between shelves; Tab goes on to what's on this one
            tabIndex={i === at ? 0 : -1}
            onClick={() => toShelf(shelf.id)}
            className={cn("whitespace-nowrap rounded-[8px] font-display text-[27px] font-bold leading-[1.25] tracking-[-0.045em] transition-colors duration-300", i === at ? "text-ink" : "text-ink/50 hover:text-ink/80")}
          >
            {shelf.name}
          </button>
        ))}
      </motion.div>
    </div>
  );
}

/** the cover in front: its name, and playing or opening it. The song that plays says all this in the player already */
function Caption({ item, shelf, index }: { item: SeaItem; shelf: Shelf; index: number }) {
  const { start, building } = useMoodMix();
  const making = !!item.mood && building?.id === item.mood.id;
  const play = item.mood ? () => void start(item.mood!) : item.play;
  return (
    <motion.div
      initial={{ opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.12 } }}
      transition={{ ...SPRING, delay: 0.06 }}
      onContextMenu={undefined}
      className="glass-menu pointer-events-auto flex max-w-[min(620px,90vw)] items-center gap-4 rounded-full py-2 pl-6 pr-2"
      data-front={`${shelf.id}:${index}`}
    >
      <div className="min-w-0 leading-tight">
        <b title={item.title} className="block truncate font-display text-[15.5px] font-semibold tracking-[-0.02em]">
          {item.title}
        </b>
        {item.sub && <span className="mt-0.5 block truncate text-[13px] font-medium text-ink-2">{item.sub}</span>}
      </div>
      <div className="flex shrink-0 gap-1.5">
        {play && (
          <button onClick={play} disabled={!!building} aria-label={item.mood ? `Start a ${item.title} mix` : `Play ${item.title}`} className="chrome pressable inline-flex h-10 items-center gap-2 rounded-full pl-4 pr-5 text-[14px] font-bold disabled:cursor-default">
            {making ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-4" fill="currentColor" strokeWidth={0} />}
            {making ? "Making it" : item.mood ? "Start mix" : "Play"}
          </button>
        )}
        {item.open && !item.track && (
          <button onClick={item.open} aria-label={`Open ${item.title}`} className="glass-control pressable inline-flex h-10 items-center gap-1.5 rounded-full pl-4 pr-3.5 text-[14px] font-semibold">
            Open <ArrowRight className="size-4" />
          </button>
        )}
      </div>
    </motion.div>
  );
}

/** the name over a cover the pointer is on, on its way between the others */
function Pointed({ shelf }: { shelf: Shelf }) {
  const hover = useSea((s) => s.hover);
  const front = useSea((s) => s.front[shelf.id]) ?? shelf.start;
  const label = useRef<HTMLDivElement>(null);
  const item = hover >= 0 && hover !== front ? shelf.items[hover] : undefined;
  useEffect(() => {
    if (!item) return;
    let frame = requestAnimationFrame(function place() {
      const at = sea.world?.top(hover);
      const el = label.current;
      if (at && el) el.style.transform = `translate(${at.x.toFixed(1)}px,${Math.max(150, at.y).toFixed(1)}px) translate(-50%,-100%)`;
      frame = requestAnimationFrame(place);
    });
    return () => cancelAnimationFrame(frame);
  }, [item, hover]);
  return (
    <div ref={label} aria-hidden className={cn("glass-menu absolute left-0 top-0 max-w-[260px] rounded-[14px] px-3.5 py-1.5 text-center leading-tight transition-opacity duration-150", item ? "opacity-100" : "opacity-0")}>
      <b className="block truncate font-display text-[14px] font-semibold tracking-[-0.02em]">{item?.title}</b>
      <span className="block truncate text-[12.5px] text-ink-2">{item?.sub}</span>
    </div>
  );
}

/** a month's highlights, or the year's Wrap, waiting to be watched */
function HighlightChip() {
  const highlight = useRewind((s) => newest(s.list));
  if (!highlight) return null;
  const wrap = highlight.month === 0;
  const name = wrap ? `Your ${highlight.year} Wrap is here` : `${monthName(highlight.year, highlight.month)}, told in a story`;
  return (
    <motion.div initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING, delay: 0.5 }} data-highlights-card={highlight.period} className="glass-menu pointer-events-auto absolute right-5 top-[112px] flex items-center gap-3 rounded-full p-2 pl-3">
      {/* the cover in front needs the middle: a window too narrow for all of this shows the covers or the name, not both */}
      <span aria-hidden className="flex max-[1499px]:hidden max-[1299px]:flex">
        {highlight.artwork.slice(0, 3).map((src, i) => (
          <img key={src} src={src} alt="" draggable={false} className={cn("size-10 rounded-[11px] object-cover ring-2 ring-[rgb(var(--menu-rgb))]", i > 0 && "-ml-4")} />
        ))}
      </span>
      <b className="font-display text-[14.5px] font-semibold tracking-[-0.02em] max-[1299px]:hidden">{name}</b>
      <button onClick={() => useRewind.getState().show(highlight.period)} aria-label={`Watch: ${name}`} title={name} className="chrome pressable inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-bold">
        <Play className="size-3.5" fill="currentColor" strokeWidth={0} /> Watch
      </button>
      <button onClick={() => useRewind.getState().putAway(highlight.period)} aria-label="Put away" title="Put away (it stays in Your listening)" className="pressable grid size-9 place-items-center rounded-full text-ink-2 hover:bg-white/10 hover:text-ink">
        <X className="size-4" />
      </button>
    </motion.div>
  );
}

/** the first time, before there's anything of yours to stand here */
function Welcome() {
  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: 0.2 }} className="glass-menu pointer-events-auto flex max-w-[min(860px,94vw)] items-center gap-7 rounded-[34px] py-4 pl-8 pr-5">
      <div className="min-w-0">
        <h2 className="font-display text-[21px] font-bold leading-[1.15] tracking-[-0.04em]">All your music, and no ads.</h2>
        <p className="mt-1 text-[13.5px] font-medium leading-snug text-ink-2">Search for any song and press play, or bring in your playlists and history from Spotify, YouTube Music and Apple Music. Everything stays on this computer.</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          onClick={() => {
            navigate({ name: "search" });
            requestAnimationFrame(() => document.getElementById(SEARCH_INPUT_ID)?.focus());
          }}
          className="chrome pressable inline-flex h-11 items-center gap-2 rounded-full px-6 text-[14.5px] font-bold"
        >
          <Search className="size-4" /> Start searching
        </button>
        <button onClick={() => navigate({ name: "import" })} className="glass-control pressable inline-flex h-11 items-center gap-2 rounded-full px-6 text-[14.5px] font-semibold">
          <Import className="size-4" /> Import your music
        </button>
      </div>
    </motion.div>
  );
}

/** the shelf as a list of buttons, for the keyboard and for screen readers; the covers are only a picture of it */
function Listed({ shelf, front, playing }: { shelf: Shelf; front: number; playing: string | null }) {
  const from = Math.max(0, front - 10);
  return (
    <ul className="sr-only" aria-label={shelf.name}>
      {shelf.items.slice(from, front + 11).map((item, i) => (
        <li key={item.key}>
          <button tabIndex={from + i === front ? 0 : -1} aria-current={from + i === front} onClick={() => (item.mood ? toFront(shelf.id, from + i) : pickCover(shelf, from + i, playing))}>
            {item.title}
            {item.sub ? `, ${item.sub}` : ""}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** the arrow keys walk along the shelf and between shelves, and Enter picks the cover in front */
function useKeys(shelves: Shelf[], at: number, playing: string | null): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || isTyping(e.target) || useMenu.getState().menu || useModal.getState().modal || useView.getState().fullscreen) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("[role=slider],[role=menu],[role=dialog]")) return;
      const shelf = shelves[at];
      if (!shelf) return;
      const front = useSea.getState().front[shelf.id] ?? shelf.start;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") toFront(shelf.id, Math.max(0, Math.min(shelf.items.length - 1, front + (e.key === "ArrowRight" ? 1 : -1))));
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") toShelf(shelves[Math.max(0, Math.min(shelves.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))].id);
      // a shelf's name still has the focus after you clicked it, but it's the cover you mean by then
      else if (e.key === "Enter" && (!el || el === document.body || (el.getAttribute("role") === "tab" && el.getAttribute("aria-selected") === "true"))) pickCover(shelf, front, playing);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [shelves, at, playing]);
}

export function SeaHome({ shelves, shelf, isNew, refreshing, onRefresh }: { shelves: Shelf[]; shelf: Shelf | undefined; isNew: boolean; refreshing: boolean; onRefresh: () => void }) {
  const at = shelf ? shelves.indexOf(shelf) : 0;
  const front = useSea((s) => (shelf ? s.front[shelf.id] : undefined)) ?? shelf?.start ?? 0;
  const item = shelf?.items[front];
  const track = useCurrentTrack();
  const status = usePlayer((s) => s.status);
  const isPlaying = !!item?.track && item.track.id === track?.id;
  useKeys(shelves, at, track?.id ?? null);

  let under: ReactNode = null;
  if (isNew && status === "idle") under = <Welcome key="welcome" />;
  else if (item && shelf && !isPlaying) under = <Caption key={item.key} item={item} shelf={shelf} index={front} />;
  return (
    <main className="pointer-events-none absolute inset-0">
      <h1 className="sr-only">{shelf?.name ?? "Home"}</h1>
      {shelves.length > 0 && <Shelves shelves={shelves} at={at} />}
      <button
        onClick={onRefresh}
        disabled={refreshing}
        aria-label="Check for new songs"
        title="Ask YouTube Music for the newest songs now, and look for new releases from your artists"
        className="glass-control pressable pointer-events-auto absolute right-5 top-[62px] grid size-9 place-items-center rounded-full text-ink-2 hover:text-ink"
      >
        <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
      </button>
      <HighlightChip />
      {shelf && <Pointed shelf={shelf} />}
      {shelf && <Listed shelf={shelf} front={front} playing={track?.id ?? null} />}
      <div className="absolute inset-x-0 bottom-[calc(var(--dock)+14px)] grid place-items-center">
        <AnimatePresence mode="popLayout" initial={false}>
          {under}
        </AnimatePresence>
      </div>
    </main>
  );
}
