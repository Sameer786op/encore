// The motion of the liquid in plain numbers, so it can be tested: the springs it moves on, the opening where a blob of
// lava becomes the logo, floods the window and runs away, and a song's cover flying into the player inside a drop.

export const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
export const blend = (a: number, b: number, t: number) => a + (b - a) * t;
/** how far `t` is from `a` to `b`, 0 to 1 */
export const along = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const eased = (t: number) => t * t * (3 - 2 * t);
/** overshoots and settles, like something springy let go */
export const elastic = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - 2 ** (-9 * t) * Math.cos(t * 13));

/** a number on a spring */
export class Spring {
  target: number;
  speed = 0;
  constructor(
    public value: number,
    public stiffness = 260,
    public damping = 24,
  ) {
    this.target = value;
  }
  step(dt: number): void {
    this.speed += (this.stiffness * (this.target - this.value) - this.damping * this.speed) * dt;
    this.value += this.speed * dt;
  }
  set(value: number): void {
    this.value = this.target = value;
    this.speed = 0;
  }
  settled(near = 0.05): boolean {
    return Math.abs(this.target - this.value) < near && Math.abs(this.speed) < near * 20;
  }
}

/** steps springs in slices short enough to stay steady, whatever the frame took */
export function stepAll(springs: Spring[], dt: number): void {
  const slices = Math.max(1, Math.ceil(dt / 0.008));
  for (let i = 0; i < slices; i++) for (const s of springs) s.step(dt / slices);
}

/** a rounded box: its centre, half its size, its corners, and how it's stretched along its way */
export interface Blob {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  stretch?: [number, number];
}

// ---- the opening ----

export interface Opening {
  /** the blob's radius, before it's the logo */
  disc: number;
  /** 0 the blob, 1 the logo's rings */
  rings: number;
  /** how much is missing from the edges of the rings and of the play shape; big numbers hide them, and below 0 they swell */
  ringsOff: number;
  playOff: number;
  /** the logo has filled the window: from here on it's a flood */
  gone: boolean;
  /** how far the flood has run away, 0 to 1 */
  drained: number;
}

/** when the logo's play shape throws off a few beads of water as it snaps into place */
export const SPLASH = 0.86;
/** when the window is full of lava, and what's behind it can change */
export const POUR = 2.3;
export const OPENING_END = 3.5;

/** what the logo looks like `t` seconds in: a blob pops up and snaps into the logo, a glowing play shape swells out of
 *  its middle, then it floods the window and runs away downwards. `reach` is how far the window's farthest corner is */
export function openingAt(t: number, reach: number): Opening {
  const swelling = along(t, 1.85, POUR);
  return {
    disc: 112 * elastic(along(t, 0.05, 0.95)),
    rings: t > 1.85 ? 1 - eased(along(t, 1.85, 2.02)) : eased(along(t, 0.45, 1)),
    ringsOff: t < 0.05 ? 200 : -(reach + 60) * swelling ** 2.2,
    playOff: t < 0.66 ? 99 : t > POUR ? 40 * eased(along(t, POUR, POUR + 0.12)) : 40 * (1 - elastic(along(t, 0.66, 1.44))),
    gone: t >= POUR,
    drained: along(t, POUR, OPENING_END - 0.1),
  };
}

/** the flood on a window this tall: where its top edge is, and how long the strands are that it leaves hanging */
export function floodAt(drained: number, height: number): { edge: number; strands: number } {
  return { edge: blend(-190, height + 300, drained * drained * (1.6 - 0.6 * drained)), strands: Math.min(520, height * 0.62) * (1 - 0.6 * drained) };
}

// ---- drops ----

export interface Point {
  x: number;
  y: number;
}

export const FLIGHT = 0.6;

/** a song's cover on its way into the player inside a drop: where it is after `t` seconds, how big, and how it's
 *  stretched along its way. It rises a little first, then falls in. */
export function flightAt(from: Point, to: Point, size: number, t: number): { x: number; y: number; half: number; round: number; stretch: [number, number] } {
  const q = clamp(t / FLIGHT);
  const e = eased(q);
  const arc = Math.sin(q * Math.PI);
  const lift = Math.min(90, Math.max(30, Math.hypot(to.x - from.x, to.y - from.y) * 0.12));
  const run = Math.min(1, 620 / Math.max(1, Math.abs(to.x - from.x)));
  return {
    x: blend(from.x, to.x, e),
    y: blend(from.y, to.y, q * q) - lift * arc * (1 - q),
    half: blend(26, size / 2, e) * Math.min(1, q * 6),
    // 1 a round drop, 0 the cover's own corners
    round: 1 - eased(along(q, 0.8, 1)),
    stretch: q < 0.94 ? [((to.x - from.x) / 620) * run * arc * 0.7, Math.max(0.05, q) * 0.6 * arc] : [0, 0],
  };
}

/** a bead thrown up by a splash, which falls and is drawn back to where it came from */
export interface Bead {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  home: Point;
  age: number;
}

export function splash(at: Point, count: number, speed: number, home: Point): Bead[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI * (0.12 + (0.76 * (i + 0.5)) / count);
    const v = speed * (0.7 + 0.05 * ((i * 37) % 10));
    return { x: at.x, y: at.y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, radius: 4 + ((i * 53) % 7), home, age: 0 };
  });
}

/** moves a bead on; false once it's gone */
export function stepBead(b: Bead, dt: number): boolean {
  b.age += dt;
  b.vy += 900 * dt;
  if (b.age > 0.28) {
    const q = Math.min(1, (b.age - 0.28) * 2.6);
    b.vx += ((b.home.x - b.x) * 60 - b.vx * 9) * dt * q;
    b.vy += ((b.home.y - b.y) * 60 - b.vy * 9 - 900) * dt * q;
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  if (b.age > 0.6) b.radius -= dt * 20;
  return b.radius > 0.6;
}

/** runs `frame` with the seconds since the last one until it returns false; the returned function stops it */
export function runFrames(frame: (dt: number) => boolean): () => void {
  let last = 0;
  let id = requestAnimationFrame(function tick(now) {
    const dt = last ? clamp((now - last) / 1000, 0.001, 0.05) : 1 / 60;
    last = now;
    if (frame(dt)) id = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(id);
}
