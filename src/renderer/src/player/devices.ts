// Working out from two lists of audio outputs whether the one we were
// playing on went away.

export interface Output {
  id: string;
  group: string;
}

/** the device Windows sends the sound to: "default" stands for it in the list */
export const playingOn = (outputs: Output[]): string | undefined => outputs.find((d) => d.id === "default")?.group;

/** true when the device that was playing (Windows' default output) is no longer there */
export function lostOutput(before: Output[], after: Output[]): boolean {
  const device = playingOn(before);
  // "default" moving to another device is normal when one is plugged in; only a missing one counts
  if (device) return !after.some((d) => d.group === device && d.id !== "default");
  return after.length < before.length;
}
