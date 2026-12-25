import { Innertube } from "youtubei.js";
import { SignedOutError, sleep, type AccountAuth, type SignInCode } from "./provider";

// YouTube Music connects through Google's own "sign in on a TV" page, the way a TV
// does it: Vyse Music shows a QR code, the person points their phone at it (or
// opens the same link in this computer's browser), presses Continue and picks
// their account. The link carries the short code, so nobody types it. No password
// passes through Vyse Music. YouTube accepts this sign-in only from its TV app, so
// youtube.ts reads the library the way a TV does.

const TOKEN_URL = "https://www.youtube.com/o/oauth2/token";
const DEVICE_GRANT = "http://oauth.net/grant_type/device/1.0";
/** YouTube's player script changes every so often, so the signed-in session is made again after this long */
const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;

interface ClientId {
  client_id: string;
  client_secret: string;
}

/** what's kept between runs; the store encrypts it */
export interface GoogleTokens {
  access_token: string;
  refresh_token: string;
  expiry_date: string;
  client: ClientId;
}

export interface SecretStore {
  get(): string | null;
  set(value: string | null): void;
}

/** Google's page fills the code in by itself when the link brings it, so there's nothing to copy or type */
export function withCode(page: string, code: string): string {
  const url = new URL(page);
  url.searchParams.set("user_code", code);
  return url.href;
}

/** Google no longer takes the sign-in: it was removed from the Google account, or the password changed */
export function refused(error: unknown): boolean {
  return /Failed to refresh access token: 4\d\d|status code 401\b/.test(String((error as Error)?.message));
}

export class GoogleSignIn implements AccountAuth {
  private session: Promise<Innertube> | null = null;
  private sessionMadeAt = 0;
  private waiting: { stop(): void; code?: SignInCode } | null = null;

  constructor(
    private readonly options: {
      store: SecretStore;
      /** show Google's page in the person's browser, with the code ready to paste */
      openPage(code: SignInCode): void;
      fetch?: typeof fetch;
      /** makes the session; Premium audio needs one with YouTube's player script (youtube/premium.ts) */
      create?: () => Promise<Innertube>;
    },
  ) {}

  private create(): Promise<Innertube> {
    return this.options.create?.() ?? Innertube.create({ retrieve_player: false });
  }

  /** ask Google for a code to show, and another when one runs out, until the person approves it on Google's page */
  async signIn(showCode?: (code: SignInCode) => void): Promise<boolean> {
    this.cancel();
    let stopped = false;
    let wake!: () => void;
    const stoppedEarly = new Promise<void>((resolve) => (wake = resolve));
    const waiting: { stop(): void; code?: SignInCode } = {
      stop: () => {
        stopped = true;
        wake();
      },
    };
    this.waiting = waiting;
    try {
      const yt = await this.create();
      const oauth = yt.session.oauth;
      const client = (await oauth.getClientID()) as ClientId;
      oauth.client_id = client;
      for (;;) {
        const answer = await this.approval(yt, client, stoppedEarly, () => stopped, waiting, showCode);
        if (answer !== "expired") return answer;
      }
    } finally {
      if (this.waiting === waiting) this.waiting = null;
    }
  }

  /** one code: true once it's approved, false when it's turned down or the person stops */
  private async approval(yt: Innertube, client: ClientId, stoppedEarly: Promise<void>, stopped: () => boolean, waiting: { code?: SignInCode }, showCode?: (code: SignInCode) => void): Promise<boolean | "expired"> {
    const device = await yt.session.oauth.getDeviceAndUserCode();
    if (stopped()) return false;
    waiting.code = { code: device.user_code, url: withCode(device.verification_url, device.user_code) };
    showCode?.(waiting.code);

    let interval = Math.max(device.interval, 1) * 1_000;
    const until = Date.now() + device.expires_in * 1_000;
    while (Date.now() < until) {
      await Promise.race([sleep(interval), stoppedEarly]);
      if (stopped()) return false;
      const answer = (await (this.options.fetch ?? fetch)(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...client, code: device.device_code, grant_type: DEVICE_GRANT }),
      })
        .then((r) => r.json())
        // a dropped connection: ask again next time round
        .catch(() => null)) as Record<string, unknown> | null;
      if (stopped()) return false;
      if (!answer || answer.error === "authorization_pending") continue;
      if (answer.error === "slow_down") {
        interval += 5_000;
        continue;
      }
      if (answer.error === "expired_token") return "expired";
      // turned down on Google's page
      if (answer.error || typeof answer.refresh_token !== "string" || typeof answer.access_token !== "string") return false;
      const tokens: GoogleTokens = {
        access_token: answer.access_token,
        refresh_token: answer.refresh_token,
        expiry_date: new Date(Date.now() + Number(answer.expires_in ?? 3_600) * 1_000).toISOString(),
        client,
      };
      this.options.store.set(JSON.stringify(tokens));
      this.session = null;
      return true;
    }
    return "expired";
  }

  /** there's a saved sign-in; Google may still have stopped taking it */
  get connected(): boolean {
    return this.options.store.get() !== null;
  }

  cancel(): void {
    this.waiting?.stop();
  }

  /** Google's page in this computer's browser, for someone without their phone to hand */
  reopen(): void {
    if (this.waiting?.code) this.options.openPage(this.waiting.code);
  }

  /**
   * Forgets the sign-in on this computer. It isn't revoked at Google: Google
   * sees it as its own TV app's sign-in, and revoking that could sign the
   * person's actual TV out too. It shows as "YouTube on TV" in their Google
   * account, where they can remove it themselves.
   */
  async signOut(): Promise<void> {
    this.cancel();
    this.session = null;
    this.options.store.set(null);
  }

  /** a YouTube session signed in with the saved sign-in; throws SignedOutError without one, or once Google stops taking it */
  readonly client = (): Promise<Innertube> => {
    if (this.session && Date.now() - this.sessionMadeAt < SESSION_MAX_AGE_MS) return this.session;
    const saved = this.options.store.get();
    if (!saved) return Promise.reject(new SignedOutError("Not signed in to YouTube"));
    const tokens = JSON.parse(saved) as GoogleTokens;
    const session: Promise<Innertube> = (async () => {
      const yt = await this.create();
      // Google hands out a fresh access token every hour; keeping it saves asking again on the next start
      yt.session.on("update-credentials", ({ credentials }) => {
        if (credentials && this.session === session) this.options.store.set(JSON.stringify({ ...credentials, client: tokens.client }));
      });
      try {
        await yt.session.signIn({ ...tokens });
      } catch (error) {
        throw refused(error) ? new SignedOutError("Google no longer takes the sign-in") : error;
      }
      return yt;
    })();
    this.session = session;
    this.sessionMadeAt = Date.now();
    session.catch(() => {
      if (this.session === session) this.session = null;
    });
    return session;
  };
}
