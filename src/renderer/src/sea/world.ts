import { clamp, Spring } from "@/visuals/metal/liquid";
import type { Colour } from "@/visuals/metal/painter";
import { artKey, Pictures, type Art } from "./pictures";
import { COVER_FRAGMENT, COVER_VERTEX, FLOOR_FRAGMENT, FLOOR_VERTEX, TITLE_FRAGMENT, TITLE_VERTEX } from "./shaders";

// The sea: covers standing on liquid metal. A shelf's covers stand in a row that turns to face you in the middle;
// another shelf rises out of the metal as the last one sinks. When a page or the lyrics are open, only the playing
// song's cover stays up, in the place the page keeps for it.
//
// Everything here is numbers on springs and one drawing a frame; what's on the shelves, and what a click does, is
// SeaHome's and SeaStage's.

export interface Thing {
  /** the same thing on two shelves keeps its cover and walks from one to the other */
  key: string;
  title: string;
  art: Art;
  round?: boolean;
}

/** a place on the window, in CSS pixels */
export interface Spot {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Mat = number[];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function perspective(fov: number, aspect: number, shiftX: number, shiftY: number): Mat {
  const t = 1 / Math.tan(fov / 2);
  const near = 0.1;
  const far = 60;
  // the shifts slide the picture over the window without turning the camera
  return [t / aspect, 0, 0, 0, 0, t, 0, 0, -shiftX, -shiftY, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
}

function multiply(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}

function lookAt(eye: number[], to: number[]): Mat {
  let z = eye.map((v, i) => v - to[i]);
  let length = Math.hypot(...z);
  z = z.map((v) => v / length);
  let x = [z[2], 0, -z[0]];
  length = Math.hypot(...x);
  x = x.map((v) => v / length);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const along = (a: number[]) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, along(x), along(y), along(z), 1];
}

export function invert(m: Mat): Mat {
  // Gauss with the identity beside it: slow for a shader, plenty for once a frame
  const a = [0, 1, 2, 3].map((r) => [m[r], m[4 + r], m[8 + r], m[12 + r], ...[0, 1, 2, 3].map((c) => (c === r ? 1 : 0))]);
  for (let c = 0; c < 4; c++) {
    let pivot = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    const by = a[c][c];
    for (let k = 0; k < 8; k++) a[c][k] /= by;
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = a[r][c];
      for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k];
    }
  }
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = a[r][4 + c];
  return out;
}

const PARTS = ["x", "y", "z", "yaw", "roll", "size", "light", "alpha", "rim", "pic", "blur", "big"] as const;
type Part = (typeof PARTS)[number];

class Piece {
  springs: Record<Part, Spring>;
  /** its place on the shelf, -1 once it's leaving */
  index = -1;
  wait = 0;
  layer = -1;

  constructor(public thing: Thing) {
    this.springs = Object.fromEntries(PARTS.map((p) => [p, new Spring(0)])) as Record<Part, Spring>;
  }
  aim(to: Partial<Record<Part, number>>): void {
    for (const [part, value] of Object.entries(to)) this.springs[part as Part].target = value;
  }
  at(part: Part): number {
    return this.springs[part].value;
  }
}

interface Program {
  program: WebGLProgram;
  at: Record<string, WebGLUniformLocation | null>;
}

interface Title {
  texture: WebGLTexture;
  y: Spring;
  x: Spring;
  alpha: Spring;
}

interface Drop {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
}

const FOV = 0.61;
/** where the shelves' names end, from the top of the window */
const TITLES = 122;
/** covers farther along the shelf than this aren't there */
const REACH = 12;
const RINGS = 10;
const DROPS = 16;
const FLOATS = 15;
const TITLE_W = 2048;
const TITLE_H = 512;
/** how deep the cover that stays up stands */
const SOLO_Z = 0.55;

