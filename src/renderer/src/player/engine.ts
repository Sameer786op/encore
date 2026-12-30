import type { YouTubeQuality } from "@shared/sources";
import { isLive, mediaUrl, type Track } from "@shared/types";
import { BAND_Q, bandType, EQ_FREQUENCIES, type EqSettings } from "@/audio/eq";
import { LiveMeter } from "./liveMeter";
import { SpaceStage, type SpaceSettings } from "./spatial";
import { dbToGain, fadeCurve } from "./transitions";
import limiterWorklet from "./limiter.worklet.ts?worker&url";

// Two <audio> "decks" feed one Web Audio graph:
//
//   deck A ─ level ─ fade ─┐       ┌─ preamp ─ 10 EQ ─┐       ┌─ (karaoke off) ─┐                 ┌─ dry ──────────┐
//                          ├─ in ──┤                  ├─ mix ─┤                 ├─ stage ─ space ─┤                ├─ limiter ─ analyser ─ volume ─ speakers
//   deck B ─ level ─ fade ─┘       └─ (EQ off) ───────┘       └─ voice out ─────┘                 └─ reverb ─ wet ─┘
//
// The space is plain, Spatial Audio or 8D (spatial.ts).
//
// One deck plays while the other gets the next song ready, so songs can
// follow each other without a gap or cross-fade into each other.
//
// Karaoke takes the voice out of the middle of the mix: what's the same in both speakers goes,
// except its bass and its very top, and what differs between them stays. Most studio songs keep the
// lead voice in the middle; a mono recording has nothing but the middle, so it can't be done there.
//
// With Pure sound on, songs reach the speakers untouched: no equalizer,
// levelling, reverb or speed change. Spatial sound stays on if it's on. Only the limiter stays, and it does
// nothing unless a sample would clip.
//
// A radio station has no length and can't be sought in or sped up. Paused, it's let go of, and Play tunes in afresh to what's
// on by then; a station that breaks off is tuned in to again a few times before it's given up on.

export interface EngineEvents {
  onTime(seconds: number): void;
  onDuration(seconds: number): void;
  onPlaying(): void;
  onPaused(): void;
  onWaiting(): void;
  onEnded(): void;
  /** the stream failed once: whether a fresh URL could help, which it can't when YouTube said no */
  worthAnotherTry(track: Track): Promise<boolean>;
  /** the stream failed for good */
  onFailed(track: Track): void;
  /** the next song, being got ready on the other deck, didn't come */
  onPreloadLost(track: Track): void;
  /** how loud a station has turned out to broadcast, in dB against YouTube's reference level */
  onStationLoudness(track: Track, db: number): void;
}

/** a very short fade on manual skips, so the cut never clicks */
const SWITCH_FADE_S = 0.04;
/** until we know how loud a streamed song is, start it this much quieter */
const UNKNOWN_LEVEL_DB = -6;
/** a level found while the song already plays comes in this gently, in seconds */
const LEVEL_EASE_S = 0.9;
/** a station that broke off: how long to wait before tuning in again, and how often until it has played this long */
const RETUNE_MS = 1200;
const RETUNES = 4;
const STEADY_S = 20;
/** a song that has played this long since it was opened again has earned another go when it breaks once more */
const PLAYS_AGAIN_S = 15;
/** how often to look whether the song that should be playing is */
const WATCH_MS = 1000;
/** a song that has stood still for this long, with nothing said about it, is opened again from there (the app looks for a lost
 *  connection for a minute itself, so this is for when something went wrong without a word) */
const STUCK_MS = 80_000;
/** and one that has its sound at hand and still doesn't move, sooner */
const STUCK_READY_MS = 6_000;
/** how long the reverb rings on; also how long to wait before switching it off */
const REVERB_SECONDS = 3.2;
/** the limiter's ceiling: a little headroom normally, and with Pure sound only enough to stop clipping */
const CEILING_DB = -0.3;
const PURE_CEILING_DB = 0;
/** how long the EQ takes to step in or out of the way, so it never clicks */
const ROUTE_FADE_S = 0.03;
/** karaoke: below this the middle of the mix stays (kick, bass), and above this (cymbals, air) */
const KARAOKE_LOW_HZ = 170;
const KARAOKE_HIGH_HZ = 9000;
/** how much of the voice is left: none (a trace, so it doesn't sound hollow) or a faint guide to follow */
const KARAOKE_BLEED = { none: 0.06, guide: 0.3 } as const;
/** taking the middle out leaves it quieter; the limiter catches any peak this makes */
const KARAOKE_MAKEUP = 1.4;
/** the kept bass is all there, unlike the rest, so it gets less of the makeup and stays as loud as it was */
const KARAOKE_LOW_GAIN = 0.8;
/** a lowpass or highpass filter's Q is in decibels in Web Audio: this is the flat (Butterworth) one */
const FLAT_Q_DB = -3.0103;

