import { describe, expect, it } from "vitest";
import { fitsMood, flavourOf, moodsOfSong } from "./moodOf";
import { countWords, plainWord } from "./moodWords";

/** counts for a song of 200 words */
const words = (some: { sad?: number; love?: number; party?: number; fight?: number }) => ({ all: 200, sad: 0, love: 0, party: 0, fight: 0, ...some });
/** YouTube Music gives these to nearly every Hindi ballad, happy or not */
const BALLAD = ["Popular", "Romance", "2010s", "Chill", "Hindi", "Upbeat"];

describe("the mood of a song", () => {
  it("tells a heartbreak from a love song when the tags are the same", () => {
    expect(moodsOfSong({ tags: BALLAD, words: words({ sad: 14 }) })[0]).toBe("sad");
    expect(moodsOfSong({ tags: BALLAD, words: words({ love: 7 }) })).toEqual(["warm"]);
    expect(moodsOfSong({ tags: BALLAD, words: words({ sad: 5, love: 5 }) }).sort()).toEqual(["sad", "warm"]);
  });

  it("doesn't take a slow song for a happy one because it's tagged Upbeat", () => {
    expect(moodsOfSong({ tags: BALLAD })).not.toContain("feel-good");
    expect(moodsOfSong({ tags: ["Upbeat", "Pop"] })).toEqual(["feel-good"]);
  });

  it("keeps dance songs for a party and pumping ones for energy", () => {
    expect(moodsOfSong({ tags: ["Party", "Pump-up", "Upbeat", "Hindi"] })[0]).toBe("party");
    expect(moodsOfSong({ tags: ["Party", "Pump-up", "Hip hop"], words: words({ fight: 5 }) })[0]).toBe("energize");
    // tagged for both, it's in one of the two groups, or they'd be the same
    expect(moodsOfSong({ tags: ["Party", "Pump-up", "Workout", "Electronic"] })).toEqual(["workout"]);
    // phonk is tagged Focus, but nobody studies to it
    expect(moodsOfSong({ tags: ["Party", "Pump-up", "Workout", "Focus", "Instrumental"] })).not.toContain("focus");
  });

  it("goes by the words alone when there are no tags, and says nothing when there's nothing", () => {
    expect(moodsOfSong({ tags: [], words: words({ sad: 6 }) })).toEqual(["sad"]);
    expect(moodsOfSong({ tags: [], words: { all: 12, sad: 4, love: 0, party: 0, fight: 0 } })).toEqual([]);
    expect(moodsOfSong({ tags: ["Popular", "2010s"] })).toEqual([]);
  });

  it("is looser about what sits well among songs of a mood", () => {
    const soft = { tags: ["Chill", "Romance"] };
    expect(moodsOfSong({ tags: ["Chill", "Downbeat"] })).toEqual(["sad"]);
    expect(fitsMood({ tags: ["Chill", "Downbeat"] }, "chill")).toBe(true);
    expect(fitsMood(soft, "party")).toBe(false);
  });

  it("names a language or a scene, not a decade", () => {
    expect(flavourOf(BALLAD)).toBe("Hindi");
    expect(flavourOf(["Party", "2020s", "Hindi", "Desi hip-hop"])).toBe("Desi hip-hop");
    expect(flavourOf(["Pop", "Rock"])).toBeNull();
  });
});

describe("telling words", () => {
  it("knows a word however it's spelled", () => {
    expect(plainWord("Pyaar")).toBe(plainWord("pyar"));
    expect(plainWord("ज़ख़्म")).toBe(plainWord("जख्म"));
    expect(countWords("pyaar pyar PYAAR")).toMatchObject({ all: 3, love: 3 });
  });

  // made-up lines, no song's
  it("counts them in Hindi in either script, Punjabi, Tamil, Spanish and English", () => {
    expect(countWords("मेज़ पर तन्हाई और थोड़ा दर्द")).toMatchObject({ all: 6, sad: 2 });
    expect(countWords("mez par tanhaai aur thoda dard")).toMatchObject({ all: 6, sad: 2 });
    expect(countWords("ਮੇਜ਼ ਤੇ ਦਰਦ")).toMatchObject({ sad: 1 });
    expect(countWords("மேசையில் காதல்")).toMatchObject({ love: 1 });
    expect(countWords("la mesa quiere bailar")).toMatchObject({ party: 1 });
    expect(countWords("the table is lonely, dancing by the lamp")).toMatchObject({ all: 8, sad: 1, party: 1 });
  });

  it("doesn't let one word said fifty times decide", () => {
    expect(countWords("dance ".repeat(50))).toMatchObject({ all: 50, party: 5 });
  });
});
