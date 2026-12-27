import { describe, expect, it } from "vitest";
import { mediaUrl } from "./types";

const song = { source: "youtube", sourceId: "abc-123" } as const;

describe("mediaUrl", () => {
  it("is the song's plain address the first time", () => {
    expect(mediaUrl(song)).toBe("encore-media://youtube/abc-123");
  });

  it("asks for a fresh stream on the second attempt", () => {
    expect(mediaUrl(song, 1)).toBe("encore-media://youtube/abc-123?fresh=1");
  });

  it("says the quality of a YouTube song that isn't the best, so all of it comes from one file", () => {
    expect(mediaUrl(song, 0, 0, "128")).toBe("encore-media://youtube/abc-123?q=128");
    expect(mediaUrl(song, 1, 2, "128")).toBe("encore-media://youtube/abc-123?q=128&fresh=1&try=2");
    expect(mediaUrl({ source: "audius", sourceId: "NlV7dpp" }, 0, 0, "128")).toBe("encore-media://audius/NlV7dpp");
  });

  it("is new after every failure, as Chromium doesn't ask again for an address that failed", () => {
    const tried = [mediaUrl(song), mediaUrl(song, 1, 1), mediaUrl(song, 0, 2), mediaUrl(song, 1, 3)];
    expect(new Set(tried).size).toBe(tried.length);
    // a plain retry isn't a request for a fresh stream: that would put a song off its Premium audio
    expect(new URL(mediaUrl(song, 0, 2)).searchParams.has("fresh")).toBe(false);
  });
});
