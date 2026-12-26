import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProfileStatus } from "@shared/types";
import { GoogleLogin, isGoogleClientId, readIdToken } from "./googleLogin";

const CLIENT = "123456789012-abc_def.apps.googleusercontent.com";
const idToken = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
const claims = { iss: "https://accounts.google.com", aud: CLIENT, exp: 4_000_000_000, name: "Alex Morgan", given_name: "Alex", email: "alex@example.com", picture: "https://lh3.googleusercontent.com/a" };

let open: GoogleLogin[] = [];
afterEach(() => {
  for (const l of open) l.cancel();
  open = [];
});

/** a sign-in whose browser and whose Google are this test */
type Reply = { status?: number; date?: string; body: Record<string, unknown> | string } | Error;
function setup(options: { clientId?: string | null; clientSecret?: string; answer?: (nonce: string, go: number) => Reply; other?: (nonce: string) => Reply } = {}) {
  let saved: string | null = null;
  let page!: URL;
  let opened!: () => void;
  const ready = new Promise<void>((r) => (opened = r));
  const pages: string[] = [];
  const forms: URLSearchParams[] = [];
  const seen: ProfileStatus[] = [];
  const login = new GoogleLogin({
    store: { get: () => saved, set: (value) => void (saved = value) },
    clientId: options.clientId === undefined ? CLIENT : options.clientId,
    clientSecret: options.clientSecret,
    openPage: (url) => {
      pages.push(url);
      page = new URL(url);
      opened();
    },
    onChange: (status) => seen.push(status),
    ways: [options.answer, ...(options.other ? [options.other] : [])].map(
      (answer) =>
        (async (url: string, init: { body: string }) => {
          expect(url).toBe("https://oauth2.googleapis.com/token");
          forms.push(new URLSearchParams(init.body));
          const nonce = page.searchParams.get("nonce")!;
          const reply: Reply = answer?.(nonce, forms.length) ?? { body: { access_token: "a", refresh_token: "r", id_token: idToken({ ...claims, nonce }) } };
          if (reply instanceof Error) throw reply;
          return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200, headers: reply.date ? { date: reply.date } : {} });
        }) as unknown as typeof fetch,
    ),
  });
  open.push(login);
  /** what the browser does when Google sends it back */
  const comeBack = async (params: Record<string, string>) => {
    const back = new URL(page.searchParams.get("redirect_uri")!);
    for (const [k, v] of Object.entries(params)) back.searchParams.set(k, v);
    const res = await fetch(back);
    return { status: res.status, text: await res.text() };
  };
  return { login, ready, comeBack, pages, forms, seen, page: () => page.searchParams, saved: () => saved };
}

