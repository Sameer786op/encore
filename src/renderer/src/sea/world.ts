import { clamp, Spring } from "@/visuals/liquid/motion";
import { liquidLook, type Colour, type Heat } from "@/visuals/liquid/painter";
import { artKey, Pictures, type Art } from "./pictures";
import { COVER_FRAGMENT, COVER_VERTEX, FLOOR_FRAGMENT, FLOOR_VERTEX, NOISE_FRAGMENT, NOISE_SIDE, NOISE_VERTEX, TITLE_FRAGMENT, TITLE_VERTEX } from "./shaders";

// The lake: the playing song's cover standing in clear water over lava, in the place the page keeps for it. When the
// song changes, the old cover sinks into the lava as the new one rises out of it.
//
// Everything here is numbers on springs and one drawing a frame; what stands there, and where, is SeaStage's.

export interface Thing {
  key: string;
  art: Art;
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

/** `size` is its height, and `wide` how much wider than that it is: 1 for a cover, more for a screen */
const PARTS = ["x", "y", "z", "yaw", "wide", "size", "light", "alpha", "rim", "pic", "blur", "big"] as const;
type Part = (typeof PARTS)[number];

class Piece {
  springs: Record<Part, Spring>;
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
  shaders: WebGLShader[];
  at: Record<string, WebGLUniformLocation | null>;
}

interface Title {
  texture: WebGLTexture;
  y: Spring;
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
  water: boolean;
}

const FOV = 0.61;
/** covers in sight at once: the one that's playing, and the last few on their way down */
const COVERS = 12;
const RINGS = 10;
const DROPS = 16;
const FLOATS = 15;
const TITLE_W = 2048;
const TITLE_H = 512;
/** how deep the cover stands */
const DEEP = 0.55;
/** the camera, and the point it looks at */
const EYE_Y = 1.28;
const EYE_Z = 6;
const LOOK_Y = 0.86;
/** how high the horizon stands over the middle of a window that hasn't slid; 1 is its top */
const HORIZON = (EYE_Y - LOOK_Y) / EYE_Z / Math.tan(FOV / 2);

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

export class World {
  private gl: WebGL2RenderingContext;
  private covers: Program;
  private floor: Program;
  private words: Program;
  /** draws the picture of noise, once */
  private maker: Program | null;
  private pictures: Pictures;
  private quads: WebGLVertexArrayObject;
  private pieceQuads: WebGLVertexArrayObject;
  private screen: WebGLVertexArrayObject;
  private instances: WebGLBuffer;
  private data = new Float32Array((COVERS + DROPS) * FLOATS);
  private mirror: WebGLTexture;
  private mirrorBuffer: WebGLFramebuffer;
  private mirrorSize = [2, 2];
  private noise: WebGLTexture;
  private titles: [Title, Title];
  private title = 0;
  private titleOf = "";
  private said = "";

  private pieces = new Map<string, Piece>();
  private shown: Piece[] = [];
  private playing: Thing | null = null;
  private playingKey = "";
  /** where it stands; null while there's no place for it */
  private spot: Spot | null = null;
  /** seconds since the scene last changed, for looser springs on the way */
  private since = 9;
  private risen = false;

  private time = 0;
  /** 1 while the waves run, and slows to 0 to rest */
  private flow = new Spring(1, 6, 5);
  private swell = 0;
  private rings: [number, number, number, number][] = Array.from({ length: RINGS }, () => [0, 0, 99, 0]);
  private nextRing = 0;
  private drops: Drop[] = Array.from({ length: DROPS }, () => ({ x: 0, y: -1, z: 0, vx: 0, vy: 0, vz: 0, r: 0, water: false }));
  private eyeSway = [new Spring(0, 40, 13), new Spring(0, 40, 13)];
  /** how far the picture slides up or down, so the cover's foot is where its place says */
  private slide = new Spring(0, 60, 15);
  /** where the light over the lake comes from, across the window */
  private glow = new Spring(0, 60, 15);
  private colours: [Colour, Colour] = [[0.1, 0.11, 0.14], [0.1, 0.11, 0.14]];
  private wanted: [Colour, Colour] = [[0.1, 0.11, 0.14], [0.1, 0.11, 0.14]];

  private width = 1280;
  private height = 800;
  /** only this much of the window's top is in sight, in CSS pixels; 0 for all of it */
  clip = 0;
  look: { lava: Heat; page: Colour; light: boolean; clear: boolean } = { ...liquidLook(), clear: false };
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
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    this.covers = this.program(COVER_VERTEX, COVER_FRAGMENT);
    this.floor = this.program(FLOOR_VERTEX, FLOOR_FRAGMENT);
    this.words = this.program(TITLE_VERTEX, TITLE_FRAGMENT);
    this.maker = this.program(NOISE_VERTEX, NOISE_FRAGMENT);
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
    this.noise = gl.createTexture();
    this.mirror = gl.createTexture();
    this.mirrorBuffer = gl.createFramebuffer();
    const title = (): Title => ({ texture: gl.createTexture(), y: new Spring(-1.7, 70, 15), alpha: new Spring(0, 60, 15) });
    this.titles = [title(), title()];
  }

