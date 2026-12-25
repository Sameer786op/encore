import type { AppIconChoice, Rewind } from "@shared/types";
import { MEDIA_SCHEME } from "@shared/types";
import { moodById } from "@shared/moods";
import { artAt } from "@/lib/art";
import { plural } from "@/lib/format";
import logoBlack from "@/assets/logo-black.png?inline";
import logoWhite from "@/assets/logo-white.png?inline";
import { monthName, periodName } from "./store";

// Draws the share picture: 1080×1920, the size of an Instagram story. It looks like the story's own cards:
// near black, lit by the signature colours, film grain, Sora for the big type. What matters sits between
// the parts Instagram covers at the top (who posted) and the bottom (the reply bar).

const W = 1080;
const H = 1920;
const PAD = 84;
const SORA = '"Sora Variable", "Segoe UI Variable Display", "Segoe UI", sans-serif';
const BODY = '"Manrope Variable", "Segoe UI Variable Text", "Segoe UI", sans-serif';
const SNOW = "#f6efe9";

type Ctx = CanvasRenderingContext2D;

/** the accent's gradient (for the words), or the colours that light the plate behind them */
function accentColors(kind: "ramp" | "glow"): [string, string, string] {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return kind === "ramp" ? [read("--ramp-1", "#f5f7fb"), read("--ramp-2", "#aab4c8"), read("--ramp-3", "#66718a")] : [read("--glow-1", "#59627a"), read("--glow-2", "#454d61"), read("--glow-3", "#2f3648")];
}

/** #rrggbb with an alpha, as rgba() */
function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return `rgba(255,255,255,${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), 8000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

/** a cover at about the size it's drawn, through the app's image proxy so the canvas can be saved */
function cover(src: string | undefined, px: number): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  const sized = artAt(src, px);
  return loadImage(sized.startsWith(`${MEDIA_SCHEME}:`) ? sized : `${MEDIA_SCHEME}://image/?u=${encodeURIComponent(sized)}`);
}

/** text cut with an ellipsis to fit */
function fit(ctx: Ctx, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid).trimEnd() + "…").width <= width) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + "…";
}