/** karaoke's voice: none, a faint guide, or left in full (the big lyrics alone) */
export type KaraokeVoice = keyof typeof KARAOKE_BLEED | "full";

interface Karaoke {
  input: GainNode;
  output: GainNode;
  bleed: GainNode;
  /** the middle and the sides, measured to tell a mono recording */
  midMeter: AnalyserNode;
  sideMeter: AnalyserNode;
  connected: boolean;
  offTimer?: ReturnType<typeof setTimeout>;
}

function rmsOf(analyser: AnalyserNode, buffer: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buffer);
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}

/**
 * A made-up room for the reverb: stereo noise that dies away and gets darker
 * as it does, the way sound fades in a big hall.
 */
function roomImpulse(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * REVERB_SECONDS);
  const predelay = Math.floor(rate * 0.025);
  const buffer = ctx.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smoothed = 0;
    for (let i = predelay; i < length; i++) {
      const t = (i - predelay) / (length - predelay);
      smoothed += (Math.random() * 2 - 1 - smoothed) * (0.9 - 0.75 * t);
      data[i] = smoothed * (1 - t) ** 2.4;
    }
  }
  return buffer;
}

/** how often each song has failed to load, so the next try gets a URL of its own (see mediaUrl) */
const failures = new Map<string, number>();

class Deck {
  readonly audio: HTMLAudioElement;
  readonly level: GainNode;
  readonly fade: GainNode;
  track: Track | null = null;
  attempt = 0;
  /** where in the song this attempt began */
  openedAt = 0;
  seekOnLoad: number | null = null;
  stopTimer: ReturnType<typeof setTimeout> | undefined;
  /** a station that was let go of when it was paused */
  resting = false;
  /** how often the station on it broke off and was tuned in to again */
  retunes = 0;
  retuneTimer: ReturnType<typeof setTimeout> | undefined;
  /** what the next YouTube song opened here is asked for at; the one on it stays as it was opened */
  quality: YouTubeQuality = "best";
  readonly source: MediaElementAudioSourceNode;

  constructor(ctx: AudioContext, output: AudioNode) {
    const audio = new Audio();
    audio.preload = "auto";
    // the media scheme answers with CORS headers, so Web Audio gets real samples
    audio.crossOrigin = "anonymous";
    this.audio = audio;
    this.level = ctx.createGain();
    this.fade = ctx.createGain();
    this.source = ctx.createMediaElementSource(audio);
    this.source.connect(this.level).connect(this.fade).connect(output);
  }

  open(track: Track, attempt: number, startAt: number): void {
    clearTimeout(this.stopTimer);
    clearTimeout(this.retuneTimer);
    if (this.track?.id !== track.id) this.retunes = 0;
    this.track = track;
    this.attempt = attempt;
    this.openedAt = startAt;
    this.resting = false;
    this.seekOnLoad = startAt > 0 && !isLive(track) ? startAt : null;
    // a station is another stretch of sound each time, so each gets an address of its own
    this.audio.src = isLive(track) ? `${mediaUrl(track)}?on=${Date.now()}` : mediaUrl(track, attempt, failures.get(track.id), this.quality);
  }

  /** lets go of a paused station: it would only go on sending what nobody hears */
  rest(): void {
    clearTimeout(this.retuneTimer);
    this.resting = true;
    this.audio.removeAttribute("src");
    this.audio.load();
  }

  clear(): void {
    clearTimeout(this.stopTimer);
    clearTimeout(this.retuneTimer);
    this.track = null;
    this.resting = false;
    this.audio.removeAttribute("src");
    this.audio.load();
  }
}

