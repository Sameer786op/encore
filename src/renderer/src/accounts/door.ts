import { create } from "zustand";
import type { AccountStatus, LibrarySnapshot, ProfileStatus } from "@shared/types";
import { useLibrary } from "@/library/store";
import { useProfile } from "./profile";
import { useAccounts } from "./store";

// The first time Vyse Music opens it welcomes you with one choice: sign in with Google, or skip. It's asked once,
// and never of someone who already has music here.

const KEY = "encore.door.v1";
/** without an answer from the library by now, go straight in and ask another time */
const PATIENCE_MS = 3000;
/** the strip and the player have come in from their edges (styles.css) */
const ARRIVING_MS = 1500;

interface DoorStore {
  door: "asking" | "open" | "shut";
  /** what the giant letters on the lake say */
  says: string;
  /** Google's page is open and we're waiting for them there */
  waiting: boolean;
  /** just gone in */
  arriving: boolean;
}

function answered(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return true;
  }
}

function remember(): void {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    // it's asked again next time
  }
}

export const NAME = "Vyse";
export const useDoor = create<DoorStore>(() => ({ door: answered() ? "shut" : "asking", says: NAME, waiting: false, arriving: false }));

/** nothing of theirs is here yet, nobody is signed in, and they can be */
export function isFirstOpen(library: LibrarySnapshot, accounts: Pick<AccountStatus, "connected">[], { available, profile }: Pick<ProfileStatus, "available" | "profile">): boolean {
  return available && !profile && Object.values(library).every((kept: unknown[]) => kept.length === 0) && !accounts.some((a) => a.connected);
}

/** decides, as soon as it's known what's here and who, whether to welcome them */
export function connectDoor(): () => void {
  if (useDoor.getState().door !== "asking") return () => undefined;
  const settle = () => {
    const { loaded, snapshot } = useLibrary.getState();
    const { accounts } = useAccounts.getState();
    const login = useProfile.getState();
    if (!loaded || accounts.length === 0 || !login.loaded) return;
    stop();
    if (isFirstOpen(snapshot, accounts, login)) return useDoor.setState({ door: "open" });
    // a copy that can't sign anyone in hasn't asked them yet
    if (login.available) remember();
    useDoor.setState({ door: "shut" });
  };
  const stops = [useLibrary.subscribe(settle), useAccounts.subscribe(settle), useProfile.subscribe(settle)];
  const timer = setTimeout(() => {
    stop();
    useDoor.setState({ door: "shut" });
  }, PATIENCE_MS);
  const stop = () => {
    clearTimeout(timer);
    stops.forEach((s) => s());
  };
  settle();
  return stop;
}

/** in they go: the letters sink, the covers rise, and it isn't asked again */
export function goIn(): void {
  if (useDoor.getState().door !== "open") return;
  remember();
  useDoor.setState({ door: "shut", waiting: false, arriving: true });
  setTimeout(() => useDoor.setState({ arriving: false }), ARRIVING_MS);
}
