import { useCallback, useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { OFFICIAL_HOST, officialUrl, useOfficial } from "@/player/official";
import { dialogFits, GAP, tilePlace } from "@/player/officialPlace";
import { attachOfficial, setOfficialAway, usePlayer } from "@/player/store";
import { QUEUE_SPACE } from "@/sea/SeaStage";
import { useSea } from "@/sea/store";
import { useModal } from "@/ui/modal";
import { useView } from "@/ui/view";
import { useWindowSize } from "@/ui/windowSize";
import { artAt } from "@/lib/art";
import { cn } from "@/lib/cn";

// YouTube's own player, on screen while it plays: a screen standing exactly where the page keeps a place for the
// playing song, or a small one in the corner on pages without. Nothing of Vyse Music's goes on top of it, as YouTube
// asks; dialogs move over for it (--tile-left and --tile-right), and when there's no room for that it waits underneath.
// A page it stands in front of gets room to scroll its last lines clear of it (--tile-room).

/** the player's height (styles.css) */
const DOCK = 92;

/** a click in YouTube's frame takes the keyboard with it; this gives it back, so the player's shortcuts go on working.
 *  Someone who got there with Tab keeps it */
function useKeysBack(): void {
  useEffect(() => {
    let tabbed = 0;
    const onKey = (e: KeyboardEvent) => e.key === "Tab" && (tabbed = performance.now());
    const onBlur = () => setTimeout(() => document.activeElement instanceof HTMLIFrameElement && performance.now() - tabbed > 300 && document.activeElement.blur(), 0);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}

export function OfficialTile() {
  const opened = useOfficial((s) => s.opened);
  const loaded = useOfficial((s) => s.loaded);
  const track = useOfficial((s) => s.track);
  const spot = useSea((s) => s.spots[s.spots.length - 1]?.spot ?? null);
  const queueOpen = usePlayer((s) => s.queueOpen);
  const fullscreen = useView((s) => s.fullscreen);
  const modal = useModal((s) => s.modal);
  const size = useWindowSize();
  const place = tilePlace({ ...size, dock: DOCK }, spot, queueOpen && !fullscreen ? QUEUE_SPACE : 0);
  const covered = !!modal && !dialogFits(size, place);
  const shown = !!opened;
  useKeysBack();

  // dialogs and messages stand beside it
  const left = shown && !covered && place.kept ? place.x + place.width + GAP : 0;
  const right = shown && !covered && !place.kept ? size.width - place.x + GAP : 0;
  const under = shown && !place.kept ? place.height + GAP : 0;
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--tile-left", `${left}px`);
    root.setProperty("--tile-right", `${right}px`);
    root.setProperty("--tile-room", `${under}px`);
    return () => {
      root.removeProperty("--tile-left");
      root.removeProperty("--tile-right");
      root.removeProperty("--tile-room");
    };
  }, [left, right, under]);
  useEffect(() => {
    setOfficialAway("covered", shown && covered);
    return () => setOfficialAway("covered", false);
  }, [shown, covered]);
  // the frame keeps the address it opened with; later songs load into it
  const frame = useCallback((el: HTMLIFrameElement | null) => attachOfficial(el), []);

  return (
    <AnimatePresence>
      {opened && (
        <motion.section
          key="youtube"
          aria-label="YouTube's player"
          className={cn("pointer-events-auto absolute left-0 top-0 overflow-hidden bg-black", place.kept ? "rounded-[10px]" : "rounded-[16px] shadow-[0_0_0_1px_var(--ring),0_18px_50px_-12px_rgb(0_0_0/0.7)]", covered ? "z-30" : "z-[46]")}
          style={{ width: place.width, height: place.height }}
          initial={{ opacity: 0, x: place.x, y: place.y }}
          animate={{ opacity: 1, x: place.x, y: place.y }}
          exit={{ opacity: 0, transition: { duration: 0.25 } }}
          transition={{ type: "spring", stiffness: 260, damping: 30, opacity: { duration: 0.35 } }}
        >
          {/* the cover, until YouTube's page is there */}
          {track?.artwork && !loaded && <img src={artAt(track.artwork, 400)} alt="" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover" />}
          <iframe
            ref={frame}
            src={officialUrl(opened)}
            title={track ? `${track.title} on YouTube` : "YouTube's player"}
            allow={`autoplay ${OFFICIAL_HOST}; encrypted-media ${OFFICIAL_HOST}`}
            referrerPolicy="strict-origin-when-cross-origin"
            className={cn("relative block size-full border-0 transition-opacity duration-500", loaded ? "opacity-100" : "opacity-0")}
          />
        </motion.section>
      )}
    </AnimatePresence>
  );
}
