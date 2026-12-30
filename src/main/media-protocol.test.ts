import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./youtube/client", () => ({ getYouTube: () => Promise.reject(new Error("offline in tests")), trustYouTube: () => undefined, doubtYouTube: () => undefined }));

const { AnotherFileError, piecewise } = await import("./media-protocol");

const FILE = Uint8Array.from({ length: 20 }, (_, i) => i);
const URL = "https://example.test/a";
const asked: string[] = [];

/** what the next requests meet, in order; after those, all is well */
type Trouble = "down" | "nothing" | number | { after: number; then: "reset" | "quiet" };

/** a server that answers ranges of FILE, at most `cap` bytes each, once it's through with its troubles */
function serve(troubles: Trouble[] = [], cap = Infinity) {
  const waiting = [...troubles];
  vi.stubGlobal("fetch", async (url: string, init: { headers: { range: string } }) => {
    asked.push(`${url === URL ? "" : `${url} `}${init.headers.range.slice(6)}`);
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.range)!.map(Number);
    const trouble = waiting.shift();
    if (trouble === "down") throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) });
    if (typeof trouble === "number") return new Response(null, { status: trouble });
    if (trouble === "nothing") return new Response(new Uint8Array(0), { status: 206 });
    if (trouble) {
      const { after, then } = trouble;
      const sound = new ReadableStream<Uint8Array>({
        start(controller) {
          if (after) controller.enqueue(FILE.slice(a, a + after));
        },
        pull(controller) {
          if (then === "reset") controller.error(new TypeError("terminated", { cause: new Error("read ECONNRESET") }));
          else return new Promise(() => undefined);
        },
      });
      return new Response(sound, { status: 206 });
    }
    return new Response(FILE.slice(a, Math.min(b + 1, a + cap)), { status: 206 });
  });
}

const song = (options: Partial<Parameters<typeof piecewise>[0]> = {}) =>
  piecewise({ url: URL, start: 0, end: 19, signal: new AbortController().signal, pieceBytes: 8, stallMs: 40, patienceMs: 400, againMs: 1, ...options });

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
  it("answers the whole range, a piece at a time", async () => {
    serve();
    expect(await readAll(song({ start: 2, end: 13, pieceBytes: 4 }))).toEqual([...FILE.slice(2, 14)]);
    expect(asked).toEqual(["2-5", "6-9", "10-13"]);
  });

  it("carries on from where a short piece stopped", async () => {
    serve([], 3);
    expect(await readAll(song({ end: 7, pieceBytes: 4 }))).toEqual([...FILE.slice(0, 8)]);
    expect(asked).toEqual(["0-3", "3-6", "6-7"]);
  });

  it("starts with the bytes that are here already", async () => {
    serve();
    expect(await readAll(song({ head: FILE.slice(0, 5) }))).toEqual([...FILE]);
    expect(asked).toEqual(["5-12", "13-19"]);
    asked.length = 0;
    expect(await readAll(song({ end: 4, head: FILE.slice(0, 5) }))).toEqual([0, 1, 2, 3, 4]);
    expect(asked).toEqual([]);
  });

  it("takes a piece in at once and only asks for the next when there's room for it", async () => {
    // YouTube hangs up on a connection that's read as slowly as a song plays
    serve();
    const reader = song().getReader();
    await vi.waitFor(() => expect(asked).toEqual(["0-7"]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toEqual(["0-7"]);
    await reader.read();
    await vi.waitFor(() => expect(asked).toEqual(["0-7", "8-15"]));
  });

  it("goes on from the same byte when the connection breaks part-way", async () => {
    serve([{ after: 3, then: "reset" }, { after: 2, then: "reset" }]);
    expect(await readAll(song())).toEqual([...FILE]);
    expect(asked).toEqual(["0-7", "3-10", "5-12", "13-19"]);
  });

  it("goes on when the bytes stop coming without a word", async () => {
    serve([{ after: 3, then: "quiet" }]);
    expect(await readAll(song())).toEqual([...FILE]);
    expect(asked).toEqual(["0-7", "3-10", "11-18", "19-19"]);
  });

  it("waits for a connection that's gone to come back", async () => {
    serve([{ after: 3, then: "reset" }, "down", "down", "down", "down", "down"]);
    expect(await readAll(song())).toEqual([...FILE]);
  });

  it("gives up on it after a while, and says so", async () => {
    serve(Array(1000).fill("down"));
    const gaveUp = vi.fn();
    await expect(readAll(song({ patienceMs: 30, gaveUp }))).rejects.toThrow("fetch failed");
    expect(gaveUp).toHaveBeenCalledOnce();
  });

  it("asks where the file is now when its address is refused", async () => {
    serve([{ after: 8, then: "reset" }, 403]);
    const renew = vi.fn(async (refused: boolean) => (refused ? "https://example.test/b" : URL));
    expect(await readAll(song({ renew }))).toEqual([...FILE]);
    expect(renew.mock.calls).toEqual([[false], [true]]);
    expect(asked).toEqual(["0-7", "8-15", "https://example.test/b 8-15", "https://example.test/b 16-19"]);
  });

  it("fails when it's refused again and again, or is another file by now, so the player asks afresh", async () => {
    serve([403, 403, 403]);
    await expect(readAll(song({ renew: async () => URL }))).rejects.toThrow(/answered 403/);
    expect(asked).toHaveLength(3);
    asked.length = 0;
    serve([{ after: 4, then: "reset" }]);
    await expect(readAll(song({ renew: () => Promise.reject(new AnotherFileError("another file")) }))).rejects.toThrow(/another file/);
    expect(asked).toHaveLength(1);
  });

  it("doesn't go round for ever when a server answers with nothing", async () => {
    serve(Array(1000).fill("nothing"));
    await expect(readAll(song())).rejects.toThrow(/answered with nothing/);
    expect(asked.length).toBeLessThan(5);
  });

  it("stops asking once nobody listens", async () => {
    serve(Array(1000).fill("down"));
    const listener = new AbortController();
    const reader = song({ signal: listener.signal, patienceMs: 5000 }).getReader();
    void reader.read().catch(() => undefined);
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(2));
    listener.abort();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const count = asked.length;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(asked.length).toBe(count);
  });
});
