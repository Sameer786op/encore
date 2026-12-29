import { useEffect, useState } from "react";
import { FolderOpen, LoaderCircle, RefreshCw } from "lucide-react";
import type { StartupStatus, UpdateStatus } from "@shared/types";
import { Toggle } from "@/components/common";
import { useSettings } from "@/settings/store";
import { useUpdates } from "@/ui/updates";
import { Card, Group, Row } from "./parts";

// Settings → General: updates, what happens when the app opens and closes, and where everything is kept.

function updateBody(status: UpdateStatus): string {
  switch (status.state) {
    case "off":
      return status.store ? "The Microsoft Store keeps Vyse Music up to date." : "This copy doesn't update itself. Installed copies do.";
    case "checking":
      return "Checking for updates…";
    case "downloading":
      return `Downloading Vyse Music ${status.version ?? ""}… ${status.progress ?? 0}%`;
    case "ready":
      return `Vyse Music ${status.version} is ready. It goes in when you restart.`;
    case "latest":
      return "You have the latest version.";
    case "error":
      return status.error ?? "Couldn't check for updates.";
    default:
      return "New versions download by themselves and go in when Vyse Music restarts.";
  }
}

/** opening Vyse Music quietly in the tray when Windows starts; only installed copies can */
function StartWithWindowsRow() {
  const [status, setStatus] = useState<StartupStatus | null>(null);
  useEffect(() => {
    let live = true;
    // read afresh each time Settings opens: it can be switched off in Task Manager meanwhile
    void window.encore.app.startup().then((s) => live && setStatus(s), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!status?.available) return null;
  return (
    <Row
      title="Start with Windows"
      body="Opens Vyse Music in the system tray when you sign in, with your last song waiting. Nothing plays until you open it or press play."
    >
      <Toggle
        checked={status.on}
        onChange={(on) => {
          setStatus({ ...status, on });
          void window.encore.app.setStartup(on).then(setStatus, () => setStatus(status));
        }}
        label="Start with Windows"
      />
    </Row>
  );
}

function UpdateRow() {
  const status = useUpdates();
  const busy = status.state === "checking" || status.state === "downloading";
  return (
    <Row title={status.current ? `Version ${status.current}` : "Version"} body={updateBody(status)}>
      {status.state === "ready" ? (
        <button onClick={() => void window.encore.updates.install()} className="pressable rounded-full molten px-4 py-1.5 text-[13px] font-semibold hover:brightness-105">
          Restart to update
        </button>
      ) : status.state !== "off" ? (
        <button
          onClick={() => void window.encore.updates.check()}
          disabled={busy}
          className="glass-control pressable inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[13px] font-medium hover:brightness-125 disabled:opacity-60"
        >
          {busy ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          {status.state === "error" ? "Try again" : "Check for updates"}
        </button>
      ) : null}
    </Row>
  );
}

export function GeneralSettings() {
  const settings = useSettings();
  return (
    <>
      <Group title="Updates">
        <Card>
          <UpdateRow />
        </Card>
      </Group>
      <Group title="Opening and closing">
        <Card>
          <StartWithWindowsRow />
          <Row
            title="Continue where you left off"
            body="If music was playing when Vyse Music closed, it carries on from the same spot when you open it. If not, the last song waits there, paused."
          >
            <Toggle checked={settings.continueOnOpen} onChange={(continueOnOpen) => settings.update({ continueOnOpen })} label="Continue where you left off" />
          </Row>
          <Row title="Keep playing when the window is closed" body="Closing Vyse Music while music plays moves it to the system tray by the clock. Right-click its icon there to quit.">
            <Toggle checked={settings.backgroundPlay} onChange={(backgroundPlay) => settings.update({ backgroundPlay })} label="Keep playing when the window is closed" />
          </Row>
        </Card>
      </Group>
      <Group title="Your data">
        <Card>
          <Row title="Where it's kept" body="Your library, history and settings are in a folder on this computer.">
            <button onClick={() => void window.encore.app.openDataFolder()} className="glass-control pressable inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[13px] font-medium hover:brightness-125">
              <FolderOpen className="size-4" /> Open folder
            </button>
          </Row>
        </Card>
      </Group>
    </>
  );
}