  /** hands a shader over to be compiled, which the driver does on threads of its own */
  private program(vertex: string, fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    const shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([kind, source]) => {
      const shader = gl.createShader(kind as number)!;
      gl.shaderSource(shader, source as string);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      return shader;
    });
    gl.linkProgram(program);
    return { program, shaders, at: {} };
  }

  private made = false;
  private parallel: { COMPLETION_STATUS_KHR: number } | null = null;

  /** whether it can draw yet. Asking a shader how it is before it's done would hold the page up, so the clock asks this
   *  every frame until then; it throws when the graphics card won't have it */
  get ready(): boolean {
    if (this.made) return true;
    const { gl, maker } = this;
    if (gl.isContextLost() || !maker) return false;
    const programs = [this.covers, this.floor, this.words, maker];
    if (this.parallel && programs.some((p) => !gl.getProgramParameter(p.program, this.parallel!.COMPLETION_STATUS_KHR))) return false;
    for (const p of programs) {
      if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) throw new Error(p.shaders.map((s) => gl.getShaderInfoLog(s)).join("") || gl.getProgramInfoLog(p.program) || "a shader didn't compile");
      const count = gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS) as number;
      for (let i = 0; i < count; i++) {
        const name = gl.getActiveUniform(p.program, i)!.name.replace("[0]", "");
        p.at[name] = gl.getUniformLocation(p.program, name);
      }
    }
    this.drawNoise(maker);
    this.maker = null;
    this.made = true;
    return true;
  }

  private drawNoise(maker: Program): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    // the lava's slopes are worked out from this, and with only 256 steps to it its reflections would come out in steps too
    const fine = gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float");
    gl.texStorage2D(gl.TEXTURE_2D, 10, fine ? gl.RGBA16F : gl.RGBA8, NOISE_SIDE, NOISE_SIDE);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.noise, 0);
    gl.viewport(0, 0, NOISE_SIDE, NOISE_SIDE);
    gl.disable(gl.BLEND);
    gl.useProgram(maker.program);
    gl.bindVertexArray(this.screen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(buffer);
    gl.deleteProgram(maker.program);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    // looked at along the surface it would blur sideways too, without this
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  }

  // ---- what's on the lake ----

  /** the song that's playing, standing in water wherever its place is */
  play(thing: Thing | null, key: string): void {
    const changed = key !== this.playingKey;
    this.playing = thing;
    this.playingKey = key;
    if (changed && thing && this.risen) {
      setTimeout(() => {
        const x = this.spot ? this.place(this.spot).x : 0;
        this.ripple(x, 1, 1);
        this.splash(x, 0.9, 7, 1.25);
      }, 240);
    }
  }

  /** where the cover stands, or null for nowhere */
  stand(spot: Spot | null): void {
    this.spot = spot;
    if (spot && spot.width > spot.height * 1.01) this.sway(0, 0);
  }

  /** lets the cover up out of the lava, once the window has opened */
  rise(): void {
    if (this.risen) return;
    this.risen = true;
    this.since = 0;
    this.retitle();
  }

  /** puts words up in giant letters standing in the lake; "" lets them sink */
  say(words: string): void {
    if (words === this.said) return;
    this.said = words;
    if (words && this.risen) {
      this.ripple(0, 0.1, 1);
      this.splash(0, 0.4, 11, 1.35);
    }
    this.retitle();
  }

  light(a: Colour, b: Colour): void {
    this.wanted = [a, b];
  }

  ripple(x: number, z: number, strength: number): void {
    this.rings[this.nextRing] = [x, z, 0, strength];
    this.nextRing = (this.nextRing + 1) % RINGS;
  }

  /** throws drops up out of the lake: lava, and every third one clear water */
  splash(x: number, z: number, count: number, power: number): void {
    for (const d of this.drops) {
      if (count <= 0) return;
      if (d.r > 0) continue;
      count--;
      const turn = Math.random() * Math.PI * 2;
      const up = power * (0.6 + Math.random() * 0.6);
      Object.assign(d, { x: x + Math.cos(turn) * 0.5, z: z + Math.sin(turn) * 0.35, y: 0.01, vx: Math.cos(turn) * 0.55, vz: Math.sin(turn) * 0.4, vy: 1.7 * up, r: 0.03 + Math.random() * 0.055, water: count % 3 === 1 });
    }
  }

  /** the music: how far the bass is up, and a kick that just landed */
  beat(swell: number, kick: number): void {
    this.swell = swell;
    if (kick <= 0 || !this.risen) return;
    const x = this.spot ? this.place(this.spot).x : 0;
    this.ripple(x, 0.75, 0.16 + kick * 0.34);
    if (kick > 0.72) this.splash(x, 0.9, 2, 0.6 + kick * 0.4);
  }

  /** sets the waves running, or lets them come to rest */
  run(on: boolean): void {
    this.flow.target = on ? 1 : 0;
  }

  /** leans the camera, unless a screen stands there, which would slide off its picture */
  sway(x: number, y: number): void {
    const free = this.spot && this.spot.width > this.spot.height * 1.01 ? 0 : 1;
    this.eyeSway[0].target = x * free;
    this.eyeSway[1].target = y * free;
  }

  // ---- the camera ----

  resize(width: number, height: number, scale: number): void {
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

  /** where the cover goes, so it fills `spot` and stands just over the lava */
  private place(spot: Spot): { x: number; y: number; size: number; wide: number; slide: number } {
    const t = 1 / Math.tan(FOV / 2);
    const tilt = Math.atan2(EYE_Y - LOOK_Y, EYE_Z);
    const across = (this.width / this.height) / t;
    // the surface under it, on a screen that hasn't slid
    const deep = EYE_Z - DEEP;
    const depth = deep * Math.cos(tilt) + EYE_Y * Math.sin(tilt);
    const surface = ((-EYE_Y * Math.cos(tilt) + deep * Math.sin(tilt)) / depth) * t;
    const under = 1 - ((spot.y + spot.height + spot.height * 0.045) / this.height) * 2;
    const size = (spot.height / this.width) * 2 * depth * across * 0.985;
    return { x: ((spot.x + spot.width / 2) / this.width * 2 - 1) * depth * across, y: size / 2 + size * 0.05, size, wide: spot.width / spot.height, slide: under - surface };
  }

  // ---- moving ----

  private aimPiece(p: Piece): void {
    if (!this.risen) return p.aim({ y: -1.7, alpha: 0 });
    if (p.thing.key === this.playingKey && this.spot) {
      const to = this.place(this.spot);
      // a screen has YouTube's player standing in it, which doesn't move with it
      const free = to.wide > 1.01 ? 0 : 1;
      const size = to.size * (1 + this.swell * 0.01 * free);
      return p.aim({ x: to.x, y: to.y + Math.sin(this.time * 0.8) * 0.012 * free, z: DEEP, yaw: this.eyeSway[0].value * 0.08 * free, size, wide: to.wide, light: 1.03, alpha: 1, rim: 1 });
    }
    p.aim({ y: -p.at("size") * 0.74, light: 0.25, rim: 0, big: 0, alpha: p.at("y") < -p.at("size") * 0.6 ? 0 : 1 });
  }

  private populate(): void {
    const thing = this.spot && this.playing;
    if (thing) {
      let p = this.pieces.get(thing.key);
      if (!p) {
        p = new Piece(thing);
        const to = this.place(this.spot!);
        for (const [part, v] of Object.entries({ x: to.x, y: -to.size * 0.74, z: DEEP, size: to.size, wide: to.wide, light: 0.2, alpha: 1 })) p.springs[part as Part].set(v);
        p.wait = 0.12;
        this.pieces.set(thing.key, p);
      }
      p.thing = thing;
    }
    for (const [key, p] of this.pieces) if (key !== thing?.key && p.at("alpha") < 0.02 && (p.springs.alpha.target === 0 || p.at("y") < -0.4)) this.pieces.delete(key);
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

    const to = this.spot && this.place(this.spot);
    // with no cover to stand on it, the lake still lies in the part of the window that's in sight
    this.slide.target = to ? to.slide : this.clip ? 1 - (this.clip * 0.84) / this.height - HORIZON : 0;
    this.glow.target = this.spot ? ((this.spot.x + this.spot.width / 2) / this.width) * 2 - 1 : 0;

    // worth a sharper picture, once it's settled there
    const front = this.spot ? this.pieces.get(this.playingKey) : undefined;
    if (front && this.since > 0.5) this.pictures.wantBig(front.thing.art);

    // loose as the window opens, tight once it's there so the cover keeps up with its place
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
    return [this.flow, ...this.eyeSway, this.slide, this.glow, ...this.titles.flatMap((t) => [t.y, t.alpha])];
  }

  /** only the slow waves are moving: nothing that would be missed at half the frames */
  get calm(): boolean {
    if (this.since < 1.6 || this.drops.some((d) => d.r > 0)) return false;
    return [this.slide, ...this.eyeSway, ...this.titles.map((t) => t.y)].every((s) => s.settled(0.01));
  }

  /** nothing is moving any more: the last picture will do until something does */
  get still(): boolean {
    if (this.flow.value > 0.004 || this.since < 1.5 || this.pictures.busy || this.drops.some((d) => d.r > 0) || this.rings.some((r) => r[3] > 0 && r[2] < 4)) return false;
    if (this.colours.some((c, i) => c.some((v, k) => Math.abs(v - this.wanted[i][k]) > 0.004))) return false;
    for (const p of this.pieces.values()) if (p.wait > 0 || PARTS.some((part) => !p.springs[part].settled(0.002))) return false;
    return this.others().every((s) => s.settled(0.002));
  }

  // ---- the giant letters ----

  private retitle(): void {
    const name = this.risen && this.said ? giantName(this.said) : "";
    if (name === this.titleOf) return;
    this.titleOf = name;
    const old = this.titles[this.title];
    old.y.target = -1.7;
    old.alpha.target = 0;
    if (!name) return;
    this.title ^= 1;
    const next = this.titles[this.title];
    this.letter(next.texture, name);
    next.y.set(-1.7);
    next.y.target = 0;
    next.alpha.set(0);
    next.alpha.target = 1;
  }

  /** the name as a picture: the letters in red, and the same letters softened in green, which rounds them */
  private letter(texture: WebGLTexture, name: string): void {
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
      // a short name spreads out a little
      ctx.letterSpacing = "0px";
      spacing = clamp((1900 - ctx.measureText(name).width) / Math.max(1, [...name].length - 1), -20, 70);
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
    if (gl.isContextLost() || !this.made) return;
    if (this.pictures.settle()) for (const p of this.pieces.values()) if (artKey(p.thing.art) !== this.pictures.bigKey) p.springs.big.set(0);
    const swayX = this.eyeSway[0].value;
    const swayY = this.eyeSway[1].value;
    this.eye = [swayX * 0.42, EYE_Y + swayY * 0.16, EYE_Z];
    this.view = multiply(perspective(FOV, this.width / this.height, 0, this.slide.value), lookAt(this.eye, [0, LOOK_Y, 0]));
    this.inverse = invert(this.view);

    this.shown = [...this.pieces.values()].filter((p) => p.at("alpha") > 0.01 && p.at("y") + p.at("size") * 0.62 > 0).slice(-COVERS);
    let count = 0;
    for (const p of this.shown) {
      const v = (part: Part) => p.at(part);
      this.data.set([v("x"), v("y"), v("z"), v("yaw"), Math.max(0.01, v("size")), 0, p.layer < 0 ? -2 : p.layer, Math.max(0, v("light")), clamp(v("alpha")), Math.max(0, v("rim")), clamp(v("pic")), Math.max(0, v("blur")), v("yaw"), Math.max(0.5, v("wide")), clamp(v("big"))], count++ * FLOATS);
    }
    for (const d of this.drops) if (d.r > 0) this.data.set([d.x, d.y, d.z, 0, d.r * 2, d.water ? 1 : 0, -1, 1, 1, 0, 0, 0, 0, 1, 0], count++ * FLOATS);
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
    if (this.clip) {
      const h = Math.ceil((this.clip / this.height) * this.canvas.height);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, this.canvas.height - h, this.canvas.width, h);
    }
    gl.disable(gl.BLEND);
    const f = this.floor.at;
    this.use(this.floor);
    gl.bindVertexArray(this.screen);
    gl.uniform1i(f.R, 0);
    gl.uniform1i(f.S, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniformMatrix4fv(f.IVP, false, this.inverse);
    gl.uniform3fv(f.eye, this.eye);
    gl.uniform1f(f.floorY, 0);
    gl.uniform1f(f.bass, this.swell);
    // the lake runs hot round the cover's foot
    const front = this.spot ? this.pieces.get(this.playingKey) : undefined;
    gl.uniform3f(f.foot, front?.at("x") ?? 0, DEEP, front ? Math.max(0, front.at("size") * 0.95 * clamp((front.at("y") + front.at("size") * 0.5) / Math.max(0.01, front.at("size")))) : 0);
    gl.uniform1f(f.clear, this.look.clear ? 1 : 0);
    gl.uniform4fv(f.ring, this.rings.flat());
    gl.uniform3fv(f.back, this.sky());
    gl.uniform4f(f.glow, this.glow.value, 0.28, 0.8, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    this.standing(count, false);
    gl.disable(gl.SCISSOR_TEST);
  }

  private sky(): Colour {
    return this.look.page;
  }

  private use(p: Program): void {
    const { gl } = this;
    gl.useProgram(p.program);
    gl.uniform3fv(p.at.cA, this.colours[0]);
    gl.uniform3fv(p.at.cB, this.colours[1]);
    gl.uniform3fv(p.at.L, this.look.lava.flat());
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
      gl.uniform4f(w.box, 0, 1.2 + t.y.value, 8.3, 2.075);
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

  close(): void {
    this.pictures.close();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
