import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import type { HighlightSummary, Rewind } from "@shared/types";
import { openDatabase } from "../db";
import { Highlights, parsePeriod, periodOf } from "./highlights";

/** a story for a month or year, with how many times it's been made */
function story(year: number, month: number, made: number): Rewind {
  return {
    year,
    month,
    totals: { ms: made * 60_000, plays: made, songs: 1, artists: 1, days: 1 },
    previousMs: null,
    topSongs: [],
    topArtists: [],
    bestDay: null,
    hours: Array.from({ length: 24 }, () => 0),
    discoveries: { count: 0, top: null },
    moods: [],
  };
}

describe("Highlights", () => {
  let db: DatabaseSync;
  let now: Date;
  let months: { year: number; month: number }[];
  let made: string[];
  let told: string[];
  let changes: HighlightSummary[][];
  let highlights: Highlights;

  beforeEach(() => {
    db = openDatabase(":memory:");
    made = [];
    told = [];
    changes = [];
    months = [
      { year: 2026, month: 10 },
      { year: 2026, month: 11 },
      { year: 2026, month: 12 },
    ];
    highlights = new Highlights(db, {
      now: () => now,
      months: () => months,
      make: async (year, month) => {
        made.push(periodOf(year, month));
        return story(year, month, made.length);
      },
      notify: (h) => told.push(h.period),
      changed: (list) => changes.push(list),
    });
  });

  afterEach(() => db.close());

  it("reads periods", () => {
    expect(parsePeriod("2026-11")).toEqual({ year: 2026, month: 11 });
    expect(parsePeriod("2026")).toEqual({ year: 2026, month: 0 });
    expect(parsePeriod("2026-00")).toBeNull();
    expect(parsePeriod("2026-13")).toBeNull();
    expect(parsePeriod("../x")).toBeNull();
  });

  it("makes the month that just ended and tells it; earlier missed months quietly; never the month still going", async () => {
    now = new Date(2026, 11, 22, 10); // 22 December: the first run with highlights
    await highlights.check();
    expect(made).toEqual(["2026-10", "2026-11"]);
    expect(told).toEqual(["2026-11"]);
    const list = highlights.list();
    expect(list.map((h) => [h.period, h.seen])).toEqual([
      ["2026-11", false],
      ["2026-10", true],
    ]);
    expect(changes).toHaveLength(1);

    // nothing more to do the same day
    await highlights.check();
    expect(made).toHaveLength(2);
    expect(changes).toHaveLength(1);
  });

  it("makes the Wrap on 31 December, keeps it counting that day, and settles it in the new year", async () => {
    now = new Date(2026, 11, 31, 9);
    await highlights.check();
    expect(made).toEqual(["2026-10", "2026-11", "2026"]);
    expect(told).toEqual(["2026-11", "2026"]);
    let wrap = highlights.list().find((h) => h.period === "2026")!;
    expect(wrap).toMatchObject({ month: 0, final: false, seen: false });

    // later that day it's brought up to date when opened, without telling again
    now = new Date(2026, 11, 31, 22);
    const opened = await highlights.open("2026");
    expect(opened.totals.plays).toBe(4);
    expect(made).toEqual(["2026-10", "2026-11", "2026", "2026"]);
    expect(told).toEqual(["2026-11", "2026"]);
    expect(highlights.list().find((h) => h.period === "2026")!.seen).toBe(true);

    // New Year's Day: December is told, and the Wrap is settled once, quietly
    now = new Date(2027, 0, 1, 0, 1);
    months.push({ year: 2027, month: 1 });
    await highlights.check();
    expect(made.slice(4)).toEqual(["2026-12", "2026"]);
    expect(told).toEqual(["2026-11", "2026", "2026-12"]);
    wrap = highlights.list().find((h) => h.period === "2026")!;
    expect(wrap).toMatchObject({ final: true, seen: true });

    // a settled Wrap isn't made again, even when opened
    await highlights.open("2026");
    await highlights.check();
    expect(made).toHaveLength(6);
  });

  it("makes a missed Wrap the next time it runs, and tells it", async () => {
    now = new Date(2027, 0, 3, 18); // the computer was off on the 31st
    months.push({ year: 2027, month: 1 });
    await highlights.check();
    expect(made).toEqual(["2026-10", "2026-11", "2026-12", "2026"]);
    expect(told).toEqual(["2026-12", "2026"]);
    expect(highlights.list().map((h) => h.period)).toEqual(["2026", "2026-12", "2026-11", "2026-10"]);
    expect(highlights.list().find((h) => h.period === "2026")).toMatchObject({ final: true, seen: false });
  });

  it("makes older years' Wraps quietly, from imported history", async () => {
    months.unshift({ year: 2024, month: 5 }, { year: 2025, month: 3 });
    now = new Date(2026, 11, 22);
    await highlights.check();
    expect(made).toEqual(["2024-05", "2025-03", "2026-10", "2026-11", "2024", "2025"]);
    // 2025's Wrap was missed last New Year's, but January is long past: no notification now
    expect(told).toEqual(["2026-11"]);
    expect(highlights.list().filter((h) => !h.seen).map((h) => h.period)).toEqual(["2026-11"]);
  });

  it("does nothing before the year's last day, and nothing for a year with no listening", async () => {
    now = new Date(2026, 11, 30, 23, 59);
    await highlights.check();
    expect(made).not.toContain("2026");
    months = [];
    db.exec("DELETE FROM highlights");
    made = [];
    now = new Date(2026, 11, 31, 12);
    await highlights.check();
    expect(made).toEqual([]);
  });

  it("puts one away without opening it, and forgets them all with the history", async () => {
    now = new Date(2026, 11, 22);
    await highlights.check();
    highlights.seen("2026-11");
    expect(highlights.list().every((h) => h.seen)).toBe(true);
    highlights.clear();
    expect(highlights.list()).toEqual([]);
    await expect(highlights.open("2026-11")).rejects.toThrow();
  });

  it("runs one check at a time", async () => {
    now = new Date(2026, 11, 22);
    await Promise.all([highlights.check(), highlights.check(), highlights.check()]);
    expect(made).toEqual(["2026-10", "2026-11"]);
  });
});
