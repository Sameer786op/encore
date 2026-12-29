import { useEffect, useState, type ReactNode } from "react";
import { ExternalLink, LoaderCircle } from "lucide-react";
import type { ScrobbleService, ScrobbleStatus } from "@shared/types";
import { cn } from "@/lib/cn";
import { Card, Row } from "./parts";

// Settings → Accounts: keeping a record of what you play on ListenBrainz or Last.fm.

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent-ink hover:underline">
      {children} <ExternalLink className="size-3" />
    </a>
  );
}

function SecretInput({ value, onChange, placeholder, label, width = "w-72" }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; width?: string }) {
  return (
    <input
      type="password"
      value={value}
      onChange={(e) => onChange(e.target.value.trim())}
      placeholder={placeholder}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      className={cn("h-9 rounded-[10px] border border-transparent bg-white/[0.07] px-3 text-[13px] outline-none placeholder:text-ink-3 focus:border-accent/60", width)}
    />
  );
}

function ConnectedAs({ user, service, onDisconnect }: { user?: string; service: string; onDisconnect: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="inline-flex items-center gap-2 text-[13px] text-ink-2">
        <span className="size-2 rounded-full bg-switch" />
        <span>
          Connected{user && " as "}
          {user && <span className="font-semibold text-ink">{user}</span>}
        </span>
      </span>
      <button onClick={onDisconnect} aria-label={`Disconnect ${service}`} className="glass-control pressable rounded-full px-3.5 py-1.5 text-[12.5px] font-medium hover:brightness-125">
        Disconnect
      </button>
    </div>
  );
}

export function ScrobbleSettings() {
  const [status, setStatus] = useState<ScrobbleStatus | null>(null);
  const [token, setToken] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<ScrobbleService | null>(null);
  const [problem, setProblem] = useState<Partial<Record<ScrobbleService, string>>>({});

  useEffect(() => {
    void window.encore.scrobble.status().then(setStatus);
    return window.encore.scrobble.onStatus(setStatus);
  }, []);

  const run = async (service: ScrobbleService, work: () => Promise<ScrobbleStatus>) => {
    setBusy(service);
    setProblem((p) => ({ ...p, [service]: undefined }));
    try {
      setStatus(await work());
      if (service === "listenbrainz") setToken("");
      else setSecret("");
    } catch (error) {
      // errors from the main process arrive wrapped in Electron's own text
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error);
      setProblem((p) => ({ ...p, [service]: message }));
    } finally {
      setBusy(null);
    }
  };
  const disconnect = (service: ScrobbleService) => void window.encore.scrobble.disconnect(service).then(setStatus);

  if (!status) return null;
  const lb = status.listenbrainz;
  const fm = status.lastfm;
  const lbError = problem.listenbrainz ?? lb.error;
  const fmError = problem.lastfm ?? fm.error;

  return (
    <Card>
      <Row
        title="ListenBrainz"
        body={
          lb.connected ? (
            "Every song you play for long enough is added to your ListenBrainz history."
          ) : (
            <>
              Free and open source. Copy your user token from <Link href="https://listenbrainz.org/settings/">listenbrainz.org/settings</Link> and paste it here.
            </>
          )
        }
      >
        {lb.connected ? (
          <ConnectedAs user={lb.user} service="ListenBrainz" onDisconnect={() => disconnect("listenbrainz")} />
        ) : (
          <div className="flex items-center gap-2">
            <SecretInput value={token} onChange={setToken} placeholder="User token" label="ListenBrainz user token" width="w-64" />
            <button
              disabled={!token || busy === "listenbrainz"}
              onClick={() => void run("listenbrainz", () => window.encore.scrobble.connectListenBrainz(token))}
              className="inline-flex h-9 items-center gap-2 pressable rounded-full molten px-4 text-[13px] font-semibold hover:brightness-105 disabled:opacity-40"
            >
              {busy === "listenbrainz" && <LoaderCircle className="size-3.5 animate-spin" />} Connect
            </button>
          </div>
        )}
      </Row>
      {lbError && <div className="-mt-2 pb-3 text-[12.5px] text-bad">ListenBrainz: {lbError}</div>}

      <Row
        title="Last.fm"
        body={
          fm.connected ? (
            "Your plays show up on your Last.fm profile, along with what's playing right now."
          ) : fm.pending ? (
            "Last.fm opened in your browser. Approve Vyse Music there and this connects by itself."
          ) : (
            <>
              Last.fm needs its own free API account for Vyse Music. Create one at <Link href="https://www.last.fm/api/account/create">last.fm/api/account/create</Link> (any name and
              description will do), then paste the API key and shared secret it gives you.
            </>
          )
        }
      >
        {fm.connected ? (
          <ConnectedAs user={fm.user} service="Last.fm" onDisconnect={() => disconnect("lastfm")} />
        ) : fm.pending ? (
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-2 text-[13px] text-ink-2">
              <LoaderCircle className="size-3.5 animate-spin" /> Waiting for approval…
            </span>
            <button onClick={() => disconnect("lastfm")} className="glass-control pressable rounded-full px-3.5 py-1.5 text-[12.5px] font-medium hover:brightness-125">
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-end gap-2">
            <SecretInput value={apiKey} onChange={setApiKey} placeholder="API key" label="Last.fm API key" />
            <div className="flex items-center gap-2">
              <SecretInput value={secret} onChange={setSecret} placeholder="Shared secret" label="Last.fm shared secret" width="w-[12.5rem]" />
              <button
                disabled={!apiKey || !secret || busy === "lastfm"}
                onClick={() => void run("lastfm", () => window.encore.scrobble.connectLastfm(apiKey, secret))}
                className="inline-flex h-9 items-center gap-2 pressable rounded-full molten px-4 text-[13px] font-semibold hover:brightness-105 disabled:opacity-40"
              >
                {busy === "lastfm" && <LoaderCircle className="size-3.5 animate-spin" />} Connect
              </button>
            </div>
          </div>
        )}
      </Row>
      {fmError && <div className="-mt-2 pb-3 text-[12.5px] text-bad">Last.fm: {fmError}</div>}

      {(lb.connected || fm.connected) && (
        <div className="border-t border-line py-3 text-[12.5px] text-ink-3">
          A song counts once you've heard half of it or four minutes, whichever comes first.
          {status.queued > 0 && ` ${status.queued === 1 ? "1 play is" : `${status.queued} plays are`} waiting to be sent; Vyse Music keeps trying while it's open.`}
        </div>
      )}
    </Card>
  );
}
