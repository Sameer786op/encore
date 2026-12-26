import { BARS, DROPS, FRAGMENT, VERTEX } from "./shader";
import type { Blob } from "./motion";
import shape from "./logo-shape.bin?url&inline";

// Paints the liquid. One WebGL drawing surface, out of sight, does all of it and copies each picture into the small
// canvas that asked for it, so there's one GPU context however much lava is on screen. What stands still is painted
// once. Where WebGL isn't there, the canvases stay empty and the plain lava of styles.css under them shows.

/** red, green and blue, 0 to 1 */
export type Colour = [number, number, number];

export interface LiquidScene {
  /** the drawing's size, and its top left corner in the coordinates of its shapes; CSS pixels */
  width: number;
  height: number;
  left?: number;
  top?: number;
  /** lava, or beads of clear water */
  drops?: (Blob & { water?: boolean })[];
  bars?: (Blob & { reach?: number })[];
  /** how much of the bars is lava, 0 to 1 */
  solid?: number;
  /** a window full of lava running away: how far down its top edge is, and how long the strands it leaves hanging are */
  flood?: { edge: number; strands: number };
  logo?: { x: number; y: number; size: number; ringsOff: number; disc: number; rings: number; playOff: number };
  /** turns it under the light */
  spin?: number;
  /** how far apart drops start pulling together */
  reach?: number;
  /** how hot the drops are, 0 a deep ruby to 1 glowing, bright enough for a dark icon */
  hot?: number;
  /** how dark the shadow under it is, 0 to 1 */
  shadow?: number;
  /** how much light it throws round itself, 0 to 1 */
  glow?: number;
  time?: number;
}

/** lava by its heat: its skin, its body, where it glows, its core */
export type Heat = [Colour, Colour, Colour, Colour];

interface Look {
  lava: Heat;
  /** what the page is made of, for the lake to lie in */
  page: Colour;
  light: boolean;
  /** the playing cover's colours, which its clear coat reflects */
  room: [Colour, Colour];
}

const look: Look = { lava: [[0.26, 0.02, 0.05], [0.78, 0.07, 0.12], [1, 0.4, 0.17], [1, 0.84, 0.62]], page: [0.047, 0.02, 0.024], light: false, room: [[0.16, 0.14, 0.2], [0.16, 0.14, 0.2]] };
const watchers = new Set<() => void>();
const say = () => watchers.forEach((fn) => fn());

/** calls back whenever what's painted should be painted again: it can be, the look changed, or the surface was lost */
export function onLiquid(fn: () => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

/** the look every piece of it shares, for the lake (sea/world.ts) */
export const liquidLook = (): Readonly<Look> => look;

export function setLiquidLook(change: Partial<Look>): void {
  const before = JSON.stringify(look);
  Object.assign(look, change);
  if (JSON.stringify(look) === before) return;
  stills.clear();
  say();
}

interface Surface {
  canvas: OffscreenCanvas;
  gl: WebGL2RenderingContext;
  u: WebGLUniformLocation | null;
  N: WebGLUniformLocation | null;
  L: WebGLUniformLocation | null;
  H: WebGLUniformLocation | null;
}

let surface: Surface | null = null;
let state: "resting" | "building" | "ready" | "failed" = "resting";
const SMALL = 256;

export const liquidReady = () => state === "ready";
export const liquidFailed = () => state === "failed";

/** gets it ready to paint, off to one side: compiling the shader takes a moment */
export function wakeLiquid(): void {
  if (state !== "resting") return;
  state = "building";
  try {
    build();
  } catch {
    state = "failed";
    say();
  }
}

/** lets the GPU's memory go while nothing is on screen; what's already painted stays */
export function restLiquid(): void {
  if (state !== "ready") return;
  surface?.gl.getExtension("WEBGL_lose_context")?.loseContext();
  surface = null;
  state = "resting";
}

function build(): void {
  const canvas = new OffscreenCanvas(SMALL, SMALL);
  // drawing this without a GPU would be slower than doing without it
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true });
  if (!gl) throw new Error("no WebGL");
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    if (surface?.canvas !== canvas) return;
    surface = null;
    state = "resting";
    // the GPU process restarted, say: start over a little later
    setTimeout(wakeLiquid, 1000);
  });
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  // the driver compiles on its own threads; asking for the result before it's done would hold up the page
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const finish = () => {
    if (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) return void setTimeout(finish, 16);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn("no liquid:", gl.getProgramInfoLog(program));
      state = "failed";
      return say();
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    logoTexture(gl);
    const at = (name: string) => gl.getUniformLocation(program, name);
    surface = { canvas, gl, u: at("u"), N: at("N"), L: at("L"), H: at("H") };
    state = "ready";
    say();
  };
  finish();
}

