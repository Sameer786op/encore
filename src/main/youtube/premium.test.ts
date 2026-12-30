import { describe, expect, it, vi } from "vitest";
import { Pool, PremiumAudio } from "./premium";

/** a song that isn't patient: tests can't wait a minute */
const song = (length: number, open: () => { stream: ReadableStream<Uint8Array>; abort(): void }, { pool = new Pool(), stallMs = 30, patienceMs = 60 } = {}) => new PremiumAudio(length, open, pool, stallMs, patienceMs, 1);

/** sources that each do as they're told: send these bytes, then end, break, or go quiet */
function sources(...runs: { send: number[]; then: "end" | "break" | "quiet" }[]) {
  const opened: { aborted: boolean }[] = [];
  const open = () => {
    const { send, then } = runs[Math.min(opened.length, runs.length - 1)];
    const one = { aborted: false };
    opened.push(one);
    const stream = new ReadableStream<Uint8Array>({
      start: (c) => void (send.length && c.enqueue(Uint8Array.from(send))),
      pull(c) {
        if (then === "end") c.close();
        else if (then === "break") c.error(new TypeError("terminated", { cause: new Error("read ECONNRESET") }));
        else return new Promise(() => undefined);
      },
    });
    return { stream, abort: () => void (one.aborted = true) };
  };
  return { open, opened };
}

/** a source the test feeds by hand, like SABR handing over segments */
function feed() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  const source = {
    stream,
    aborted: false,
    abort() {
      source.aborted = true;
      controller.error(new Error("aborted"));
    },
  };
  return { source, push: (...bytes: number[]) => controller.enqueue(Uint8Array.from(bytes)), end: () => controller.close() };
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(...value);
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("PremiumAudio", () => {
  it("doesn't fetch anything until the song is read", () => {
    const open = vi.fn(() => feed().source);
    new PremiumAudio(4, open, new Pool());
    expect(open).not.toHaveBeenCalled();
  });

  it("hands over a range as its bytes arrive, waiting for the ones still to come", async () => {
    const { source, push, end } = feed();
    const audio = new PremiumAudio(6, () => source, new Pool());
    const middle = readAll(audio.read(2, 4));
    push(10, 11, 12);
    await tick();
    push(13, 14, 15);
    end();
    expect(await middle).toEqual([12, 13, 14]);
    expect(await readAll(audio.read(0, 5))).toEqual([10, 11, 12, 13, 14, 15]);
    expect(audio.spent).toBe(false);
  });

  it("fails when the audio stops short, so the song can be played the usual way", async () => {
    const audio = song(6, sources({ send: [1, 2, 3], then: "end" }).open);
    const tail = readAll(audio.read(4, 5));
    await expect(tail).rejects.toThrow(/stopped at 3 of 6/);
    expect(audio.failed).toBe(true);
    expect(audio.lost).toBe(false);
    expect(audio.spent).toBe(true);
    // what did arrive can still be read
    expect(await readAll(audio.read(0, 2))).toEqual([1, 2, 3]);
  });

  it("fails when more arrives than YouTube said there would be", async () => {
    const { source, push } = feed();
    const audio = new PremiumAudio(2, () => source, new Pool());
    const all = readAll(audio.read(0, 1));
    push(1, 2, 3);
    await expect(all).rejects.toThrow(/More audio/);
    expect(audio.failed).toBe(true);
  });

  it("lets go of the oldest song once memory runs past the limit, but keeps the two most recent", async () => {
    const pool = new Pool(10, 2);
    const feeds = [feed(), feed(), feed()];
    const songs = feeds.map((f) => new PremiumAudio(6, () => f.source, pool));
    const first = readAll(songs[0].read(0, 5));
    songs[1].read(0, 0);
    expect(songs[0].spent).toBe(false);
    songs[2].read(0, 0);
    expect(songs[0].spent).toBe(true);
    expect(feeds[0].source.aborted).toBe(true);
    await expect(first).rejects.toThrow();
    expect(songs[1].spent).toBe(false);
    expect(songs[2].spent).toBe(false);
  });

  it("carries on from where it was when the connection breaks, as if nothing had happened", async () => {
    const { open, opened } = sources({ send: [1, 2], then: "break" }, { send: [], then: "break" }, { send: [1, 2, 3, 4], then: "quiet" }, { send: [1, 2, 3, 4, 5, 6], then: "end" });
    const audio = song(6, open);
    expect(await readAll(audio.read(0, 5))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(opened.map((one) => one.aborted)).toEqual([true, true, true, false]);
    expect(audio.spent).toBe(false);
  });

  it("gives up when the audio doesn't come back for too long, and knows that only the connection was lost", async () => {
    const { open, opened } = sources({ send: [1, 2], then: "quiet" });
    const audio = song(6, open);
    await expect(readAll(audio.read(0, 5))).rejects.toThrow(/stopped arriving/);
    expect(audio.failed).toBe(true);
    expect(audio.lost).toBe(true);
    expect(opened.length).toBeGreaterThan(1);
    expect(opened.every((one) => one.aborted)).toBe(true);
  });

  it("keeps only the two newest songs downloading, so skipping through songs doesn't pile up downloads", async () => {
    const pool = new Pool(1000, 2, 2);
    const feeds = [feed(), feed(), feed()];
    const songs = feeds.map((f) => new PremiumAudio(6, () => f.source, pool));
    const first = readAll(songs[0].read(0, 5));
    songs[1].read(0, 0);
    songs[2].read(0, 0);
    expect(songs[0].spent).toBe(true);
    expect(feeds[0].source.aborted).toBe(true);
    await expect(first).rejects.toThrow();
    expect(songs[1].fetching).toBe(true);
    expect(songs[2].fetching).toBe(true);
  });

  it("leaves a song that has finished downloading alone when newer ones start", async () => {
    const pool = new Pool(1000, 2, 2);
    const feeds = [feed(), feed(), feed()];
    const songs = feeds.map((f) => new PremiumAudio(3, () => f.source, pool));
    const whole = readAll(songs[0].read(0, 2));
    feeds[0].push(1, 2, 3);
    feeds[0].end();
    expect(await whole).toEqual([1, 2, 3]);
    songs[1].read(0, 0);
    songs[2].read(0, 0);
    expect(songs[0].spent).toBe(false);
    expect(songs[0].fetching).toBe(false);
  });

  it("counts a song read again as the most recent", () => {
    const pool = new Pool(10, 2);
    const feeds = [feed(), feed(), feed()];
    const songs = feeds.map((f) => new PremiumAudio(6, () => f.source, pool));
    songs[0].read(0, 0);
    songs[1].read(0, 0);
    songs[0].read(0, 0);
    songs[2].read(0, 0);
    expect(songs[0].spent).toBe(false);
    expect(songs[1].spent).toBe(true);
  });
});
