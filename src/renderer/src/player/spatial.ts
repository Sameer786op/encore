// Spatial Audio and 8D: one step in the engine between the mix and the reverb (engine.ts). Both are
// made for headphones, both keep working with Pure sound on, and both are built from plain filters,
// delays and gains, so a song keeps its own tone: straight ahead, 8D sounds exactly like the song.
// They can also go together: 8D's turning, heard through Spatial Audio's speakers and room ("both").
//
//   Spatial Audio  the song as from a pair of speakers in a small room instead of inside your head:
//                  each ear also hears the other speaker a moment later and darker, the way a head
//                  hears speakers (crossfeed), with the room's early reflections around it.
//   8D             the middle of the mix (voice, lead, drums: what's the same in both channels) goes
//                  round your head while the sides stay put. Each ear hears it as a head would: the
//                  far ear a fraction of a millisecond later, quieter and darker, and from behind a
//                  little softer.
//
// The first version used the browser's HRTF panner. It measured flat on average but sounded dull and
// off when listened to: over a turn it changes the tone all the time, darkest behind you, and it adds
// a heavy colour of its own that an EQ can't take back. The bass (below 120 Hz for 8D,
// 150 Hz for Spatial) goes past everything untouched, so it stays where the song put it.
//
// 8D's turning is driven on the audio thread: a sine (how far right) and a cosine (how far ahead)
// oscillator, through wave shapers that turn them into each ear's delay, level and darkness. Nothing
// on the page moves it, and a new speed glides in without a jump.
//
// Loudness: each mode plays about as loud as the song itself and never louder (BS.1770 loudness, after
// Pure sound's limiter). Records are mastered right up to full scale, so anything that raises a peak
// gets caught by the limiter, which then turns the whole song down and squashes it: the first tuning
// lost 1.4 dB with Spatial Audio and 2.8 dB with 8D on a loud record that way. So no part of the sound
// is ever made louder than it was (the near ear isn't lifted, the bass is split off so it adds back
// up exactly), and the little makeup each mode has is measured, not guessed: on a record at -6 LUFS
// Spatial Audio comes out 0.4 dB under it, 8D 0.6 and both 0.7, and its peaks rise by 0.5, 1.2 and
// 1.6 dB (they rose 2.3 and 4.7 before); other songs come out within about half a decibel either way,
// except one that's all in the middle, like an old mono record, which loses up to 1 dB in 8D.

/** "both" is 8D's turning heard through Spatial Audio's speakers and room */
export type SpaceMode = "off" | "spatial" | "8d" | "both";
export type OrbitSpeed = "slow" | "medium" | "fast";

export interface SpaceSettings {
  mode: SpaceMode;
  /** how fast 8D goes round */
  speed: OrbitSpeed;
}

export const DEFAULT_SPACE: SpaceSettings = { mode: "off", speed: "medium" };

/** seconds for one full turn round the head */
export const ORBIT_SECONDS: Record<OrbitSpeed, number> = { slow: 16, medium: 10, fast: 6 };

const MODES: readonly SpaceMode[] = ["off", "spatial", "8d", "both"];
const SPEEDS: readonly OrbitSpeed[] = ["slow", "medium", "fast"];

/** saved settings, with anything unknown put back to the default */
export function normalizeSpace(saved: unknown): SpaceSettings {
  const s = (saved && typeof saved === "object" ? saved : {}) as Partial<Record<keyof SpaceSettings, unknown>>;
  return {
    mode: MODES.includes(s.mode as SpaceMode) ? (s.mode as SpaceMode) : DEFAULT_SPACE.mode,
    speed: SPEEDS.includes(s.speed as OrbitSpeed) ? (s.speed as OrbitSpeed) : DEFAULT_SPACE.speed,
  };
}

