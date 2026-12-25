import type { DailyMix } from "@shared/types";
import { moodById, type Mood } from "@shared/moods";
import { mixHue } from "@/components/MixCover";
import { cover, type Art } from "./pictures";

// Covers for things that have none of their own, drawn for the sea the way MixCover, Mosaic and GlowCover draw them
// on a page.

const SORA = '"Sora Variable", "Segoe UI Variable Display", "Segoe UI", sans-serif';

function glow(ctx: CanvasRenderingContext2D, s: number, x: number, y: number, r: number, colour: string, edge: string): void {
  const g = ctx.createRadialGradient(x * s, y * s, 0, x * s, y * s, r * s);
  g.addColorStop(0, colour);
  g.addColorStop(1, edge);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
}

function floor(ctx: CanvasRenderingContext2D, s: number, strength: number): void {
  const g = ctx.createLinearGradient(0, s * 0.42, 0, s);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
}

/** the mood shard, 200 by 200 */
const SHARD = ["M44 52 L92 52 L104 112 L86 150 Z", "M120 52 L160 52 L122 128 Z"];

function shard(ctx: CanvasRenderingContext2D, s: number, mood: Mood, x: number, y: number, size: number): void {
  const [light, mid, deep] = mood.colors;
  ctx.save();
  ctx.translate(x * s, y * s);
  ctx.scale((size * s) / 200, (size * s) / 200);
  const a = ctx.createLinearGradient(40, 40, 110, 160);
  a.addColorStop(0, light);
  a.addColorStop(0.45, mid);
  a.addColorStop(1, deep);
  const b = ctx.createLinearGradient(165, 45, 115, 140);
  b.addColorStop(0, "#fff");
  b.addColorStop(0.2, light);
  b.addColorStop(1, mid);
  ctx.lineWidth = 22;
  ctx.lineJoin = "round";
  for (const [path, fill] of [[SHARD[0], a], [SHARD[1], b]] as const) {
    ctx.fillStyle = ctx.strokeStyle = fill;
    const p = new Path2D(path);
    ctx.stroke(p);
    ctx.fill(p);
  }
  ctx.beginPath();
  ctx.arc(140, 140, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function words(ctx: CanvasRenderingContext2D, s: number, text: string, px: number, y: number): void {
  ctx.fillStyle = "#fff";
  let size = px;
  ctx.letterSpacing = "-0.045em";
  do ctx.font = `800 ${size * s}px ${SORA}`;
  while (ctx.measureText(text).width > s * 0.86 && (size *= 0.94) > 0.05);
  ctx.fillText(text, s * 0.065, y * s);
  ctx.letterSpacing = "0px";
}

export function moodArt(mood: Mood, label = "Make a mix"): Art {
  return {
    draw: {
      key: `mood:${mood.id}:${label}`,
      async paint(ctx, s) {
        const [, mid, deep] = mood.colors;
        ctx.fillStyle = "#0b0a0c";
        ctx.fillRect(0, 0, s, s);
        glow(ctx, s, 0.8, 0.24, 0.8, `${mid}c8`, `${mid}00`);
        glow(ctx, s, 0, 1, 0.75, `${deep}dd`, `${deep}00`);
        shard(ctx, s, mood, 0.36, 0.1, 0.6);
        floor(ctx, s, 0.6);
        words(ctx, s, mood.name, 0.15, 0.92);
        ctx.font = `600 ${0.055 * s}px ${SORA}`;
        ctx.fillStyle = "rgba(255,255,255,.85)";
        ctx.fillText(label, s * 0.068, s * 0.75);
      },
    },
  };
}

export function mixArt(mix: DailyMix): Art {
  if (mix.mood) return moodArt(moodById(mix.mood), "Your mix");
  const photo = mix.artists.find((a) => a.artwork)?.artwork ?? mix.tracks[0]?.artwork;
  return {
    draw: {
      key: `mix:${mix.id}:${photo ?? ""}`,
      async paint(ctx, s, load) {
        ctx.fillStyle = "#101012";
        ctx.fillRect(0, 0, s, s);
        const img = await load(photo, s);
        if (img) cover(ctx, img, 0, 0, s, s);
        const hue = mixHue(mix.id);
        glow(ctx, s, 1, 1, 0.75, `hsla(${hue},90%,52%,.62)`, `hsla(${hue},90%,52%,0)`);
        floor(ctx, s, 0.72);
        words(ctx, s, mix.title.match(/\d+$/)?.[0] ?? mix.title, 0.34, 0.92);
      },
    },
  };
}

/** a playlist: its first four covers, or its only one */
export function mosaicArt(id: string, sources: (string | undefined)[]): Art {
  const four = [...new Set(sources.filter((s): s is string => !!s))].slice(0, 4);
  if (four.length > 0 && four.length < 4) return { src: four[0] };
  if (four.length === 0) return signArt("list");
  return {
    draw: {
      key: `four:${id}:${four.join("|")}`,
      async paint(ctx, s, load) {
        const images = await Promise.all(four.map((src) => load(src, s / 2)));
        ctx.fillStyle = "#151518";
        ctx.fillRect(0, 0, s, s);
        images.forEach((img, i) => img && cover(ctx, img, ((i % 2) * s) / 2, (Math.floor(i / 2) * s) / 2, s / 2, s / 2));
      },
    },
  };
}

const SIGNS = {
  heart: "M50 82 C20 60 12 46 12 32 C12 19 22 10 33 10 C41 10 47 14 50 21 C53 14 59 10 67 10 C78 10 88 19 88 32 C88 46 80 60 50 82 Z",
  list: "M18 26 H82 M18 50 H82 M18 74 H54",
  note: "M36 74 V28 L82 17 V63 M36 74 A12 9.5 0 1 1 36 73.9 M82 63 A12 9.5 0 1 1 82 62.9",
};

/** a song's cover, or a note where the file has none */
export const songArt = (artwork: string | undefined): Art => (artwork ? { src: artwork } : signArt("note"));

/** a sign in polished metal on black, for Liked Songs, empty playlists and songs without a cover */
export function signArt(sign: keyof typeof SIGNS): Art {
  return {
    draw: {
      key: `sign:${sign}`,
      async paint(ctx, s) {
        ctx.fillStyle = "#0e0e11";
        ctx.fillRect(0, 0, s, s);
        glow(ctx, s, 0.2, 0.05, 0.95, "#454a57", "rgba(69,74,87,0)");
        const metal = ctx.createLinearGradient(20, 10, 80, 90);
        for (const [at, c] of [[0, "#cfd5e0"], [0.3, "#ffffff"], [0.55, "#b4bccb"], [0.68, "#8f99ad"], [1, "#f4f6fa"]] as const) metal.addColorStop(at, c);
        ctx.translate(s * 0.28, s * 0.29);
        ctx.scale((s * 0.44) / 100, (s * 0.44) / 100);
        ctx.shadowColor = "rgba(0,0,0,.6)";
        ctx.shadowBlur = s * 0.03;
        ctx.shadowOffsetY = s * 0.015;
        const p = new Path2D(SIGNS[sign]);
        if (sign === "heart") {
          ctx.fillStyle = metal;
          ctx.fill(p);
        } else {
          ctx.strokeStyle = metal;
          ctx.lineWidth = 9;
          ctx.lineCap = "round";
          ctx.stroke(p);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      },
    },
  };
}
