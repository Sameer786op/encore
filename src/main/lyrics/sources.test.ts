import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import type { Lyrics, Track } from "@shared/types";
import { openDatabase } from "../db";
import { editOf, editRatio, LyricsService, originalTitles, pickOriginal, stretch, wordsOf, type LyricsSources } from "./lyrics";

// Made-up lyrics only.

const track = (title: string, artist = "Some Artist", seconds = 200, id = "video00001"): Track => ({
  id: `youtube:${id}`,
  source: "youtube",
  sourceId: id,
  title,
  artists: [{ name: artist }],
  durationMs: seconds * 1000,
});

describe("edits of a song", () => {
  it("knows a slowed or sped-up edit by its title", () => {
    expect(editOf("Sem Tempo (Super Slowed)")).toBe("slowed");
    expect(editOf("MONTAGEM X - ULTRA SLOWED")).toBe("slowed");
    expect(editOf("Song (Sped Up)")).toBe("sped up");
    expect(editOf("Song - Nightcore")).toBe("sped up");
    expect(editOf("Song (Remix)")).toBeNull();
    expect(editOf("Song (Reverb)")).toBeNull();
  });

  it("finds the original song's name in an edit's title", () => {
    expect(originalTitles("Sem Tempo (Super Slowed)")).toEqual(["Sem Tempo"]);
    expect(originalTitles("LUNA BALA (Slowed + Reverb)")).toEqual(["LUNA BALA"]);
    expect(originalTitles("Someone, Other - worry [best part only version + slowed]")).toEqual(["worry", "Someone, Other"]);
    expect(originalTitles("MONTAGEM GUERREIRO ULTRA SLOWED")).toEqual(["MONTAGEM GUERREIRO"]);
  });

  it("only takes lengths that fit the kind of edit", () => {
    expect(editRatio("slowed", 120, 100)).toBe(1.2);
    expect(editRatio("slowed", 100, 100)).toBeNull();
    expect(editRatio("slowed", 200, 100)).toBeNull();
    expect(editRatio("sped up", 80, 100)).toBe(0.8);
    expect(editRatio("sped up", 120, 100)).toBeNull();
  });

  it("stretches every line by the same amount", () => {
    expect(stretch([{ time: 10, text: "a" }, { time: 20.5, text: "b" }], 1.25)).toEqual([
      { time: 12.5, text: "a" },
      { time: 25.625, text: "b" },
    ]);
  });

  it("picks the timed original, not another edit, of a length that fits", () => {
    const records = [
      { trackName: "Sem Tempo (Slowed)", artistName: "Other", duration: 120, syncedLyrics: "[00:01.00] x" },
      { trackName: "Sem Tempo", artistName: "Original Artist", duration: 100, plainLyrics: "words" },
      { trackName: "Sem Tempo", artistName: "Original Artist", duration: 101, syncedLyrics: "[00:01.00] y" },
      { trackName: "Something Else", artistName: "Original Artist", duration: 100, syncedLyrics: "[00:01.00] z" },
    ];
    const found = pickOriginal("Sem Tempo", "Edit Channel", "slowed", 121, records);
    expect(found?.record.syncedLyrics).toBe("[00:01.00] y");
    expect(found?.ratio).toBeCloseTo(121 / 101);
    expect(pickOriginal("Sem Tempo", "", "sped up", 121, records)).toBeNull();
  });
});