/** each mode's sound, tuned by measuring it in an OfflineAudioContext: tone within about 1 dB of the song, loudness as above */
export const TUNING = {
  spatial: {
    /** below this the song goes past untouched */
    bassHz: 150,
    /** the other speaker reaches each ear this much later, this much quieter, and dark above crossHz */
    crossDelay: 0.00022,
    cross: 0.34,
    crossHz: 480,
    /** and nothing of the other speaker below this (the bass goes past untouched already) */
    crossLowHz: 150,
    /** the ear's own speaker loses a little low-mid (a wide dip round directLowHz), so what's in the middle doesn't thicken up */
    directLowDb: -1.6,
    directLowHz: 330,
    directLowQ: 0.8,
    /** the sides again, a moment later and darker, like the room's side walls */
    wallDelay: 0.012,
    wall: 0.25,
    wallHz: 6000,
    room: 0.14,
    makeup: 1.03,
  },
  "8d": {
    bassHz: 120,
    /** how much later the far ear hears it, at the side (a head is about this wide) */
    itd: 0.00065,
    /** at the side: the far ear this much quieter, the near one this much louder (dB): never louder, or the limiter takes it back off the whole song */
    farDb: 4,
    nearDb: 0,
    /** at the side: the far ear this much darker above shadowHz, the near one a touch brighter (dB) */
    shadowHz: 2500,
    farDarkDb: 10,
    nearBrightDb: 1.5,
    /** behind you: this much darker above rearHz, and this much quieter (dB) */
    rearHz: 4000,
    rearDarkDb: 4,
    rearDipDb: 0.75,
    /** the sides stay put, where they were */
    sideGain: 1,
    room: 0.1,
    makeup: 1.12,
  },
  both: {
    /** the small room around it, and the level */
    room: 0.12,
    makeup: 1.15,
  },
};

const dbToGain = (db: number) => 10 ** (db / 20);

/**
 * How one ear hears 8D's moving sound when it is `right` of straight ahead (-1 full left, 1 full right):
 * the far ear waits, is quieter and darker; the near one is a little louder and brighter. `ear` is
 * -1 for the left ear, 1 for the right.
 */
export function earLaw(right: number, ear: -1 | 1): { delay: number; levelDb: number; shelfDb: number } {
  const t = TUNING["8d"];
  const far = Math.max(0, -ear * right);
  const near = Math.max(0, ear * right);
  return { delay: t.itd * far, levelDb: near * t.nearDb - far * t.farDb, shelfDb: near * t.nearBrightDb - far * t.farDarkDb };
}

/** how 8D's moving sound changes with `ahead` (1 straight ahead, -1 behind): softer and darker behind */
export function rearLaw(ahead: number): { levelDb: number; shelfDb: number } {
  const t = TUNING["8d"];
  const behind = Math.max(0, -ahead);
  return { levelDb: 0 - behind * t.rearDipDb, shelfDb: 0 - behind * t.rearDarkDb };
}

/** a switch: the old way fades out as the new one fades in, over this long (seconds) */
const SWITCH_S = 0.35;
/** a way that's switched off is unplugged after this, so it costs nothing */
const UNPLUG_AFTER_MS = 700;
/** a lowpass or highpass filter's Q is in decibels in Web Audio: this is the flat (Butterworth) one */
const FLAT_Q_DB = -3.0103;

/** a small room: a few early reflections either side, then a short tail */
export function smallRoom(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 0.45);
  const buffer = ctx.createBuffer(2, length, rate);
  const taps: [number, number, number][] = [
    // ms, channel, level
    [7, 0, 0.5],
    [11, 1, 0.45],
    [17, 1, 0.32],
    [23, 0, 0.3],
    [31, 0, 0.2],
    [41, 1, 0.18],
  ];
  for (const [ms, channel, level] of taps) buffer.getChannelData(channel)[Math.floor((ms / 1000) * rate)] += level;
  const start = Math.floor(rate * 0.02);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smoothed = 0;
    for (let i = start; i < length; i++) {
      const t = (i - start) / (length - start);
      smoothed += (Math.random() * 2 - 1 - smoothed) * (0.7 - 0.5 * t);
      data[i] += smoothed * 0.35 * (1 - t) ** 3;
    }
  }
  return buffer;
}

