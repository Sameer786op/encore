import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import type { Track } from "@shared/types";
import { openDatabase } from "../db";
import { Library } from "../library/library";
import type { Matcher } from "../matching/matcher";
import { ListeningHistory, longestStreak } from "./history";

function track(n: number, artist = `Artist ${n}`): Track {
  const id = `video${String(n).padStart(6, "0")}`;
  return { id: `youtube:${id}`, source: "youtube", sourceId: id, title: `Song ${n}`, artists: [{ name: artist }], durationMs: 200_000, artwork: `https://example.com/${n}.jpg` };
}

/** a time in November 2026 (or another month), in this computer's time */
const at = (day: number, hour = 12, month = 11) => new Date(2026, month - 1, day, hour, 0);

describe("Rewind", () => {
  let db: DatabaseSync;
  let library: Library;
  let history: ListeningHistory;

  beforeEach(() => {
    db = openDatabase(":memory:");
    library = new Library(db);
    history = new ListeningHistory(db, { cachedCandidates: () => null } as unknown as Matcher);
  });

  afterEach(() => db.close());

  it("tells a month: how long, what, who, when and what was new", () => {
    // October: song 1 once
    library.recordPlay(track(1), 60_000, at(20, 12, 10));
    // November: song 1 three times (two at 11 pm), song 2 once, and song 9 twice from Spotify
    library.recordPlay(track(1), 180_000, at(3, 23));
    library.recordPlay(track(1), 180_000, at(3, 23));
    library.recordPlay(track(1), 180_000, at(14, 9));
    library.recordPlay(track(2, "Artist 1"), 120_000, at(14, 10));
    history.add("spotify", [{ playedAt: at(20, 8).toISOString(), playedMs: 200_000, playCount: 2, title: "Song 9", artist: "Artist 9" }]);
    // December: not part of it
    library.recordPlay(track(3), 100_000, at(1, 12, 12));

    const { moodSongs, ...november } = history.rewind(2026, 11);
    expect(november.totals).toEqual({ ms: 860_000, plays: 6, songs: 3, artists: 2, days: 3 });
    expect(november.previousMs).toBe(60_000);
    expect(november.topSongs.map((s) => [s.title, s.plays])).toEqual([
      ["Song 1", 3],
      ["Song 9", 2],
      ["Song 2", 1],
    ]);
    // Artist 1 has songs 1 and 2; their cover is the one played most
    expect(november.topArtists[0]).toEqual({ name: "Artist 1", plays: 4, ms: 660_000, artwork: "https://example.com/1.jpg" });
    expect(november.bestDay).toEqual({ date: "2026-11-03", ms: 360_000 });
    expect(november.hours[23]).toBe(2);
    expect(november.hours.reduce((a, b) => a + b, 0)).toBe(6);
    // song 1 was heard in October already
    expect(november.discoveries.count).toBe(2);
    expect(november.discoveries.top?.title).toBe("Song 9");
    expect(moodSongs.map((s) => s.track.title)).toEqual(["Song 1", "Song 2"]);

    expect(history.rewindMonths().map((m) => [m.year, m.month, m.plays])).toEqual([
      [2026, 12, 1],
      [2026, 11, 6],
      [2026, 10, 1],
    ]);
  });

  it("doesn't call everything new in the first month of the history", () => {
    library.recordPlay(track(1), 60_000, at(5));
    const october = history.rewind(2026, 11);
    expect(october.discoveries).toEqual({ count: 0, top: null });
    expect(october.previousMs).toBeNull();
  });

  it("is empty for a month with no listening", () => {
    const empty = history.rewind(2026, 6);
    expect(empty.totals.plays).toBe(0);
    expect(empty.topSongs).toEqual([]);
    expect(empty.bestDay).toBeNull();
  });

  it("tells a whole year: each month, the longest run of days, the first song and the top ten", () => {
    // 2025: one play, to compare with
    library.recordPlay(track(40), 30_000, new Date(2025, 6, 4, 12));
    // 2026: the year starts with song 7 on 1 January just after midnight
    library.recordPlay(track(7), 100_000, new Date(2026, 0, 1, 0, 5));
    // three days in a row in March, then two in a row in November
    for (const day of [10, 11, 12]) library.recordPlay(track(1), 200_000, new Date(2026, 2, day, 18));
    for (const day of [3, 4]) library.recordPlay(track(2), 150_000, at(day, 21));
    // twelve songs once each in November, so the top ten is cut
    for (let n = 10; n < 22; n++) library.recordPlay(track(n), 60_000, at(20, 9));
    // 2027 isn't part of it
    library.recordPlay(track(99), 60_000, new Date(2027, 0, 1, 0, 5));

    const { moodSongs, ...wrap } = history.wrap(2026);
    expect(wrap.month).toBe(0);
    expect(wrap.totals).toMatchObject({ plays: 18, songs: 15 });
    expect(wrap.previousMs).toBe(30_000);
    expect(wrap.months).toHaveLength(12);
    expect(wrap.months![0]).toBe(100_000);
    expect(wrap.months![2]).toBe(600_000);
    expect(wrap.months![10]).toBe(300_000 + 12 * 60_000);
    expect(wrap.streak).toEqual({ days: 3, from: "2026-03-10", to: "2026-03-12" });
    expect(wrap.firstSong).toMatchObject({ title: "Song 7", plays: 1 });
    expect(new Date(wrap.firstSong!.at).getFullYear()).toBe(2026);
    expect(wrap.topSongs).toHaveLength(10);
    expect(wrap.topSongs.slice(0, 2).map((s) => s.title)).toEqual(["Song 1", "Song 2"]);
    expect(wrap.topArtists.length).toBeLessThanOrEqual(5);
    expect(moodSongs.length).toBeLessThanOrEqual(12);
  });
});

describe("longest streak", () => {
  it("counts days in a row, across months and a change of clocks", () => {
    expect(longestStreak([])).toBeNull();
    expect(longestStreak(["2026-05-01"])).toEqual({ days: 1, from: "2026-05-01", to: "2026-05-01" });
    expect(longestStreak(["2026-03-31", "2026-03-28", "2026-03-29", "2026-03-30", "2026-03-29", "2026-04-01", "2026-04-03"])).toEqual({ days: 5, from: "2026-03-28", to: "2026-04-01" });
    // the earliest of equally long runs
    expect(longestStreak(["2026-01-01", "2026-01-02", "2026-06-01", "2026-06-02"])).toEqual({ days: 2, from: "2026-01-01", to: "2026-01-02" });
    expect(longestStreak(["2026-12-31", "2027-01-01"])!.days).toBe(2);
  });
});
