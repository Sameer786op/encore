// Finds the beat in the bass, so the lake can send out a ring on every kick. It learns how loud this song's bass gets
// and how quiet it falls, so a soft song moves the lake as much as a loud one.

export class BeatFinder {
  private low = 0.35;
  private high = 0.7;
  private slow = 0;
  private quietFor = 1;

  /** `level` is the bass right now, 0 to 1. Returns how far it's up within this song, and how hard a kick just landed (0 for none) */
  feed(level: number, dt: number): { swell: number; kick: number } {
    // the range follows quickly outwards and slowly back in
    this.high += (level - this.high) * (level > this.high ? Math.min(1, dt * 14) : Math.min(1, dt * 0.12));
    this.low += (level - this.low) * (level < this.low ? Math.min(1, dt * 14) : Math.min(1, dt * 0.12));
    const span = Math.max(0.09, this.high - this.low);
    const swell = level < 0.02 ? 0 : Math.max(0, Math.min(1, (level - this.low) / span));
    const rise = swell - this.slow;
    this.slow += (swell - this.slow) * Math.min(1, dt * 9);
    this.quietFor += dt;
    if (rise > 0.26 && this.quietFor > 0.2) {
      this.quietFor = 0;
      return { swell, kick: Math.min(1, 0.35 + rise) };
    }
    return { swell, kick: 0 };
  }
}
