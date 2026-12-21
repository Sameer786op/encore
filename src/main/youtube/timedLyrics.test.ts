import { describe, expect, it } from "vitest";
import { credit, lyricsFromPage, lyricsPageId } from "./timedLyrics";

// Made-up lyrics in the shapes YouTube Music answers with (no real song's words).

const next = {
  contents: {
    tabs: [
      { tabRenderer: { title: "Up next", endpoint: { browseEndpoint: { browseId: "MPTRt_abc" } } } },
      { tabRenderer: { title: "Lyrics", endpoint: { browseEndpoint: { browseId: "MPLYt_xyz123" } } } },
    ],
  },
};

const timedPage = {
  contents: {
    elementRenderer: {
      newElement: {
        type: {
          componentType: {
            model: {
              timedLyricsModel: {
                lyricsData: {
                  timedLyricsData: [
                    { lyricLine: "", cueRange: { startTimeMilliseconds: "0", endTimeMilliseconds: "4000" } },
                    { lyricLine: "the first made-up line", cueRange: { startTimeMilliseconds: "12500", endTimeMilliseconds: "15000" } },
                    { lyricLine: "♪", cueRange: { startTimeMilliseconds: "15000", endTimeMilliseconds: "21000" } },
                    { lyricLine: "a second one", cueRange: { startTimeMilliseconds: "21000", endTimeMilliseconds: "24000" } },
                  ],
                  sourceMessage: "Source: LyricFind",
                },
              },
            },
          },
        },
      },
    },
  },
};

describe("YouTube Music's timed lyrics", () => {
  it("finds the Lyrics tab's page", () => {
    expect(lyricsPageId(next)).toBe("MPLYt_xyz123");
    expect(lyricsPageId({ contents: {} })).toBeNull();
  });

  it("reads each line's start, with pauses as pauses, and who it's from", () => {
    const lyrics = lyricsFromPage(timedPage)!;
    expect(lyrics.timing).toBe("exact");
    expect(lyrics.provider).toBe("LyricFind");
    expect(lyrics.synced).toEqual([
      { time: 0, text: "♪" },
      { time: 12.5, text: "the first made-up line" },
      { time: 15, text: "♪" },
      { time: 21, text: "a second one" },
    ]);
    expect(lyrics.plain).toBe("the first made-up line\na second one");
  });

  it("keeps just the words when a line has no time", () => {
    const page = { timedLyricsData: [{ lyricLine: "only words here" }, { lyricLine: "and here" }], sourceMessage: "Source: Musixmatch" };
    expect(lyricsFromPage(page)).toEqual({ source: "youtube", synced: null, plain: "only words here\nand here", provider: "Musixmatch" });
  });

  it("reads the web page's words when there are no times", () => {
    const page = { musicDescriptionShelfRenderer: { description: { runs: [{ text: "words\nwithout times" }] }, footer: { runs: [{ text: "Source: LyricFind" }] } } };
    expect(lyricsFromPage(page)).toEqual({ source: "youtube", synced: null, plain: "words\nwithout times", provider: "LyricFind" });
    expect(lyricsFromPage({})).toBeNull();
  });

  it("says where the words are from", () => {
    expect(credit("Source: LyricFind")).toBe("LyricFind");
    expect(credit("  source:   Musixmatch ")).toBe("Musixmatch");
    expect(credit("")).toBeUndefined();
  });
});