export class AudioEngine {
  private readonly ctx: AudioContext;
  private readonly decks: [Deck, Deck];
  private active = 0;
  private readonly preamp: GainNode;
  private readonly bands: BiquadFilterNode[];
  private readonly master: GainNode;
  readonly analyser: AnalyserNode;
  private crossfade: { from: Deck; timer: ReturnType<typeof setTimeout> } | null = null;
  private readonly levels = new Map<string, number>();
  private levelling = true;
  /** the equalized and the untouched way from the decks to the mix; one is open at a time */
  private readonly eqPath: GainNode;
  private readonly plainPath: GainNode;
  private readonly mix: GainNode;
  /** the mix as it goes on to the reverb and the limiter: the plain one, or karaoke's */
  private readonly voicePath: GainNode;
  private readonly stage: GainNode;
  /** Spatial Audio and 8D, between the stage and the reverb */
  private readonly space: SpaceStage;
  private karaoke: Karaoke | null = null;
  private meterBuffer: Float32Array<ArrayBuffer> | null = null;
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private reverb: { node: ConvolverNode; connected: boolean; offTimer?: ReturnType<typeof setTimeout> } | null = null;
  private readonly limiterIn: GainNode;
  /** the built-in compressor, used until the look-ahead limiter has loaded, or if it can't */
  private readonly fallbackLimiter: DynamicsCompressorNode;
  private limiter: AudioWorkletNode | null = null;
  private pure = false;
  private eq: EqSettings | null = null;
  private rate = 1;
  private keepPitch = false;
  /** in a Jam as a guest: the host's speed, and how much faster or slower to play to keep up with it */
  private jam: { rate: number; keepPitch: boolean; nudge: number } | null = null;
  private reverbAmount = 0;
  /** listens to how loud the station that's on broadcasts, since nothing says it beforehand */
  private readonly meter: LiveMeter;

  constructor(private readonly events: EngineEvents) {
    const ctx = new AudioContext({ latencyHint: "playback" });
    this.ctx = ctx;
    const input = ctx.createGain();
    this.preamp = ctx.createGain();
    this.bands = EQ_FREQUENCIES.map((frequency, i) => {
      const band = ctx.createBiquadFilter();
      band.type = bandType(i);
      band.frequency.value = frequency;
      band.Q.value = BAND_Q;
      band.gain.value = 0;
      return band;
    });
    this.eqPath = ctx.createGain();
    this.eqPath.gain.value = 0;
    this.plainPath = ctx.createGain();
    this.mix = ctx.createGain();
    this.voicePath = ctx.createGain();
    this.stage = ctx.createGain();
    // catches peaks from EQ boosts and levelling before they clip
    this.limiterIn = ctx.createGain();
    this.fallbackLimiter = ctx.createDynamicsCompressor();
    this.fallbackLimiter.threshold.value = -1;
    this.fallbackLimiter.knee.value = 0;
    this.fallbackLimiter.ratio.value = 20;
    this.fallbackLimiter.attack.value = 0.003;
    this.fallbackLimiter.release.value = 0.25;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.8;
    this.master = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.wet.gain.value = 0;

    let node: AudioNode = input.connect(this.preamp);
    for (const band of this.bands) node = node.connect(band);
    node.connect(this.eqPath).connect(this.mix);
    input.connect(this.plainPath).connect(this.mix);
    this.mix.connect(this.voicePath).connect(this.stage);
    this.space = new SpaceStage(ctx);
    this.stage.connect(this.space.input);
    this.space.output.connect(this.dry).connect(this.limiterIn);
    this.wet.connect(this.limiterIn);
    this.limiterIn.connect(this.fallbackLimiter).connect(this.analyser);
    this.analyser.connect(this.master).connect(ctx.destination);
    void this.loadLimiter();

    this.decks = [new Deck(ctx, input), new Deck(ctx, input)];
    this.decks.forEach((deck) => this.listen(deck));
    this.meter = new LiveMeter(ctx);
    // Windows can suspend the context behind our back (a device change, a call, a lid closed):
    // the song would seem to play on while nothing is heard, so wake it as soon as it happens
    ctx.addEventListener("statechange", () => this.wake());
    setInterval(() => this.watch(), WATCH_MS);
  }

  /** the sound itself is asleep while a song plays: that's never meant */
  private wake(): void {
    if (this.ctx.state !== "running" && this.ctx.state !== "closed" && !this.activeDeck.audio.paused) void this.ctx.resume().catch(() => undefined);
  }

  private watched = { track: "", time: -1, since: 0 };

  /** a song that should be playing and stands still is got going again: waking the sound once isn't always enough, and now and
   *  then a song hangs without an error */
  private watch(): void {
    const { audio, track, seekOnLoad } = this.activeDeck;
    if (!track || audio.paused || audio.ended || audio.error) {
      this.watched.time = -1;
      return;
    }
    this.wake();
    const now = performance.now();
    if (audio.currentTime !== this.watched.time || track.id !== this.watched.track) {
      this.watched = { track: track.id, time: audio.currentTime, since: now };
      return;
    }
    const still = now - this.watched.since;
    const ready = audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    // a laptop that was asleep, or a page that was held up, has only just come back to it
    if (this.ctx.state !== "running" || still < (ready ? STUCK_READY_MS : STUCK_MS)) return;
    console.warn(`[player] stood still for ${Math.round(still / 1000)} s${ready ? " with its sound at hand" : ""}; opened again`);
    this.watched.time = -1;
    failures.set(track.id, (failures.get(track.id) ?? 0) + 1);
    this.activeDeck.open(track, this.activeDeck.attempt, seekOnLoad ?? audio.currentTime);
    this.playDeck(this.activeDeck);
  }

