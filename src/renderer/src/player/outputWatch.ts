import { useSettings } from "@/settings/store";
import { toast } from "@/ui/toast";
import { lostOutput, playingOn, type Output } from "./devices";
import { usePlayer } from "./store";

// Pauses when the speakers or headphones the music was playing on go away,
// so unplugging headphones doesn't suddenly play out loud on the speakers.

// Headphones that drop out for a moment and come back (Bluetooth does that, and a
// screen that went to sleep takes its speakers along) carry on where they were.

/** a device that's back within this long only dropped out */
const BACK_WITHIN_MS = 60_000;

/** every output there is, or null when Windows wouldn't say: that isn't a device going away */
async function outputs(): Promise<Output[] | null> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const found = devices.filter((d) => d.kind === "audiooutput").map((d) => ({ id: d.deviceId, group: d.groupId }));
    return found.length ? found : null;
  } catch {
    return null;
  }
}

export function connectOutputWatch(): () => void {
  const devices = navigator.mediaDevices;
  if (!devices?.enumerateDevices) return () => undefined;
  let known: Output[] = [];
  let looking: Promise<void> = outputs().then((found) => { known = found ?? []; });
  /** the device the music stopped for, and when */
  let lost: { group: string; at: number } | null = null;

  const look = async () => {
    const after = await outputs();
    if (!after) return;
    const before = known;
    known = after;
    const player = usePlayer.getState();
    if (lost && (player.status !== "paused" || Date.now() - lost.at > BACK_WITHIN_MS)) lost = null;
    if (lost && playingOn(after) === lost.group) {
      lost = null;
      return player.togglePlay();
    }
    if (!useSettings.getState().pauseOnUnplug || (player.status !== "playing" && player.status !== "loading")) return;
    if (!lostOutput(before, after)) return;
    const group = playingOn(before);
    player.togglePlay();
    lost = group ? { group, at: Date.now() } : null;
    toast("Paused: your audio device was disconnected");
  };
  // one look after the other: two changes at once would both compare with the same list
  const onChange = () => void (looking = looking.then(look));

  devices.addEventListener("devicechange", onChange);
  return () => devices.removeEventListener("devicechange", onChange);
}
