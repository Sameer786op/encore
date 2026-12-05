import { app } from "electron";
import type { StartupStatus } from "@shared/types";

// Vyse Music can open when you sign in to Windows: quietly, in the system tray, with your last song
// waiting, paused. Only installed copies offer it. The Microsoft Store runs its own copies' start-up,
// and test runs on a throwaway profile never touch the person's sign-in items (ENCORE_STARTUP=1 lets a
// test opt in).

/** what Windows passes when it opens Vyse Music at sign-in */
export const AT_LOGIN_ARG = "--at-login";

/** the entry's name under Windows' Run key; the uninstaller removes it by this name (build/installer.nsh) */
const ENTRY_NAME = "Vyse Music";

/** this run was started by Windows at sign-in, not by the person */
export const openedAtLogin = process.argv.includes(AT_LOGIN_ARG);

function available(): boolean {
  return process.platform === "win32" && app.isPackaged && !process.windowsStore && (!process.env.ENCORE_USER_DATA || process.env.ENCORE_STARTUP === "1");
}

export function startupStatus(): StartupStatus {
  if (!available()) return { available: false, on: false, openedAtLogin };
  // openAtLogin only looks for an entry named after the app ID; executableWillLaunchAtLogin looks at every
  // entry that runs this program, and is false when it's switched off in Task Manager's Startup apps.
  // Electron reads the path as a command line, so a path with a space (C:\Users\John Smith\…) only
  // matches in quotes
  const item = app.getLoginItemSettings({ path: `"${process.execPath}"`, args: [AT_LOGIN_ARG] });
  return { available: true, on: item.executableWillLaunchAtLogin, openedAtLogin };
}

export function setStartWithWindows(on: unknown): StartupStatus {
  // turning it on here also switches it back on in Task Manager, since that's what was asked for
  if (available()) app.setLoginItemSettings({ openAtLogin: on === true, args: [AT_LOGIN_ARG], name: ENTRY_NAME, enabled: on === true });
  return startupStatus();
}