/** 8D's hall: brighter and shorter than the reverb's, so the song stays clear in it */
export function brightHall(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 1.8);
  const predelay = Math.floor(rate * 0.022);
  const buffer = ctx.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smoothed = 0;
    for (let i = predelay; i < length; i++) {
      const t = (i - predelay) / (length - predelay);
      // darkens only a little as it dies away
      smoothed += (Math.random() * 2 - 1 - smoothed) * (0.95 - 0.35 * t);
      data[i] = smoothed * 0.6 * (1 - t) ** 2.6;
    }
  }
  return buffer;
}

interface Bus {
  input: GainNode;
  /** fades this way in and out */
  output: GainNode;
  plugged: boolean;
  unplugTimer?: ReturnType<typeof setTimeout>;
  /** 8D's turning: the oscillators' frequency */
  turn?: AudioParam[];
}

export class SpaceStage {
  /** the mix comes in here, in stereo (a mono song as two equal channels) */
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly plain: GainNode;
  private readonly buses: Partial<Record<Exclude<SpaceMode, "off">, Bus>> = {};
  private mode: SpaceMode = "off";
  private speed: OrbitSpeed = DEFAULT_SPACE.speed;

  constructor(private readonly ctx: BaseAudioContext) {
    this.input = this.stereo(ctx.createGain());
    this.output = ctx.createGain();
    this.plain = ctx.createGain();
    this.input.connect(this.plain).connect(this.output);
  }

  get current(): SpaceMode {
    return this.mode;
  }

  set(mode: SpaceMode, speed: OrbitSpeed): void {
    const now = this.ctx.currentTime;
    if (speed !== this.speed) {
      this.speed = speed;
      // a new speed glides in over a second or so; the sound never jumps
      for (const param of this.buses["8d"]?.turn ?? []) param.setTargetAtTime(1 / ORBIT_SECONDS[speed], now, 0.4);
    }
    if (mode === this.mode) return;
    const from = this.gainFor(this.mode);
    const to = mode === "off" ? this.plain : this.plug(mode);
    this.mode = mode;
    // nothing here is late against the plain song, so the two simply cross
    ramp(from.gain, now, now + SWITCH_S, 0);
    ramp(to.gain, now, now + SWITCH_S, 1);
    for (const [key, bus] of Object.entries(this.buses) as [Exclude<SpaceMode, "off">, Bus][]) {
      if (key !== mode) this.unplugLater(bus);
    }
  }

  private gainFor(mode: SpaceMode): GainNode {
    return mode === "off" ? this.plain : this.buses[mode]!.output;
  }

  private plug(mode: Exclude<SpaceMode, "off">): GainNode {
    const bus = (this.buses[mode] ??= mode === "8d" ? this.buildOrbit() : mode === "both" ? this.buildBoth() : this.buildSpatial());
    clearTimeout(bus.unplugTimer);
    if (!bus.plugged) {
      this.input.connect(bus.input);
      bus.output.connect(this.output);
      bus.plugged = true;
    }
    return bus.output;
  }

  private unplugLater(bus: Bus): void {
    clearTimeout(bus.unplugTimer);
    if (!bus.plugged) return;
    bus.unplugTimer = setTimeout(() => {
      this.input.disconnect(bus.input);
      bus.output.disconnect(this.output);
      bus.plugged = false;
    }, UNPLUG_AFTER_MS);
  }

  // ---- parts ----

  private stereo<T extends AudioNode>(node: T): T {
    node.channelCount = 2;
    node.channelCountMode = "explicit";
    node.channelInterpretation = "speakers";
    return node;
  }

  private gain(value: number): GainNode {
    const node = this.ctx.createGain();
    node.gain.value = value;
    return node;
  }

  private filter(type: BiquadFilterType, frequency: number, gain = 0): BiquadFilterNode {
    const node = this.ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    if (type === "lowpass" || type === "highpass") node.Q.value = FLAT_Q_DB;
    node.gain.value = gain;
    return node;
  }

