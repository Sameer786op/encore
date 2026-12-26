import { randomBytes } from "node:crypto";
import type { Profile, ProfileStatus } from "@shared/types";
import type { SecretStore } from "./google";
import { pkcePair, signInThroughBrowser, type Waiting, type Words } from "./loopback";
import { sleep } from "./provider";

// Signing in to Vyse Music itself, with Google's ordinary sign-in: their account page opens in the person's own
// browser, they pick an account, and they're in. Google tells Vyse Music their name, email address and picture and
// nothing else; those are kept on this computer, and Google's own keys are thrown away once read.
//
// It has nothing to do with playing songs. YouTube takes only its TV app's sign-in for that (google.ts).

export const LOGIN_SCOPES = ["openid", "email", "profile"];
const PAGE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKENS = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

/** a Google Cloud OAuth client's ID */
export function isGoogleClientId(value: string): boolean {
  return /^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(value);
}

/**
 * What Google says about who signed in. It comes straight from Google over https, so what's left to check is that it's
 * for this sign-in. `now` is Google's own time, from the same answer: many PCs' clocks are hours out (a time zone never
 * set, Linux beside Windows), and by such a clock an answer made a second ago has long run out.
 */
export function readIdToken(token: string, clientId: string, nonce: string, now = 0): Profile {
  const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  if (!ISSUERS.includes(String(claims.iss)) || claims.aud !== clientId || claims.nonce !== nonce || !(Number(claims.exp) * 1000 > now)) throw new LoginRefused("not_for_this_sign_in");
  const words = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 200) : "");
  const email = words(claims.email);
  const name = words(claims.name) || email.split("@")[0] || "You";
  const photo = words(claims.picture);
  return { name, firstName: words(claims.given_name) || name.split(/\s+/)[0], ...(email ? { email } : {}), ...(photo.startsWith("https://") ? { photo } : {}) };
}

/** Google answered, and the answer is no */
class LoginRefused extends Error {}

/** the short name of what went wrong: "invalid_grant" from Google, "ENOTFOUND" from Node, "ERR_PROXY_CONNECTION_FAILED" from Chromium */
function reason(failure: unknown): string {
  if (failure instanceof LoginRefused) return failure.message;
  for (let at = failure as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown; errors?: unknown[] } | undefined, i = 0; at && i < 4; at = (at.cause ?? at.errors?.[0]) as typeof at, i++) {
    const word = (typeof at.code === "string" && at.code) || /net::(ERR_\w+)/.exec(String(at.message))?.[1] || (at.name === "TimeoutError" && "timed_out");
    if (word) return word;
  }
  return "no_answer";
}

/** what went wrong, for the page in the browser and as one line in the app */
function explain(failure: unknown): { page: Words; app: string } {
  const why = reason(failure).replace(/[^\w.-]/g, "").slice(0, 60);
  const note = `Reason: ${why}`;
  if (/CERT_(NOT_YET_VALID|HAS_EXPIRED|DATE_INVALID)/.test(why)) {
    return {
      page: ["Check this PC's date and time", "They're wrong, so Google can't be reached safely. Set them in Windows Settings, then try again in Vyse Music.", note],
      app: "This PC's date and time are wrong, so Google can't be reached safely. Set them in Windows Settings, then try again.",
    };
  }
  if (/^answered_(5\d\d|429)$/.test(why)) {
    return { page: ["Google is having trouble right now", "Wait a minute, then try again in Vyse Music.", note], app: "Google is having trouble right now. Wait a minute, then try again." };
  }
  if (failure instanceof LoginRefused) return { page: ["Google couldn't finish signing in", "Go back to Vyse Music and try again.", note], app: "Google couldn't finish signing in. Try again." };
  return {
    page: ["Vyse Music couldn't reach Google", "Check your connection, then try again in Vyse Music. A VPN, proxy or antivirus on this PC can also be in the way.", note],
    app: "Couldn't reach Google. Check your connection and try again. A VPN, proxy or antivirus can also be in the way.",
  };
}

/** asking again after a hiccup: how long to wait before each go, for one go's answer, and for all of it */
const GOES_MS = [0, 300, 1_200, 2_500];
const ANSWER_MS = 15_000;
const PATIENCE_MS = 40_000;

export class GoogleLogin {
  private waiting: Waiting<Profile> | null = null;
  private error: string | undefined;

