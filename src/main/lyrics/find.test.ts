import { describe, expect, it } from "vitest";
import type { Lyrics, Track } from "@shared/types";
import { findByLyrics, findPassage, looksLikeLyrics, matchLyrics, wordKey } from "./find";

const track = (id: string, title: string, artist: string): Track => ({
  id: `youtube:${id}`,
  source: "youtube",
  sourceId: id,
  title,
  artists: [{ name: artist }],
  durationMs: 200_000,
});

const synced = (...lines: [number, string][]): Lyrics => ({ source: "lrclib", synced: lines.map(([time, text]) => ({ time, text })), plain: null });

const CALL_ME_MAYBE = synced(
  [0, "♪"],
  [6.4, "I threw a wish in the well"],
  [9.6, "Don't ask me, I'll never tell"],
  [12.8, "I looked to you as it fell"],
  [16, "And now you're in my way"],
  [60, "Hey, I just met you"],
  [62, "And this is crazy"],
  [64, "But here's my number"],
  [66, "So call me, maybe"],
  [120, "Hey, I just met you"],
  [122, "And this is crazy"],
);

describe("lyric search: words", () => {
  it("compares words the way people type them", () => {
    expect(wordKey("You're")).toBe(wordKey("youre"));
    expect(wordKey("'Cause")).toBe(wordKey("cuz"));
    expect(wordKey("sooo")).toBe(wordKey("so"));
    expect(wordKey("Shaam")).toBe(wordKey("sham"));
    expect(wordKey("yeh")).toBe(wordKey("ye"));
    expect(wordKey("Mañana")).toBe("manana");
  });

  it("treats four words or more as a remembered line", () => {
    expect(looksLikeLyrics("adele")).toBe(false);
    expect(looksLikeLyrics("taylor swift love story")).toBe(true);
    expect(looksLikeLyrics("hello from the")).toBe(false);
    expect(looksLikeLyrics("  i threw a wish  ")).toBe(true);
  });
});

describe("lyric search: finding the passage", () => {
  const lines = (CALL_ME_MAYBE.synced ?? []).map((l) => l.text);

  it("finds a line, marking the words that matched", () => {
    const found = matchLyrics(track("a", "Call Me Maybe", "Carly Rae Jepsen"), CALL_ME_MAYBE, "i threw a wish in the well");
    expect(found?.time).toBe(6.4);
    expect(found?.lines.map((l) => l.map((w) => w.text).join(" "))).toEqual(["I threw a wish in the well"]);
    expect(found?.lines[0].every((w) => w.hit)).toBe(true);
    expect(found?.before).toBeNull();
    expect(found?.after).toBe("Don't ask me, I'll never tell");
  });

  it("follows a line over a line break", () => {
    const found = matchLyrics(track("a", "Call Me Maybe", "Carly Rae Jepsen"), CALL_ME_MAYBE, "but heres my number so call me maybe");
    expect(found?.time).toBe(64);
    expect(found?.lines).toHaveLength(2);
    expect(found?.before).toBe("And this is crazy");
  });

  it("forgives a word remembered wrong or left out in a long line", () => {
    expect(findPassage(lines, "i looked at you as it fell and now youre in my way")?.start).toBe(3);
    expect(findPassage(lines, "dont ask me ill never tel")?.start).toBe(2);
  });

  it("takes the first time a repeated chorus is sung", () => {
    expect(findPassage(lines, "hey i just met you and this is crazy")?.start).toBe(5);
  });

  it("doesn't match words scattered or missing", () => {
    expect(findPassage(lines, "you are the reason i fell")).toBeNull();
    expect(findPassage(lines, "never gonna give you up")).toBeNull();
    expect(findPassage(lines, "call me")).toBeNull();
  });

  it("reads plain lyrics without times, skipping section labels", () => {
    const plain: Lyrics = { source: "youtube", synced: null, plain: "[Verse 1]\nWe were both young when I first saw you\nI close my eyes\n\n[Chorus]\nRomeo, take me somewhere" };
    const found = matchLyrics(track("b", "Love Story", "Taylor Swift"), plain, "we were both young when i first saw you");
    expect(found?.time).toBeNull();
    expect(found?.before).toBeNull();
    expect(found?.after).toBe("I close my eyes");
  });
});

describe("lyric search: songs", () => {
  const songs = [track("v1", "Call Me Maybe", "Carly Rae Jepsen"), track("v2", "Hey There Delilah", "Plain White T's"), track("v3", "Call Me Maybe (Remastered)", "Carly Rae Jepsen")];
  const lyricsOf = (t: Track) => Promise.resolve(t.title.startsWith("Call Me Maybe") ? CALL_ME_MAYBE : synced([1, "Hey there Delilah, what's it like in New York City?"]));

  it("returns only songs whose lyrics hold the line, each once", async () => {
    const found = await findByLyrics("i threw a wish in the well", { searchSongs: async () => songs, lyrics: lyricsOf });
    expect(found.map((m) => m.track.sourceId)).toEqual(["v1"]);
  });

  it("asks nothing for a short search, and skips a song searched by its own name", async () => {
    let asked = 0;
    const sources = {
      searchSongs: async () => {
        asked++;
        return songs;
      },
      lyrics: lyricsOf,
    };
    expect(await findByLyrics("call me", sources)).toEqual([]);
    expect(asked).toBe(0);
  });

  it("leaves out an upload named after the line, keeping the song it's from", async () => {
    const line = "We were both young when I first saw you";
    const found = await findByLyrics(line, {
      searchSongs: async () => [track("u1", `${line} ♥`, "Some Fan"), track("s1", "Love Story", "Taylor Swift")],
      lyrics: async () => synced([0, line], [4, "I close my eyes"]),
    });
    expect(found.map((m) => m.track.sourceId)).toEqual(["s1"]);
  });

  it("gets by when a song's lyrics never come or the search fails", async () => {
    const slow = await findByLyrics("i threw a wish in the well", {
      searchSongs: async () => songs,
      lyrics: (t) => (t.sourceId === "v1" ? Promise.reject(new Error("offline")) : lyricsOf(t)),
    });
    expect(slow.map((m) => m.track.sourceId)).toEqual(["v3"]);
    expect(await findByLyrics("i threw a wish in the well", { searchSongs: () => Promise.reject(new Error("offline")), lyrics: lyricsOf })).toEqual([]);
  });
});
