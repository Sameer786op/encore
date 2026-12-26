import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// Signing in through the person's own browser: the service's page opens there, they sign in (or already are) and say
// yes, and the service sends the browser back to a page Vyse Music serves on this computer only (127.0.0.1) with a
// one-time code, which is swapped for the sign-in. No password passes through Vyse Music.

/** how long a sign-in waits for the browser to come back */
const WAIT_MS = 15 * 60_000;

/** a code verifier and its S256 challenge (RFC 7636) */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(64).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** a page's title, the line under it, and small print for whoever is asked to help */
export type Words = [title: string, body: string, note?: string];

export interface BrowserSignIn<T> {
  /** the service's page to open, once it's known where on this computer the browser is to come back to */
  pageUrl(redirect: string, state: string): string;
  openPage(url: string): void;
  /** swaps the one-time code for the sign-in */
  finish(code: string, redirect: string): Promise<T>;
  /** what the browser says at the end */
  words: { done: Words; refused: Words; failed: Words | ((failure: Error) => Words); stale: Words };
}

export interface Waiting<T> {
  /** what signing in gave, or null when it was turned down, cancelled or left too long */
  result: Promise<T | null>;
  stop(): void;
  reopen(): void;
}

export function signInThroughBrowser<T>(service: BrowserSignIn<T>): Waiting<T> {
  const state = randomBytes(24).toString("base64url");
  let pageUrl = "";
  let stop!: () => void;
  const result = new Promise<T | null>((resolve, reject) => {
    let redirect = "";
    let busy = false;
    let settled = false;
    const server = createServer((req, res) => {
      void answer(req, res).catch(() => undefined);
    });
    const finish = (outcome: T | null | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };
    stop = () => finish(null);
    const timer = setTimeout(stop, WAIT_MS);

    const answer = async (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method !== "GET" || url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      // only the page this sign-in opened can finish it
      if (url.searchParams.get("state") !== state || settled || busy) return page(res, 400, service.words.stale);
      const code = url.searchParams.get("code");
      if (url.searchParams.get("error") || !code) {
        page(res, 200, service.words.refused);
        return finish(null);
      }
      busy = true;
      try {
        const signedIn = await service.finish(code, redirect);
        if (settled) return;
        page(res, 200, service.words.done, true);
        finish(signedIn);
      } catch (thrown) {
        const failure = thrown instanceof Error ? thrown : new Error(String(thrown));
        const { failed } = service.words;
        page(res, 502, typeof failed === "function" ? failed(failure) : failed);
        finish(failure);
      }
    };

    server.on("error", (error) => finish(error));
    server.listen(0, "127.0.0.1", () => {
      if (settled) return;
      redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
      pageUrl = service.pageUrl(redirect, state);
      service.openPage(pageUrl);
    });
  });
  return { result, stop, reopen: () => void (pageUrl && service.openPage(pageUrl)) };
}

/** the page the browser lands on at the end; it never loads anything else */
function page(res: ServerResponse, status: number, [title, body, note]: Words, ok = false): void {
  const mark = ok ? `<path d="M5 12.5l4.5 4.5L19 7.5"/>` : `<path d="M12 7v6M12 17h.01"/>`;
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    "referrer-policy": "no-referrer",
  });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Vyse Music</title>
<style>
:root{color-scheme:dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font:16px/1.55 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}
main{width:min(460px,calc(100vw - 48px));text-align:center;animation:rise .7s cubic-bezier(.16,1,.3,1)}
.mark{width:84px;height:84px;margin:0 auto 26px;border-radius:50%;display:grid;place-items:center;background:${ok ? "linear-gradient(112deg,#cfd5e0,#fff 32%,#b4bccb 56%,#98a2b5 66%,#f4f6fa)" : "#1c1c20"};color:${ok ? "#0a0b0e" : "#b9b9c0"}}
h1{margin:0 0 10px;font-size:30px;font-weight:700;line-height:1.15;letter-spacing:-.03em}
p{margin:0;color:#b3b3b8}
small{display:block;margin-top:22px;font-size:12.5px;color:#7d7d85}
@keyframes rise{from{opacity:0;transform:translateY(18px)}}
@media (prefers-reduced-motion:reduce){main{animation:none}}
</style></head><body><main><div class="mark"><svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${mark}</svg></div><h1>${title}</h1><p>${body}</p>${note ? `<small>${note}</small>` : ""}</main></body></html>`);
}
