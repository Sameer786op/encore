import { create } from "zustand";
import { scrobbleThreshold } from "@shared/scrobbleRules";
import { HELD_BACK, isLive, NEEDS_A_MOMENT, NEEDS_ACCOUNT, NO_CONNECTION, STATION_ELSEWHERE, STATION_SLOW, TOO_SLOW, type SongMoment, type Track } from "@shared/types";
import { offerAccount, withdrawOffer } from "@/accounts/offer";
import { useAccounts } from "@/accounts/store";
import { useLibrary } from "@/library/store";
import { useSettings } from "@/settings/store";
import { toast, useToasts } from "@/ui/toast";
import type { Command } from "@/jam/protocol";
import { correction } from "@/jam/timing";
import { AudioEngine, type KaraokeVoice } from "./engine";
import { keepLoudness, knownLoudness, measureLoudness } from "./loudness";
import { outroMove } from "./outro";
import { fadeLength, levellingDb, sameAlbum, shouldCrossfade, shouldPreload } from "./transitions";
import {
  addToJam,
  addToQueue,
  clearUpcoming,
  currentItem,
  cycleRepeat,
  dropClip,
  emptyQueue,
  jumpTo,
  loadQueue,
  nextIndex,
  playNext,
  previousIndex,
  removeItem,
  reorderUpcoming,
  setIndex,
  setShuffle,
  upcomingItems,
  withClips,
  type Clip,
  type PlayContext,
  type QueueItem,
  type QueueState,
} from "./queue";

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused";

interface PlayerStore {
  queue: QueueState;
  status: PlaybackStatus;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  /** keep playing similar songs when the queue runs out */
  autoplay: boolean;
  queueOpen: boolean;
  radioLoading: boolean;
  /** karaoke: how much of the voice is left in, or null while it's off */
  karaoke: KaraokeVoice | null;

