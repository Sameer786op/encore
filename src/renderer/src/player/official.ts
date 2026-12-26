import { create } from "zustand";
import type { Track } from "@shared/types";

// YouTube's own embedded player, for the songs YouTube won't hand to Vyse Music's: it stops many listeners without
// Premium after the start of a song (since December 2026), while its own player plays whole songs for anyone, free.
//
// It's YouTube's page in a frame (components/OfficialTile.tsx), steered by messages the way YouTube's IFrame API
// does it, so none of YouTube's code runs in this page. It stands where the song's cover does and leaves the controls
// to the player along the bottom (YouTube's own setting for that), so it looks like a part of the app. YouTube asks a
// few things of apps that use it, and they're kept: it says which app it is (main/index.ts), it's at least 200 pixels
// each way with nothing on top, its ads and their buttons are its own, and it plays only while it's on screen. What it
// plays can't be changed: no equalizer, Spatial Audio, speed or crossfade.

/** the privacy-enhanced address: no cookies until something plays */
export const OFFICIAL_HOST = "https://www.youtube-nocookie.com";
/** no word from the frame by now: it didn't load */
const PATIENCE_MS = 15_000;
/** the tile waits this long for the next song before it goes */
const LINGER_MS = 5_000;

/** YouTube's player states */
const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

export interface OfficialEvents {
  onTime(seconds: number): void;
  onDuration(seconds: number): void;
  onPlaying(): void;
  onPaused(): void;
  onWaiting(): void;
  onEnded(): void;
  /** it can't play this one: `unreachable` when the frame never loaded, otherwise YouTube's error number */
  onFailed(track: Track, why: number | "unreachable"): void;
}

interface OfficialStore {
  /** the song it opened with; the tile is there while this is set. Later songs load into the same frame */
  opened: string | null;
  track: Track | null;
  /** YouTube's page has loaded: until then the cover shows in its place */
  loaded: boolean;
}

export const useOfficial = create<OfficialStore>(() => ({ opened: null, track: null, loaded: false }));
/** its shape, width to height: every place kept for it is a screen of this shape */
export const SCREEN = 16 / 9;

/** the address the frame opens */
export function officialUrl(videoId: string): string {
  const query = new URLSearchParams({ enablejsapi: "1", playsinline: "1", controls: "0", disablekb: "1", fs: "0", iv_load_policy: "3", rel: "0", widget_referrer: "https://app.encore.player" });
  return `${OFFICIAL_HOST}/embed/${encodeURIComponent(videoId)}?${query}`;
}

