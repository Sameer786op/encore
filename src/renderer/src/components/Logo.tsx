import type { AppIconChoice } from "@shared/types";
import { cn } from "@/lib/cn";
import { useSettings } from "@/settings/store";
import black from "@/assets/logo-black.png";
import white from "@/assets/logo-white.png";

/** the two app icons: the white tile Vyse Music comes with and the black one (made by npm run icons) */
export const APP_ICON_PICTURES: Record<AppIconChoice, string> = { white, black };

/**
 * The Vyse Music logo: the app icon picked in Settings → Appearance, white or black, the same
 * one the taskbar, tray and shortcuts show.
 */
export function Logo({ className, icon }: { className?: string; icon?: AppIconChoice }) {
  const picked = useSettings((s) => s.appIcon);
  return <img src={APP_ICON_PICTURES[icon ?? picked]} alt="" aria-hidden draggable={false} className={cn("pointer-events-none select-none object-contain", className)} />;
}
