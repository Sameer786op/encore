import type { SecretStore } from "./google";
import type { ApiAuth } from "./http";
import { pkcePair, signInThroughBrowser, type Waiting } from "./loopback";
import { AccountRefusedError, SignedOutError, type AccountAuth } from "./provider";

// Spotify connects through its official sign-in, in the person's own browser:
// Vyse Music opens Spotify's page, they sign in there (or already are) and click
// Agree, and Spotify sends the browser back (loopback.ts) with a one-time code.
// That code, with a secret only this sign-in knows (PKCE), is swapped for the
// sign-in, and there's no app secret to keep.
//
// Spotify lets an app like this read only the accounts added by email in its
// developer dashboard (5 at most), and only while the app's owner has Premium.

export const SPOTIFY_SCOPES = ["playlist-read-private", "playlist-read-collaborative", "user-library-read", "user-follow-read"];
/** what to register in the Spotify app; Spotify adds the port each sign-in picks */
export const SPOTIFY_REDIRECT = "http://127.0.0.1/callback";

const ACCOUNTS = "https://accounts.spotify.com";

/** what's kept between runs; the store encrypts it */
export interface SpotifyTokens {
  access_token: string;
  refresh_token: string;
  /** when the access token runs out */
  expires_at: string;
  /** the Spotify app that signed in; the sign-in can only be renewed by the same one */
  client_id: string;
}

/** a Spotify app's Client ID: 32 hex digits */
export function isClientId(value: string): boolean {
  return /^[0-9a-f]{32}$/i.test(value);
}

export class SpotifySignIn implements AccountAuth {
  private waiting: Waiting<SpotifyTokens> | null = null;
  private renewing: Promise<SpotifyTokens> | null = null;

  constructor(
    private readonly options: {
      store: SecretStore;
      /** the Spotify app to sign in with (the person's own, or the one built in), or null when there's neither */
      clientId(): string | null;
      /** show Spotify's page in the person's browser */
      openPage(url: string): void;
      fetch?: typeof fetch;
      /** a stand-in for accounts.spotify.com, for tests */
      accountsUrl?: string;
    },
  ) {}

  private get accounts(): string {
    return this.options.accountsUrl ?? ACCOUNTS;
  }

  /** open Spotify's page in the browser, then wait for it to send the browser back; true once signed in */
  signIn(): Promise<boolean> {
    this.cancel();
    const clientId = this.options.clientId();
    if (!clientId) {
      return Promise.reject(new AccountRefusedError("Connecting Spotify needs a Spotify app. Add its Client ID under Use your own Spotify app, below."));
    }
    const { verifier, challenge } = pkcePair();
    const waiting = signInThroughBrowser({
      pageUrl: (redirect, state) =>
        `${this.accounts}/authorize?${new URLSearchParams({
          client_id: clientId,
          response_type: "code",
          redirect_uri: redirect,
          code_challenge_method: "S256",
          code_challenge: challenge,
          state,
          scope: SPOTIFY_SCOPES.join(" "),
          // lets someone signed in to Spotify in the browser pick a different account
          show_dialog: "true",
        })}`,
      openPage: this.options.openPage,
      finish: (code, redirect) => this.exchange({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier }, clientId),
      words: {
        done: ["You're signed in to Spotify", "You can close this tab and go back to Vyse Music. Your playlists are on their way."],
        refused: ["Spotify wasn't connected", "You can close this tab. To connect later, go to Settings → Accounts in Vyse Music."],
        failed: ["Spotify couldn't finish signing in", "Go back to Vyse Music to see what happened, then try connecting again."],
        stale: ["This sign-in link has run out", "Start again in Vyse Music: Settings → Accounts → Spotify → Connect."],
      },
    });
    this.waiting = waiting;
    return waiting.result
      .then((tokens) => {
        if (tokens) this.options.store.set(JSON.stringify(tokens));
        return tokens !== null;
      })
      .finally(() => {
        if (this.waiting === waiting) this.waiting = null;
      });
  }

  /** ask Spotify's token endpoint; a refused code or sign-in comes back as the error the person can act on */
  private async exchange(form: Record<string, string>, clientId: string, previous?: SpotifyTokens): Promise<SpotifyTokens> {
    const res = await (this.options.fetch ?? fetch)(`${this.accounts}/api/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 400 || res.status === 401) {
      if (body.error === "invalid_client") throw new AccountRefusedError("Spotify doesn't recognise this Spotify app. Check its Client ID under Use your own Spotify app, below.");
      // a renewal that's turned down: the access was removed at spotify.com, or it ran out
      if (previous) throw new SignedOutError(`Spotify no longer takes the sign-in (${String(body.error)})`);
      throw new Error(`Spotify turned the sign-in down (${String(body.error_description ?? body.error ?? res.status)})`);
    }
    if (!res.ok || typeof body.access_token !== "string") throw new Error(`accounts.spotify.com answered ${res.status}`);
    const refresh = typeof body.refresh_token === "string" ? body.refresh_token : previous?.refresh_token;
    if (!refresh) throw new Error("Spotify sent no refresh token");
    return {
      access_token: body.access_token,
      refresh_token: refresh,
      expires_at: new Date(Date.now() + Number(body.expires_in ?? 3_600) * 1_000).toISOString(),
      client_id: clientId,
    };
  }

  private saved(): SpotifyTokens | null {
    const raw = this.options.store.get();
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SpotifyTokens;
    } catch {
      return null;
    }
  }

  /** the sign-in, renewed first when it's about to run out (or `fresh` asks) */
  private async tokens(fresh?: boolean): Promise<SpotifyTokens> {
    const saved = this.saved();
    if (!saved) throw new SignedOutError("Not signed in to Spotify");
    if (!fresh && Date.parse(saved.expires_at) - Date.now() > 60_000) return saved;
    if (!this.renewing) {
      this.renewing = this.renew(saved).finally(() => {
        this.renewing = null;
      });
    }
    return this.renewing;
  }

  private async renew(saved: SpotifyTokens): Promise<SpotifyTokens> {
    const tokens = await this.exchange({ grant_type: "refresh_token", refresh_token: saved.refresh_token, client_id: saved.client_id }, saved.client_id, saved);
    // Spotify may hand out a new refresh token, and the old one stops working; keep it, unless this sign-in was replaced or removed meanwhile
    if (this.saved()?.refresh_token === saved.refresh_token) this.options.store.set(JSON.stringify(tokens));
    return tokens;
  }

  /** sign-in headers for Spotify's Web API */
  readonly api: ApiAuth = {
    headers: async (fresh) => ({ authorization: `Bearer ${(await this.tokens(fresh)).access_token}` }),
  };

  cancel(): void {
    this.waiting?.stop();
  }

  reopen(): void {
    this.waiting?.reopen();
  }

  /** forget the sign-in on this computer; the person can also remove Vyse Music at spotify.com/account/apps */
  async signOut(): Promise<void> {
    this.cancel();
    this.options.store.set(null);
  }
}
