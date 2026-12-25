import { useState } from "react";
import { ExternalLink, LoaderCircle, LogOut, Settings, UserRound, X } from "lucide-react";
import { signIn, useProfile } from "@/accounts/profile";
import { navigate } from "@/nav/store";
import { openMenu } from "@/ui/menu";
import { toast } from "@/ui/toast";
import { useView } from "@/ui/view";

// Who is signed in, at the end of the strip along the top; or the way to sign in.

export function AccountChip() {
  const { available, waiting, profile } = useProfile();
  const [broken, setBroken] = useState("");

  if (!profile) {
    if (!available) return null;
    const label = waiting ? "Waiting for Google" : "Sign in";
    return (
      <button
        onClick={(e) =>
          waiting
            ? openMenu(e, [
                { label: "Open Google's page again", icon: ExternalLink, onSelect: () => void window.encore.profile.reopen() },
                { label: "Cancel", icon: X, onSelect: () => void window.encore.profile.cancel() },
              ])
            : void signIn()
        }
        aria-label={label}
        title={waiting ? "Finish in your browser" : "Sign in with Google"}
        className="glass-control pressable no-drag inline-flex h-[38px] shrink-0 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-semibold hover:brightness-125"
      >
        {waiting ? <LoaderCircle className="size-4 animate-spin" /> : <UserRound className="size-4" strokeWidth={2.2} />}
        <span className="max-[1239px]:hidden">{label}</span>
      </button>
    );
  }

  return (
    <button
      onClick={(e) =>
        openMenu(e, [
          { label: profile.email ?? profile.name, icon: UserRound, disabled: true },
          "divider",
          {
            label: "Settings",
            icon: Settings,
            onSelect: () => {
              useView.getState().closeFullscreen();
              navigate({ name: "settings" });
            },
          },
          { label: "Sign out", icon: LogOut, onSelect: () => void window.encore.profile.signOut().then(() => toast("You're signed out. Your music is still here.")) },
        ])
      }
      aria-label={`Signed in as ${profile.name}`}
      aria-haspopup="menu"
      title={profile.name}
      className="chrome pressable no-drag grid size-[38px] shrink-0 place-items-center overflow-hidden rounded-full p-[2px]"
    >
      {profile.photo && broken !== profile.photo ? (
        <img src={profile.photo} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(profile.photo!)} className="size-full rounded-full object-cover" />
      ) : (
        <span className="font-display text-[16px] font-bold leading-none">{[...profile.name][0]?.toUpperCase()}</span>
      )}
    </button>
  );
}
