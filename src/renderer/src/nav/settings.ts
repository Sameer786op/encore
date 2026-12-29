import { useView } from "@/ui/view";
import { navigate, type SettingsSection } from "./store";

/** opens a part of Settings, and goes down to one of its subheadings when it's given */
export function openSettings(section: SettingsSection, heading?: string): void {
  useView.getState().closeFullscreen();
  navigate({ name: "settings", section });
  // the page has to be there first
  if (heading) setTimeout(() => document.getElementById(heading)?.scrollIntoView({ block: "start", behavior: "smooth" }), 120);
}