describe("GoogleLogin", () => {
  it("opens Google's own sign-in, and knows who came back", async () => {
    const t = setup();
    const done = t.login.signIn();
    await t.ready;
    expect(t.pages[0]).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    expect(t.page().get("scope")).toBe("openid email profile");
    expect(t.page().get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(t.login.status()).toEqual({ available: true, waiting: true });

    const browser = await t.comeBack({ code: "the-code", state: t.page().get("state")! });
    expect(browser.text).toContain("You're signed in");
    expect(await done).toBe(true);
    expect(t.forms[0].get("code")).toBe("the-code");
    expect(createHash("sha256").update(t.forms[0].get("code_verifier")!).digest("base64url")).toBe(t.page().get("code_challenge"));
    expect(t.forms[0].has("client_secret")).toBe(false);

    const profile = { name: "Alex Morgan", firstName: "Alex", email: "alex@example.com", photo: "https://lh3.googleusercontent.com/a" };
    expect(t.login.status()).toEqual({ available: true, waiting: false, profile });
    expect(t.seen.at(-1)).toEqual(t.login.status());
    // only who they are is kept: none of Google's keys
    expect(JSON.parse(t.saved()!)).toEqual(profile);
  });

  it("sends the app's client secret only when it has one", async () => {
    const t = setup({ clientSecret: "not-a-secret" });
    const done = t.login.signIn();
    await t.ready;
    await t.comeBack({ code: "c", state: t.page().get("state")! });
    expect(await done).toBe(true);
    expect(t.forms[0].get("client_secret")).toBe("not-a-secret");
  });

  it("stays signed out when it's turned down, cancelled, or the page isn't the one it opened", async () => {
    const t = setup();
    const done = t.login.signIn();
    await t.ready;
    expect((await t.comeBack({ code: "c", state: "someone-else" })).status).toBe(400);
    expect((await t.comeBack({ error: "access_denied", state: t.page().get("state")! })).text).toContain("not signed in");
    expect(await done).toBe(false);

    const again = setup();
    const waiting = again.login.signIn();
    await again.ready;
    again.login.cancel();
    expect(await waiting).toBe(false);
    expect([t.saved(), again.saved()]).toEqual([null, null]);
    expect(again.login.status()).toEqual({ available: true, waiting: false });
  });

  it("says so when Google can't finish it, or answers for another sign-in", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const answer of [() => ({ status: 400, body: { error: "invalid_grant" } }), () => ({ body: { id_token: idToken({ ...claims, nonce: "another" }) } })]) {
      const t = setup({ answer });
      const done = t.login.signIn();
      await t.ready;
      expect((await t.comeBack({ code: "c", state: t.page().get("state")! })).status).toBe(502);
      expect(await done).toBe(false);
      expect(t.login.status().error).toMatch(/couldn't finish/);
      expect(t.saved()).toBeNull();
      // a real no isn't asked again
      expect(t.forms.length).toBe(1);
    }
    warn.mockRestore();
  });

  /** one whole sign-in, and what the browser and the app said */
  const through = async (options: Parameters<typeof setup>[0]) => {
    const t = setup(options);
    const done = t.login.signIn();
    await t.ready;
    const browser = await t.comeBack({ code: "c", state: t.page().get("state")! });
    return { ok: await done, browser, asked: t.forms.length, ...t.login.status() };
  };
  const good = (nonce: string, more: Record<string, unknown> = {}) => ({ id_token: idToken({ ...claims, nonce, ...more }) });
  const broken = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("no"), { code }) });

  it("goes by Google's clock, not this PC's", async () => {
    const issued = Date.parse("2026-12-26T15:00:00Z");
    for (const hours of [-6 * 8766, -5.5, 0, 2, 5.5, 13.5, 5 * 8766]) {
      vi.spyOn(Date, "now").mockReturnValue(issued + hours * 3_600_000);
      const claimed = { iat: issued / 1000, exp: issued / 1000 + 3600 };
      expect((await through({ answer: (nonce) => ({ date: "Sat, 26 Dec 2026 15:00:01 GMT", body: good(nonce, claimed) }) })).profile?.name, `${hours} hours out`).toBe("Alex Morgan");
      expect((await through({ answer: (nonce) => ({ body: good(nonce, claimed) }) })).ok, `${hours} hours out, no time in the answer`).toBe(true);
    }
    vi.restoreAllMocks();
    // by Google's own time it can still have run out
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await through({ answer: (nonce) => ({ date: "Sat, 26 Dec 2026 15:00:00 GMT", body: good(nonce, { exp: issued / 1000 - 1 }) }) })).ok).toBe(false);
    warn.mockRestore();
  });

  it("asks again after a hiccup, the other way too", async () => {
    const once = (trouble: Reply) => (nonce: string, go: number) => (go === 1 ? trouble : { body: good(nonce) });
    for (const trouble of [broken("ECONNRESET"), { status: 503, body: "busy" }, { status: 429, body: {} }, { status: 407, body: "<html>proxy</html>" }, { body: "<html>Log in to this Wi-Fi</html>" }]) {
      expect(await through({ answer: once(trouble) })).toMatchObject({ ok: true, asked: 2, profile: { name: "Alex Morgan" } });
    }
    // one way never gets out, the other does
    expect(await through({ answer: () => new Error("net::ERR_PROXY_CONNECTION_FAILED"), other: (nonce) => ({ body: good(nonce) }) })).toMatchObject({ ok: true, asked: 2 });
  });

  it("says what was in the way", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const [cut, clock, chromium, busy, no] = await Promise.all([
      through({ answer: () => broken("ENOTFOUND") }),
      through({ answer: () => broken("CERT_NOT_YET_VALID") }),
      through({ answer: () => new Error("net::ERR_CERT_DATE_INVALID") }),
      through({ answer: () => ({ status: 503, body: "busy" }) }),
      through({ answer: () => ({ status: 400, body: { error: "invalid_grant<script>" } }) }),
    ]);
    expect([cut.ok, cut.asked, cut.browser.status]).toEqual([false, 4, 502]);
    expect(cut.browser.text).toContain("couldn't reach Google");
    expect(cut.browser.text).toContain("Reason: ENOTFOUND");
    expect(cut.error).toMatch(/^Couldn't reach Google\. .*VPN/);
    for (const wrong of [clock, chromium]) {
      expect(wrong.browser.text).toContain("Check this PC's date and time");
      expect(wrong.error).toMatch(/date and time are wrong/);
    }
    expect([busy.browser.text.includes("Google is having trouble right now"), busy.asked]).toEqual([true, 4]);
    // nothing from outside gets into the page as it is
    expect(no.browser.text).toContain("Reason: invalid_grantscript<");
    warn.mockRestore();
  }, 15_000);

  it("keeps nothing when it's cancelled while Google answers", async () => {
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    const t = setup({ answer: (nonce) => (t.login.cancel(), answer(), { body: good(nonce) }) });
    const done = t.login.signIn();
    await t.ready;
    void t.comeBack({ code: "c", state: t.page().get("state")! }).catch(() => undefined);
    await held;
    expect(await done).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(t.saved()).toBeNull();
  });

  it("forgets them on signing out", async () => {
    const t = setup();
    const done = t.login.signIn();
    await t.ready;
    await t.comeBack({ code: "c", state: t.page().get("state")! });
    await done;
    t.login.signOut();
    expect(t.login.status()).toEqual({ available: true, waiting: false });
  });

  it("isn't offered in a copy without a Google app", async () => {
    const t = setup({ clientId: null });
    expect(t.login.status()).toEqual({ available: false, waiting: false });
    expect(await t.login.signIn()).toBe(false);
    expect(t.pages).toEqual([]);
  });
});

describe("readIdToken", () => {
  it("makes do with what Google shares", () => {
    const read = (more: Record<string, unknown>) => readIdToken(idToken({ iss: "accounts.google.com", aud: CLIENT, exp: 2, nonce: "n", ...more }), CLIENT, "n", 1000);
    expect(read({ email: "sam@example.com" })).toEqual({ name: "sam", firstName: "sam", email: "sam@example.com" });
    expect(read({ name: "Sam Lee", picture: "http://plain.example/a.jpg" })).toEqual({ name: "Sam Lee", firstName: "Sam" });
    for (const wrong of [{ aud: "other" }, { iss: "https://evil.example" }, { exp: 0 }]) expect(() => read(wrong)).toThrow();
  });
});

describe("isGoogleClientId", () => {
  it("knows one when it sees it", () => {
    expect(isGoogleClientId(CLIENT)).toBe(true);
    expect(isGoogleClientId("")).toBe(false);
    expect(isGoogleClientId("0123456789abcdef0123456789abcdef")).toBe(false);
  });
});
