import { beforeEach, describe, expect, it, vi } from "vitest";

// YouTube answers with the start of every song and refuses the rest, as it does to many listeners without an account
const account = { connected: false, asked: [] as string[] };
const asked: string[] = [];
let resets = 0;

vi.mock("./premium", () => ({
  hasSignedInAccount: () => account.connected,
  resolvePremium: async () => null,
  resolveThroughAccount: async (videoId: string) => {
    account.asked.push(videoId);
    return { audio: { failed: false, spent: false }, mimeType: "audio/webm", contentLength: 100, expiresAt: Date.now() + 3_600_000, codec: "opus", bitrate: 133_000, sampleRate: 48_000, premiumQuality: false };
  },
}));

vi.mock("./client", () => ({
  getYouTube: async () => ({
    session: { player: {} },
    getBasicInfo: async (_videoId: string, { client }: { client: string }) => {
      asked.push(client);
      return {
        playability_status: { status: "OK" },
        streaming_data: {
          adaptive_formats: [
            { itag: 251, mime_type: 'audio/webm; codecs="opus"', bitrate: 133_000, audio_sample_rate: 48_000, content_length: 1_600_000, has_audio: true, has_video: false, decipher: async () => "https://example.test/251" },
          ],
        },
      };
    },
  }),
  trustYouTube: () => undefined,
  doubtYouTube: () => void resets++,
}));

/** the first megabyte is answered, nothing after it */
const ranges: number[] = [];
vi.stubGlobal("fetch", async (_url: string, init: { headers: { range: string } }) => {
  const from = Number(/bytes=(\d+)/.exec(init.headers.range)![1]);
  ranges.push(from);
  return new Response(null, { status: from < 1_000_000 ? 206 : 403 });
});

const { problemWith, resolveAudio } = await import("./streams");
const { NEEDS_ACCOUNT } = await import("@shared/types");

beforeEach(() => {
  account.asked = [];
  asked.length = 0;
});

describe("resolveAudio when YouTube refuses the rest of a song", () => {
  it("says an account is needed when none is connected, without asking for one", async () => {
    await expect(resolveAudio("refused0001")).rejects.toThrow(/only the start of the song/);
    expect(problemWith("refused0001")).toBe(NEEDS_ACCOUNT);
    expect(account.asked).toEqual([]);
    // one no is enough: the other clients aren't asked, and it isn't taken for a broken session
    expect(asked).toEqual(["VISIONOS"]);
    // a short song's middle is in the part that's answered, so its end is what's asked for
    expect(ranges).toEqual([1_599_998]);
    expect(resets).toBe(0);
  });

  it("plays through a connected account, and goes straight to it for the next song", async () => {
    account.connected = true;
    expect((await resolveAudio("refused0002")).premium).toBeDefined();
    expect((await resolveAudio("refused0003")).premium).toBeDefined();
    expect(account.asked).toEqual(["refused0002", "refused0003"]);
    // the refusal in the first test already said the usual way is no use for now
    expect(asked).toEqual([]);
    expect(problemWith("refused0002")).toBeNull();
  });
});