  /** a gentle 6 dB-per-octave lowpass (Web Audio's own lowpass is twice as steep) */
  private firstOrderLowpass(hz: number): IIRFilterNode {
    const k = Math.tan((Math.PI * hz) / this.ctx.sampleRate);
    const b = k / (k + 1);
    return new IIRFilterNode(this.ctx, { feedforward: [b, b], feedback: [1, (k - 1) / (k + 1)] });
  }

  private delay(seconds: number): DelayNode {
    const node = this.ctx.createDelay(0.05);
    node.delayTime.value = seconds;
    return node;
  }

  /** a wave shaper that turns a -1 to 1 signal into law(x) */
  private shaper(law: (x: number) => number): WaveShaperNode {
    const points = 1025;
    const curve = new Float32Array(points);
    for (let i = 0; i < points; i++) curve[i] = law((i / (points - 1)) * 2 - 1);
    return new WaveShaperNode(this.ctx, { curve });
  }

  /**
   * The input split at `hz`: the bass (two Butterworth lowpasses), past everything; and the rest, which
   * is the song minus that bass, so the two add back up to exactly the song, sample for sample. (A
   * highpass for the rest would add up flat but turn the phase, and on a loud record mastered right up to
   * full scale that alone raises the peaks by a decibel or two, which the limiter then takes off the
   * whole song.) The rest comes as left and right, and as the middle (left + right) / 2 and the sides
   * (left - right) / 2
   */
  private split(hz: number) {
    const input = this.stereo(this.ctx.createGain());
    const lows = this.stereo(this.filter("lowpass", hz));
    const lows2 = this.stereo(this.filter("lowpass", hz));
    const bass = input.connect(lows).connect(lows2);
    const rest = this.stereo(this.gain(1));
    input.connect(rest);
    bass.connect(this.stereo(this.gain(-1))).connect(rest);
    const channels = this.ctx.createChannelSplitter(2);
    rest.connect(channels);
    const left = this.gain(1);
    const right = this.gain(1);
    channels.connect(left, 0);
    channels.connect(right, 1);
    const mid = this.gain(1);
    const side = this.gain(1);
    left.connect(this.gain(0.5)).connect(mid);
    right.connect(this.gain(0.5)).connect(mid);
    left.connect(this.gain(0.5)).connect(side);
    right.connect(this.gain(-0.5)).connect(side);
    return { input, bass, left, right, mid, side };
  }

  /** Spatial Audio's speakers: each ear hears its own speaker and, round the head, the other one a moment later and darker; the side walls; a small room */
  private speakers(left: AudioNode, right: AudioNode, side: AudioNode, room: number): GainNode {
    const t = TUNING.spatial;
    const ears = this.ctx.createChannelMerger(2);
    for (const [own, other, ear] of [
      [left, right, 0],
      [right, left, 1],
    ] as const) {
      // the ear's own speaker, a touch lighter in the low-mids where the other one adds to it
      const trim = this.filter("peaking", t.directLowHz, t.directLowDb);
      trim.Q.value = t.directLowQ;
      own.connect(trim).connect(ears, 0, ear);
      // and the other one, round the head: later, quieter and darker (a gentle first-order slope, as a head shades it);
      // none of the bass, which goes past everything already
      other
        .connect(this.filter("highpass", t.crossLowHz))
        .connect(this.firstOrderLowpass(t.crossHz))
        .connect(this.gain(t.cross))
        .connect(this.delay(t.crossDelay))
        .connect(ears, 0, ear);
    }
    // the side walls
    const wall = this.gain(t.wall);
    side.connect(this.delay(t.wallDelay)).connect(this.filter("lowpass", t.wallHz)).connect(wall);
    wall.connect(ears, 0, 0);
    wall.connect(this.gain(-1)).connect(ears, 0, 1);
    const out = this.stereo(this.gain(1));
    ears.connect(out);
    const convolver = this.ctx.createConvolver();
    convolver.buffer = smallRoom(this.ctx);
    ears.connect(convolver).connect(this.gain(room)).connect(out);
    return out;
  }