  /** play a list from one of its songs; `startAt` starts that song part of the way in, in seconds */
  playTracks(tracks: Track[], startIndex: number, context: PlayContext | null, startAt?: number): void;
  togglePlay(): void;
  next(): void;
  previous(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  playNext(tracks: Track[]): void;
  addToQueue(tracks: Track[]): void;
  jumpTo(uid: string): void;
  removeFromQueue(uid: string): void;
  reorderUpcoming(uids: string[]): void;
  clearUpcoming(): void;
  startRadio(track: Track): Promise<void>;
  setAutoplay(on: boolean): void;
  setQueueOpen(open: boolean): void;
  setKaraoke(voice: KaraokeVoice | null): void;
  /** the Moments mix: the part of each song you marked, one after another, from one of them */
  playMoments(moments: SongMoment[], startIndex: number): void;
  /** go to a song's moment: on the song now, or played next from there */
  playMoment(moment: SongMoment): void;
}

export const MOMENTS_CONTEXT: PlayContext = { kind: "moments", label: "Moments", id: "moments" };

const STORAGE_KEY = "encore.player.v1";
const MAX_SAVED_ITEMS = 1000;
const MAX_FAILURES_IN_A_ROW = 3;
/** songs that are plainly gone are passed over, however many there are in a row, within reason */
const MAX_GONE_IN_A_ROW = 25;
/** with the internet gone, how often to look for it, and how long a stopped song waits to carry on by itself
 *  (not for ever: music starting on its own an hour later, say on waking the laptop, would be a surprise) */
const CONNECTION_CHECK_MS = 3_000;
const CONNECTION_WAIT_MS = 10 * 60_000;
/** how often one song may be too slow in coming before it's passed over */
const MAX_SLOW = 5;
/** the next song didn't come: how long before it's got ready again */
const PREPARE_AGAIN_MS = 4_000;
/** how often YouTube may have no song to go on with before the music stops */
const RADIO_TRIES = 3;
/** YouTube held a song back from a connected account: it's usually over soon, so it's asked again after these waits */
const HELD_BACK_AGAIN_MS = [15_000, 30_000, 60_000, 120_000, 240_000];
/** and one it wanted a moment before: usually that's over in seconds */
const MOMENT_AGAIN_MS = [2_000, 4_000, 8_000, 15_000, 30_000, 60_000, 60_000, 120_000, 120_000, 120_000];
const MOMENT_MESSAGE = "YouTube wants a moment before the next song. It starts by itself.";
const SLOW_MESSAGE = "The connection is very slow. The song carries on as soon as it comes through.";
const OFFLINE_MESSAGE = "No internet connection. The song carries on when it's back.";
const STILL_HELD_BACK = "YouTube is still holding this song back, with your account too. Press play to try again.";
const HELD_BACK_MESSAGE = "YouTube is holding this song back right now. Vyse Music keeps asking, and it carries on as soon as YouTube lets it.";
/** the song counts as "played" for history after this much listening */
const MIN_LISTEN_MS = 30_000;
/** a moment flows into the next with a crossfade at least this long and at most the longer one, whatever the setting,
 *  and never over more than a third of the moment */
const CLIP_FADE_S = 2;
const MAX_CLIP_FADE_S = 3;

let engine: AudioEngine | null = null;
let failuresInARow = 0;
let goneInARow = 0;
/** the song that waits to be tried again by itself: for the connection, or for YouTube */
let waitsFor: string | null = null;
/** the song that stopped because the internet went, while it waits for the connection */
let connectionWait: { uid: string; stop(): void } | null = null;
/** stops waiting for an account to be connected */
let accountWait: (() => void) | null = null;
// queue items we already got ready, faded into, or asked radio about
let preparedFor = "";
let crossfadedFrom = "";
let radioAskedFor = "";
/** how often the song that's on was too slow in coming, and how often YouTube held it back */
let troubled = { uid: "", slow: 0, held: 0, moments: 0 };
const troubleOf = (uid: string) => (troubled.uid === uid ? troubled : (troubled = { uid, slow: 0, held: 0, moments: 0 }));
/** the look for similar songs that's under way, and the song it's for */
let radioJob: { seed: string; found: Promise<number> } | null = null;
/** the last moment in the queue that reached its end and moved on */
let clipEndedFor = "";

// In a Jam, a guest's player follows the host's: its own presses go through
// these instead, and the host's songs come in through followHost.
export interface JamGuestHooks {
  /** songs for the host's queue */
  add(tracks: Track[], next: boolean): void;
  /** pause or carry on: for everyone when the host lets guests change what plays, otherwise for this guest only */
  togglePlay(): void;
  /** a press that changes what plays for everyone: sent to the host if it lets guests, refused if not */
  control(command: Command): void;
  /** a press only the host can make */
  refuse(): void;
}

/** where a Jam guest's player should be: the host's queue, and where its song is right now */
export interface HostPlayback {
  items: QueueItem[];
  index: number;
  context: PlayContext;
  position: number;
  playing: boolean;
  rate: number;
  keepPitch: boolean;
  /** the song can't play here: a song file on the host's computer that isn't on YouTube Music */
  silent: boolean;
}

let jamGuest: JamGuestHooks | null = null;
let following = false;
let followImpl: ((host: HostPlayback | null) => void) | null = null;
/** while hosting a Jam, the name songs you add are put down to */
let jamAddedBy: string | null = null;

export function setJamGuest(hooks: JamGuestHooks | null): void {
  jamGuest = hooks;
}

/** in someone else's Jam, songs you queue go to the host, who says so itself */
export function isJamGuest(): boolean {
  return !!jamGuest;
}

export function setJamAddedBy(name: string | null): void {
  jamAddedBy = name;
}

/** a Jam guest's player goes where the host's is; null stops following and pauses */
export function followHost(host: HostPlayback | null): void {
  followImpl?.(host);
}

/** while hosting, a guest's songs go into the queue under their name */
export function addFromJam(tracks: Track[], next: boolean, by: string): void {
  const own = jamAddedBy;
  jamAddedBy = by;
  try {
    if (next) usePlayer.getState().playNext(tracks);
    else usePlayer.getState().addToQueue(tracks);
  } finally {
    jamAddedBy = own;
  }
}

/** where the song is to the millisecond, how fast it plays, and whether it keeps its key */
export function playbackClock(): { position: number; rate: number; keepPitch: boolean } {
  if (!engine?.currentTrack) return { position: usePlayer.getState().position, rate: 1, keepPitch: true };
  return { position: engine.currentTime, rate: engine.speed, keepPitch: engine.keepsPitch };
}

// how much of the current song was actually heard, for play history and scrobbling
const listening = { trackId: "", track: null as Track | null, ms: 0, lastPosition: 0, startedAt: 0, scrobbled: false, heardLengthMs: 0 };

function startListening(track: Track | null): void {
  finishListening();
  clipEndedFor = "";
  listening.trackId = track?.id ?? "";
  listening.track = track;
  listening.ms = 0;
  listening.lastPosition = 0;
  listening.startedAt = 0;
  listening.scrobbled = false;
  listening.heardLengthMs = 0;
}

/** once enough of the song has been heard, it goes to Last.fm and ListenBrainz (if connected) */
function maybeScrobble(durationSeconds: number): void {
  const { track } = listening;
  // songs found through history may not know their length until they play
  if (track && !track.durationMs && durationSeconds > 0) listening.heardLengthMs = Math.round(durationSeconds * 1000);
  if (!track || listening.scrobbled || isLive(track)) return;
  const durationMs = track.durationMs || Math.round(durationSeconds * 1000);
  const threshold = scrobbleThreshold(durationMs);
  if (threshold === null || listening.ms < threshold) return;
  listening.scrobbled = true;
  window.encore.scrobble.played({ ...track, durationMs }, listening.startedAt || Date.now() - listening.ms, listening.ms);
}

function finishListening(): void {
  const { track, ms, heardLengthMs } = listening;
  // an evening of a radio station isn't a song played for five hours
  if (track && !isLive(track) && ms >= Math.min(MIN_LISTEN_MS, (track.durationMs || heardLengthMs || MIN_LISTEN_MS * 2) / 2)) {
    // a song saved without its length gets the one heard, so lists stop showing it blank
    useLibrary.getState().recordPlay(!track.durationMs && heardLengthMs ? { ...track, durationMs: heardLengthMs } : track, ms);
  }
  listening.track = null;
  listening.ms = 0;
}

interface SavedPlayer {
  queue: QueueState;
  position: number;
  /** music was playing when this was saved, so it carries on when the app opens */
  playing: boolean;
  volume: number;
  muted: boolean;
  autoplay: boolean;
}

function loadSaved(): Partial<SavedPlayer> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<SavedPlayer>;
  } catch {
    return {};
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let savedPlaying = false;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
}

