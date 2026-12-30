import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const made: Record<string, unknown>[] = [];
vi.mock("youtubei.js", () => ({
  Innertube: { create: async (options: Record<string, unknown>) => (made.push(options), {}) },
  Log: { setLevel: () => undefined, Level: { ERROR: 1 } },
  Platform: { shim: {} },
  UniversalCache: class {},
}));

const { configureYouTube, doubtYouTube, getYouTube, resetYouTube, trustYouTube } = await import("./client");
const dir = mkdtempSync(join(tmpdir(), "vyse-client-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("a session with YouTube", () => {
  it("is a new visitor every time, and forgets the one older versions saved", async () => {
    const saved = join(dir, "innertube_session_data");
    writeFileSync(saved, "somebody from last month");
    configureYouTube({ cacheDir: dir });
    await vi.waitFor(() => expect(existsSync(saved)).toBe(false));
    await getYouTube();
    await getYouTube();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ enable_session_cache: false, retrieve_player: true });
    resetYouTube();
    await getYouTube();
    expect(made).toHaveLength(2);
  });

  it("stays while it hands over songs, however long that is, and goes after a few hours without one", async () => {
    vi.useFakeTimers();
    try {
      resetYouTube();
      const from = made.length;
      await getYouTube();
      for (let hour = 0; hour < 12; hour++) {
        vi.advanceTimersByTime(3_600_000);
        await getYouTube();
        trustYouTube();
      }
      expect(made).toHaveLength(from + 1);
      vi.advanceTimersByTime(7 * 3_600_000);
      await getYouTube();
      expect(made).toHaveLength(from + 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes at the first failure when it never worked, and after three in a row when it did", async () => {
    resetYouTube();
    const from = made.length;
    await getYouTube();
    doubtYouTube();
    await getYouTube();
    expect(made).toHaveLength(from + 2);
    trustYouTube();
    doubtYouTube();
    doubtYouTube();
    await getYouTube();
    trustYouTube();
    doubtYouTube();
    doubtYouTube();
    await getYouTube();
    expect(made).toHaveLength(from + 2);
    doubtYouTube();
    await getYouTube();
    expect(made).toHaveLength(from + 3);
  });
});