  /** swap the built-in compressor for the look-ahead limiter once its script has loaded on the audio thread */
  private async loadLimiter(): Promise<void> {
    try {
      await this.ctx.audioWorklet.addModule(limiterWorklet);
      const limiter = new AudioWorkletNode(this.ctx, "peak-limiter", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        // a mono song comes out of both speakers
        channelCount: 2,
        channelCountMode: "explicit",
        channelInterpretation: "speakers",
        processorOptions: { ceilingDb: this.pure ? PURE_CEILING_DB : CEILING_DB },
      });
      limiter.connect(this.analyser);
      this.limiterIn.connect(limiter);
      this.limiterIn.disconnect(this.fallbackLimiter);
      this.fallbackLimiter.disconnect();
      this.limiter = limiter;
      document.documentElement.dataset.limiter = "look-ahead";
    } catch (error) {
      console.warn("The look-ahead limiter didn't load, so the built-in one stays.", error);
      document.documentElement.dataset.limiter = "built-in";
    }
  }

  private get activeDeck(): Deck {
    return this.decks[this.active];
  }

  private get idleDeck(): Deck {
    return this.decks[1 - this.active];
  }

  private listen(deck: Deck): void {
    const { audio } = deck;
    const isActive = () => deck === this.activeDeck;
    // while a deck is still loading toward where it should start, its 0:00 isn't real: say nothing yet
    audio.addEventListener("timeupdate", () => {
      if (!isActive() || deck.seekOnLoad !== null) return;
      // it broke once and has played on well since: the next break is a new one
      if (deck.attempt > 0 && audio.currentTime > deck.openedAt + PLAYS_AGAIN_S) deck.attempt = 0;
      this.events.onTime(audio.currentTime);
    });
    audio.addEventListener("durationchange", () => isActive() && Number.isFinite(audio.duration) && this.events.onDuration(audio.duration));
    audio.addEventListener("loadedmetadata", () => {
      if (deck.seekOnLoad !== null) {
        audio.currentTime = deck.seekOnLoad;
        deck.seekOnLoad = null;
      }
    });
    audio.addEventListener("playing", () => {
      if (!isActive()) return;
      const { track } = deck;
      if (track && isLive(track)) this.meter.listen(track.id, deck.source, (db) => this.events.onStationLoudness(track, db));
      else this.meter.stop();
      this.events.onPlaying();
    });
    audio.addEventListener("pause", () => {
      if (isActive() && !audio.ended && !this.crossfade) this.events.onPaused();
      if (isLive(deck.track) && !audio.ended && audio.getAttribute("src")) {
        if (deck === this.activeDeck) deck.rest();
        else deck.clear();
      }
    });
    audio.addEventListener("waiting", () => isActive() && this.events.onWaiting());
    audio.addEventListener("ended", () => {
      if (!isActive() || this.retune(deck)) return;
      // a station has no end: it went off the air
      if (deck.track && isLive(deck.track)) this.events.onFailed(deck.track);
      else this.events.onEnded();
    });
    audio.addEventListener("error", () => {
      const track = deck.track;
      if (!track || !audio.getAttribute("src")) return;
      failures.set(track.id, (failures.get(track.id) ?? 0) + 1);
      if (!isActive()) {
        // a song we were getting ready failed: it's asked for again in a moment, or when it's actually needed
        const wasNext = !this.crossfade;
        deck.clear();
        if (wasNext) this.events.onPreloadLost(track);
        return;
      }
      // a station that had been playing gets more than one more chance
      const broke = isLive(track) && audio.currentTime > 0;
      if (deck.attempt > 0 && !broke) return this.events.onFailed(track);
      // it may have failed before it got to the place it was meant to start from
      const at = deck.seekOnLoad ?? audio.currentTime;
      void this.events.worthAnotherTry(track).then((worth) => {
        // another song was opened while we asked
        if (deck.track !== track || (deck.attempt > 0 && !broke) || !isActive() || audio.error === null) return;
        if (!worth || (broke && !this.retune(deck))) return this.events.onFailed(track);
        if (broke) return;
        // the cached URL may have expired; ask the main process for a new one
        deck.open(track, 1, at);
        this.playDeck(deck);
      });
    });
  }

  /** a station that had been playing broke off: tune in again in a moment, a few times over; false for a song, or when it's no use */
  private retune(deck: Deck): boolean {
    const { track, audio } = deck;
    if (!track || !isLive(track)) return false;
    if (audio.currentTime > STEADY_S) deck.retunes = 0;
    if (deck.retunes >= RETUNES) return false;
    deck.retunes++;
    this.events.onWaiting();
    clearTimeout(deck.retuneTimer);
    deck.retuneTimer = setTimeout(() => {
      if (deck.track !== track || deck !== this.activeDeck || deck.resting) return;
      deck.open(track, 0, 0);
      this.playDeck(deck);
    }, RETUNE_MS * deck.retunes);
    return true;
  }

  get outputRate(): number {
    return this.ctx.sampleRate;
  }

  get currentTrack(): Track | null {
    return this.activeDeck.track;
  }

  get isPaused(): boolean {
    return this.activeDeck.audio.paused;
  }

  /** where the current song is, in seconds, to the millisecond */
  get currentTime(): number {
    const deck = this.activeDeck;
    return deck.audio.readyState === 0 ? (deck.seekOnLoad ?? 0) : deck.audio.currentTime;
  }

  private resume(): void {
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  private playDeck(deck: Deck): void {
    this.resume();
    // play() rejects when a new src interrupts it; real failures fire "error"
    void deck.audio.play().catch(() => undefined);
  }

  private setFade(deck: Deck, value: number): void {
    const now = this.ctx.currentTime;
    deck.fade.gain.cancelScheduledValues(now);
    deck.fade.gain.setValueAtTime(value, now);
  }

  private fadeOutAndStop(deck: Deck, seconds: number): void {
    const now = this.ctx.currentTime;
    deck.fade.gain.cancelScheduledValues(now);
    deck.fade.gain.setValueAtTime(deck.fade.gain.value, now);
    deck.fade.gain.linearRampToValueAtTime(0, now + seconds);
    clearTimeout(deck.stopTimer);
    deck.stopTimer = setTimeout(() => deck.audio.pause(), seconds * 1000 + 20);
  }

  private applyLevel(deck: Deck, initial = false, gently = false): void {
    if (!deck.track) return;
    const known = this.levels.get(deck.track.id);
    const db = !this.levelling || this.pure ? 0 : (known ?? (deck.track.source === "local" ? 0 : UNKNOWN_LEVEL_DB));
    const now = this.ctx.currentTime;
    deck.level.gain.cancelScheduledValues(now);
    if (initial) deck.level.gain.setValueAtTime(dbToGain(db), now);
    else deck.level.gain.setTargetAtTime(dbToGain(db), now, gently ? LEVEL_EASE_S : 0.15);
  }

  /** finish any crossfade at once: the new song at full volume, the old one stopped */
  private settleCrossfade(): void {
    if (!this.crossfade) return;
    const { from, timer } = this.crossfade;
    clearTimeout(timer);
    this.crossfade = null;
    this.setFade(from, 0);
    from.audio.pause();
    this.setFade(this.activeDeck, 1);
  }

  /** switch to a song right away, using the prepared deck when it holds that song */
  load(track: Track, options: { autoplay: boolean; startAt?: number }): void {
    this.settleCrossfade();
    const startAt = isLive(track) ? 0 : (options.startAt ?? 0);
    const current = this.activeDeck;
    const idle = this.idleDeck;
    let target: Deck;
    if (idle.track?.id === track.id && idle.attempt === 0 && !isLive(track)) {
      target = idle;
      // back to it before it had faded out: it mustn't be stopped now
      clearTimeout(target.stopTimer);
      if (startAt > 0) {
        if (target.audio.readyState > 0) target.audio.currentTime = startAt;
        else target.seekOnLoad = startAt;
      } else if (target.audio.currentTime > 0) target.audio.currentTime = 0;
    } else if (!current.track) {
      target = current;
      target.open(track, 0, startAt);
    } else {
      target = idle;
      target.open(track, 0, startAt);
    }

    if (target !== current && current.track) this.fadeOutAndStop(current, SWITCH_FADE_S);
    this.active = this.decks.indexOf(target);
    this.applySpeed();
    this.setFade(target, 1);
    this.applyLevel(target, true);
    if (Number.isFinite(target.audio.duration)) this.events.onDuration(target.audio.duration);
    if (options.autoplay) this.playDeck(target);
    // it has nothing to get ready before Play, and wouldn't stay the same until then
    else if (isLive(track)) target.rest();
  }

  /** get the next song buffered on the idle deck, from `startAt` seconds in; null forgets it.
   *  False while a crossfade still holds the other deck: ask again once it's done */
  preload(track: Track | null, startAt = 0): boolean {
    if (this.crossfade) return false;
    const idle = this.idleDeck;
    if (!track) {
      if (idle.track) idle.clear();
      return true;
    }
    if (idle.track?.id === track.id) {
      if (!idle.audio.paused) idle.audio.pause();
      this.cue(idle, startAt);
      return true;
    }
    this.setFade(idle, 0);
    idle.open(track, 0, startAt);
    return true;
  }

  /** a loaded deck to `startAt`, or there as soon as it loads */
  private cue(deck: Deck, startAt: number): void {
    if (deck.audio.readyState === 0) deck.seekOnLoad = startAt > 0 ? startAt : null;
    else if (Math.abs(deck.audio.currentTime - startAt) > 0.05) deck.audio.currentTime = startAt;
  }

  /** fade the current song out while the next one fades in, from `startAt` seconds into it */
  crossfadeTo(track: Track, seconds: number, startAt = 0): void {
    this.settleCrossfade();
    const from = this.activeDeck;
    const to = this.idleDeck;
    clearTimeout(to.stopTimer);
    if (to.track?.id !== track.id) to.open(track, 0, startAt);
    else this.cue(to, startAt);
    this.active = this.decks.indexOf(to);
    this.applySpeed();
    this.applyLevel(to, true);

    const now = this.ctx.currentTime;
    from.fade.gain.cancelScheduledValues(now);
    from.fade.gain.setValueCurveAtTime(fadeCurve("out"), now, seconds);
    to.fade.gain.cancelScheduledValues(now);
    to.fade.gain.setValueCurveAtTime(fadeCurve("in"), now, seconds);
    this.playDeck(to);
    this.crossfade = { from, timer: setTimeout(() => this.settleCrossfade(), seconds * 1000 + 50) };
    if (Number.isFinite(to.audio.duration)) this.events.onDuration(to.audio.duration);
  }

  play(): void {
    const deck = this.activeDeck;
    // a song that failed (no internet, say) loads afresh from where it was meant to be, and a station from what's on now
    if (deck.track && (deck.audio.error || deck.resting)) deck.open(deck.track, 0, this.currentTime);
    this.playDeck(deck);
  }

  /** the current song failed to load and is waiting for play() to try again */
  get failed(): boolean {
    return !!this.activeDeck.track && this.activeDeck.audio.error !== null;
  }

  pause(): void {
    this.settleCrossfade();
    const deck = this.activeDeck;
    if (isLive(deck.track) && (deck.audio.paused || deck.audio.ended)) {
      // between two goes at a station that broke off, nothing is playing that could say it stopped
      deck.rest();
      return this.events.onPaused();
    }
    deck.audio.pause();
  }

  seek(seconds: number): void {
    this.settleCrossfade();
    const deck = this.activeDeck;
    if (isLive(deck.track)) return;
    if (deck.audio.readyState === 0) deck.seekOnLoad = seconds;
    else deck.audio.currentTime = seconds;
  }

  setVolume(volume: number, muted: boolean): void {
    // squared so the slider feels even to the ear
    const gain = muted ? 0 : Math.min(1, Math.max(0, volume)) ** 2;
    this.master.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
  }

  /** YouTube's songs from the next one on; one that's got ready already is let go of, so it comes at this quality too */
  setYouTubeQuality(quality: YouTubeQuality): void {
    if (this.decks[0].quality === quality) return;
    this.decks.forEach((deck) => (deck.quality = quality));
    if (!this.crossfade && this.idleDeck.track?.source === "youtube") this.idleDeck.clear();
  }

  setLevelling(on: boolean): void {
    this.levelling = on;
    this.decks.forEach((deck) => this.applyLevel(deck));
  }

  /** how many dB to move a song by to match the others */
  setTrackLevel(trackId: string, db: number): void {
    this.levels.set(trackId, db);
    if (this.levels.size > 500) this.levels.delete(this.levels.keys().next().value!);
    this.decks.forEach((deck) => deck.track?.id === trackId && this.applyLevel(deck, false, deck.audio.currentTime > 0.5));
  }

  hasTrackLevel(trackId: string): boolean {
    return this.levels.has(trackId);
  }

  /** playback speed; with keepPitch the key stays put, without it the song goes up or down like a record */
  setSpeed(rate: number, keepPitch: boolean): void {
    this.rate = Math.min(4, Math.max(0.25, rate || 1));
    this.keepPitch = keepPitch;
    this.applySpeed();
  }

  /** a Jam guest plays at the host's speed, `nudge` times faster to catch up with it; null goes back to its own */
  follow(host: { rate: number; keepPitch: boolean; nudge: number } | null): void {
    const same = host && this.jam && host.rate === this.jam.rate && host.keepPitch === this.jam.keepPitch && host.nudge === this.jam.nudge;
    if (same || (!host && !this.jam)) return;
    this.jam = host && { ...host };
    this.applySpeed();
  }

  private applySpeed(): void {
    const rate = this.speed * (this.jam?.nudge ?? 1);
    // catching up keeps the key, so it isn't heard
    const keepPitch = this.jam ? this.jam.keepPitch || this.jam.rate === 1 : this.keepPitch;
    for (const { audio, track } of this.decks) {
      audio.preservesPitch = keepPitch;
      // a station can't run ahead of itself
      const at = isLive(track) ? 1 : rate;
      // a new song resets the speed to the default one, so both are set
      audio.defaultPlaybackRate = at;
      audio.playbackRate = at;
    }
  }

  /** the speed songs actually play at */
  get speed(): number {
    if (isLive(this.activeDeck.track)) return 1;
    if (this.jam) return this.jam.rate;
    return this.pure ? 1 : this.rate;
  }

  /** whether a sped-up song keeps its key */
  get keepsPitch(): boolean {
    return this.keepPitch;
  }

  /** 0 is dry, 1 is drenched; the reverb only runs while it's turned up */
  setReverb(amount: number): void {
    this.reverbAmount = Math.min(1, Math.max(0, amount));
    this.applyReverb();
  }

  private applyReverb(): void {
    const mix = this.pure ? 0 : this.reverbAmount;
    const now = this.ctx.currentTime;
    if (mix > 0) {
      if (!this.reverb) {
        const node = this.ctx.createConvolver();
        node.buffer = roomImpulse(this.ctx);
        node.connect(this.wet);
        this.reverb = { node, connected: false };
      }
      clearTimeout(this.reverb.offTimer);
      if (!this.reverb.connected) {
        this.space.output.connect(this.reverb.node);
        this.reverb.connected = true;
      }
    } else if (this.reverb?.connected) {
      // let the tail ring out, then stop spending time on it
      const reverb = this.reverb;
      clearTimeout(reverb.offTimer);
      reverb.offTimer = setTimeout(() => {
        this.space.output.disconnect(reverb.node);
        reverb.connected = false;
      }, REVERB_SECONDS * 1000);
    }
    // the dry signal dips a little as the room fills in, so turning it up doesn't just make it louder
    this.wet.gain.setTargetAtTime(mix * 1.1, now, 0.05);
    this.dry.gain.setTargetAtTime(1 - mix * 0.45, now, 0.05);
  }

  /** Spatial Audio, 8D (and how fast it goes round), or neither; Pure sound leaves it as it is */
  setSpace(space: SpaceSettings): void {
    this.space.set(space.mode, space.speed);
    document.documentElement.dataset.space = space.mode;
  }

  /** karaoke on with this much of the voice left, or off with null */
  setKaraoke(choice: KaraokeVoice | null): void {
    const voice = choice === "full" ? null : choice;
    if (voice && !this.karaoke) this.karaoke = this.buildKaraoke();
    const k = this.karaoke;
    if (!k) return;
    const now = this.ctx.currentTime;
    clearTimeout(k.offTimer);
    if (voice) {
      if (!k.connected) {
        this.mix.connect(k.input);
        k.connected = true;
      }
      k.bleed.gain.setTargetAtTime(KARAOKE_BLEED[voice], now, 0.08);
    }
    // the plain mix and karaoke's cross over, so switching never clicks
    for (const [path, level] of [
      [this.voicePath, voice ? 0 : 1],
      [k.output, voice ? KARAOKE_MAKEUP : 0],
    ] as const) {
      path.gain.cancelScheduledValues(now);
      path.gain.setValueAtTime(path.gain.value, now);
      path.gain.linearRampToValueAtTime(level, now + 0.12);
    }
    // off, it stops costing anything once the switch has gone through
    if (!voice && k.connected) {
      k.offTimer = setTimeout(() => {
        this.mix.disconnect(k.input);
        k.connected = false;
      }, 300);
    }
  }

  /** how much of the music is in the sides rather than the middle, while karaoke is on; near 0 for a mono
   *  recording, whose voice can't be taken out. Null while karaoke is off or nothing is sounding */
  karaokeWidth(): number | null {
    const k = this.karaoke;
    if (!k?.connected) return null;
    if (this.meterBuffer?.length !== k.midMeter.fftSize) this.meterBuffer = new Float32Array(k.midMeter.fftSize);
    const mid = rmsOf(k.midMeter, this.meterBuffer);
    const side = rmsOf(k.sideMeter, this.meterBuffer);
    return mid < 0.003 ? null : side / mid;
  }

  private buildKaraoke(): Karaoke {
    const ctx = this.ctx;
    const gain = (value: number) => {
      const node = ctx.createGain();
      node.gain.value = value;
      return node;
    };
    const filter = (type: BiquadFilterType, frequency: number) => {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = frequency;
      node.Q.value = FLAT_Q_DB;
      return node;
    };
    // a mono song comes in as two equal channels
    const input = ctx.createGain();
    input.channelCount = 2;
    input.channelCountMode = "explicit";
    input.channelInterpretation = "speakers";
    const split = ctx.createChannelSplitter(2);
    input.connect(split);
    // middle = (left + right) / 2, sides = (left - right) / 2
    const mid = gain(1);
    const side = gain(1);
    split.connect(gain(0.5), 0).connect(mid);
    split.connect(gain(0.5), 1).connect(mid);
    split.connect(gain(0.5), 0).connect(side);
    split.connect(gain(-0.5), 1).connect(side);
    // of the middle, the bass and the very top stay, and a trace of the rest
    const keep = gain(1);
    mid.connect(filter("lowpass", KARAOKE_LOW_HZ)).connect(filter("lowpass", KARAOKE_LOW_HZ)).connect(gain(KARAOKE_LOW_GAIN)).connect(keep);
    mid.connect(filter("highpass", KARAOKE_HIGH_HZ)).connect(gain(0.8)).connect(keep);
    const bleed = gain(KARAOKE_BLEED.none);
    mid.connect(bleed).connect(keep);
    // back to left and right: left = kept + sides, right = kept - sides
    const merge = ctx.createChannelMerger(2);
    keep.connect(merge, 0, 0);
    keep.connect(merge, 0, 1);
    side.connect(merge, 0, 0);
    side.connect(gain(-1)).connect(merge, 0, 1);
    const output = gain(0);
    merge.connect(output).connect(this.stage);
    const midMeter = ctx.createAnalyser();
    const sideMeter = ctx.createAnalyser();
    midMeter.fftSize = sideMeter.fftSize = 2048;
    mid.connect(midMeter);
    side.connect(sideMeter);
    return { input, output, bleed, midMeter, sideMeter, connected: false };
  }

  setEq(eq: EqSettings): void {
    this.eq = eq;
    this.applyEq();
  }

  /** songs go through the EQ only while it's on; otherwise it's out of the way entirely */
  private applyEq(): void {
    const eq = this.eq;
    const on = !!eq?.enabled && !this.pure;
    const now = this.ctx.currentTime;
    if (eq?.enabled) {
      this.preamp.gain.setTargetAtTime(dbToGain(eq.preamp), now, 0.03);
      this.bands.forEach((band, i) => band.gain.setTargetAtTime(eq.bands[i] ?? 0, now, 0.03));
    }
    // linear ramps end exactly on 0 and 1, so the closed way adds nothing at all
    for (const [path, open] of [
      [this.eqPath, on],
      [this.plainPath, !on],
    ] as const) {
      path.gain.cancelScheduledValues(now);
      path.gain.setValueAtTime(path.gain.value, now);
      path.gain.linearRampToValueAtTime(open ? 1 : 0, now + ROUTE_FADE_S);
    }
  }

  /** play songs exactly as they come, skipping the EQ, levelling, reverb and speed; those settings wait for later (spatial sound stays) */
  setPure(on: boolean): void {
    if (on === this.pure) return;
    this.pure = on;
    this.applyEq();
    this.decks.forEach((deck) => this.applyLevel(deck));
    this.applySpeed();
    this.applyReverb();
    this.limiter?.port.postMessage({ ceilingDb: on ? PURE_CEILING_DB : CEILING_DB });
    this.fallbackLimiter.threshold.value = on ? -0.1 : -1;
  }

  unload(): void {
    this.settleCrossfade();
    this.meter.stop();
    this.decks.forEach((deck) => deck.clear());
  }
}