function saveNow(): void {
  const s = usePlayer.getState();
  let queue = s.queue;
  if (queue.items.length > MAX_SAVED_ITEMS) {
    // keep a window around the current song
    const start = Math.max(0, Math.min(queue.index - 100, queue.items.length - MAX_SAVED_ITEMS));
    const items = queue.items.slice(start, start + MAX_SAVED_ITEMS);
    const keep = new Set(items.map((i) => i.uid));
    queue = { ...queue, items, index: queue.index - start, unshuffled: queue.unshuffled?.filter((u) => keep.has(u)) ?? null };
  }
  savedPlaying = s.status === "playing" || s.status === "loading";
  const saved: SavedPlayer = { queue, position: s.position, playing: savedPlaying, volume: s.volume, muted: s.muted, autoplay: s.autoplay };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // storage full or unavailable: the queue just won't survive a restart
  }
}

const saved = loadSaved();

export const usePlayer = create<PlayerStore>((set, get) => {
  /** look up how loud a song is, so the levelling can even it out */
  function requestLevel(track: Track): void {
    const e = getEngine();
    if (e.hasTrackLevel(track.id)) return;
    if (track.source === "local") {
      e.setTrackLevel(track.id, levellingDb({ replayGainDb: track.gainDb }));
      return;
    }
    // neither Audius nor a station says how loud it is: songs are measured, stations listened to as they play
    if (track.source !== "youtube") {
      const known = knownLoudness(track.id);
      const settings = useSettings.getState();
      if (known !== undefined) e.setTrackLevel(track.id, levellingDb({ youtubeLoudnessDb: known }));
      else if (track.source === "audius" && settings.levelling && !settings.pureSound) {
        void measureLoudness(track).then((db) => db !== null && e.setTrackLevel(track.id, levellingDb({ youtubeLoudnessDb: db })));
      }
      return;
    }
    void window.encore.catalog
      .loudness(track.id)
      .then((db) => e.setTrackLevel(track.id, levellingDb({ youtubeLoudnessDb: db })))
      .catch(() => undefined);
  }

  /** the song that will play when this one ends on its own, if it's a different one */
  function upcomingAuto(): { uid: string; track: Track; index: number; clip?: Clip } | null {
    const queue = get().queue;
    const index = nextIndex(queue, true);
    if (index === null || index === queue.index) return null;
    const item = queue.items[index];
    return item ? { uid: item.uid, track: item.track, index, clip: item.clip } : null;
  }

  /** move to the next song while both play, then let the old one go */
  function startCrossfade(index: number, seconds: number): void {
    const item = get().queue.items[index];
    if (!item) return;
    set({ queue: setIndex(get().queue, index) });
    startListening(item.track);
    // a moment starts where it was marked
    const from = item.clip?.start ?? 0;
    listening.lastPosition = from;
    // the saved length first: a song the engine already loaded then reports its real one, which wins
    // (some songs come without a saved length, and theirs would otherwise stay 0)
    set({ status: "playing", position: from, duration: item.track.durationMs / 1000 });
    getEngine().crossfadeTo(item.track, seconds, from);
    scheduleSave();
    if (get().queue.context?.kind === "radio" && upcomingItems(get().queue).length <= 2) void extendWithRadio();
  }

  function getEngine(): AudioEngine {
    if (engine) return engine;
    engine = new AudioEngine({
      onTime(seconds) {
        const { status, duration, queue } = get();
        if (status === "playing") {
          const delta = seconds - listening.lastPosition;
          if (delta > 0 && delta < 1.5) {
            listening.startedAt ||= Date.now() - delta * 1000;
            listening.ms += delta * 1000;
            maybeScrobble(duration);
          }
        }
        listening.lastPosition = seconds;
        set({ position: seconds });
        if (status !== "playing" || duration <= 0) return;

        const current = currentItem(queue);
        // a moment in the Moments mix ends where it was marked
        const clip = current?.clip;
        const end = clip ? Math.min(clip.end, duration) : duration;
        // in real seconds: a sped-up song reaches its end sooner
        const remaining = (end - seconds) / getEngine().speed;
        const settings = useSettings.getState();
        let next = upcomingAuto();

        // the queue is about to run out: find similar songs early so the handover is smooth
        if (!next && current && !following && get().autoplay && shouldPreload(remaining, settings.crossfadeSeconds) && radioAskedFor !== current.uid) {
          radioAskedFor = current.uid;
          // the connection may be gone just now: there's time to ask once more
          void extendWithRadio().then((added) => {
            if (added === 0) setTimeout(() => radioAskedFor === current.uid && (radioAskedFor = ""), PREPARE_AGAIN_MS);
          });
        }
        if (!next) {
          // the last moment stops where it was marked (or plays again, on repeat one)
          if (clip && current && !following && seconds >= end && clipEndedFor !== current.uid) {
            clipEndedFor = current.uid;
            void advance(true);
          }
          return;
        }

        // get the next song buffered and measured so it starts without a gap
        // (not while the last crossfade still holds the other deck: short moments ask during it, so ask again after)
        if (shouldPreload(remaining, settings.crossfadeSeconds) && preparedFor !== next.uid && getEngine().preload(next.track, next.clip?.start ?? 0)) {
          preparedFor = next.uid;
          void window.encore.catalog.prefetch(next.track.id);
          requestLevel(next.track);
        }

        // a Jam guest moves on when the host does
        if (following) return;

        // one moment flows into the next with a short crossfade, even with crossfade off
        if (clip && current) {
          const clipFade = Math.min(Math.max(CLIP_FADE_S, Math.min(settings.crossfadeSeconds, MAX_CLIP_FADE_S)), (clip.end - clip.start) / 3);
          if (remaining <= clipFade && crossfadedFrom !== current.uid) {
            crossfadedFrom = current.uid;
            next = upcomingAuto();
            if (next) startCrossfade(next.index, Math.max(0.3, Math.min(clipFade, remaining)));
          }
          return;
        }
        const fade = fadeLength(settings.crossfadeSeconds, duration, next.track.durationMs / 1000);

        // smart transitions: move on where the song really ends, as it fades out or falls silent.
        // Albums keep their gapless flow unless they crossfade too
        if (current && settings.smartTransitions && crossfadedFrom !== current.uid && (settings.crossfadeSameAlbum || !sameAlbum(current.track, next.track))) {
          const move = outroMove(current.track.id, getEngine().currentTime, duration);
          // without crossfade only dead air is skipped; a fade-out plays out the way the song has it
          if (move === "silence" ? remaining >= 1.5 : move === "fading" && fade > 0) {
            crossfadedFrom = current.uid;
            next = upcomingAuto();
            if (next) startCrossfade(next.index, move === "silence" ? Math.min(0.3, remaining) : Math.min(fade, remaining));
            return;
          }
        }
        if (
          current &&
          shouldCrossfade({
            remaining,
            crossfadeSeconds: fade,
            next: next.track,
            current: current.track,
            crossfadeSameAlbum: settings.crossfadeSameAlbum,
            alreadyStarted: crossfadedFrom === current.uid,
          })
        ) {
          crossfadedFrom = current.uid;
          next = upcomingAuto();
          if (next) startCrossfade(next.index, Math.min(fade, remaining));
        }
      },
      onDuration: (seconds) => set({ duration: seconds }),
      onPlaying() {
        failuresInARow = goneInARow = 0;
        waitsFor = null;
        accountWait?.();
        withdrawOffer();
        set({ status: "playing" });
        // the next song on Audius is found already, so Next is quick (YouTube isn't asked before it has to be)
        const next = upcomingAuto();
        if (next?.track.source === "audius") void window.encore.catalog.prefetch(next.track.id).catch(() => undefined);
      },
      onPaused: () => set({ status: get().queue.index >= 0 ? "paused" : "idle" }),
      onWaiting: () => set({ status: "loading" }),
      onEnded: () => !following && void advance(true),
      async worthAnotherTry(track) {
        if (track.source !== "youtube" && !isLive(track)) return true;
        const why = await window.encore.catalog.problem(track.id).catch(() => null);
        return why !== NEEDS_ACCOUNT && why !== HELD_BACK && why !== NEEDS_A_MOMENT && why !== STATION_SLOW && why !== STATION_ELSEWHERE;
      },
      onFailed(track) {
        // the main process knows why, when YouTube gave a reason
        const reason = track.source !== "local" ? window.encore.catalog.problem(track.id).catch(() => null) : Promise.resolve(null);
        if (following) {
          toast(`Couldn't play "${track.title}" here`, { kind: "error" });
          return;
        }
        const failed = currentItem(get().queue);
        // the engine knows where the song was meant to be (a seek into a part that never loaded, say)
        const position = engine ? engine.currentTime : get().position;
        void reason.then((why) => {
          // a press may have moved on while we asked; then there's nothing to skip
          const stillOn = !!failed && currentItem(get().queue)?.uid === failed.uid;
          if (why === NO_CONNECTION || (why === TOO_SLOW && failed && ++troubleOf(failed.uid).slow <= MAX_SLOW)) {
            // skipping would only fail again on every song after this one
            if (stillOn) holdForConnection(failed, position, why === TOO_SLOW ? SLOW_MESSAGE : OFFLINE_MESSAGE);
            return;
          }
          if (why === NEEDS_ACCOUNT || why === HELD_BACK) {
            // it does the same with every song for a while, so skipping wouldn't help
            if (stillOn) holdForAccount(failed, position, why);
            return;
          }
          if (why === NEEDS_A_MOMENT && failed) {
            const wait = MOMENT_AGAIN_MS[troubleOf(failed.uid).moments++];
            if (wait && stillOn) tryAgainIn(failed, position, wait, troubled.moments > 2 ? MOMENT_MESSAGE : null);
            if (wait) return;
          }
          // a song that's private or gone says nothing about the next one
          if (why !== null && why !== TOO_SLOW && why !== NEEDS_A_MOMENT) goneInARow += 1;
          else failuresInARow += 1;
          if (failuresInARow >= MAX_FAILURES_IN_A_ROW || goneInARow >= MAX_GONE_IN_A_ROW) {
            failuresInARow = goneInARow = 0;
            if (stillOn) set({ status: "paused" });
            toast("Playback stopped: several songs in a row wouldn't load. Check your connection.", { kind: "error", durationMs: 6000 });
            return;
          }
          toast(why ? `Couldn't play "${track.title}": ${why}` : `Couldn't play "${track.title}", skipping`, { kind: "error", durationMs: why ? 7000 : undefined });
          if (stillOn) void advance(true);
        });
      },
      onPreloadLost(track) {
        setTimeout(() => {
          const next = upcomingAuto();
          if (next?.track.id === track.id && preparedFor === next.uid) preparedFor = "";
        }, PREPARE_AGAIN_MS);
      },
      onStationLoudness(track, db) {
        keepLoudness(track.id, db);
        getEngine().setTrackLevel(track.id, levellingDb({ youtubeLoudnessDb: db }));
      },
    });
    engine.setVolume(get().volume, get().muted);
    const settings = useSettings.getState();
    engine.setPure(settings.pureSound);
    engine.setEq(settings.eq);
    engine.setLevelling(settings.levelling);
    engine.setYouTubeQuality(settings.youtubeQuality);
    engine.setSpeed(settings.sound.speed, settings.sound.keepPitch);
    engine.setReverb(settings.sound.reverb);
    engine.setSpace(settings.space);
    useSettings.subscribe((s, before) => {
      if (s.pureSound !== before.pureSound) engine?.setPure(s.pureSound);
      if (s.eq !== before.eq) engine?.setEq(s.eq);
      if (s.levelling !== before.levelling) engine?.setLevelling(s.levelling);
      if (s.youtubeQuality !== before.youtubeQuality) {
        engine?.setYouTubeQuality(s.youtubeQuality);
        // the next song is got ready again
        preparedFor = "";
      }
      if (s.sound !== before.sound) {
        engine?.setSpeed(s.sound.speed, s.sound.keepPitch);
        engine?.setReverb(s.sound.reverb);
      }
      if (s.space !== before.space) engine?.setSpace(s.space);
    });
    return engine;
  }

  /** load whatever the queue says is current */
  function loadCurrent(autoplay: boolean, startAt = 0): void {
    const item = currentItem(get().queue);
    const e = getEngine();
    if (!item) {
      startListening(null);
      e.unload();
      set({ status: "idle", position: 0, duration: 0 });
      return;
    }
    // a moment in the Moments mix starts where it was marked, and a station wherever it is by now
    const from = isLive(item.track) ? 0 : startAt > 0 ? startAt : (item.clip?.start ?? 0);
    startListening(item.track);
    listening.lastPosition = from;
    waitsFor = null;
    requestLevel(item.track);
    // the saved length first, so a preloaded song's real one (reported as it loads) wins
    set({ status: autoplay ? "loading" : "paused", position: from, duration: item.track.durationMs / 1000 });
    e.load(item.track, { autoplay, startAt: from });
    scheduleSave();
  }

  /** still on the song that failed, with nothing pressed since */
  const heldOn = (item: QueueItem) => currentItem(get().queue)?.uid === item.uid && (get().status === "paused" || waitsFor === item.uid) && getEngine().failed;

  /** the song that failed is tried again in a while; until then it shows as loading, and pressing pause calls it off */
  function tryAgainIn(item: QueueItem, position: number, ms: number, message: string | null): void {
    waitsFor = item.uid;
    set({ status: "loading", position });
    if (message && !useToasts.getState().toasts.some((t) => t.message === message)) toast(message, { durationMs: 8000 });
    setTimeout(() => waitsFor === item.uid && heldOn(item) && getEngine().play(), ms);
  }

  /** YouTube won't send whole songs: the song waits here, and plays by itself once an account is connected */
  function holdForAccount(item: QueueItem, position: number, why: string): void {
    waitsFor = null;
    set({ status: "paused", position });
    if (why === HELD_BACK) {
      // the account may well have it: the last answer was only a bad moment. Asked a few times, further and further apart
      const wait = HELD_BACK_AGAIN_MS[troubleOf(item.uid).held++];
      if (wait) return tryAgainIn(item, position, wait, HELD_BACK_MESSAGE);
      if (!useToasts.getState().toasts.some((t) => t.message === STILL_HELD_BACK)) toast(STILL_HELD_BACK, { kind: "error", durationMs: 10_000 });
      return;
    }
    offerAccount(item.track);
    accountWait?.();
    const stop = useAccounts.subscribe(({ accounts }) => {
      if (!heldOn(item)) return accountWait?.();
      if (!accounts.some((a) => a.service === "youtube" && a.connected && a.state !== "signed-out" && a.state !== "connecting")) return;
      accountWait?.();
      withdrawOffer();
      set({ status: "loading" });
      getEngine().play();
    });
    accountWait = () => {
      stop();
      accountWait = null;
    };
  }

  /** the internet went: stay on the song, say so, and carry on from the same point once YouTube answers again
   *  (the engine keeps the failed song where it was meant to be, and play() loads it afresh from there) */
  function holdForConnection(item: QueueItem, position: number, message: string): void {
    waitsFor = item.uid;
    set({ status: "loading", position });
    if (!useToasts.getState().toasts.some((t) => t.message === message)) toast(message, { kind: "error", durationMs: 8000 });
    if (connectionWait?.uid === item.uid) return;
    connectionWait?.stop();

    const giveUpAt = Date.now() + CONNECTION_WAIT_MS;
    let asking = false;
    const waiting = () => connectionWait === wait && heldOn(item);
    const check = async () => {
      // a press since (Play, another song), or gone too long
      if (!waiting()) return wait.stop();
      if (Date.now() > giveUpAt) {
        waitsFor = null;
        set({ status: "paused" });
        return wait.stop();
      }
      if (asking) return;
      asking = true;
      const back = await window.encore.catalog.reachable().catch(() => false);
      asking = false;
      if (back && waiting()) {
        wait.stop();
        set({ status: "loading" });
        getEngine().play();
      }
    };
    const onOnline = () => void check();
    const timer = window.setInterval(onOnline, CONNECTION_CHECK_MS);
    window.addEventListener("online", onOnline);
    const wait = {
      uid: item.uid,
      stop() {
        window.clearInterval(timer);
        window.removeEventListener("online", onOnline);
        if (connectionWait === wait) connectionWait = null;
      },
    };
    connectionWait = wait;
  }

  /** songs like the last one, added to the end of the queue: how many came. Asked while a look is under way, it's that one's answer */
  async function extendWithRadio(): Promise<number> {
    const { items } = get().queue;
    const seed = items[items.length - 1]?.track;
    if (!seed || isLive(seed)) return 0;
    if (radioJob?.seed === seed.id) return radioJob.found;
    const job = { seed: seed.id, found: lookForMore(seed) };
    radioJob = job;
    set({ radioLoading: true });
    try {
      return await job.found;
    } finally {
      if (radioJob === job) {
        radioJob = null;
        set({ radioLoading: false });
      }
    }
  }

  async function lookForMore(seed: Track): Promise<number> {
    try {
      const more = await window.encore.catalog.radio(seed);
      // the queue was changed for another one meanwhile
      const now = get().queue;
      if (now.items[now.items.length - 1]?.track.id !== seed.id) return 0;
      const known = new Set(now.items.slice(-300).map((i) => i.track.id));
      const fresh = more.filter((t) => !known.has(t.id));
      if (fresh.length > 0) set({ queue: addToQueue(now, fresh) });
      return fresh.length;
    } catch {
      return 0;
    }
  }

  /** the queue has run out: the music waits for similar songs when the connection is what's missing, and stops only when there
   *  really are none */
  async function findMore(uid: string): Promise<boolean> {
    const giveUpAt = Date.now() + CONNECTION_WAIT_MS;
    let answered = 0;
    for (;;) {
      if ((await extendWithRadio()) > 0) return true;
      if (await window.encore.catalog.reachable().catch(() => false)) answered++;
      // something was pressed meanwhile, or asking again would only bring the same
      if (currentItem(get().queue)?.uid !== uid || answered >= RADIO_TRIES || Date.now() > giveUpAt) return false;
      set({ status: "loading" });
      await new Promise((resolve) => setTimeout(resolve, CONNECTION_CHECK_MS));
      if (currentItem(get().queue)?.uid !== uid || get().status !== "loading") return false;
    }
  }

  async function advance(auto: boolean): Promise<void> {
    let target = nextIndex(get().queue, auto);
    const from = currentItem(get().queue)?.uid;
    if (target === null && from && get().autoplay && !isLive(currentItem(get().queue)?.track)) {
      const found = auto ? await findMore(from) : (await extendWithRadio()) > 0;
      // another song was picked while it looked
      if (currentItem(get().queue)?.uid !== from) return;
      if (found) target = nextIndex(get().queue, auto);
    }
    // past the last station comes the first one again
    if (target === null && !auto && get().queue.items.length > 1 && isLive(currentItem(get().queue)?.track)) target = 0;
    // a moment goes back to where it starts, a song to its beginning
    const top = currentItem(get().queue)?.clip?.start ?? 0;
    if (target === null) {
      // end of the queue: stay on the last song, rewound and paused
      finishListening();
      getEngine().pause();
      getEngine().seek(top);
      startListening(currentItem(get().queue)?.track ?? null);
      listening.lastPosition = top;
      set({ status: "paused", position: top });
      return;
    }
    if (target === get().queue.index) {
      startListening(currentItem(get().queue)?.track ?? null);
      listening.lastPosition = top;
      getEngine().seek(top);
      getEngine().play();
      return;
    }
    set({ queue: setIndex(get().queue, target) });
    loadCurrent(true);
    // radio never ends: top it up before it runs dry
    if (get().queue.context?.kind === "radio" && upcomingItems(get().queue).length <= 2) void extendWithRadio();
  }

  followImpl = (host) => {
    const e = getEngine();
    if (!host) {
      following = false;
      e.follow(null);
      if (!e.isPaused) e.pause();
      return;
    }
    following = true;
    const before = currentItem(get().queue);
    set({ queue: { items: host.items, index: host.index, shuffle: false, repeat: "off", unshuffled: null, context: host.context } });
    const item = currentItem(get().queue);
    const speed = { rate: host.rate, keepPitch: host.keepPitch };
    if (!item) {
      e.follow({ ...speed, nudge: 1 });
      if (e.currentTrack) loadCurrent(false);
      return;
    }
    if (host.silent) {
      if (e.currentTrack) {
        startListening(null);
        e.unload();
      }
      set({ status: "paused", position: host.position, duration: item.track.durationMs / 1000 });
      return;
    }
    if (before?.uid !== item.uid || e.currentTrack?.id !== item.track.id) {
      e.follow({ ...speed, nudge: 1 });
      loadCurrent(host.playing, host.position);
      return;
    }
    // the same song: line it up once it has loaded
    if (get().status === "loading") return;
    if (!host.playing) {
      e.follow({ ...speed, nudge: 1 });
      if (!e.isPaused) e.pause();
      if (Math.abs(host.position - e.currentTime) > 0.25) moveTo(host.position);
      return;
    }
    if (e.isPaused) {
      e.follow({ ...speed, nudge: 1 });
      moveTo(host.position);
      e.play();
      return;
    }
    const fix = correction(host.position, e.currentTime);
    e.follow({ ...speed, nudge: fix.kind === "nudge" ? fix.rate : 1 });
    if (fix.kind === "seek") moveTo(fix.to);
  };

  function moveTo(seconds: number): void {
    listening.lastPosition = seconds;
    getEngine().seek(seconds);
    set({ position: seconds });
  }

  const restored = saved.queue ? currentItem(saved.queue) : null;
  return {
    queue: saved.queue ?? emptyQueue,
    status: restored ? "paused" : "idle",
    position: restored && !isLive(restored.track) ? (saved.position ?? 0) : 0,
    duration: restored ? restored.track.durationMs / 1000 : 0,
    volume: saved.volume ?? 0.8,
    muted: saved.muted ?? false,
    autoplay: saved.autoplay ?? true,
    queueOpen: false,
    karaoke: null,
    radioLoading: false,

    playTracks(tracks, startIndex, context, startAt = 0) {
      if (tracks.length === 0) return;
      if (jamGuest) return jamGuest.add([tracks[Math.min(Math.max(0, startIndex), tracks.length - 1)]], false);
      set({ queue: loadQueue(get().queue, tracks, startIndex, context) });
      loadCurrent(true, Math.max(0, startAt));
    },

    togglePlay() {
      if (jamGuest) return jamGuest.togglePlay();
      const { status, queue, position } = get();
      const e = getEngine();
      if (queue.index < 0) return;
      if (!e.currentTrack) {
        // first play after a restart: the saved song isn't loaded yet
        loadCurrent(true, position);
        return;
      }
      if (status === "playing" || status === "loading") {
        waitsFor = null;
        e.pause();
        // between two songs nothing is playing that could say it stopped
        if (get().status === "loading" && e.isPaused) set({ status: "paused" });
      } else e.play();
    },

    next: () => (jamGuest ? jamGuest.control({ do: "next" }) : void advance(false)),

    previous() {
      if (jamGuest) return jamGuest.control({ do: "previous" });
      const { position, queue } = get();
      const top = currentItem(queue)?.clip?.start ?? 0;
      // there's no going back in a station, only to the one before it
      const live = isLive(currentItem(queue)?.track);
      if (live ? queue.index <= 0 : position > top + 3 || (queue.index <= 0 && queue.repeat === "off")) {
        get().seek(top);
        return;
      }
      set({ queue: setIndex(queue, previousIndex(queue)) });
      loadCurrent(true);
    },

    seek(seconds) {
      if (isLive(currentItem(get().queue)?.track)) return;
      if (jamGuest) return jamGuest.control({ do: "seek", uid: currentItem(get().queue)?.uid ?? "", to: Math.max(0, seconds) });
      const e = getEngine();
      const target = Math.max(0, Math.min(seconds, get().duration || seconds));
      // going outside a moment of the Moments mix lets that song play on from there
      const current = currentItem(get().queue);
      if (current?.clip && (target < current.clip.start - 1 || target >= current.clip.end)) set({ queue: dropClip(get().queue, current.uid) });
      if (!e.currentTrack && get().queue.index >= 0) {
        set({ position: target });
        scheduleSave();
        return;
      }
      listening.lastPosition = target;
      e.seek(target);
      set({ position: target });
    },

    setVolume(volume) {
      const v = Math.min(1, Math.max(0, volume));
      set({ volume: v, muted: v === 0 ? get().muted : false });
      getEngine().setVolume(v, get().muted);
      scheduleSave();
    },

    toggleMute() {
      const muted = !get().muted;
      set({ muted });
      getEngine().setVolume(get().volume, muted);
      scheduleSave();
    },

    toggleShuffle() {
      if (jamGuest) return jamGuest.refuse();
      set({ queue: setShuffle(get().queue, !get().queue.shuffle) });
      scheduleSave();
    },

    cycleRepeat() {
      if (jamGuest) return jamGuest.refuse();
      set({ queue: { ...get().queue, repeat: cycleRepeat(get().queue.repeat) } });
      scheduleSave();
    },

    playNext(tracks) {
      if (jamGuest) return jamGuest.add(tracks, true);
      const wasEmpty = get().queue.index < 0;
      set({ queue: playNext(get().queue, tracks, jamAddedBy ?? undefined) });
      if (wasEmpty) loadCurrent(true);
      scheduleSave();
    },

    addToQueue(tracks) {
      if (jamGuest) return jamGuest.add(tracks, false);
      const wasEmpty = get().queue.index < 0;
      // a station never ends, and what follows it are the other stations: songs come before those
      const live = isLive(currentItem(get().queue)?.track);
      // while hosting a Jam, added songs take their turn ahead of the rest of the queue
      set({ queue: jamAddedBy ? addToJam(get().queue, tracks, jamAddedBy) : live ? playNext(get().queue, tracks) : addToQueue(get().queue, tracks) });
      if (wasEmpty) loadCurrent(true);
      scheduleSave();
    },

    jumpTo(uid) {
      if (jamGuest) return jamGuest.control({ do: "jump", uid });
      set({ queue: jumpTo(get().queue, uid) });
      loadCurrent(true);
    },

    removeFromQueue(uid) {
      if (jamGuest) return jamGuest.control({ do: "remove", uid });
      const { state, removedCurrent } = removeItem(get().queue, uid);
      set({ queue: state });
      if (removedCurrent) loadCurrent(get().status === "playing" || get().status === "loading");
      scheduleSave();
    },

    reorderUpcoming(uids) {
      if (jamGuest) return jamGuest.control({ do: "move", uids });
      set({ queue: reorderUpcoming(get().queue, uids) });
      scheduleSave();
    },

    clearUpcoming() {
      if (jamGuest) return jamGuest.refuse();
      set({ queue: clearUpcoming(get().queue) });
      scheduleSave();
    },

    async startRadio(track) {
      if (jamGuest) return jamGuest.refuse();
      set({ queue: loadQueue({ ...get().queue, shuffle: false, unshuffled: null }, [track], 0, { kind: "radio", label: `${track.title} Radio`, id: track.id }) });
      loadCurrent(true);
      const added = await extendWithRadio();
      if (added === 0) toast("Couldn't find similar songs right now", { kind: "error" });
    },

    setAutoplay(on) {
      set({ autoplay: on });
      scheduleSave();
    },

    setKaraoke(voice) {
      if (voice === get().karaoke || (voice && isLive(currentItem(get().queue)?.track))) return;
      set({ karaoke: voice });
      // nothing to take the voice out of until something plays; the engine picks it up then
      if (engine || voice) getEngine().setKaraoke(voice);
    },

    setQueueOpen(open) {
      set({ queueOpen: open });
    },

    playMoments(moments, startIndex) {
      if (moments.length === 0) return;
      if (jamGuest) return jamGuest.add([moments[Math.min(Math.max(0, startIndex), moments.length - 1)].track], false);
      const clips = new Map(moments.map((m) => [m.track.id, { start: m.start, end: m.end }]));
      set({ queue: withClips(loadQueue(get().queue, moments.map((m) => m.track), startIndex, MOMENTS_CONTEXT), clips) });
      loadCurrent(true);
    },

    playMoment({ track, start }) {
      const queue = get().queue;
      if (currentItem(queue)?.track.id === track.id) {
        if (!engine?.currentTrack) return loadCurrent(true, start);
        get().seek(start);
        if (get().status === "paused") get().togglePlay();
        return;
      }
      if (jamGuest) return jamGuest.add([track], true);
      if (queue.index < 0) return get().playTracks([track], 0, { kind: "track", label: track.title, id: track.id }, start);
      // played next, from its moment; the queue carries on after it
      set({ queue: setIndex(playNext(queue, [track]), queue.index + 1) });
      loadCurrent(true, start);
    },
  };
});

