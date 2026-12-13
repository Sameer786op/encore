import { mkdirSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";
import { app, nativeImage, shell } from "electron";
import { encodeIco } from "./ico";

// The shortcuts that open Vyse Music (Start menu, desktop, taskbar and Start pins) show the icon
// picked in Settings → Appearance. The installer makes them with the program's own icon, the
// white one; for black they point at an .ico kept in the data folder. Only shortcuts that open
// this copy of the program are touched. Updates make the shortcuts again, so this runs at every
// start as well as when the icon changes.

const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

/** an .ico with every size Windows asks for, from a big PNG */
export function writeIco(png: string, file: string): void {
  const source = nativeImage.createFromPath(png);
  if (source.isEmpty()) throw new Error(`Couldn't read ${png}`);
  const images = ICO_SIZES.map((size) => ({ size, png: source.resize({ width: size, height: size, quality: "best" }).toPNG() }));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, encodeIco(images));
}

/** where Windows keeps the shortcuts; ENCORE_SHORTCUT_DIRS stands in for them in test runs */
export function shortcutFolders(): string[] | null {
  const test = process.env.ENCORE_SHORTCUT_DIRS;
  if (test) return test.split(delimiter).filter(Boolean);
  if (process.platform !== "win32" || !app.isPackaged || process.windowsStore) return null;
  const appData = app.getPath("appData");
  const pinned = join(appData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned");
  return [join(appData, "Microsoft", "Windows", "Start Menu", "Programs"), app.getPath("desktop"), join(pinned, "TaskBar"), join(pinned, "StartMenu")];
}

const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** points each shortcut in the folders that opens the program at the icon; says how many changed */
export async function updateShortcutIcons(folders: string[], icon: { path: string; index: number }, program = process.execPath): Promise<number> {
  let changed = 0;
  for (const folder of folders) {
    const names = await readdir(folder).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.toLowerCase().endsWith(".lnk")) continue;
      const file = join(folder, name);
      try {
        const link = shell.readShortcutLink(file);
        if (!link.target || !samePath(link.target, program)) continue;
        // a shortcut without an icon of its own shows the program's
        const current = link.icon || program;
        if (samePath(current, icon.path) && (link.iconIndex ?? 0) === icon.index) continue;
        if (shell.writeShortcutLink(file, "update", { ...link, icon: icon.path, iconIndex: icon.index })) changed++;
      } catch {
        // not a shortcut Windows could read
      }
    }
  }
  return changed;
}
