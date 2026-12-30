import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// now and then YouTube wants to know whether this is a person; a moment later the same song is fine
const asked: string[] = [];
let suspicious = 0;
let doubts = 0;

vi.mock("./premium", () => ({ hasSignedInAccount: () => false, resolvePremium: async () => null, resolveThroughAccount: async () => null }));

vi.mock("./client", () => ({
  getYouTube: async () => ({
    session: { player: {} },
    getBasicInfo: async (videoId: string, { client }: { client: string }) => {
      asked.push(`${videoId} ${client}`);
      if (suspicious-- > 0) return { playability_status: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you\u2019re not a bot" } };
      return {
        playability_status: { status: "OK" },
        streaming_data: {
          expires: new Date(Date.now() + 3_600_000),
          adaptive_formats: [
            { itag: 251, mime_type: 'audio/webm; codecs="opus"', bitrate: 133_000, audio_sample_rate: 48_000, content_length: 50, has_audio: true, has_video: false, decipher: async () => "https://example.test/251" },
          ],
        },
      };
    },
  }),
  trustYouTube: () => undefined,
  doubtYouTube: () => void doubts++,
}));

vi.stubGlobal("fetch", async () => new Response(null, { status: 206 }));
vi.useFakeTimers({ toFake: ["Date"] });
afterAll(() => vi.useRealTimers());

const { problemWith, resolveAudio } = await import("./streams");
const { NEEDS_A_MOMENT } = await import("@shared/types");

beforeEach(() => void (asked.length = 0));

describe("when YouTube wants to know whether this is a person", () => {
  it("isn't asked again and again: once, then left alone for a moment, for other songs too", async () => {
    suspicious = 1;
    await expect(resolveAudio("moment00001")).rejects.toThrow(/not a bot/);
    expect(problemWith("moment00001")).toBe(NEEDS_A_MOMENT);
    await expect(resolveAudio("moment00001")).rejects.toThrow(/asked for a moment/);
    await expect(resolveAudio("moment00002")).rejects.toThrow(/asked for a moment/);
    expect(problemWith("moment00002")).toBe(NEEDS_A_MOMENT);
    expect(asked).toEqual(["moment00001 VISIONOS"]);
    expect(doubts).toBe(0);

    vi.setSystemTime(Date.now() + 2_000);
    expect((await resolveAudio("moment00001")).url).toBe("https://example.test/251");
    expect(problemWith("moment00001")).toBeNull();
  });

  it("is left alone longer each time it says so, until a song comes through", async () => {
    suspicious = 2;
    await expect(resolveAudio("moment00003")).rejects.toThrow(/not a bot/);
    vi.setSystemTime(Date.now() + 2_000);
    await expect(resolveAudio("moment00003")).rejects.toThrow(/not a bot/);
    vi.setSystemTime(Date.now() + 2_000);
    await expect(resolveAudio("moment00003")).rejects.toThrow(/asked for a moment/);
    vi.setSystemTime(Date.now() + 2_000);
    await resolveAudio("moment00003");
    expect(asked).toHaveLength(3);
  });
});