/** a title's first few words, as they fit in giant letters */
export function giantName(title: string): string {
  const plain = title.replace(/\s*[([].*$/, "").replace(/\s+[-–—|]\s+.*$/, "").split(/[,|]/)[0].trim() || title.trim();
  if (plain.length <= 20) return plain.toUpperCase();
  let short = "";
  for (const word of plain.split(/\s+/)) {
    if (`${short} ${word}`.trim().length > 20) break;
    short = `${short} ${word}`.trim();
  }
  return (short || plain.slice(0, 20)).toUpperCase();
}

/** where the cover `d` places from the middle stands, and how it's turned */
export function shelfPlace(d: number): { x: number; z: number; yaw: number; size: number; light: number; turned: number } {
  const k = Math.abs(d);
  const side = Math.sign(d);
  const turned = smooth(0, 1, k);
  return {
    x: side * (turned * 1.6 + Math.max(0, k - 1) * 0.52),
    z: mix(1.05, -0.42 - Math.min(k, 14) * 0.13, turned),
    yaw: side * turned * 1.02,
    size: mix(1.92, 1.5, turned),
    light: mix(1.02, Math.max(0.1, 0.74 - (k - 1) * 0.085), turned),
    turned,
  };
}

export class World {
  private gl: WebGL2RenderingContext;
  private covers: Program;
  private floor: Program;
  private words: Program;
  private pictures: Pictures;
  private quads: WebGLVertexArrayObject;
  private pieceQuads: WebGLVertexArrayObject;
  private screen: WebGLVertexArrayObject;
  private instances: WebGLBuffer;
  private data = new Float32Array((REACH * 4 + DROPS + 8) * FLOATS);
  private mirror: WebGLTexture;
  private mirrorBuffer: WebGLFramebuffer;
  private mirrorSize = [2, 2];
  private titles: [Title, Title];
  private title = 0;
  private titleOf = "";
  private said = "";

  private things: Thing[] = [];
  private index = new Map<string, number>();
  private pieces = new Map<string, Piece>();
  private shown: Piece[] = [];
  private playing: Thing | null = null;
  private playingKey = "";
  private solo: Spot | "nobody" | null = null;
  /** seconds since the scene last changed, for looser springs on the way */
  private since = 9;
  private risen = false;
  private pos = new Spring(0, 120, 21);
  focus = 0;
  hover = -1;

  private time = 0;
  /** 1 while the waves run, and slows to 0 to rest */
  private flow = new Spring(1, 6, 5);
  private swell = 0;
  private rings: [number, number, number, number][] = Array.from({ length: RINGS }, () => [0, 0, 99, 0]);
  private nextRing = 0;
  private drops: Drop[] = Array.from({ length: DROPS }, () => ({ x: 0, y: -1, z: 0, vx: 0, vy: 0, vz: 0, r: 0 }));
  private eyeSway = [new Spring(0, 40, 13), new Spring(0, 40, 13)];
  private camera = { y: new Spring(1.42, 60, 15), z: new Spring(6.35, 60, 15), ty: new Spring(0.8, 60, 15) };
  private shift = [new Spring(0, 60, 15), new Spring(0, 60, 15)];
  /** a little back from the shelf in a low window, so the cover in front stays clear of what's written above it */
  private zoom = new Spring(1, 60, 15);
  private glow = [new Spring(0, 60, 15), new Spring(0.28, 60, 15), new Spring(1, 40, 12)];
  private colours: [Colour, Colour] = [[0.1, 0.11, 0.14], [0.1, 0.11, 0.14]];
  private wanted: [Colour, Colour] = [[0.1, 0.11, 0.14], [0.1, 0.11, 0.14]];

  private width = 1280;
  private height = 800;
  /** the player's height with its gaps, which the scene stands clear of, and what covers its right side */
  private dock = 100;
  private right = 0;
  look = { tint: [1, 1, 1] as Colour, light: false, clear: false, titles: true };
  private view: Mat = [];
  private inverse: Mat = [];
  private eye = [0, 0, 0];

  constructor(
    private canvas: HTMLCanvasElement,
    wake: () => void,
  ) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, depth: false, stencil: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
    if (!gl) throw new Error("no WebGL 2");
    this.gl = gl;
    this.covers = this.program(COVER_VERTEX, COVER_FRAGMENT);
    this.floor = this.program(FLOOR_VERTEX, FLOOR_FRAGMENT);
    this.words = this.program(TITLE_VERTEX, TITLE_FRAGMENT);
    this.pictures = new Pictures(gl, wake);

    const buffer = (points: number[]) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
      return b;
    };
    const square = buffer([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]);
    const triangle = buffer([-1, -1, 3, -1, -1, 3]);
    const corners = (b: WebGLBuffer) => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      return array;
    };
    this.quads = corners(square);
    this.screen = corners(triangle);
    this.pieceQuads = corners(square);
    this.instances = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    let offset = 0;
    for (const [slot, floats] of [[1, 4], [2, 4], [3, 4], [4, 3]]) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, floats, gl.FLOAT, false, FLOATS * 4, offset * 4);
      gl.vertexAttribDivisor(slot, 1);
      offset += floats;
    }
    this.mirror = gl.createTexture();
    this.mirrorBuffer = gl.createFramebuffer();
    const title = (): Title => ({ texture: gl.createTexture(), y: new Spring(-1.7, 70, 15), x: new Spring(0, 60, 15), alpha: new Spring(0, 60, 15) });
    this.titles = [title(), title()];
  }

  private program(vertex: string, fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "a shader didn't compile");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "a program didn't link");
    const at: Program["at"] = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(program, i)!.name.replace("[0]", "");
      at[name] = gl.getUniformLocation(program, name);
    }
    return { program, at };
  }

  // ---- what's on the sea ----

  /** puts a shelf up. The covers it shares with the last one walk to their new places; the rest rise and sink */
  show(things: Thing[], focus: number, fresh: boolean): void {
    this.things = things;
    this.index = new Map(things.map((t, i) => [t.key, i]));
    this.focus = clamp(focus, 0, Math.max(0, things.length - 1));
    if (fresh) {
      this.pos.set(this.focus);
      this.since = 0;
      for (const p of this.pieces.values()) p.wait = Math.min(0.2, Math.abs(p.index - this.focus) * 0.015);
      if (this.risen && this.solo === null) for (let i = -3; i <= 3; i++) setTimeout(() => this.ripple(i * 0.95, 0.2, 0.45), 40 + Math.abs(i) * 60);
    } else this.pos.target = this.focus;
    this.retitle(fresh ? 0 : 1);
  }

  focusOn(index: number): void {
    const to = clamp(index, 0, Math.max(0, this.things.length - 1));
    if (to === this.focus) return void (this.pos.target = to);
    const way = Math.sign(to - this.focus);
    this.focus = to;
    this.pos.target = to;
    this.retitle(way);
  }

  /** drags the shelf along by hand; let go with `focusOn` */
  drag(to: number): void {
    this.pos.target = clamp(to, -0.4, this.things.length - 0.6);
  }
  get along(): number {
    return this.pos.value;
  }

  /** the song that's playing, held in metal wherever it stands */
  play(thing: Thing | null, key: string): void {
    const changed = key !== this.playingKey;
    this.playing = thing;
    this.playingKey = key;
    if (changed && thing && this.risen) {
      setTimeout(() => {
        const x = this.solo && this.solo !== "nobody" ? this.soloPlace(this.solo).x : 0;
        this.ripple(x, 1, 1);
        this.splash(x, 0.9, 7, 1.25);
      }, 240);
    }
  }

  /** clears the shelf away: the playing cover stands at `spot`, or nobody does; null brings the shelf back */
  alone(spot: Spot | "nobody" | null): void {
    const was = this.solo;
    this.solo = spot;
    if ((was === null) === (spot === null)) return;
    this.since = 0;
    for (const p of this.pieces.values()) p.wait = p.thing.key === this.playingKey ? 0 : Math.min(0.25, Math.abs(p.index - this.focus) * 0.018);
    if (spot === null) this.pos.set(this.focus);
    if (this.risen) for (let i = -3; i <= 3; i++) setTimeout(() => this.ripple(i * 0.95, 0.2, 0.5), 40 + Math.abs(i) * 60);
    this.retitle(0);
  }

  /** lets the covers up out of the metal, once the window has opened */
  rise(): void {
    if (this.risen) return;
    this.risen = true;
    this.since = 0;
    this.retitle(0);
  }

  /** puts words up in the giant letters, whatever stands on the sea; "" gives the letters back to the cover in front */
  say(words: string): void {
    if (words === this.said) return;
    this.said = words;
    if (words && this.risen) {
      this.ripple(0, 0.1, 1);
      this.splash(0, 0.4, 11, 1.35);
    }
    this.retitle(0);
  }

  light(a: Colour, b: Colour): void {
    this.wanted = [a, b];
  }

  ripple(x: number, z: number, strength: number): void {
    this.rings[this.nextRing] = [x, z, 0, strength];
    this.nextRing = (this.nextRing + 1) % RINGS;
  }

  /** throws drops of metal up out of the sea */
  splash(x: number, z: number, count: number, power: number): void {
    for (const d of this.drops) {
      if (count <= 0) return;
      if (d.r > 0) continue;
      count--;
      const turn = Math.random() * Math.PI * 2;
      const up = power * (0.6 + Math.random() * 0.6);
      Object.assign(d, { x: x + Math.cos(turn) * 0.5, z: z + Math.sin(turn) * 0.35, y: 0.01, vx: Math.cos(turn) * 0.55, vz: Math.sin(turn) * 0.4, vy: 1.7 * up, r: 0.03 + Math.random() * 0.055 });
    }
  }

  /** the music: how far the bass is up, and a kick that just landed */
  beat(swell: number, kick: number): void {
    this.swell = swell;
    if (kick <= 0 || !this.risen) return;
    const x = this.solo && this.solo !== "nobody" ? this.soloPlace(this.solo).x : 0;
    this.ripple(x, 0.75, 0.16 + kick * 0.34);
    if (kick > 0.72) this.splash(x, 0.9, 2, 0.6 + kick * 0.4);
  }

  /** sets the waves running, or lets them come to rest */
  run(on: boolean): void {
    this.flow.target = on ? 1 : 0;
  }

  sway(x: number, y: number): void {
    this.eyeSway[0].target = x;
    this.eyeSway[1].target = y;
  }

  // ---- the camera ----

  resize(width: number, height: number, scale: number, dock: number, right: number): void {
    this.dock = dock;
    this.right = right;
    this.width = width;
    this.height = height;
    const w = Math.max(2, Math.round(width * scale));
    const h = Math.max(2, Math.round(height * scale));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    const { gl } = this;
    this.mirrorSize = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
    gl.bindTexture(gl.TEXTURE_2D, this.mirror);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.mirrorSize[0], this.mirrorSize[1], 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mirrorBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mirror, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** how far the picture slides so the scene stands clear of the player and the queue; -1 to 1 is the whole window */
  private restShift(): [number, number] {
    return [-this.right / this.width, (this.dock / this.height - 0.125) * 1.1];
  }

  private restZoom(): number {
    // the cover in front reaches from about 0.74 of the way down up to a bit under the shelves' names
    return Math.max(0.6, Math.min(1, (this.height * 0.735 - (this.dock - this.height * 0.125) * 0.55 - TITLES) / (this.height * 0.595)));
  }

  /** where the cover that stays up goes, so it fills `spot` and stands just over the sea */
  private soloPlace(spot: Spot): { x: number; y: number; size: number; shiftY: number } {
    const eyeY = 1.28;
    const eyeZ = 6;
    const lookY = 0.86;
    const t = 1 / Math.tan(FOV / 2);
    const tilt = Math.atan2(eyeY - lookY, eyeZ);
    const across = (this.width / this.height) / t;
    // the surface under it, on a screen that hasn't slid
    const deep = eyeZ - SOLO_Z;
    const depth = deep * Math.cos(tilt) + eyeY * Math.sin(tilt);
    const surface = ((-eyeY * Math.cos(tilt) + deep * Math.sin(tilt)) / depth) * t;
    const under = 1 - ((spot.y + spot.height + spot.height * 0.045) / this.height) * 2;
    const size = (spot.width / this.width) * 2 * depth * across * 0.985;
    return { x: ((spot.x + spot.width / 2) / this.width * 2 - 1) * depth * across, y: size / 2 + size * 0.05, size, shiftY: under - surface };
  }

  // ---- moving ----

  private aimPiece(p: Piece): void {
    const playing = p.thing.key === this.playingKey;
    const t = this.time;
    if (!this.risen) return p.aim({ y: -1.7, alpha: 0 });
    if (this.solo !== null) {
      if (playing && this.solo !== "nobody") {
        const to = this.soloPlace(this.solo);
        const size = to.size * (1 + this.swell * 0.01);
        return p.aim({ x: to.x, y: to.y + Math.sin(t * 0.8) * 0.012, z: SOLO_Z, yaw: this.eyeSway[0].value * 0.08, roll: 0, size, light: 1.03, alpha: 1, rim: 1, blur: 0 });
      }
      return p.aim({ y: -p.at("size") * 0.74, light: 0.25, rim: 0, big: 0, alpha: p.at("y") < -p.at("size") * 0.6 ? 0 : 1 });
    }
    if (p.index < 0) return p.aim({ y: -p.at("size") * 0.74, light: 0.25, rim: 0, big: 0, alpha: p.at("y") < -p.at("size") * 0.6 ? 0 : 1 });
    const d = p.index - this.pos.value;
    const k = Math.abs(d);
    const side = Math.sign(d);
    const to = shelfPlace(d);
    const front = p.index === this.focus;
    const size = to.size * (1 + (front && playing ? this.swell * 0.018 : 0));
    const lift = mix(0.13 + Math.sin(t * 0.8) * 0.02, Math.sin(t * 0.9 + p.index * 1.7) * 0.012, to.turned);
    const pointed = this.hover === p.index && k > 0.5;
    p.aim({
      x: to.x + (pointed ? side * 0.05 : 0),
      y: size / 2 + lift + (pointed ? 0.09 : 0),
      z: to.z,
      yaw: to.yaw - (pointed ? side * 0.22 : 0),
      roll: Math.sin(t * 0.7 + p.index * 2.1) * 0.006 * to.turned,
      size,
      light: to.light + (pointed ? 0.25 : 0),
      alpha: k > REACH - 1 ? 0 : 1,
      rim: playing ? 1 : front ? 0.42 : 0,
      blur: to.turned * Math.min(2.2, k * 0.22),
    });
  }

  private populate(): void {
    const wanted = new Set<string>();
    const add = (thing: Thing, index: number) => {
      wanted.add(thing.key);
      let p = this.pieces.get(thing.key);
      if (!p) {
        p = new Piece(thing);
        const to = shelfPlace(clamp(index < 0 ? 0 : index - this.pos.value, -REACH, REACH));
        // a new shelf comes up out of the metal; one that's scrolled along fades in where it stands
        const rising = this.since < 1.2 || index < 0;
        for (const [part, v] of Object.entries({ x: to.x, y: rising ? -to.size * 0.74 : to.size / 2, z: to.z, yaw: to.yaw, size: to.size, light: rising ? 0.2 : to.light, alpha: rising ? 1 : 0 })) p.springs[part as Part].set(v);
        if (rising) p.wait = 0.12 + Math.min(0.5, Math.abs(index - this.focus) * 0.04);
        this.pieces.set(thing.key, p);
      }
      p.thing = thing;
      p.index = index;
    };
    if (this.solo === null) {
      const middle = Math.round(this.pos.value);
      for (let i = Math.max(0, middle - REACH); i <= Math.min(this.things.length - 1, middle + REACH); i++) add(this.things[i], i);
    } else if (this.solo !== "nobody" && this.playing) add(this.playing, this.index.get(this.playing.key) ?? -1);
    for (const [key, p] of this.pieces) {
      if (wanted.has(key)) continue;
      if (this.solo === null) p.index = -1;
      if (p.at("alpha") < 0.02 && (p.springs.alpha.target === 0 || p.at("y") < -0.4)) this.pieces.delete(key);
    }
  }

  step(dt: number): void {
    this.time += dt * this.flow.value;
    this.since += dt;
    this.populate();
    for (const r of this.rings) if (r[2] < 9) r[2] += dt;
    for (const r of this.rings) if (r[2] > 5) r[3] = 0;
    for (const d of this.drops) {
      if (d.r <= 0) continue;
      d.vy -= 4.4 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (d.y < -d.r) {
        this.ripple(d.x, d.z, 0.22 + d.r * 2);
        d.r = 0;
      }
    }
    const blend = 1 - Math.exp(-dt * 3);
    for (const i of [0, 1]) for (const c of [0, 1, 2]) this.colours[i][c] += (this.wanted[i][c] - this.colours[i][c]) * blend;

    const alone = this.solo !== null;
    const [restX, slid] = this.restShift();
    const back = this.restZoom();
    this.zoom.target = alone ? 1 : back;
    // the scene shrinks towards its foot, not its middle
    const restY = slid - (1 - back) * 0.47;
    this.camera.y.target = alone ? 1.28 : 1.42;
    this.camera.z.target = alone ? 6 : 6.35;
    this.camera.ty.target = alone ? 0.86 : 0.8;
    this.shift[0].target = alone ? 0 : restX;
    this.shift[1].target = this.solo && this.solo !== "nobody" ? this.soloPlace(this.solo).shiftY : restY;
    this.glow[0].target = this.solo && this.solo !== "nobody" ? ((this.solo.x + this.solo.width / 2) / this.width) * 2 - 1 : restX;
    this.glow[2].target = alone ? 0.8 : 0.85;

    // the cover in front (or the one that stays) is worth a sharper picture, once it's settled there
    const frontKey = alone ? this.playingKey : this.things[this.focus]?.key;
    const front = frontKey ? this.pieces.get(frontKey) : undefined;
    if (front && this.since > 0.5 && Math.abs(this.pos.value - this.pos.target) < 0.3) this.pictures.wantBig(front.thing.art);

    // loose on the way to a new scene, tight once it's there so the shelf follows the hand
    const loose = this.since < 1.1;
    const stiffness = loose ? mix(70, 420, smooth(0.25, 1.1, this.since)) : 420;
    const damping = 2 * Math.sqrt(stiffness) * (loose ? 0.78 : 0.86);
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / steps;
    for (const p of this.pieces.values()) {
      const layer = this.pictures.layer(p.thing.art);
      if (layer >= 0) p.layer = layer;
      p.springs.pic.target = layer >= 0 ? 1 : 0;
      if (layer < 0 && p.layer >= 0) p.springs.pic.set(0);
      p.springs.big.target = p === front && this.pictures.bigKey === artKey(p.thing.art) ? 1 : 0;
      p.wait -= dt;
      if (p.wait <= 0) this.aimPiece(p);
      for (const part of PARTS) {
        const s = p.springs[part];
        s.stiffness = stiffness;
        s.damping = damping;
        for (let i = 0; i < steps; i++) s.step(h);
      }
    }
    for (const s of this.others()) for (let i = 0; i < steps; i++) s.step(h);
  }

  private others(): Spring[] {
    return [this.pos, this.flow, this.zoom, ...this.eyeSway, ...Object.values(this.camera), ...this.shift, ...this.glow, ...this.titles.flatMap((t) => [t.x, t.y, t.alpha])];
  }

  /** only the slow waves are moving: nothing that would be missed at half the frames */
  get calm(): boolean {
    if (this.since < 1.6 || !this.pos.settled(0.01) || this.drops.some((d) => d.r > 0)) return false;
    return [...this.shift, ...this.eyeSway, ...this.titles.map((t) => t.y)].every((s) => s.settled(0.01));
  }

  /** nothing is moving any more: the last picture will do until something does */
  get still(): boolean {
    if (this.flow.value > 0.004 || this.since < 1.5 || this.pictures.busy || this.drops.some((d) => d.r > 0) || this.rings.some((r) => r[3] > 0 && r[2] < 4)) return false;
    if (this.colours.some((c, i) => c.some((v, k) => Math.abs(v - this.wanted[i][k]) > 0.004))) return false;
    for (const p of this.pieces.values()) if (p.wait > 0 || PARTS.some((part) => !p.springs[part].settled(0.002))) return false;
    return this.others().every((s) => s.settled(0.002));
  }

  // ---- the giant name ----

  private retitle(way: number): void {
    const words = !this.risen ? "" : this.said || (this.solo === null && this.look.titles ? this.things[this.focus]?.title : "");
    const name = words ? giantName(words) : "";
    if (name === this.titleOf) return;
    this.titleOf = name;
    const old = this.titles[this.title];
    old.y.target = -1.7;
    old.alpha.target = 0;
    if (!name) return;
    this.title ^= 1;
    const next = this.titles[this.title];
    this.letter(next.texture, name, !this.said);
    next.y.set(-1.7);
    next.y.target = 0;
    next.alpha.set(0);
    next.alpha.target = 1;
    next.x.set(way * 1.2);
    next.x.target = 0;
  }

  /** the name as a picture: the letters in red, and the same letters softened in green, which rounds them like metal */
  private letter(texture: WebGLTexture, name: string, spread: boolean): void {
    const canvas = document.createElement("canvas");
    canvas.width = TITLE_W;
    canvas.height = TITLE_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, TITLE_W, TITLE_H);
    const font = (px: number) => `800 ${px}px "Sora Variable", "Segoe UI Variable Display", "Segoe UI", sans-serif`;
    ctx.font = font(400);
    ctx.letterSpacing = "-24px";
    const wide = ctx.measureText(name).width;
    const px = Math.min(400, (400 * 1960) / wide);
    ctx.font = font(px);
    let spacing = -0.06 * px;
    if (wide < 1500) {
      // a short name spreads out, so letters show on both sides of the cover; with no cover there it stays a word
      ctx.letterSpacing = "0px";
      spacing = clamp((1900 - ctx.measureText(name).width) / Math.max(1, [...name].length - 1), -20, spread ? 520 : 70);
    }
    ctx.letterSpacing = `${spacing}px`;
    ctx.textAlign = "center";
    const x = TITLE_W / 2 + Math.max(0, spacing) / 2;
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = "#f00";
    ctx.fillText(name, x, 400);
    ctx.filter = `blur(${px * 0.035}px)`;
    ctx.fillStyle = "#0f0";
    ctx.fillText(name, x, 400);
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // ---- drawing ----

  draw(): void {
    const { gl } = this;
    if (gl.isContextLost()) return;
    if (this.pictures.settle()) for (const p of this.pieces.values()) if (artKey(p.thing.art) !== this.pictures.bigKey) p.springs.big.set(0);
    const swayX = this.eyeSway[0].value;
    const swayY = this.eyeSway[1].value;
    this.eye = [swayX * 0.42, this.camera.y.value + swayY * 0.16, this.camera.z.value];
    this.view = multiply(perspective(2 * Math.atan(Math.tan(FOV / 2) / this.zoom.value), this.width / this.height, this.shift[0].value, this.shift[1].value), lookAt(this.eye, [0, this.camera.ty.value, 0]));
    this.inverse = invert(this.view);

    this.shown = [...this.pieces.values()].filter((p) => p.at("alpha") > 0.01 && p.at("y") + p.at("size") * 0.62 > 0).sort((a, b) => a.at("z") - b.at("z") || Math.abs(b.at("x")) - Math.abs(a.at("x")));
    let count = 0;
    for (const p of this.shown.slice(-(this.data.length / FLOATS - DROPS))) {
      const v = (part: Part) => p.at(part);
      this.data.set([v("x"), v("y"), v("z"), v("yaw"), Math.max(0.01, v("size")), p.thing.round ? 1 : 0, p.layer < 0 ? -2 : p.layer, Math.max(0, v("light")), clamp(v("alpha")), Math.max(0, v("rim")), clamp(v("pic")), Math.max(0, v("blur")), v("yaw"), v("roll"), clamp(v("big"))], count++ * FLOATS);
    }
    for (const d of this.drops) if (d.r > 0) this.data.set([d.x, d.y, d.z, 0, d.r * 2, 1, -1, 1, 1, 0, 0, 0, 0, 0, 0], count++ * FLOATS);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, count * FLOATS);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mirrorBuffer);
    gl.viewport(0, 0, this.mirrorSize[0], this.mirrorSize[1]);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.standing(count, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mirror);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    const f = this.floor.at;
    this.use(this.floor);
    gl.bindVertexArray(this.screen);
    gl.uniform1i(f.R, 0);
    gl.uniformMatrix4fv(f.IVP, false, this.inverse);
    gl.uniform3fv(f.eye, this.eye);
    gl.uniform1f(f.floorY, 0);
    gl.uniform1f(f.bass, this.swell);
    gl.uniform1f(f.swell, 1);
    gl.uniform1f(f.sea, 1);
    gl.uniform1f(f.clear, this.look.clear ? 1 : 0);
    gl.uniform4fv(f.ring, this.rings.flat());
    gl.uniform3fv(f.back, this.sky());
    gl.uniform4f(f.glow, this.glow[0].value, this.glow[1].value, this.glow[2].value, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    this.standing(count, false);
  }

  private sky(): Colour {
    return this.look.light ? [0.875, 0.888, 0.91] : [0.004, 0.004, 0.006];
  }

  private use(p: Program): void {
    const { gl } = this;
    gl.useProgram(p.program);
    gl.uniform3fv(p.at.cA, this.colours[0]);
    gl.uniform3fv(p.at.cB, this.colours[1]);
    gl.uniform3fv(p.at.tint, this.look.tint);
    gl.uniform1f(p.at.T, this.time);
    gl.uniform1f(p.at.lit, this.look.light ? 1 : 0);
  }

  /** the name behind, then the covers from the back; `mirrored` draws them upside down under the surface */
  private standing(count: number, mirrored: boolean): void {
    const { gl } = this;
    const w = this.words.at;
    this.use(this.words);
    gl.bindVertexArray(this.quads);
    gl.uniformMatrix4fv(w.VP, false, this.view);
    gl.uniform1f(w.flip, mirrored ? 1 : 0);
    gl.uniform1f(w.floorY, 0);
    gl.uniform1i(w.X, 0);
    gl.uniform1f(w.z, -2.3);
    gl.uniform1f(w.sweep, Math.sin(this.time * 0.45) * 0.4);
    gl.activeTexture(gl.TEXTURE0);
    for (const t of this.titles) {
      if (t.alpha.value < 0.01) continue;
      gl.bindTexture(gl.TEXTURE_2D, t.texture);
      gl.uniform4f(w.box, t.x.value, 1.2 + t.y.value, 8.3, 2.075);
      gl.uniform1f(w.alpha, clamp(t.alpha.value) * 0.95);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const c = this.covers.at;
    this.use(this.covers);
    gl.bindVertexArray(this.pieceQuads);
    gl.uniformMatrix4fv(c.VP, false, this.view);
    gl.uniform1f(c.flip, mirrored ? 1 : 0);
    gl.uniform1f(c.floorY, 0);
    gl.uniform1f(c.bass, this.swell);
    gl.uniform1f(c.PX, this.pictures.side);
    gl.uniform3fv(c.fog, this.look.light ? this.sky() : [0, 0, 0]);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.pictures.stack);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.pictures.big);
    gl.uniform1i(c.C, 0);
    gl.uniform1i(c.big, 1);
    gl.activeTexture(gl.TEXTURE0);
    if (count) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  /** which place on the shelf is under a point of the window, or -1 */
  hit(px: number, py: number): number {
    if (!this.inverse.length || this.solo !== null) return -1;
    const x = (px / this.width) * 2 - 1;
    const y = 1 - (py / this.height) * 2;
    const m = this.inverse;
    const through = (z: number) => {
      const o = [0, 1, 2, 3].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);
      return [o[0] / o[3], o[1] / o[3], o[2] / o[3]];
    };
    const from = through(-1);
    const to = through(1);
    const ray = to.map((v, i) => v - from[i]);
    for (let i = this.shown.length - 1; i >= 0; i--) {
      const p = this.shown[i];
      if (p.index < 0 || p.at("alpha") < 0.3) continue;
      const cos = Math.cos(p.at("yaw"));
      const sin = Math.sin(p.at("yaw"));
      const facing = ray[0] * sin + ray[2] * cos;
      if (Math.abs(facing) < 1e-6) continue;
      const t = ((p.at("x") - from[0]) * sin + (p.at("z") - from[2]) * cos) / facing;
      if (t < 0) continue;
      const at = [from[0] + ray[0] * t - p.at("x"), from[1] + ray[1] * t - p.at("y"), from[2] + ray[2] * t - p.at("z")];
      const u = at[0] * cos - at[2] * sin;
      const h = p.at("size") / 2;
      if (from[1] + ray[1] * t > 0 && (p.thing.round ? Math.hypot(u, at[1]) < h : Math.abs(u) < h && Math.abs(at[1]) < h)) return p.index;
    }
    return -1;
  }

  /** the middle of a shown cover's top edge on the window, for its label */
  top(index: number): { x: number; y: number } | null {
    const p = this.shown.find((s) => s.index === index);
    if (!p || !this.view.length) return null;
    const at = [p.at("x"), p.at("y") + p.at("size") / 2 + 0.05, p.at("z")];
    const m = this.view;
    const [x, y, w] = [0, 1, 3].map((r) => m[r] * at[0] + m[4 + r] * at[1] + m[8 + r] * at[2] + m[12 + r]);
    return { x: ((x / w) * 0.5 + 0.5) * this.width, y: (0.5 - (y / w) * 0.5) * this.height };
  }

  close(): void {
    this.pictures.close();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
