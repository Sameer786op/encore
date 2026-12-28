import { app } from "electron";

// A copy driven by an automated test never comes in front of what someone is doing on this computer. Its
// windows open unseen and without taking the keyboard, let clicks through, and stay out of the taskbar.
// Hiding them once a test has hold of them is too late: by then they have opened in front.

/** only copies with a throw-away profile, that a test drives; ENCORE_SEEN=1 shows them anyway */
const unseen =
  !!process.env.ENCORE_USER_DATA && process.env.ENCORE_SEEN !== "1" && (process.env.ENCORE_UNSEEN === "1" || app.commandLine.hasSwitch("remote-debugging-port"));

export function keepTestsUnseen(): void {
  if (!unseen) return;
  app.on("browser-window-created", (_event, win) => {
    win.setOpacity(0);
    win.setIgnoreMouseEvents(true);
    win.setSkipTaskbar(true);
    const quietly = () => {
      if (!win.isDestroyed()) win.showInactive();
    };
    win.show = quietly;
    win.restore = quietly;
    win.focus = () => undefined;
  });
}