  /** 8D's turning: the middle goes round the head while the sides stay put; both ears, as one stereo node */
  private orbit(mid: AudioNode, side: AudioNode): { ears: ChannelMergerNode; turn: AudioParam[] } {
    const t = TUNING["8d"];
    const ears = this.ctx.createChannelMerger(2);
    const frequency = 1 / ORBIT_SECONDS[this.speed];
    // how far right (sine) and how far ahead (cosine): it starts straight ahead and turns to the right
    const right = new OscillatorNode(this.ctx, { type: "sine", frequency });
    const ahead = new OscillatorNode(this.ctx, {
      frequency,
      periodicWave: new PeriodicWave(this.ctx, { real: [0, 1], imag: [0, 0], disableNormalization: true }),
    });
    // behind you: softer and darker
    const rearTone = this.filter("highshelf", t.rearHz);
    const rearLevel = this.gain(0);
    ahead.connect(this.shaper((a) => rearLaw(a).shelfDb)).connect(rearTone.gain);
    ahead.connect(this.shaper((a) => dbToGain(rearLaw(a).levelDb))).connect(rearLevel.gain);
    mid.connect(rearTone).connect(rearLevel);
    for (const ear of [-1, 1] as const) {
      // each ear: its delay, its darkness and its level, all following the sine
      const wait = this.delay(0);
      const tone = this.filter("highshelf", t.shadowHz);
      const level = this.gain(0);
      right.connect(this.shaper((r) => earLaw(r, ear).delay)).connect(wait.delayTime);
      right.connect(this.shaper((r) => earLaw(r, ear).shelfDb)).connect(tone.gain);
      right.connect(this.shaper((r) => dbToGain(earLaw(r, ear).levelDb))).connect(level.gain);
      rearLevel.connect(wait).connect(tone).connect(level).connect(ears, 0, ear < 0 ? 0 : 1);
    }
    // the sides stay where they are
    side.connect(this.gain(t.sideGain)).connect(ears, 0, 0);
    side.connect(this.gain(-t.sideGain)).connect(ears, 0, 1);
    const start = this.ctx.currentTime + 0.01;
    right.start(start);
    ahead.start(start);
    return { ears, turn: [right.frequency, ahead.frequency] };
  }

  private buildSpatial(): Bus {
    const t = TUNING.spatial;
    const { input, bass, left, right, side } = this.split(t.bassHz);
    return this.finish(input, this.speakers(left, right, side, t.room), bass, t.makeup);
  }

  private buildOrbit(): Bus {
    const t = TUNING["8d"];
    const { input, bass, mid, side } = this.split(t.bassHz);
    const { ears, turn } = this.orbit(mid, side);
    const out = this.stereo(this.gain(1));
    ears.connect(out);
    const hall = this.ctx.createConvolver();
    hall.buffer = brightHall(this.ctx);
    ears.connect(hall).connect(this.gain(t.room)).connect(out);
    const bus = this.finish(input, out, bass, t.makeup);
    bus.turn = turn;
    return bus;
  }

  /** both: 8D's turning, heard through Spatial Audio's speakers and room */
  private buildBoth(): Bus {
    const t = TUNING.both;
    const { input, bass, mid, side } = this.split(TUNING["8d"].bassHz);
    const { ears, turn } = this.orbit(mid, side);
    const channels = this.ctx.createChannelSplitter(2);
    ears.connect(channels);
    const left = this.gain(1);
    const right = this.gain(1);
    channels.connect(left, 0);
    channels.connect(right, 1);
    const bus = this.finish(input, this.speakers(left, right, side, t.room), bass, t.makeup);
    bus.turn = turn;
    return bus;
  }

  /** the bass skips the makeup: it went past everything at the level it came in */
  private finish(input: GainNode, sound: AudioNode, bass: AudioNode, makeup: number): Bus {
    const output = this.gain(0);
    sound.connect(this.gain(makeup)).connect(output);
    bass.connect(output);
    return { input, output, plugged: false };
  }
}

/** from wherever a gain is now to `value` by `end` */
function ramp(param: AudioParam, now: number, end: number, value: number): void {
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(value, end);
}
