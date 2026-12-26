import { describe, expect, it } from "vitest";
import { isPlace, placeOf } from "./place";
import type { Route } from "./store";

describe("placeOf", () => {
  const stack: Route[] = [{ name: "home" }, { name: "album", id: "a" }, { name: "search" }, { name: "artist", id: "b" }, { name: "album", id: "c" }, { name: "settings" }, { name: "import-job", id: "d" }];

  it("lights up where you are", () => {
    expect([0, 2, 5, 6].map((i) => placeOf(stack, i))).toEqual(["home", "search", "settings", "library"]);
  });

  it("has Recently played and Settings beside the Library, not in it", () => {
    expect((["home", "search", "library", "history", "settings"] as const).map((name) => placeOf([{ name: "library" }, { name }], 1))).toEqual(["home", "search", "library", "history", "settings"]);
    expect((["liked", "listening", "moments", "local", "import"] as const).map((name) => [isPlace(name), placeOf([{ name: "settings" }, { name }], 1)])).toEqual(Array(5).fill([false, "library"]));
  });

  it("keeps an album or an artist with the place it was opened from", () => {
    expect([1, 3, 4].map((i) => placeOf(stack, i))).toEqual(["home", "search", "search"]);
    expect(placeOf([{ name: "history" }, { name: "album", id: "a" }], 1)).toBe("history");
    // fifty pages on, where it all began may be forgotten
    expect(placeOf([{ name: "mix", id: "m" }], 0)).toBe("home");
  });
});
