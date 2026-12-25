import { describe, expect, it } from "vitest";
import type { LibrarySnapshot } from "@shared/types";
import { isFirstOpen } from "./door";

const nothing: LibrarySnapshot = { liked: [], playlists: [], history: [], albums: [], artists: [], moments: [] };
const none = [{ connected: false }, { connected: false }, { connected: false }];
const out = { available: true };

describe("isFirstOpen", () => {
  it("welcomes someone with nothing here yet", () => {
    expect(isFirstOpen(nothing, none, out)).toBe(true);
  });

  it("leaves someone who already uses Vyse Music alone", () => {
    const song = { id: "youtube:a", source: "youtube" as const, sourceId: "a", title: "A", artists: [], durationMs: 0 };
    expect(isFirstOpen({ ...nothing, liked: [{ track: song, likedAt: "2026-12-25" }] as LibrarySnapshot["liked"] }, none, out)).toBe(false);
    expect(isFirstOpen(nothing, [{ connected: false }, { connected: true }], out)).toBe(false);
    expect(isFirstOpen(nothing, none, { available: true, profile: { name: "Sam Lee", firstName: "Sam" } })).toBe(false);
  });

  it("doesn't ask in a copy that can't sign anyone in", () => {
    expect(isFirstOpen(nothing, none, { available: false })).toBe(false);
  });
});