  constructor(
    private readonly options: {
      store: SecretStore;
      /** Vyse Music's own Google app, or null in a copy that has none */
      clientId: string | null;
      /** Google calls this one "obviously not a secret" in an app on someone's computer; some apps still have to send it */
      clientSecret?: string;
      openPage(url: string): void;
      onChange(status: ProfileStatus): void;
      /**
       * ways to reach Google, tried in turn. Node's own fetch knows nothing of Windows' proxy settings or of the
       * certificates an antivirus or a company adds to Windows, so where the browser gets through it may not
       */
      ways?: (typeof fetch)[];
      /** stand-ins for Google's two addresses, for tests */
      pageUrl?: string;
      tokenUrl?: string;
    },
  ) {}

  private profile(): Profile | undefined {
    try {
      const saved = this.options.store.get();
      return saved ? (JSON.parse(saved) as Profile) : undefined;
    } catch {
      return undefined;
    }
  }

  status(): ProfileStatus {
    const profile = this.profile();
    return { available: !!this.options.clientId, waiting: !!this.waiting, ...(profile ? { profile } : {}), ...(this.error ? { error: this.error } : {}) };
  }

  private changed(): void {
    this.options.onChange(this.status());
  }

  /** opens Google's page in the browser and waits for the person there; true once they're in */
  async signIn(): Promise<boolean> {
    const { clientId } = this.options;
    if (!clientId) return false;
    this.waiting?.stop();
    const { verifier, challenge } = pkcePair();
    const nonce = randomBytes(16).toString("base64url");
    const waiting = signInThroughBrowser({
      pageUrl: (redirect, state) =>
        `${this.options.pageUrl ?? PAGE}?${new URLSearchParams({
          client_id: clientId,
          response_type: "code",
          redirect_uri: redirect,
          scope: LOGIN_SCOPES.join(" "),
          code_challenge_method: "S256",
          code_challenge: challenge,
          state,
          nonce,
          // shows the accounts in the browser, even when there's only one
          prompt: "select_account",
        })}`,
      openPage: this.options.openPage,
      finish: async (code, redirect) => {
        const profile = await this.exchange({ code, redirect_uri: redirect, code_verifier: verifier }, clientId, nonce);
        // kept before the browser says they're in (unless they cancelled meanwhile)
        if (this.waiting === waiting) this.options.store.set(JSON.stringify(profile));
        return profile;
      },
      words: {
        done: ["You're signed in", "You can close this tab and go back to Vyse Music."],
        refused: ["You're not signed in", "You can close this tab. You can sign in later from the top of Vyse Music."],
        failed: (failure) => explain(failure).page,
        stale: ["This sign-in link has run out", "Go back to Vyse Music and start again."],
      },
    });
    this.waiting = waiting;
    this.error = undefined;
    this.changed();
    try {
      return (await waiting.result) !== null;
    } catch (error) {
      console.warn(`[login] ${reason(error)}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      if (this.waiting === waiting) this.error = explain(error).app;
      return false;
    } finally {
      if (this.waiting === waiting) this.waiting = null;
      this.changed();
    }
  }

  /** swaps the one-time code for who signed in; a connection that fails, or a busy Google, is asked again another way */
  private async exchange(form: Record<string, string>, clientId: string, nonce: string): Promise<Profile> {
    const { clientSecret, ways = [fetch] } = this.options;
    const body = new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), ...form }).toString();
    const began = performance.now();
    let trouble: unknown;
    for (const [i, wait] of GOES_MS.entries()) {
      if (wait) await sleep(wait);
      const left = PATIENCE_MS - (performance.now() - began);
      if (left < 1_000) break;
      try {
        const res = await ways[i % ways.length](this.options.tokenUrl ?? TOKENS, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
          signal: AbortSignal.timeout(Math.min(ANSWER_MS, left)),
        });
        const said = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (res.ok && typeof said?.id_token === "string") return readIdToken(said.id_token, clientId, nonce, Date.parse(res.headers.get("date") ?? "") || undefined);
        // Google's own no. Anything else is a hiccup, or something in between answering in its place
        if (res.status < 500 && res.status !== 429 && typeof said?.error === "string") throw new LoginRefused(said.error);
        trouble = Object.assign(new Error(`Google's address answered ${res.status}`), { code: `answered_${res.status}` });
      } catch (failure) {
        if (failure instanceof LoginRefused) throw failure;
        trouble = failure;
      }
    }
    throw trouble;
  }

  cancel(): void {
    this.waiting?.stop();
  }

  reopen(): void {
    this.waiting?.reopen();
  }

  signOut(): void {
    this.cancel();
    this.error = undefined;
    this.options.store.set(null);
    this.changed();
  }
}
