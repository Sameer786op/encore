import { useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { ChartColumnBig, Ellipsis, HardDrive, Heart, History, Import, Library, ListMusic, Plus, Settings, Sparkles, Waves } from "lucide-react";
import { isWaiting, useImports, useLocal } from "@/imports/store";
import { useLibrary } from "@/library/store";
import { navigate, useNav, type Route } from "@/nav/store";
import { cn } from "@/lib/cn";
import { openMenu, type MenuEntry } from "@/ui/menu";
import { openModal } from "@/ui/modal";
import { useUpdates } from "@/ui/updates";
import { toShelf } from "@/sea/store";
import { useView } from "@/ui/view";
import { AccountChip } from "./AccountChip";
import { Logo } from "./Logo";
import { SearchBox } from "./TopBar";

// The strip along the top of the window: the logo, the places you go most, everything else behind the dots, and
// search. A drop of metal lies under the place you're at and runs to the next one.

const PLACES: { route: Route; label: string; icon: ReactNode }[] = [
  { route: { name: "home" }, label: "Home", icon: <Waves className="size-[17px]" strokeWidth={2.1} /> },
  { route: { name: "library" }, label: "Library", icon: <Library className="size-[17px]" strokeWidth={2.1} /> },
  { route: { name: "liked" }, label: "Liked Songs", icon: <Heart className="size-[17px]" strokeWidth={2.1} /> },
  { route: { name: "listening" }, label: "Your listening", icon: <ChartColumnBig className="size-[17px]" strokeWidth={2.1} /> },
];
/** the other places, which light the dots up while you're there */
const REST = ["moments", "history", "local", "import", "import-job", "settings"];

const goTo = (route: Route) => {
  useView.getState().closeFullscreen();
  // Home again while you're on it: back to what's playing
  if (route.name === "home" && useNav.getState().route.name === "home") return toShelf("");
  navigate(route);
};

function rest(waiting: number, updateReady: boolean): MenuEntry[] {
  const { playlists, moments } = useLibrary.getState().snapshot;
  const files = useLocal.getState().state.tracks;
  const go = (route: Route) => () => goTo(route);
  return [
    { label: "Playlists", icon: ListMusic, submenu: [{ label: "New playlist", icon: Plus, onSelect: () => openModal({ kind: "create-playlist" }) }, "divider", ...playlists.map((p) => ({ label: p.name, onSelect: go({ name: "playlist", id: p.id }) }))] },
    { label: moments.length ? `Moments (${moments.length})` : "Moments", icon: Sparkles, onSelect: go({ name: "moments" }) },
    { label: "Recently played", icon: History, onSelect: go({ name: "history" }) },
    { label: files ? `Local files (${files})` : "Local files", icon: HardDrive, onSelect: go({ name: "local" }) },
    "divider",
    { label: waiting ? `Import (${waiting} waiting)` : "Import", icon: Import, onSelect: go({ name: "import" }) },
    { label: updateReady ? "Settings (update ready)" : "Settings", icon: Settings, onSelect: go({ name: "settings" }) },
  ];
}

export function TopNav() {
  const route = useNav((s) => s.route);
  const fullscreen = useView((s) => s.fullscreen);
  const jobs = useImports((s) => s.jobs);
  const waiting = jobs.filter(isWaiting).length;
  const updateReady = useUpdates((s) => s.state === "ready");
  const [menuAt, setMenuAt] = useState(0);
  const here = fullscreen ? "" : REST.includes(route.name) || route.name === "playlist" ? "rest" : route.name;
  const place = (key: string, label: string, icon: ReactNode, onClick: (e: React.MouseEvent) => void, more?: { dot?: boolean; text?: boolean }) => (
    <button
      key={key}
      onClick={onClick}
      aria-label={label}
      aria-current={here === key ? "page" : undefined}
      title={label}
      className={cn("pressable relative flex h-9 items-center gap-2 rounded-full px-3 text-[13.5px] font-semibold", here === key ? "text-[#0a0b0e]" : "text-ink-2 hover:text-ink")}
    >
      {here === key && (
        <motion.span layoutId="place" transition={{ type: "spring", stiffness: 430, damping: 32, mass: 0.8 }} className="absolute inset-0">
          <motion.span className="chrome absolute inset-0 rounded-full" initial={{ scaleX: 1.16, scaleY: 0.72 }} animate={{ scaleX: 1, scaleY: 1 }} transition={{ type: "spring", stiffness: 320, damping: 13, mass: 0.7 }} />
        </motion.span>
      )}
      <span className="relative">{icon}</span>
      {more?.text !== false && <span className="relative max-[1239px]:hidden">{label}</span>}
      {more?.dot && <span aria-hidden className="absolute right-1.5 top-1 size-2 rounded-full bg-accent" />}
    </button>
  );
  return (
    <header className="drag pointer-events-auto absolute inset-x-0 top-0 z-30 flex h-[56px] items-center gap-3 pl-5 pr-[152px]">
      <button onClick={() => goTo({ name: "home" })} aria-label="Vyse Music, Home" className="pressable no-drag flex shrink-0 items-center gap-2.5">
        <Logo className="size-[28px]" />
        <span className="font-display text-[22px] font-bold leading-none tracking-[-0.05em] max-[1099px]:hidden">vyse</span>
      </button>
      <nav aria-label="Places" data-glass-area="sidebar" className="glass no-drag ml-3 flex items-center gap-0.5 rounded-full p-1">
        {PLACES.map((p) => place(p.route.name, p.label, p.icon, () => goTo(p.route)))}
        {place(
          "rest",
          "More",
          <Ellipsis className="size-[18px]" strokeWidth={2.2} />,
          (e) => {
            // a second click on the dots closes the menu the first one opened
            if (e.timeStamp - menuAt < 250) return;
            setMenuAt(e.timeStamp);
            const box = e.currentTarget.getBoundingClientRect();
            openMenu(Object.assign(e, { clientX: box.left, clientY: box.bottom + 8 }), rest(waiting, updateReady));
          },
          { dot: waiting > 0 || updateReady, text: false },
        )}
      </nav>
      <div className="ml-auto flex items-center gap-2.5">
        <SearchBox />
        <AccountChip />
      </div>
    </header>
  );
}