/** the biggest font size up to `max` at which the text fits the width */
function sizeToFit(ctx: Ctx, text: string, font: (size: number) => string, max: number, width: number): number {
  let size = max;
  ctx.font = font(size);
  while (size > 40 && ctx.measureText(text).width > width) {
    size -= 4;
    ctx.font = font(size);
  }
  return size;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** a cover filling a rounded square, cropped like object-fit: cover */
function drawCover(ctx: Ctx, img: HTMLImageElement | null, x: number, y: number, size: number, radius: number): void {
  ctx.save();
  roundRect(ctx, x, y, size, size, radius);
  ctx.clip();
  if (img) {
    const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, x + (size - w) / 2, y + (size - h) / 2, w, h);
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
  // a hairline, like the app's covers
  ctx.save();
  roundRect(ctx, x + 0.5, y + 0.5, size - 1, size - 1, radius);
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function grain(): HTMLCanvasElement {
  const tile = document.createElement("canvas");
  tile.width = 220;
  tile.height = 220;
  const t = tile.getContext("2d")!;
  const image = t.createImageData(220, 220);
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
    image.data[i + 3] = Math.random() < 0.5 ? 0 : Math.round(Math.random() * 46);
  }
  t.putImageData(image, 0, 0);
  return tile;
}

function rampFill(ctx: Ctx, ramp: [string, string, string], x: number, y: number, width: number, size: number): CanvasGradient {
  const g = ctx.createLinearGradient(x, y - size, x + Math.max(width, 1), y);
  g.addColorStop(0, ramp[0]);
  g.addColorStop(0.55, ramp[1]);
  g.addColorStop(1, ramp[2]);
  return g;
}

/** the share picture for a month's highlights or a year's Wrap, as a PNG */
export async function drawShareCard(data: Rewind, icon: AppIconChoice): Promise<Blob> {
  const year = data.month === 0;
  const ramp = accentColors("ramp");
  const glow = accentColors("glow");
  await Promise.all([document.fonts.load(`700 100px ${SORA}`), document.fonts.load(`300 100px ${SORA}`), document.fonts.load(`700 40px ${BODY}`), document.fonts.load(`600 40px ${BODY}`)]);
  const songs = data.topSongs.slice(0, 5);
  const [logo, big, ...covers] = await Promise.all([loadImage(icon === "black" ? logoBlack : logoWhite), cover(songs[0]?.track?.artwork, 600), ...songs.map((s) => cover(s.track?.artwork, 200))]);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.textBaseline = "alphabetic";

  // the ground: near black, lit from three corners, with grain
  ctx.fillStyle = "#08080a";
  ctx.fillRect(0, 0, W, H);
  for (const [cx, cy, r, color, alpha] of [
    [W, 0, 1150, glow[1], 0.5],
    [0, H, 1350, glow[0], 0.68],
    [W, H, 820, glow[2], 0.36],
  ] as const) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, withAlpha(color, alpha));
    g.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = ctx.createPattern(grain(), "repeat")!;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // the month's number or the year, huge and faint, along the bottom edge below everything else
  ctx.save();
  ctx.font = `700 ${year ? 520 : 760}px ${SORA}`;
  ctx.letterSpacing = year ? "-30px" : "-50px";
  ctx.textAlign = "right";
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 3;
  ctx.strokeText(year ? String(data.year) : String(data.month).padStart(2, "0"), W + 60, H + (year ? 110 : 260));
  ctx.restore();

  // who made it
  if (logo) ctx.drawImage(logo, PAD, 116, 60, 60);
  ctx.font = `700 25px ${BODY}`;
  ctx.letterSpacing = "7px";
  ctx.fillStyle = "rgba(246,239,233,0.78)";
  ctx.fillText(year ? "VYSE WRAP" : "VYSE HIGHLIGHTS", PAD + 80, 157);
  ctx.letterSpacing = "0px";
  ctx.font = `700 30px ${BODY}`;
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(246,239,233,0.6)";
  ctx.fillText(String(data.year), W - PAD, 158);
  ctx.textAlign = "left";

  // the title: the month, or the year
  const title = periodName(data.year, data.month);
  ctx.letterSpacing = "-8px";
  const titleSize = sizeToFit(ctx, title, (s) => `700 ${s}px ${SORA}`, year ? 230 : 184, W - 2 * PAD);
  ctx.fillStyle = SNOW;
  ctx.fillText(title, PAD - 6, 400);
  ctx.letterSpacing = "-2px";
  ctx.font = `300 70px ${SORA}`;
  const subtitle = year ? "wrapped up" : String(data.year);
  ctx.fillStyle = rampFill(ctx, ramp, PAD, 490, ctx.measureText(subtitle).width, 70);
  ctx.fillText(subtitle, PAD, titleSize > 150 ? 492 : 480);

  // the song of the month or year, its cover tilted in the corner
  const bigSize = 300;
  const bx = W - PAD - bigSize;
  const by = 528;
  ctx.save();
  ctx.translate(bx + bigSize / 2, by + bigSize / 2);
  ctx.rotate((5 * Math.PI) / 180);
  ctx.translate(-bigSize / 2, -bigSize / 2);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.8)";
  ctx.shadowBlur = 70;
  ctx.shadowOffsetY = 34;
  roundRect(ctx, 0, 0, bigSize, bigSize, 38);
  ctx.fillStyle = "#1a110d";
  ctx.fill();
  ctx.restore();
  drawCover(ctx, big, 0, 0, bigSize, 38);
  ctx.restore();

  // how long
  const minutes = Math.round(data.totals.ms / 60_000).toLocaleString();
  ctx.letterSpacing = "-9px";
  const minutesSize = sizeToFit(ctx, minutes, (s) => `700 ${s}px ${SORA}`, 196, bx - PAD - 40);
  ctx.fillStyle = rampFill(ctx, ramp, PAD, 740, ctx.measureText(minutes).width, minutesSize);
  ctx.fillText(minutes, PAD - 4, 742);
  ctx.letterSpacing = "0px";
  ctx.font = `600 40px ${BODY}`;
  ctx.fillStyle = "rgba(246,239,233,0.72)";
  ctx.fillText(year ? "minutes of music" : "minutes", PAD, 806);

  // the top songs
  ctx.font = `700 23px ${BODY}`;
  ctx.letterSpacing = "6px";
  ctx.fillStyle = "rgba(246,239,233,0.5)";
  ctx.fillText(year ? `TOP SONGS OF ${data.year}` : "TOP SONGS", PAD, 905);
  ctx.letterSpacing = "0px";
  songs.forEach((song, i) => {
    const top = 934 + i * 112;
    ctx.font = `700 44px ${SORA}`;
    ctx.textAlign = "center";
    ctx.fillStyle = i === 0 ? rampFill(ctx, ramp, PAD, top + 72, 50, 44) : "rgba(246,239,233,0.45)";
    ctx.fillText(String(i + 1), PAD + 22, top + 72);
    ctx.textAlign = "left";
    drawCover(ctx, covers[i] ?? null, PAD + 66, top + 8, 92, 18);
    const x = PAD + 66 + 92 + 28;
    const width = W - PAD - x;
    ctx.font = `700 40px ${BODY}`;
    ctx.fillStyle = SNOW;
    ctx.fillText(fit(ctx, song.title, width), x, top + 50);
    ctx.font = `600 30px ${BODY}`;
    ctx.fillStyle = "rgba(246,239,233,0.58)";
    ctx.fillText(fit(ctx, song.artist, width), x, top + 92);
  });

  // three numbers along the bottom
  const lineY = 1536;
  ctx.fillStyle = "rgba(246,239,233,0.12)";
  ctx.fillRect(PAD, lineY, W - 2 * PAD, 2);
  const mood = data.moods[0] ? moodById(data.moods[0].id) : null;
  const months = data.months ?? [];
  const peak = months.length ? months.indexOf(Math.max(...months)) : -1;
  const stats: { label: string; value: string; dot?: string }[] = year
    ? [
        { label: "TOP ARTIST", value: data.topArtists[0]?.name ?? "—" },
        { label: "LONGEST RUN", value: data.streak ? plural(data.streak.days, "day") : "—" },
        { label: "TOP MONTH", value: peak >= 0 && months[peak] > 0 ? monthName(data.year, peak + 1) : "—" },
      ]
    : [
        { label: "TOP ARTIST", value: data.topArtists[0]?.name ?? "—" },
        { label: "MOOD", value: mood?.name ?? "Mixed", dot: mood?.colors[1] },
        { label: "LISTENED", value: plural(data.totals.days, "day") },
      ];
  const column = (W - 2 * PAD) / 3;
  stats.forEach((stat, i) => {
    const x = PAD + i * column;
    ctx.font = `700 20px ${BODY}`;
    ctx.letterSpacing = "5px";
    ctx.fillStyle = "rgba(246,239,233,0.45)";
    ctx.fillText(stat.label, x, lineY + 52);
    ctx.letterSpacing = "0px";
    ctx.font = `700 36px ${BODY}`;
    ctx.fillStyle = SNOW;
    let vx = x;
    if (stat.dot) {
      ctx.save();
      ctx.fillStyle = stat.dot;
      ctx.beginPath();
      ctx.arc(x + 9, lineY + 92, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      vx = x + 28;
    }
    ctx.fillText(fit(ctx, stat.value, column - (vx - x) - 24), vx, lineY + 104);
  });

  ctx.font = `600 24px ${BODY}`;
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(246,239,233,0.4)";
  ctx.fillText("Made with Vyse Music", W / 2, 1700);

  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the picture"))), "image/png"));
}
