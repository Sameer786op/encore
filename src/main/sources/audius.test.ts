import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION } from "@shared/types";
import { addresses, Audius, coverUrl, mapSong } from "./audius";
import { firstFrame, tagLength } from "./mp3";
import { firstToWork } from "./race";

const PIC = "01JB0V3ZKMVGMVGVF8J3J50F0V";
const raw = (over: object = {}) => ({
  id: "NlV7dpp",
  title: "  Paper   Boats ",
  duration: 201,
  genre: "Phonk",
  permalink: "/asha/paper-boats",
  user: { id: "DBZjD", name: "Asha" },
  is_streamable: true,
  is_available: true,
  access: { stream: true },
  artwork: { "480x480": `https://one.example.com/content/${PIC}/480x480.jpg`, mirrors: ["https://two.example.com", "https://one.example.com", "nonsense"] },
  stream: { url: "https://one.example.com/tracks/cidstream/abc?signature=x", mirrors: ["https://two.example.com", "https://three.example.com"] },
  ...over,
});

/** `kbps` 320 or 128, at 44.1 kHz: frames one after another */
function mp3(kbps: 320 | 128, frames = 6, tag = 0): Uint8Array {
  const length = Math.floor((144 * kbps * 1000) / 44100);
  const out = new Uint8Array(tag + length * frames);
  if (tag) out.set([0x49, 0x44, 0x33, 4, 0, 0, ...[21, 14, 7, 0].map((n) => ((tag - 10) >> n) & 127)]);
  for (let i = 0; i < frames; i++) out.set([0xff, 0xfb, kbps === 320 ? 0xe0 : 0x90, 0x00], tag + i * length);
  return out;
}

/** a server that sends ranges of `file`, and JSON for the API */
function server(file: Uint8Array, answers: { json?: unknown; down?: RegExp; gone?: RegExp; whole?: RegExp } = {}) {
  const asked: string[] = [];
  const get = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    asked.push(url);
    if (answers.down?.test(url)) throw new TypeError("fetch failed");
    if (answers.gone?.test(url)) return new Response(null, { status: 404 });
    const range = new Headers(init?.headers).get("range");
    if (!range) return Response.json({ data: answers.json ?? [] });
    if (answers.whole?.test(url)) return new Response(file.slice(), { status: 200 });
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(range)!.map(Number);
    return new Response(file.slice(a, b + 1), { status: 206, headers: { "content-range": `bytes ${a}-${Math.min(b, file.length - 1)}/${file.length}` } });
  }) as typeof fetch;
  return { get, asked };
}

describe("a song on Audius", () => {
  it("becomes a track with its page, its artist's page and a cover the app fetches itself", () => {
    expect(mapSong(raw())).toEqual({
      id: "audius:NlV7dpp",
      source: "audius",
      sourceId: "NlV7dpp",
      title: "Paper Boats",
      artists: [{ id: "audius:DBZjD", name: "Asha" }],
      durationMs: 201_000,
      artwork: `encore-media://cover/audius/tracks/NlV7dpp/${PIC}/480x480?h=one.example.com,two.example.com`,
      link: "https://audius.co/asha/paper-boats",
    });
  });

  it("is left out when it can't just be played", () => {
    for (const over of [{ is_stream_gated: true }, { access: { stream: false } }, { is_unlisted: true }, { is_delete: true }, { is_available: false }, { title: " " }, { id: "../x" }]) expect(mapSong(raw(over))).toBeNull();
  });

  it("takes covers only from where Audius keeps them", () => {
    expect(coverUrl("tracks", "a1b", { "480x480": "https://one.example.com/other/480x480.jpg" })).toBeUndefined();
    expect(coverUrl("tracks", "a1b", { "480x480": `http://one.example.com/content/${PIC}/480x480.jpg` })).toBeUndefined();
    expect(coverUrl("tracks", "a1b", null)).toBeUndefined();
  });

  it("can be had from the other computers that have it", () => {
    expect(addresses(raw().stream)).toEqual(["one", "two", "three"].map((h) => `https://${h}.example.com/tracks/cidstream/abc?signature=x`));
    expect(addresses(null)).toEqual([]);
  });
});

