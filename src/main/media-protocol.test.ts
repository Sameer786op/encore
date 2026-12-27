import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./youtube/client", () => ({ getYouTube: () => Promise.reject(new Error("offline in tests")), resetYouTube: () => undefined }));

const { fetchRange, followedBy, piecewise } = await import("./media-protocol");

const FILE = Uint8Array.from({ length: 20 }, (_, i) => i);
const asked: string[] = [];

/** a stream server that answers ranges of FILE, at most `cap` bytes each */
function serve(cap = Infinity, refuseFrom = Infinity) {
  vi.stubGlobal("fetch", async (_url: string, init: { headers: { range: string } }) => {
    asked.push(init.headers.range);
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.range)!.map(Number);
    if (a >= refuseFrom) return new Response(null, { status: 403 });
    return new Response(FILE.slice(a, Math.min(b + 1, a + cap)), { status: 206 });
  });
}

const body = (bytes: Uint8Array) => new Response(bytes).body!;

async function readAll(stream: ReadableStream<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(...value);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  asked.length = 0;
});

describe("piecewise", () => {
  it("answers the whole range, fetching the rest a piece at a time after the first", async () => {
    serve();
    const stream = piecewise(body(FILE.slice(2, 6)), "https://example.test/a", 2, 13, new AbortController().signal, 4);
    expect(await readAll(stream)).toEqual([...FILE.slice(2, 14)]);
    expect(asked).toEqual(["bytes=6-9", "bytes=10-13"]);
  });

  it("carries on from where a short piece stopped", async () => {
    serve(3);
    const stream = piecewise(body(FILE.slice(0, 4)), "https://example.test/a", 0, 11, new AbortController().signal, 4);
    expect(await readAll(stream)).toEqual([...FILE.slice(0, 12)]);
    expect(asked).toEqual(["bytes=4-7", "bytes=7-10", "bytes=10-11"]);
  });

  it("fails when YouTube refuses a later piece, so the player asks again", async () => {
    serve(Infinity, 8);
    const stream = piecewise(body(FILE.slice(0, 4)), "https://example.test/a", 0, 15, new AbortController().signal, 4);
    await expect(readAll(stream)).rejects.toThrow(/403 part-way/);
  });

  it("gives up when the bytes stop coming part-way, so the player asks again", async () => {
    // a piece that sends two bytes and then goes quiet for good
    const quiet = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(FILE.slice(0, 2)) });
    const stream = piecewise(quiet, "https://example.test/a", 0, 11, new AbortController().signal, 4, 30);
    await expect(readAll(stream)).rejects.toThrow(/stopped sending/);
  });
});

describe("followedBy", () => {
  it("starts with what's here and carries on with the rest, then the pieces after it", async () => {
    serve();
    const { signal } = new AbortController();
    const joined = followedBy(FILE.slice(0, 5), fetchRange("https://example.test/a", 5, 9, signal));
    expect(await readAll(piecewise(joined, "https://example.test/a", 0, 19, signal, 5))).toEqual([...FILE]);
    expect(asked).toEqual(["bytes=5-9", "bytes=10-14", "bytes=15-19"]);
  });

  it("ends where it's all here, and fails when the rest doesn't come", async () => {
    expect(await readAll(followedBy(FILE.slice(0, 5), null))).toEqual([0, 1, 2, 3, 4]);
    await expect(readAll(followedBy(FILE.slice(0, 5), Promise.resolve(new Response(null, { status: 403 }))))).rejects.toThrow(/403/);
    await expect(readAll(followedBy(FILE.slice(0, 5), Promise.reject(new Error("gone"))))).rejects.toThrow("gone");
  });
});

describe("fetchRange", () => {
  it("gives up when YouTube doesn't start answering in time", async () => {
    vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))));
    await expect(fetchRange("https://example.test/a", 0, 1, new AbortController().signal, 20)).rejects.toThrow(/didn't answer/);
  });

  it("stops when the player no longer wants the piece", async () => {
    vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))));
    const control = new AbortController();
    const pending = fetchRange("https://example.test/a", 0, 1, control.signal, 5000);
    control.abort(new Error("seeked away"));
    await expect(pending).rejects.toThrow("seeked away");
  });

  it("passes a timely answer through", async () => {
    serve();
    const response = await fetchRange("https://example.test/a", 2, 5, new AbortController().signal, 1000);
    expect(response.status).toBe(206);
    expect(asked).toEqual(["bytes=2-5"]);
  });
});
