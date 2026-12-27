import { YOUTUBE_LUFS } from "./loudness";

// How loud a radio station broadcasts, heard from its own sound before anything in the player changes it. Stations differ by
// 15 dB and nothing says so beforehand, so the level is settled in the first half minute: a first guess after a few
// seconds, then better ones.

const LOOK_MS = 100;
/** the first guess, how often it's looked at again, and when it's settled, in looks */
const FIRST = 35;
const AGAIN = 30;
const SETTLED = 320;
/** quieter than this is a pause between songs, not the programme */
const PAUSE_DB = -45;
/** a guess this near the last one changes nothing worth hearing */
const SAME_DB = 0.8;

/** the loudness of these readings (mean squares of the two channels mixed to one), with pauses and quiet passages left out */
export function programmeDb(readings: number[]): number | null {
  const loud = readings.filter((p) => p > 0 && 10 * Math.log10(p) > PAUSE_DB);
  if (loud.length < 10) return null;
  const mean = loud.reduce((sum, p) => sum + p, 0) / loud.length;
  const body = loud.filter((p) => p > mean / 10);
  // two speakers with much the same in each: twice the power of one
  return -0.691 + 10 * Math.log10((2 * body.reduce((sum, p) => sum + p, 0)) / body.length);
}

export class LiveMeter {
  private readonly shelf: BiquadFilterNode;
  private readonly cut: BiquadFilterNode;
  private readonly analyser: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private timer: ReturnType<typeof setInterval> | undefined;
  private from: AudioNode | null = null;
  private id = "";

  constructor(ctx: AudioContext) {
    // what the ear makes of it: treble counts for more, the lowest bass hardly at all
    this.shelf = ctx.createBiquadFilter();
    this.shelf.type = "highshelf";
    this.shelf.frequency.value = 1500;
    this.shelf.gain.value = 4;
    this.cut = ctx.createBiquadFilter();
    this.cut.type = "highpass";
    this.cut.frequency.value = 38;
    this.cut.Q.value = -6;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.samples = new Float32Array(this.analyser.fftSize);
    this.shelf.connect(this.cut).connect(this.analyser);
  }

  /** listens to this station until its level is settled; `found` is told each better guess, in dB against YouTube's level */
  listen(id: string, source: AudioNode, found: (db: number) => void): void {
    if (this.id === id && this.timer) return;
    this.stop();
    this.id = id;
    this.from = source;
    source.connect(this.shelf);
    const readings: number[] = [];
    let last: number | null = null;
    this.timer = setInterval(() => {
      this.analyser.getFloatTimeDomainData(this.samples);
      let sum = 0;
      for (const s of this.samples) sum += s * s;
      readings.push(sum / this.samples.length);
      const n = readings.length;
      if (n >= FIRST && (n - FIRST) % AGAIN === 0) {
        const lufs = programmeDb(readings);
        const db = lufs === null ? null : lufs - YOUTUBE_LUFS;
        if (db !== null && (last === null || Math.abs(db - last) >= SAME_DB)) {
          last = db;
          found(db);
        }
      }
      if (n >= SETTLED) this.stop();
    }, LOOK_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.from?.disconnect(this.shelf);
    this.from = null;
    this.id = "";
  }
}
