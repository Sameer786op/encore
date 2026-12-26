import type { MouseEvent } from "react";
import type { LucideIcon } from "lucide-react";
import { create } from "zustand";
import { roomForTile } from "@/player/officialPlace";

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  /** how it stands now, at the end of the line: "On" */
  state?: string;
  onSelect?: () => void;
  submenu?: MenuEntry[];
  danger?: boolean;
  disabled?: boolean;
}

export type MenuEntry = MenuItem | "divider";

interface MenuStore {
  /** `up`: its bottom is at y, for buttons at the foot of the window */
  menu: { x: number; y: number; up?: boolean; entries: MenuEntry[] } | null;
  close(): void;
}

export const useMenu = create<MenuStore>((set) => ({
  menu: null,
  close: () => set({ menu: null }),
}));

/** open a menu at the pointer (right-click) or under the clicked button */
export function openMenu(event: MouseEvent, entries: MenuEntry[]): void {
  event.preventDefault();
  event.stopPropagation();
  let { clientX: x, clientY: y } = event;
  let up = false;
  if (event.type === "click" && event.currentTarget instanceof HTMLElement) {
    const rect = event.currentTarget.getBoundingClientRect();
    x = rect.right;
    up = rect.bottom > window.innerHeight - 100;
    y = up ? rect.top - 12 : rect.bottom + 4;
    if (up) x = Math.min(x, window.innerWidth - roomForTile());
  }
  useMenu.setState({ menu: { x, y, up, entries: tidy(entries) } });
}

/** no leading, trailing or doubled dividers */
function tidy(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of entries) {
    if (entry === "divider" && (out.length === 0 || out[out.length - 1] === "divider")) continue;
    out.push(entry);
  }
  while (out[out.length - 1] === "divider") out.pop();
  return out;
}