describe("its file", () => {
  it("says its real bitrate, not the one it should have", async () => {
    const { get } = server(mp3(320));
    const audius = new Audius(get);
    expect(await audius.quality("NlV7dpp")).toEqual({ codec: "mp3", kbps: 320, sampleRate: 44100 });
    expect(await new Audius(server(mp3(128)).get).quality("NlV7dpp")).toMatchObject({ kbps: 128 });
    // asked for once
    expect((await audius.file("NlV7dpp")).contentLength).toBe(mp3(320).length);
  });

  it("is read behind a big tag", async () => {
    const { get, asked } = server(mp3(128, 6, 70_000));
    expect(await new Audius(get).quality("NlV7dpp")).toMatchObject({ kbps: 128 });
    expect(asked).toHaveLength(2);
  });

  it("comes from the next computer when the first is away, or only sends it whole", async () => {
    for (const trouble of [{ down: /one\.example|api\.audius\.co.*stream/ }, { whole: /one\.example|api\.audius\.co.*stream/ }]) {
      const { get } = server(mp3(320), { json: [raw()], ...trouble });
      const audius = new Audius(get);
      expect((await audius.search("boats")).tracks).toHaveLength(1);
      expect((await audius.file("NlV7dpp")).url).toContain("two.example.com");
    }
  });

  it("knows when only a part of it was put up", async () => {
    // 160,000 bytes at 320 kbps are four seconds
    const { get } = server(mp3(320, 154), { json: [raw({ duration: 900 })] });
    const audius = new Audius(get);
    await audius.search("boats");
    await audius.file("NlV7dpp");
    expect(audius.problemWith("NlV7dpp")).toBe("only its first minute made it to Audius");
  });

  it("says why it can't be had", async () => {
    const gone = new Audius(server(mp3(320), { gone: /stream/ }).get);
    await expect(gone.file("NlV7dpp")).rejects.toThrow();
    expect(gone.problemWith("NlV7dpp")).toBe("it isn't on Audius any more");
    const offline = new Audius(server(mp3(320), { down: /./ }).get);
    await expect(offline.file("NlV7dpp")).rejects.toThrow();
    expect(offline.problemWith("NlV7dpp")).toBe(NO_CONNECTION);
  });
});

describe("an MP3's frames", () => {
  it("aren't mistaken for the same bytes inside the sound", () => {
    const file = mp3(320);
    const cut = new Uint8Array(file.length + 9);
    // what looks like the start of a frame, with none after it
    cut.set([1, 0xff, 0xfb, 0x90, 0x00, 7, 7, 7, 7]);
    cut.set(file, 9);
    expect(firstFrame(cut)).toMatchObject({ kbps: 320, at: 9 });
    expect(firstFrame(new Uint8Array(400))).toBeNull();
  });

  it("start after the tag", () => {
    expect(tagLength(mp3(320, 2, 500))).toBe(500);
    expect(tagLength(mp3(320, 2))).toBe(0);
  });
});

describe("firstToWork", () => {
  const later = (ms: number, value: string) => new Promise<string>((resolve) => setTimeout(() => resolve(value), ms));

  it("leaves the others alone when the first way is quick", async () => {
    const go = vi.fn((way: string) => later(5, way));
    expect(await firstToWork(["a", "b"], go, 60)).toBe("a");
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("goes on at once from one that fails, and past one that's slow, which it calls off", async () => {
    expect(await firstToWork(["a", "b"], (way) => (way === "a" ? Promise.reject(new Error("no")) : later(5, way)), 5000)).toBe("b");
    let stopped = false;
    const go = (way: string, signal: AbortSignal) => {
      if (way === "a") signal.addEventListener("abort", () => (stopped = true));
      return later(way === "a" ? 400 : 5, way);
    };
    expect(await firstToWork(["a", "b"], go, 15)).toBe("b");
    expect(stopped).toBe(true);
  });

  it("gives up with every reason once none is left", async () => {
    await expect(firstToWork(["a", "b"], (way) => Promise.reject(new Error(way)), 5)).rejects.toMatchObject({ errors: [new Error("a"), new Error("b")] });
    await expect(firstToWork([], () => Promise.resolve(1), 5)).rejects.toThrow();
  });
});
