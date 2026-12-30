import { afterEach, describe, expect, it, vi } from "vitest";
import { TimeoutError } from "./deadline";
import { isNetworkTrouble, patientFetch, pauseBefore, rest } from "./trouble";

describe("isNetworkTrouble", () => {
  it("knows a lost connection, by its words or by its cause", () => {
    expect(isNetworkTrouble(new TypeError("fetch failed"))).toBe(true);
    expect(isNetworkTrouble(new TypeError("terminated", { cause: Object.assign(new Error("read"), { code: "ECONNRESET" }) }))).toBe(true);
    expect(isNetworkTrouble(new Error("it broke", { cause: Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" }) }))).toBe(true);
    expect(isNetworkTrouble(new TimeoutError("Finding the song's audio took more than 40 s"))).toBe(true);
  });

  it("doesn't blame it for what a server said", () => {
    expect(isNetworkTrouble(new Error("rr3.googlevideo.com answered 403 part-way through"))).toBe(false);
    expect(isNetworkTrouble(new Error("The audio stopped at 3 of 6 bytes"))).toBe(false);
    expect(isNetworkTrouble("fetch failed")).toBe(false);
  });
});

describe("patientFetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** no connection for the first `times` requests */
  const lost = (times: number, error = new TypeError("fetch failed")) => {
    let asked = 0;
    vi.stubGlobal("fetch", async () => {
      if (asked++ < times) throw error;
      return new Response("here");
    });
    return () => asked;
  };

  it("waits for the connection to come back", async () => {
    const asked = lost(4);
    expect(await (await patientFetch("https://example.test", {}, 5_000, 1)).text()).toBe("here");
    expect(asked()).toBe(5);
  });

  it("gives up after a while, at once for anything else, and when it's called off", async () => {
    lost(Infinity);
    await expect(patientFetch("https://example.test", {}, 30, 1)).rejects.toThrow("fetch failed");
    const asked = lost(Infinity, new TypeError("bad address"));
    await expect(patientFetch("https://example.test", {}, 5_000, 1)).rejects.toThrow("bad address");
    expect(asked()).toBe(1);
    lost(Infinity);
    const over = new AbortController();
    setTimeout(() => over.abort(), 20);
    const from = Date.now();
    await expect(patientFetch("https://example.test", { signal: over.signal }, 60_000, 1)).rejects.toThrow("fetch failed");
    expect(Date.now() - from).toBeLessThan(3_000);
  });
});

describe("waiting before another go", () => {
  it("waits longer each time, up to five seconds", () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => pauseBefore(n))).toEqual([400, 800, 1600, 3200, 5000, 5000]);
  });

  it("ends early when it's called off", async () => {
    const over = new AbortController();
    const from = Date.now();
    setTimeout(() => over.abort(), 10);
    await rest(5_000, over.signal);
    await rest(5_000, over.signal);
    expect(Date.now() - from).toBeLessThan(1_000);
  });
});