describe("the lyrics service", () => {
  let db: DatabaseSync;
  let sources: LyricsSources & { calls: string[] };
  let lrclib: Record<string, unknown>;
  let youtube: Record<string, Lyrics | null>;

  beforeEach(() => {
    db = openDatabase(":memory:");
    lrclib = {};
    youtube = {};
    sources = {
      calls: [],
      youtubeLyrics: async (videoId) => {
        sources.calls.push(`youtube ${videoId}`);
        return youtube[videoId] ?? null;
      },
      localPath: () => null,
    };
    // LRCLIB answers from the table above, by path and query
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const url = new URL(String(input));
      const key = `${url.pathname.replace("/api/", "")}?${url.searchParams.get("q") ?? url.searchParams.get("track_name")}`;
      const body = lrclib[key];
      return new Response(body === undefined ? "null" : JSON.stringify(body), { status: body === undefined ? 404 : 200 });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
  });

  it("takes YouTube Music's timed lyrics for the recording first", async () => {
    youtube.video00001 = { source: "youtube", synced: [{ time: 3, text: "made-up line" }], plain: "made-up line", timing: "exact", provider: "LyricFind" };
    const lyrics = await new LyricsService(db, sources).get(track("A Song"));
    expect(lyrics?.timing).toBe("exact");
    expect(lyrics?.provider).toBe("LyricFind");
  });

  it("goes on to LRCLIB when YouTube Music has only the words", async () => {
    youtube.video00001 = { source: "youtube", synced: null, plain: "made-up line" };
    lrclib["get?A Song"] = { trackName: "A Song", artistName: "Some Artist", duration: 200, syncedLyrics: "[00:05.00] made-up line" };
    const lyrics = await new LyricsService(db, sources).get(track("A Song"));
    expect(lyrics?.source).toBe("lrclib");
    expect(lyrics?.synced).toEqual([{ time: 5, text: "made-up line" }]);
  });

  it("stretches the original's timed lines for a slowed edit", async () => {
    lrclib["search?Sem Tempo"] = [{ trackName: "Sem Tempo", artistName: "Original Artist", duration: 100, syncedLyrics: "[00:10.00] first\n[00:20.00] second" }];
    const lyrics = await new LyricsService(db, sources).get(track("Sem Tempo (Slowed)", "Edit Channel", 125));
    expect(lyrics?.timing).toBe("stretched");
    expect(lyrics?.original).toEqual({ title: "Sem Tempo", artist: "Original Artist" });
    expect(lyrics?.synced).toEqual([
      { time: 12.5, text: "first" },
      { time: 25, text: "second" },
    ]);
  });

  it("finds the original on YouTube Music when LRCLIB doesn't have it", async () => {
    youtube.orig00001 = { source: "youtube", synced: [{ time: 8, text: "a line" }], plain: "a line", timing: "exact" };
    sources.originalOf = async () => ({ videoId: "orig00001", title: "Sem Tempo", artist: "Original Artist", durationMs: 100_000 });
    const lyrics = await new LyricsService(db, sources).get(track("Sem Tempo (Sped Up)", "Edit Channel", 80));
    expect(lyrics?.timing).toBe("stretched");
    expect(lyrics?.synced).toEqual([{ time: 6.4, text: "a line" }]);
  });

  it("falls back to the words alone, and says instrumental when the title does", async () => {
    youtube.video00001 = { source: "youtube", synced: null, plain: "only words" };
    expect((await new LyricsService(db, sources).get(track("Words Song")))?.plain).toBe("only words");
    const beat = await new LyricsService(db, sources).get(track("Dark Beat (Instrumental)", "x", 100, "video00002"));
    expect(beat?.instrumental).toBe(true);
  });

  it("looks again at songs an older version found only words or nothing for", async () => {
    db.prepare("INSERT INTO lyrics_cache (track_id, data, fetched_at) VALUES (?, ?, ?)").run("youtube:video00001", JSON.stringify({ source: "youtube", synced: null, plain: "only words" }), new Date().toISOString());
    db.prepare("INSERT INTO lyrics_cache (track_id, data, fetched_at) VALUES (?, ?, ?)").run("youtube:video00002", null, new Date().toISOString());
    youtube.video00001 = { source: "youtube", synced: [{ time: 1, text: "only words" }], plain: "only words", timing: "exact" };
    const service = new LyricsService(db, sources);
    expect((await service.get(track("A")))?.timing).toBe("exact");
    expect(await service.get(track("B", "x", 100, "video00002"))).toBeNull();
    expect(sources.calls).toEqual(["youtube video00001", "youtube video00002"]);
    // and only once
    await service.get(track("A"));
    expect(sources.calls).toHaveLength(2);
  });

  it("keeps times you tap in for words that came without any", async () => {
    youtube.video00001 = { source: "youtube", synced: null, plain: "one\n\ntwo" };
    const service = new LyricsService(db, sources);
    const tapped = [
      { time: 4, text: "one" },
      { time: 9, text: "two" },
    ];
    const saved = await service.saveMyTiming(track("A"), tapped);
    expect(saved?.timing).toBe("mine");
    expect(saved?.synced).toEqual(tapped);
    expect((await service.get(track("A")))?.synced).toEqual(tapped);
    await expect(service.saveMyTiming(track("A"), [{ time: 1, text: "other words" }])).rejects.toThrow();
  });

  it("puts your tapped times over everything, until you clear them, and drops them if the words change", async () => {
    youtube.video00001 = { source: "youtube", synced: [{ time: 3, text: "a" }, { time: 6, text: "b" }], plain: "a\nb", timing: "exact" };
    const service = new LyricsService(db, sources);
    const mine = [
      { time: 2.5, text: "a" },
      { time: 5.8, text: "b" },
    ];
    expect((await service.saveMyTiming(track("A"), mine))?.timing).toBe("mine");
    expect((await service.get(track("A")))?.synced).toEqual(mine);
    expect((await service.clearMyTiming(track("A")))?.timing).toBe("exact");
    await service.saveMyTiming(track("A"), mine);
    // the lyrics found change: the tapped times no longer fit them
    db.prepare("UPDATE lyrics_cache SET data = ? WHERE track_id = ?").run(JSON.stringify({ source: "youtube", synced: [{ time: 3, text: "new words" }], plain: null, timing: "exact" }), "youtube:video00001");
    expect((await service.get(track("A")))?.synced).toEqual([{ time: 3, text: "new words" }]);
  });

  it("compares lyrics by their words, not their spacing or pauses", () => {
    expect(wordsOf({ synced: [{ time: 0, text: "♪" }, { time: 1, text: "Hello, there" }], plain: null })).toBe(wordsOf({ synced: null, plain: "hello there\n\n" }));
  });
});
