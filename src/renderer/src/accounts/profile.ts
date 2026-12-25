import { create } from "zustand";
import type { ProfileStatus } from "@shared/types";
import { toast } from "@/ui/toast";

// Who's signed in to Vyse Music, as the main process reports it.

interface ProfileStore extends ProfileStatus {
  loaded: boolean;
  init(): void;
}

let initialized = false;

export const useProfile = create<ProfileStore>((set) => {
  // what's missing from a status has gone (signed out, or the trouble is over)
  const take = (status: ProfileStatus) => set({ profile: undefined, error: undefined, ...status, loaded: true });
  return {
    available: false,
    waiting: false,
    loaded: false,
    init() {
      if (initialized) return;
      initialized = true;
      window.encore.profile.onChange(take);
      void window.encore.profile.get().then(take);
    },
  };
});

/** from the strip along the top: Google's page opens, and a message says how it went */
export async function signIn(): Promise<void> {
  const signedIn = await window.encore.profile.signIn();
  const { profile, error } = useProfile.getState();
  if (signedIn && profile) toast(`You're signed in, ${profile.firstName}.`);
  else if (error) toast(error, { kind: "error" });
}
