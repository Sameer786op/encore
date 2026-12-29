import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { DiscordStatus } from "@shared/types";
import { Toggle } from "@/components/common";
import { useSettings } from "@/settings/store";
import { cn } from "@/lib/cn";
import { Card, Row } from "./parts";

// Settings → Accounts: showing what's playing on Discord.

const DISCORD_STATUS: Record<DiscordStatus["state"], [string, string]> = {
  off: ["Off", "bg-white/20"],
  connecting: ["Looking for Discord…", "bg-amber-400"],
  connected: ["Connected", "bg-switch"],
  "not-running": ["Discord isn't running. Vyse Music keeps trying in the background.", "bg-white/30"],
  error: ["Discord refused the connection", "bg-red-400"],
};

export function DiscordSettings() {
  const discord = useSettings((s) => s.discord);
  const update = useSettings((s) => s.update);
  const [status, setStatus] = useState<DiscordStatus>({ state: "off" });
  const [draftId, setDraftId] = useState(discord.clientId);

  useEffect(() => {
    void window.encore.discord.status().then(setStatus);
    return window.encore.discord.onStatus(setStatus);
  }, []);

  const set = (patch: Partial<typeof discord>) => update({ discord: { ...discord, ...patch } });
  const validId = /^\d{15,22}$/.test(draftId.trim());
  const [label, dot] = DISCORD_STATUS[status.state];

  return (
    <Card>
      <Row title="Show what you're playing on Discord" body={'Your profile says "Listening to" with the song, artist, cover and a progress bar.'}>
        <Toggle checked={discord.enabled} onChange={(enabled) => set({ enabled })} label="Discord status" />
      </Row>
      <Row
        title="Discord application ID"
        body={
          <>
            Discord needs an app to show the status. Create one called "Vyse Music" at{" "}
            <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent-ink hover:underline">
              discord.com/developers <ExternalLink className="size-3" />
            </a>
            , then paste its Application ID here.
          </>
        }
      >
        <div className="flex items-center gap-2">
          <input
            value={draftId}
            onChange={(e) => setDraftId(e.target.value.replace(/\D/g, ""))}
            onBlur={() => validId && set({ clientId: draftId.trim() })}
            onKeyDown={(e) => e.key === "Enter" && validId && set({ clientId: draftId.trim() })}
            placeholder="e.g. 1234567890123456789"
            inputMode="numeric"
            className={cn(
              "h-9 w-56 rounded-[10px] border bg-white/[0.07] px-3 text-[13px] tabular-nums outline-none placeholder:text-ink-3",
              draftId && !validId ? "border-red-400/60" : "border-transparent focus:border-accent/60",
            )}
          />
        </div>
      </Row>
      <Row title="Keep showing it when paused">
        <Toggle checked={discord.showWhenPaused} onChange={(showWhenPaused) => set({ showWhenPaused })} label="Show when paused" />
      </Row>
      {discord.enabled && (
        <div className="flex items-center gap-2 py-3 text-[12.5px] text-ink-2">
          <span className={cn("size-2 rounded-full", dot)} />
          {discord.clientId ? label : "Add an application ID to connect."}
          {status.state === "error" && status.message && <span className="text-ink-3">({status.message})</span>}
        </div>
      )}
    </Card>
  );
}
