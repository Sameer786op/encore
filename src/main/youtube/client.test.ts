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

const { configureYouTube, getYouTube, resetYouTube } = await import("./client");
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
});