export class OfficialPlayer {
  track: Track | null = null;
  private frame: Window | null = null;
  private ready = false;
  /** what the listener wants, whatever the frame is up to */
  private wantsPlay = false;
  /** the song is on its way into the frame: times still belong to the last one */
  private loading = false;
  private state = -1;
  private at = 0;
  private heardAt = 0;
  private volume = 100;
  /** it isn't on screen, so it has to wait */
  private away = false;
  private patience: ReturnType<typeof setTimeout> | undefined;
  private linger: ReturnType<typeof setTimeout> | undefined;
  private knock: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly events: OfficialEvents) {
    window.addEventListener("message", (event) => this.hear(event));
  }

  /** plays a song from `startAt` seconds in; the tile comes up if it isn't there */
  play(track: Track, startAt: number): void {
    clearTimeout(this.linger);
    this.track = track;
    this.wantsPlay = true;
    this.at = Math.max(0, startAt);
    this.loading = true;
    this.state = -1;
    useOfficial.setState((s) => ({ opened: s.opened ?? track.sourceId, track }));
    if (this.away) return this.events.onPaused();
    this.events.onWaiting();
    if (this.ready) this.start();
    else this.wait();
  }

  /** the tile's frame, once it's there, or null when it goes (the page is put away in the tray) */
  attach(frame: HTMLIFrameElement | null): void {
    clearInterval(this.knock);
    this.ready = false;
    useOfficial.setState({ loaded: false });
    this.frame = frame?.contentWindow ?? null;
    if (!this.frame) return;
    this.loading = true;
    // the frame says nothing until it's asked
    this.knock = setInterval(() => this.send({ event: "listening" }), 200);
    if (this.track && !this.away) this.wait();
  }

  private wait(): void {
    clearTimeout(this.patience);
    this.patience = setTimeout(() => {
      const { track } = this;
      if (this.ready || !track || this.away) return;
      this.stop(true);
      this.events.onFailed(track, "unreachable");
    }, PATIENCE_MS);
  }

  private start(): void {
    if (!this.track) return;
    this.loading = true;
    this.command("setVolume", this.volume);
    this.command("loadVideoById", { videoId: this.track.sourceId, startSeconds: this.at });
  }

  resume(): void {
    this.wantsPlay = true;
    if (this.away) return;
    if (this.loading && this.ready && this.state === -1) this.start();
    else this.command("playVideo");
  }

  pause(): void {
    this.wantsPlay = false;
    this.command("pauseVideo");
    this.events.onPaused();
  }

  seek(seconds: number): void {
    this.at = seconds;
    this.heardAt = performance.now();
    this.command("seekTo", seconds, true);
  }

  /** 0 to 100 */
  setVolume(volume: number): void {
    this.volume = Math.round(Math.min(100, Math.max(0, volume)));
    this.command("setVolume", this.volume);
  }

  get paused(): boolean {
    return !this.wantsPlay;
  }

  get currentTime(): number {
    return this.state === PLAYING && !this.loading ? this.at + (performance.now() - this.heardAt) / 1000 : this.at;
  }

  /** on screen or not: it waits while it can't be seen, and carries on by itself after */
  setAway(away: boolean): void {
    if (away === this.away) return;
    this.away = away;
    if (!this.track || !this.wantsPlay) return;
    if (away) {
      this.at = this.currentTime;
      this.command("pauseVideo");
      this.events.onPaused();
    } else {
      this.events.onWaiting();
      if (!this.ready) this.wait();
      else if (this.loading) this.start();
      else this.command("playVideo");
    }
  }

  /** the song is over with; the tile stays a moment in case the next one needs it too, unless `now` */
  stop(now = false): void {
    clearTimeout(this.patience);
    clearTimeout(this.linger);
    if (this.track) this.command("stopVideo");
    this.track = null;
    this.wantsPlay = false;
    useOfficial.setState({ track: null });
    if (now) useOfficial.setState({ opened: null });
    else this.linger = setTimeout(() => useOfficial.setState({ opened: null }), LINGER_MS);
  }

  private send(message: Record<string, unknown>): void {
    this.frame?.postMessage(JSON.stringify({ ...message, id: 1, channel: "widget" }), OFFICIAL_HOST);
  }

  private command(func: string, ...args: unknown[]): void {
    if (this.ready) this.send({ event: "command", func, args });
  }

  private hear(event: MessageEvent): void {
    if (!this.frame || event.source !== this.frame || event.origin !== OFFICIAL_HOST) return;
    let message: { event?: string; info?: unknown };
    try {
      message = typeof event.data === "string" ? (JSON.parse(event.data) as typeof message) : (event.data as typeof message);
    } catch {
      return;
    }
    clearInterval(this.knock);
    if (message.event === "onReady") {
      this.ready = true;
      useOfficial.setState({ loaded: true });
      clearTimeout(this.patience);
      this.command("addEventListener", "onStateChange");
      this.command("addEventListener", "onError");
      if (this.track && this.wantsPlay && !this.away) this.start();
      return;
    }
    if (!this.track) return;
    if (message.event === "onStateChange") this.turn(Number(message.info));
    else if (message.event === "onError") {
      const { track } = this;
      this.stop(true);
      this.events.onFailed(track, Number(message.info));
    } else if (message.event === "infoDelivery" && message.info && !this.loading) {
      const { currentTime, duration } = message.info as { currentTime?: number; duration?: number };
      if (typeof duration === "number" && duration > 0) this.events.onDuration(duration);
      if (typeof currentTime === "number") {
        this.at = currentTime;
        this.heardAt = performance.now();
        this.events.onTime(currentTime);
      }
    }
  }

  private turn(state: number): void {
    this.state = state;
    if (state === PLAYING) {
      this.loading = false;
      this.heardAt = performance.now();
      this.wantsPlay = true;
      this.events.onPlaying();
    } else if (state === BUFFERING) this.events.onWaiting();
    else if (this.loading) return;
    else if (state === PAUSED && !this.away) {
      // paused with YouTube's own button, or by the listener here
      this.wantsPlay = false;
      this.events.onPaused();
    } else if (state === ENDED) this.events.onEnded();
  }
}
