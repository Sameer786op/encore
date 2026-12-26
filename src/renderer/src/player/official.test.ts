import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types";
import { OFFICIAL_HOST, OfficialPlayer, officialUrl, useOfficial } from "./official";

const song = (id: string): Track => ({ id: `youtube:${id}`, source: "youtube", sourceId: id, title: id, artists: [], durationMs: 0 });

/** a frame that writes down what it's told, and a page it can talk to */
function setup() {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  const told: { event: string; func?: string; args?: unknown[] }[] = [];
  const frame = { postMessage: (text: string, to: string) => (expect(to).toBe(OFFICIAL_HOST), told.push(JSON.parse(text))) };
  const seen: string[] = [];
  const player = new OfficialPlayer({
    onTime: (s) => seen.push(`at ${s}`),
    onDuration: (s) => seen.push(`long ${s}`),
    onPlaying: () => seen.push("playing"),
    onPaused: () => seen.push("paused"),
    onWaiting: () => seen.push("waiting"),
    onEnded: () => seen.push("ended"),
    onFailed: (track, why) => seen.push(`failed ${track.sourceId} ${why}`),
  });
  const says = (event: string, info?: unknown, from: unknown = frame, origin = OFFICIAL_HOST) => page.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ event, info }), source: from, origin }));
  const commands = () => told.filter((m) => m.event === "command" && m.func !== "addEventListener").map((m) => [m.func, ...(m.args ?? [])]);
  return { player, frame: { contentWindow: frame } as unknown as HTMLIFrameElement, says, told, seen, commands };
}

describe("OfficialPlayer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useOfficial.setState({ opened: null, track: null, loaded: false });
  });

  it("asks the frame to talk, then plays the song from where it stopped", () => {
    const t = setup();
    t.player.setVolume(36);
    t.player.play(song("one"), 12);
    expect(useOfficial.getState().opened).toBe("one");
    t.player.attach(t.frame);
    vi.advanceTimersByTime(450);
    expect(t.told.filter((m) => m.event === "listening")).toHaveLength(2);
    t.says("onReady");
    expect(t.commands()).toEqual([["setVolume", 36], ["loadVideoById", { videoId: "one", startSeconds: 12 }]]);
    t.says("infoDelivery", { currentTime: 0.2 });
    t.says("onStateChange", 1);
    t.says("infoDelivery", { currentTime: 12.4, duration: 200 });
    // the time before it plays isn't this song's
    expect(t.seen).toEqual(["waiting", "playing", "long 200", "at 12.4"]);
    vi.advanceTimersByTime(20_000);
    expect(t.seen.some((s) => s.startsWith("failed"))).toBe(false);
  });

  it("listens to nobody but YouTube's frame", () => {
    const t = setup();
    t.player.play(song("one"), 0);
    t.player.attach(t.frame);
    t.says("onReady", undefined, {});
    t.says("onReady", undefined, undefined, "https://evil.example");
    expect(t.commands()).toEqual([]);
  });

  it("loads the next song into the same frame, and goes when none needs it", () => {
    const t = setup();
    t.player.play(song("one"), 0);
    t.player.attach(t.frame);
    t.says("onReady");
    t.says("onStateChange", 1);
    t.says("onStateChange", 0);
    expect(t.seen.at(-1)).toBe("ended");
    t.player.stop();
    expect(useOfficial.getState()).toEqual({ opened: "one", track: null, loaded: true });
    t.player.play(song("two"), 0);
    expect(t.commands().at(-1)).toEqual(["loadVideoById", { videoId: "two", startSeconds: 0 }]);
    t.player.stop();
    vi.advanceTimersByTime(6_000);
    expect(useOfficial.getState().opened).toBeNull();
  });

  it("waits while it can't be seen, and carries on after", () => {
    const t = setup();
    t.player.play(song("one"), 0);
    t.player.attach(t.frame);
    t.says("onReady");
    t.says("onStateChange", 1);
    t.player.setAway(true);
    t.says("onStateChange", 2);
    expect([t.commands().at(-1), t.seen.at(-1), t.player.paused]).toEqual([["pauseVideo"], "paused", false]);
    // the tray puts the page away, frame and all
    t.player.attach(null);
    t.player.setAway(false);
    t.player.attach(t.frame);
    t.says("onReady");
    expect(t.commands().at(-1)![0]).toBe("loadVideoById");
    // a song that needs it while it's out of sight doesn't start behind their back
    t.player.setAway(true);
    const before = t.commands().length;
    t.player.play(song("two"), 0);
    expect(t.commands()).toHaveLength(before);
    t.player.setAway(false);
    expect(t.commands().at(-1)).toEqual(["loadVideoById", { videoId: "two", startSeconds: 0 }]);
  });

  it("stays paused after coming back when they paused it themselves", () => {
    const t = setup();
    t.player.play(song("one"), 0);
    t.player.attach(t.frame);
    t.says("onReady");
    t.says("onStateChange", 1);
    t.says("onStateChange", 2);
    expect(t.player.paused).toBe(true);
    const before = t.commands().length;
    t.player.setAway(true);
    t.player.setAway(false);
    expect(t.commands()).toHaveLength(before);
  });

  it("says so when a song may not play outside YouTube, or the frame never loads", () => {
    const t = setup();
    t.player.play(song("one"), 0);
    t.player.attach(t.frame);
    t.says("onReady");
    t.says("onError", 150);
    expect(t.seen.at(-1)).toBe("failed one 150");
    expect(useOfficial.getState().opened).toBeNull();
    const u = setup();
    u.player.play(song("two"), 0);
    u.player.attach(u.frame);
    vi.advanceTimersByTime(16_000);
    expect(u.seen.at(-1)).toBe("failed two unreachable");
  });

  it("opens YouTube's privacy-enhanced page and says which app asks", () => {
    const url = new URL(officialUrl("4D7u5KF7SP8"));
    expect(`${url.origin}${url.pathname}`).toBe("https://www.youtube-nocookie.com/embed/4D7u5KF7SP8");
    expect(url.searchParams.get("widget_referrer")).toBe("https://app.encore.player");
  });
});
