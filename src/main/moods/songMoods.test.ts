import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibraryMoods, Track } from "@shared/types";
import { openDatabase } from "../db";
import { Library } from "../library/library";
import { LibraryMoodsService } from "./libraryMoods";
import { SongMoods, type MoodSources } from "./songMoods";

const track = (id: string, title = `Song ${id}`): Track => ({ id: `youtube:${id}`, source: "youtube", sourceId: id, title, artists: [{ name: `Artist ${id}` }], durationMs: 200_000 });

describe("the moods of your songs", () => {
  let db: DatabaseSync;
  let sources: { tags: ReturnType<typeof vi.fn<MoodSources["tags"]>>; words: ReturnType<typeof vi.fn<MoodSources["words"]>> };
  let moods: SongMoods;

  beforeEach(() => {
    vi.useFakeTimers();
    db = openDatabase(":memory:");
    sources = { tags: vi.fn(async (t) => (t.sourceId.startsWith("sad") ? ["Downbeat"] : ["Party", "Upbeat"])), words: vi.fn(async () => null) };
    moods = new SongMoods(db, sources, 10);
  });
  afterEach(() => {
    moods.dispose();
    db.close();
    vi.useRealTimers();
  });

  it("asks about a song once and remembers", async () => {
    await Promise.all([moods.signs(track("sad1")), moods.signs(track("sad1"))]);
    expect(await moods.signs(track("sad1"))).toEqual({ tags: ["Downbeat"], words: null });
    expect(sources.tags).toHaveBeenCalledOnce();
    expect(moods.moods(track("sad1"))).toEqual(["sad"]);
    expect(moods.moods(track("never"))).toEqual([]);
  });

  it("manages without the words, and looks for them again a month later", async () => {
    sources.words.mockRejectedValueOnce(new Error("LRCLIB answered 503"));
    expect(await moods.signs(track("sad1"))).toEqual({ tags: ["Downbeat"], words: null });
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    sources.words.mockResolvedValueOnce({ all: 100, sad: 3, love: 0, party: 0, fight: 0 });
    expect((await moods.signs(track("sad1")))?.words?.sad).toBe(3);
  });

  it("stops asking for a while when YouTube Music keeps saying no, and keeps nothing wrong", async () => {
    sources.tags.mockRejectedValue(new Error("403"));
    for (let i = 0; i < 6; i++) expect(await moods.signs(track(`s${i}`))).toBeNull();
    expect(sources.tags).toHaveBeenCalledTimes(4);
    expect(moods.known(track("s0"))).toBeNull();
    sources.tags.mockResolvedValue(["Chill"]);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    expect((await moods.signs(track("s0")))?.tags).toEqual(["Chill"]);
  });

  it("never asks about more than three at once", async () => {
    let now = 0;
    let most = 0;
    sources.tags.mockImplementation(async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 50));
      now--;
      return ["Chill"];
    });
    const all = Promise.all(Array.from({ length: 10 }, (_, i) => moods.signs(track(`t${i}`))));
    await vi.advanceTimersByTimeAsync(500);
    await all;
    expect(most).toBe(3);
  });

  it("groups the library by itself, each song once, and again when one is added", async () => {
    const library = new Library(db);
    const shelf = new LibraryMoodsService(db, library, moods);
    const seen: LibraryMoods[] = [];
    shelf.onChange((m) => seen.push(m));
    library.setLiked(track("sad1"), true);
    library.createPlaylist("Mine", [track("sad1"), track("p1"), track("p2")]);
    shelf.start();
    expect(shelf.get()).toEqual({ groups: [], known: 0, total: 3 });
    await vi.advanceTimersByTimeAsync(40_000);
    expect(seen.at(-1)).toMatchObject({ known: 3, total: 3 });
    expect(seen.at(-1)!.groups.map((g) => [g.mood, g.tracks.map((t) => t.sourceId).sort()])).toEqual([["party", ["p1", "p2"]], ["sad", ["sad1"]]]);
    library.setLiked(track("sad2"), true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shelf.get().groups.find((g) => g.mood === "sad")!.tracks).toHaveLength(2);
    shelf.dispose();
  });
});
