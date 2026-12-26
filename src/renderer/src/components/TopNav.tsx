import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft } from "lucide-react";
import { isWaiting, useImports } from "@/imports/store";
import { isPlace, placeOf, type PlaceName } from "@/nav/place";
import { navigate, useNav } from "@/nav/store";
import { useUpdates } from "@/ui/updates";
import { useView } from "@/ui/view";
import { AccountChip } from "./AccountChip";
import { Logo } from "./Logo";
import { TO_TOP } from "./Page";
import { PlaceTabs } from "./PlaceTabs";
import { goSearch } from "./TopBar";

// The strip along the top of the window: the logo, the places by name, and who you are. What you heard last and the
// settings stand beside the Library; the rest of what's yours, your numbers, your files and bringing music in, is in it.

export function TopNav() {
  const route = useNav((s) => s.route);
  const at = useNav((s) => placeOf(s.stack, s.index));
  const waiting = useImports((s) => s.jobs.some(isWaiting));
  const updateReady = useUpdates((s) => s.state === "ready");
  const go = (name: PlaceName) => () => {
    useView.getState().closeFullscreen();
    if (name === "search") return goSearch();
    if (route.name === name) return void window.dispatchEvent(new Event(TO_TOP));
    navigate({ name });
  };
  const inside = !isPlace(route.name);
  return (
    <header className="drag pointer-events-auto absolute inset-x-0 top-0 z-30 flex h-[64px] items-center gap-3.5 pl-[26px] pr-[152px]">
      <button onClick={go("home")} aria-label="Vyse Music, Home" className="pressable no-drag shrink-0">
        <Logo className="size-[30px]" />
      </button>
      <PlaceTabs
        at={at}
        places={[
          { id: "home", label: "Home", onGo: go("home") },
          { id: "search", label: "Search", onGo: go("search") },
          { id: "library", label: "Library", dot: waiting && "Imported songs are waiting for you", onGo: go("library") },
          { id: "history", label: "Recently played", onGo: go("history") },
          { id: "settings", label: "Settings", dot: updateReady && "An update is ready", onGo: go("settings") },
        ]}
      />
      <AnimatePresence initial={false}>
        {inside && (
          <motion.button
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10, transition: { duration: 0.12 } }}
            onClick={() => useNav.getState().back()}
            aria-label="Go back"
            title="Go back (Alt + ←)"
            className="no-drag inline-flex h-[38px] items-center gap-1 rounded-full pl-2.5 pr-4 text-[14px] font-semibold text-ink-2 transition-colors hover:bg-ink/10 hover:text-ink"
          >
            <ChevronLeft className="size-[18px]" strokeWidth={2.3} /> Back
          </motion.button>
        )}
      </AnimatePresence>
      <div className="ml-auto flex items-center">
        <AccountChip />
      </div>
    </header>
  );
}
