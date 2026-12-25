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
function setup(options: { clientId?: string | null; clientSecret?: string; answer?: (nonce: string) => { status?: number; body: Record<string, unknown> } } = {}) {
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
    fetch: (async (url: string, init: { body: string }) => {
      expect(url).toBe("https://oauth2.googleapis.com/token");
      forms.push(new URLSearchParams(init.body));
      const nonce = page.searchParams.get("nonce")!;
      const reply = options.answer?.(nonce) ?? { body: { access_token: "a", refresh_token: "r", id_token: idToken({ ...claims, nonce }) } };
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
    }) as unknown as typeof fetch,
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
    }
    warn.mockRestore();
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
