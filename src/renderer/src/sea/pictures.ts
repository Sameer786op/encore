import { MEDIA_SCHEME } from "@shared/types";
import { artAt } from "@/lib/art";

// The covers as the GPU sees them: one stack of square pictures, a layer each, for the cover that stands there and the
// ones still sinking behind it. The one not looked at for longest makes way.

/** what a cover shows: a picture from the web or a file, or something drawn here (a mix, a playlist's four covers) */
export interface Art {
  src?: string;
  /** draws it into a square canvas; `key` says when two are the same picture */
  draw?: { key: string; paint(ctx: CanvasRenderingContext2D, size: number, load: (src: string | undefined, px: number) => Promise<HTMLImageElement | null>): Promise<void> };
}

export const artKey = (art: Art) => art.draw?.key ?? art.src ?? "";

const LAYERS = 8;
const SIDE = 512;
const BIG = 1024;
/** pictures handed to the GPU in one frame, so they don't hold it up */
const A_FRAME = 2;

/** a picture a canvas may read: local ones as they are, web ones through our own address */
const readable = (src: string) => (src.startsWith(`${MEDIA_SCHEME}:`) || src.startsWith("data:") ? src : `${MEDIA_SCHEME}://image/?u=${encodeURIComponent(src)}`);

async function load(src: string | undefined, px: number): Promise<HTMLImageElement | null> {
  if (!src) return null;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = readable(artAt(src, px));
  try {
    await img.decode();
    return img.naturalWidth > 0 ? img : null;
  } catch {
    return null;
  }
}

/** draws `img` over the whole square, cutting off what doesn't fit */
export function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number): void {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / k;
  const sh = h / k;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

async function picture(art: Art, side: number): Promise<HTMLCanvasElement | null> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  if (art.draw) {
    await art.draw.paint(ctx, side, load);
    return canvas;
  }
  const img = await load(art.src, side);
  if (!img) return null;
  cover(ctx, img, 0, 0, side, side);
  return canvas;
}

interface Layer {
  key: string;
  used: number;
  state: "waiting" | "ready" | "failed";
}

export class Pictures {
  readonly side = SIDE;
  readonly stack: WebGLTexture;
  readonly big: WebGLTexture;
  private layers: (Layer | null)[] = Array.from({ length: LAYERS }, () => null);
  private at = new Map<string, number>();
  private arrived: { layer: number; key: string; canvas: HTMLCanvasElement }[] = [];
  private clock = 0;
  private bigWanted = "";
  private bigArrived: HTMLCanvasElement | null = null;
  /** which picture the big texture holds now */
  bigKey = "";
  private closed = false;

  constructor(
    private gl: WebGL2RenderingContext,
    /** something arrived: draw again */
    private wake: () => void,
  ) {
    this.stack = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.stack);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 10, gl.RGBA8, SIDE, SIDE, LAYERS);
    this.big = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.big);
    gl.texStorage2D(gl.TEXTURE_2D, 11, gl.RGBA8, BIG, BIG);
    for (const kind of [gl.TEXTURE_2D_ARRAY, gl.TEXTURE_2D]) {
      gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(kind, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(kind, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
  }

  /** the layer that holds this picture, or -1 while it's on its way */
  layer(art: Art): number {
    const key = artKey(art);
    if (!key) return -1;
    this.clock++;
    const have = this.at.get(key);
    if (have !== undefined) {
      const layer = this.layers[have]!;
      layer.used = this.clock;
      return layer.state === "ready" ? have : -1;
    }
    let slot = this.layers.indexOf(null);
    if (slot < 0) {
      slot = 0;
      this.layers.forEach((l, i) => l!.used < this.layers[slot]!.used && (slot = i));
      this.at.delete(this.layers[slot]!.key);
    }
    this.layers[slot] = { key, used: this.clock, state: "waiting" };
    this.at.set(key, slot);
    void picture(art, SIDE).then((canvas) => {
      const layer = this.layers[slot];
      if (this.closed || layer?.key !== key) return;
      if (!canvas) return void (layer.state = "failed");
      this.arrived.push({ layer: slot, key, canvas });
      this.wake();
    });
    return -1;
  }

  /** asks for one picture twice as sharp, for the cover in front */
  wantBig(art: Art): void {
    const key = artKey(art);
    if (!key || key === this.bigWanted) return;
    this.bigWanted = key;
    void picture(art, BIG).then((canvas) => {
      if (this.closed || this.bigWanted !== key || !canvas) return;
      this.bigArrived = canvas;
      this.wake();
    });
  }

  /** hands what arrived to the GPU; true when the big picture changed */
  settle(): boolean {
    const { gl } = this;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    let drawn = 0;
    while (this.arrived.length && drawn < A_FRAME) {
      const next = this.arrived.shift()!;
      const layer = this.layers[next.layer];
      if (layer?.key !== next.key) continue;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.stack);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, next.layer, SIDE, SIDE, 1, gl.RGBA, gl.UNSIGNED_BYTE, next.canvas);
      layer.state = "ready";
      drawn++;
    }
    if (drawn) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    if (!this.bigArrived) return false;
    gl.bindTexture(gl.TEXTURE_2D, this.big);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.bigArrived);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.bigArrived = null;
    this.bigKey = this.bigWanted;
    return true;
  }

  get busy(): boolean {
    return this.arrived.length > 0 || this.bigArrived !== null;
  }

  close(): void {
    this.closed = true;
  }
}
