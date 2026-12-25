import { describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types";
import { emptyQueue, loadQueue } from "@/player/queue";

// the shelves only need the shapes of these, not the app behind them
vi.mock("@/components/Cards", () => ({}));
vi.mock("@/components/playlistMenu", () => ({}));
vi.mock("@/components/trackMenu", () => ({ trackMenu: () => [] }));
vi.mock("@/components/MixCover", () => ({ mixHue: () => 0 }));
vi.mock("@/feed/homeSections", () => ({}));
vi.mock("@/player/store", () => ({ usePlayer: {} }));
vi.mock("@/library/store", () => ({ useLibrary: {} }));
vi.mock("@/ui/toast", () => ({}));
const { queueShelf } = await import("./shelves");
const { giantName, invert, shelfPlace } = await import("./world");

const song = (id: string): Track => ({ id, source: "youtube", sourceId: id, title: id, artists: [], durationMs: 1000 });

describe("queueShelf", () => {
  it("puts the song that's playing in front, with the queue on both sides", () => {
    const queue = loadQueue(emptyQueue, Array.from({ length: 100 }, (_, i) => song(`s${i}`)), 50, null);
    const { items, at } = queueShelf(queue);
    expect(items[at].title).toBe("s50");
    expect(items[at + 1].title).toBe("s51");
    expect(items.length).toBeLessThanOrEqual(80);
  });
  it("gives a song that comes round again a cover of its own, and the playing one the plain key", () => {
    const queue = loadQueue(emptyQueue, ["a", "b", "a", "a"].map(song), 2, null);
    const { items, at } = queueShelf(queue);
    expect(items[at].key).toBe("song:a");
    expect(new Set(items.map((i) => i.key)).size).toBe(4);
  });
  it("is empty with nothing queued", () => expect(queueShelf(emptyQueue).items).toEqual([]));
});

describe("giantName", () => {
  it("keeps the name and leaves out what's in brackets or after a dash", () => {
    expect(giantName("LUNA BALA (Slowed)")).toBe("LUNA BALA");
    expect(giantName("Blue Horizon Funk - Slowed")).toBe("BLUE HORIZON FUNK");
  });
  it("cuts a long name between words", () => expect(giantName("Studying Music for Better Concentration").length).toBeLessThanOrEqual(20));
  it("never comes out empty", () => expect(giantName("(Intro)")).toBe("(INTRO)"));
});

describe("shelfPlace", () => {
  it("is the same on both sides, and nobody stands inside anybody else", () => {
    for (let k = 0; k < 10; k++) {
      expect(shelfPlace(k).x).toBeCloseTo(-shelfPlace(-k).x);
      expect(shelfPlace(k + 1).x).toBeGreaterThan(shelfPlace(k).x);
    }
  });
});

describe("invert", () => {
  it("undoes a matrix", () => {
    const m = [2, 0, 0, 0, 0, 3, 1, 0, 0, 0, 4, 0, 5, 6, 7, 1];
    const i = invert(m);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) expect([0, 1, 2, 3].reduce((s, k) => s + m[k * 4 + r] * i[c * 4 + k], 0)).toBeCloseTo(r === c ? 1 : 0);
  });
});
