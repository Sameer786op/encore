import { powerSaveBlocker } from "electron";

// Windows puts a computer to sleep when nobody has touched it for a while, music or no music: laptops
// that go to standby with their screen stop in the middle of a song. While something plays it's asked
// not to; the screen may go dark as usual.

let blocker: number | null = null;

export function keepAwake(playing: boolean): void {
  if (playing === (blocker !== null)) return;
  if (playing) blocker = powerSaveBlocker.start("prevent-app-suspension");
  else if (blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
}
