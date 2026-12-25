import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { OFFICIAL_HOST, officialUrl, useOfficial } from "@/player/official";
import { GAP, ROOMY, STRIP, tilePlace } from "@/player/officialPlace";
import { attachOfficial, setOfficialAway, usePlayer } from "@/player/store";
import { QUEUE_SPACE } from "@/sea/SeaStage";
import { useSea } from "@/sea/store";
import { openModal, useModal } from "@/ui/modal";
import { useView } from "@/ui/view";
import { ServiceIcon } from "./ServiceIcon";

// YouTube's own player, on screen while it plays: where the page keeps a place for the playing cover, or in the
// corner. Nothing of Vyse Music's goes on top of it, as YouTube asks; dialogs move over for it (--tile-left and
// --tile-right), and when there's no room for that it waits underneath. A page it stands in front of gets room to
// scroll its last lines clear of it (--tile-room).

function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const measure = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return size;
}

export function OfficialTile() {
  const opened = useOfficial((s) => s.opened);
  const track = useOfficial((s) => s.track);
  const spot = useSea((s) => s.spots[s.spots.length - 1]?.spot ?? null);
  const queueOpen = usePlayer((s) => s.queueOpen);
  const fullscreen = useView((s) => s.fullscreen);
  const modal = useModal((s) => s.modal);
  const size = useWindowSize();
  const place = tilePlace({ ...size, dock: 100 }, spot, queueOpen && !fullscreen ? QUEUE_SPACE : 0, fullscreen);
  const covered = !!modal && size.width < ROOMY;
  const shown = !!opened;

  // dialogs and messages stand beside it
  useEffect(() => {
    const root = document.documentElement.style;
    const room = shown && !covered ? place.width + GAP * 2 : 0;
    root.setProperty("--tile-left", `${place.side === "left" ? room : 0}px`);
    root.setProperty("--tile-right", `${place.side === "right" ? room : 0}px`);
    root.setProperty("--tile-room", `${shown && place.side === "right" ? Math.round((place.width * 9) / 16) + STRIP + GAP : 0}px`);
    return () => {
      root.removeProperty("--tile-left");
      root.removeProperty("--tile-right");
      root.removeProperty("--tile-room");
    };
  }, [shown, covered, place.side, place.width]);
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
          className={`glass-menu pointer-events-auto absolute left-0 top-0 overflow-hidden rounded-[22px] ${covered ? "z-30" : "z-[46]"}`}
          style={{ width: place.width }}
          initial={{ opacity: 0, x: place.x, y: place.y + 60 }}
          animate={{ opacity: 1, x: place.x, y: place.y }}
          exit={{ opacity: 0, y: place.y + 40, transition: { duration: 0.2 } }}
          transition={{ type: "spring", stiffness: 260, damping: 28 }}
        >
          <iframe
            ref={frame}
            src={officialUrl(opened)}
            title={track ? `${track.title} on YouTube` : "YouTube's player"}
            allow={`autoplay ${OFFICIAL_HOST}; encrypted-media ${OFFICIAL_HOST}; fullscreen ${OFFICIAL_HOST}`}
            referrerPolicy="strict-origin-when-cross-origin"
            className="block w-full border-0 bg-black"
            style={{ height: Math.round((place.width * 9) / 16) }}
          />
          <div className="flex h-[44px] items-center gap-2.5 pl-3.5 pr-1.5 text-[13px] font-semibold">
            <ServiceIcon service="youtube" className="size-[18px] shrink-0" />
            <span className="min-w-0 flex-1 truncate text-ink-2">Playing in YouTube's own player</span>
            <button onClick={() => openModal({ kind: "connect-youtube", song: track ?? undefined, official: true })} className="pressable h-8 shrink-0 rounded-full px-3 text-ink hover:bg-white/10">
              Why?
            </button>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