/** current song, or null */
export const useCurrentTrack = () => usePlayer((s) => currentItem(s.queue)?.track ?? null);

/** live audio levels for visuals; null until something has played */
export const getAnalyser = (): AnalyserNode | null => engine?.analyser ?? null;

/** how many samples a second go out to the speakers: what Windows is set to; 0 until something has played */
export const getOutputRate = (): number => engine?.outputRate ?? 0;

/** how much of the music is outside the middle while karaoke is on (near 0 for a mono recording), or null */
export const getKaraokeWidth = (): number | null => engine?.karaokeWidth() ?? null;

/** where the playing song is, to the millisecond (the store's position moves four times a second) */
export const getPlaybackTime = (): number => engine?.currentTime ?? usePlayer.getState().position;

// save the position every few seconds while playing (and once after it stops), and on quit
setInterval(() => {
  if (usePlayer.getState().status === "playing" || savedPlaying) saveNow();
}, 5000);

// carry on where you left off: music that was playing when the app closed continues from the same spot
if (saved.playing && currentItem(usePlayer.getState().queue)) {
  const resume = () => usePlayer.getState().status === "paused" && usePlayer.getState().togglePlay();
  void window.encore.app
    .startup()
    .catch(() => null)
    .then((startup) => {
      if (!useSettings.getState().continueOnOpen && !startup?.afterCrash) return;
      if (!startup?.openedAtLogin || startup.afterCrash) return void setTimeout(resume, 300);
      // Windows opened Vyse Music at sign-in: nothing plays by itself as the desktop appears. The song
      // carries on when you first open the window, unless you've played or skipped from the tray by then
      let waiting = true;
      const stopWaiting = () => {
        waiting = false;
        offWindow();
        offPlayer();
      };
      const shown = (state: { visible: boolean }) => {
        if (!state.visible || !waiting) return;
        stopWaiting();
        resume();
      };
      const offWindow = window.encore.window.onState(shown);
      const first = currentItem(usePlayer.getState().queue)?.uid;
      const offPlayer = usePlayer.subscribe((s) => {
        if (s.status !== "paused" || currentItem(s.queue)?.uid !== first) stopWaiting();
      });
      // the window is only built when it's first opened (or unseen, to play from the tray), so it may be on
      // screen already
      void window.encore.window.getState().then(shown, () => undefined);
    });
}

window.addEventListener("beforeunload", () => {
  finishListening();
  saveNow();
});