/** the logo as distances to its edge: rings in red, play shape in green, 128 by 128 */
function logoTexture(gl: WebGL2RenderingContext): void {
  const raw = Uint8Array.from(atob(shape.slice(shape.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  const distances = Float32Array.from(new Int16Array(raw.buffer), (v) => v / 32767);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, 128, 128, 0, gl.RG, gl.FLOAT, distances);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

const uniforms = new Float32Array(46 * 4);

/** the numbers the shader reads, from the shapes to draw; exported for its test */
export function fillUniforms(u: Float32Array, scene: LiquidScene, scale: number, now: Look = look): { drops: number; bars: number } {
  u.fill(0);
  const put = (i: number, ...v: number[]) => u.set(v, i * 4);
  put(0, scene.width, scene.height, scale, scene.time ?? 0);
  put(1, scene.left ?? 0, scene.top ?? 0, scene.reach ?? 17, scene.spin ?? 0);
  put(3, 0, 0, 0, scene.hot ?? 0);
  const logo = scene.logo;
  if (logo) {
    put(2, logo.x, logo.y, logo.size, logo.ringsOff);
    put(3, logo.disc, logo.rings, logo.playOff, scene.hot ?? 0);
  }
  put(4, scene.solid ?? 0, scene.shadow ?? 0.42, now.light ? 1 : 0, scene.glow ?? 0);
  put(5, ...now.room[0]);
  put(6, ...now.room[1]);
  // an edge as deep as the smallest drop allows: any deeper and its middle would pinch to a point
  const depth = Math.min(21, ...(scene.drops ?? []).filter((d) => !d.water).map((d) => Math.max(3, Math.min(d.w, d.h) * 0.94)));
  put(7, scene.flood?.edge ?? 0, scene.flood?.strands ?? 0, depth);
  const bars = (scene.bars ?? []).slice(0, BARS);
  bars.forEach((b, i) => {
    put(8 + i, b.x, b.y, b.w, b.h);
    put(13 + i, b.r, b.reach ?? 20);
  });
  const drops = (scene.drops ?? []).slice(0, DROPS);
  drops.forEach((d, i) => {
    put(18 + i, d.x, d.y, d.w, d.h);
    put(32 + i, d.r, d.water ? 1 : 0, d.stretch?.[0] ?? 0, d.stretch?.[1] ?? 0);
  });
  return { drops: drops.length, bars: bars.length };
}

/** paints `scene` into a canvas, as sharp as the screen (or `scale` pixels per CSS pixel); false when it can't be */
export function paintLiquid(target: HTMLCanvasElement | null, scene: LiquidScene, scale = window.devicePixelRatio): boolean {
  if (!target) return false;
  const w = Math.max(1, Math.round(scene.width * scale));
  const h = Math.max(1, Math.round(scene.height * scale));
  const ctx = target.getContext("2d");
  if (!surface || !ctx || surface.gl.isContextLost()) return false;
  const { canvas, gl } = surface;
  // the surface only grows, and is let shrink again once the big pictures are over
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
  }
  const count = fillUniforms(uniforms, scene, scale);
  // canvases count from the top, WebGL from the bottom
  gl.viewport(0, canvas.height - h, w, h);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, canvas.height - h, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform4fv(surface.u, uniforms);
  gl.uniform2i(surface.N, count.drops, count.bars);
  gl.uniform3fv(surface.L, look.lava.flat());
  gl.uniform1f(surface.H, canvas.height);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  if (target.width !== w || target.height !== h) {
    target.width = w;
    target.height = h;
  } else ctx.clearRect(0, 0, w, h);
  ctx.drawImage(canvas, 0, 0, w, h, 0, 0, w, h);
  return true;
}

/** pictures of pieces that stand still, so the player's buttons, say, isn't drawn again on every page */
const stills = new Map<string, HTMLCanvasElement>();

/** paints a piece that stands still, from its last picture when it looked the same */
export function paintStill(target: HTMLCanvasElement | null, scene: LiquidScene): boolean {
  if (!target) return false;
  const key = `${window.devicePixelRatio}${JSON.stringify(scene)}`;
  const kept = stills.get(key);
  if (!kept) {
    if (!paintLiquid(target, scene)) return false;
    // only the small ones, which come and go
    if (target.width * target.height > 200 * 200) return true;
    const copy = document.createElement("canvas");
    copy.width = target.width;
    copy.height = target.height;
    copy.getContext("2d")?.drawImage(target, 0, 0);
    if (stills.size > 24) stills.clear();
    stills.set(key, copy);
    return true;
  }
  target.width = kept.width;
  target.height = kept.height;
  target.getContext("2d")?.drawImage(kept, 0, 0);
  return true;
}

/** gives back the memory of a window-sized picture */
export function shrinkLiquid(): void {
  if (surface && surface.canvas.width * surface.canvas.height > SMALL * SMALL * 4) surface.canvas.width = surface.canvas.height = SMALL;
}
