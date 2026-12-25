import { randomBytes } from "node:crypto";
import type { Profile, ProfileStatus } from "@shared/types";
import type { SecretStore } from "./google";
import { pkcePair, signInThroughBrowser, type Waiting } from "./loopback";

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

/** what Google says about who signed in. It comes straight from Google over https, so what's left to check is that it's for this sign-in */
export function readIdToken(token: string, clientId: string, nonce: string, now = Date.now()): Profile {
  const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  if (!ISSUERS.includes(String(claims.iss)) || claims.aud !== clientId || claims.nonce !== nonce || !(Number(claims.exp) * 1000 > now)) throw new Error("Google's answer isn't for this sign-in");
  const words = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 200) : "");
  const email = words(claims.email);
  const name = words(claims.name) || email.split("@")[0] || "You";
  const photo = words(claims.picture);
  return { name, firstName: words(claims.given_name) || name.split(/\s+/)[0], ...(email ? { email } : {}), ...(photo.startsWith("https://") ? { photo } : {}) };
}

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
      fetch?: typeof fetch;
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
      finish: (code, redirect) => this.exchange({ code, redirect_uri: redirect, code_verifier: verifier }, clientId, nonce),
      words: {
        done: ["You're signed in", "You can close this tab and go back to Vyse Music."],
        refused: ["You're not signed in", "You can close this tab. You can sign in later from the top of Vyse Music."],
        failed: ["Google couldn't finish signing in", "Go back to Vyse Music and try again."],
        stale: ["This sign-in link has run out", "Go back to Vyse Music and start again."],
      },
    });
    this.waiting = waiting;
    this.error = undefined;
    this.changed();
    try {
      const profile = await waiting.result;
      if (profile) this.options.store.set(JSON.stringify(profile));
      return profile !== null;
    } catch (error) {
      console.warn(`[login] ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      if (this.waiting === waiting) this.error = "Google couldn't finish signing in. Check your connection and try again.";
      return false;
    } finally {
      if (this.waiting === waiting) this.waiting = null;
      this.changed();
    }
  }

  private async exchange(form: Record<string, string>, clientId: string, nonce: string): Promise<Profile> {
    const { clientSecret } = this.options;
    const res = await (this.options.fetch ?? fetch)(this.options.tokenUrl ?? TOKENS, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), ...form }).toString(),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof body.id_token !== "string") throw new Error(`Google turned the sign-in down (${String(body.error_description ?? body.error ?? res.status)})`);
    return readIdToken(body.id_token, clientId, nonce);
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
