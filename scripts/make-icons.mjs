// Makes every icon from the two Vyse Music logo pictures, the same tile in white and in black
// (resources/logo-white.webp and logo-black.webp): the desktop app icons (white is the one the
// program ships with, black is picked in Settings → Appearance), the logo in the app, the
// Microsoft Store logos, and the iPhone app icons (full-bleed, since iOS rounds the corners itself).
// Run with Electron so we get a real canvas: npm run icons
import { app, BrowserWindow } from "electron";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const picture = (name) => `data:image/webp;base64,${readFileSync(join(root, `resources/logo-${name}.webp`)).toString("base64")}`;

// where the tile sits in both 1024 × 1024 pictures, its corner radius, and how far in its bevelled rim ends
const TILE = { x: 171, y: 171, size: 682, radius: 133, rim: 20 };

// [file name, width, height, how much of the height the app icon fills]
const store = [];
const scaled = (name, w, h, fill, scales) => scales.forEach((s) => store.push([`${name}.scale-${s}.png`, Math.round((w * s) / 100), Math.round((h * s) / 100), fill]));
scaled("StoreLogo", 50, 50, 1, [100, 125, 150, 200, 400]);
scaled("Square44x44Logo", 44, 44, 1, [100, 125, 150, 200, 400]);
scaled("Square150x150Logo", 150, 150, 0.66, [100, 125, 150, 200, 400]);
scaled("Wide310x150Logo", 310, 150, 0.66, [100, 125, 150, 200, 400]);
scaled("SmallTile", 71, 71, 0.66, [100, 125, 150, 200, 400]);
scaled("LargeTile", 310, 310, 0.66, [100, 125, 150, 200, 400]);
// the taskbar and Start list, drawn without a coloured plate behind
for (const size of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]) {
  for (const kind of ["", "_altform-unplated", "_altform-lightunplated"]) store.push([`Square44x44Logo.targetsize-${size}${kind}.png`, size, size, 1]);
}

// runs in the page
async function draw(sources, TILE, store) {
  const load = async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    if (img.naturalWidth !== 1024 || img.naturalHeight !== 1024) throw new Error("the logo pictures should be 1024 × 1024");
    return img;
  };
  const white = await load(sources.white);
  const black = await load(sources.black);
  const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
  const png = (c) => c.toDataURL("image/png").split(",")[1];

  // big pictures shrink in halves, so small icons stay smooth instead of grainy
  const shrink = (source, size) => {
    let c = source;
    while (c.width / 2 >= size * 1.5) {
      const half = canvas(Math.round(c.width / 2), Math.round(c.height / 2));
      const ctx = half.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(c, 0, 0, half.width, half.height);
      c = half;
    }
    const out = canvas(size, size);
    const ctx = out.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(c, 0, 0, size, size);
    return out;
  };

  // the tile alone, rim and all, its corners clear: for Windows, which draws icons as they are.
  // margin leaves room round it for a soft shadow
  const cutout = (img, size, margin) => {
    const c = canvas(size, size);
    const ctx = c.getContext("2d");
    const s = size * (1 - margin * 2);
    const x = (size - s) / 2;
    const y = x - size * margin * 0.25;
    // a hair inside the tile's edge, so none of the background around it shows as a fringe
    const k = s / (TILE.size - 4);
    const shape = new Path2D();
    shape.roundRect(x, y, s, s, (TILE.radius - 2) * k);
    if (margin > 0) {
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.32)";
      ctx.shadowBlur = size * 0.03;
      ctx.shadowOffsetY = size * 0.014;
      ctx.fillStyle = "#777";
      ctx.fill(shape);
      ctx.restore();
    }
    ctx.save();
    ctx.clip(shape);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, TILE.x + 2, TILE.y + 2, TILE.size - 4, TILE.size - 4, x, y, s, s);
    ctx.restore();
    return c;
  };

  // the tile's face edge to edge, without its rim: for iOS, which rounds the corners itself.
  // The tile's own rounded corners fall outside iOS's, so they're painted the face's colour
  const fullBleed = (img, size) => {
    const c = canvas(size, size);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const from = TILE.size - TILE.rim * 2;
    const k = size / from;
    // the face's colour, from just inside the rim halfway along each side
    const probe = canvas(1024, 1024).getContext("2d", { willReadFrequently: true });
    probe.drawImage(img, 0, 0);
    const mid = TILE.x + TILE.size / 2;
    const near = TILE.x + TILE.rim + 6;
    const far = TILE.x + TILE.size - TILE.rim - 6;
    const sum = [0, 0, 0];
    for (const [px, py] of [[mid, near], [mid, far], [near, mid], [far, mid]]) {
      const d = probe.getImageData(px - 2, py - 2, 4, 4).data;
      for (let i = 0; i < d.length; i += 4) for (let ch = 0; ch < 3; ch++) sum[ch] += d[i + ch] / 64;
    }
    ctx.fillStyle = `rgb(${sum.map(Math.round).join(",")})`;
    ctx.fillRect(0, 0, size, size);
    const shape = new Path2D();
    shape.roundRect((-TILE.rim + 1) * k, (-TILE.rim + 1) * k, (TILE.size - 2) * k, (TILE.size - 2) * k, (TILE.radius - 1) * k);
    ctx.save();
    ctx.clip(shape);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, TILE.x + TILE.rim, TILE.y + TILE.rim, from, from, 0, 0, size, size);
    ctx.restore();
    return c;
  };

  const result = { files: [] };
  const add = (path, c) => result.files.push([path, png(c)]);
  for (const [name, img] of [["white", white], ["black", black]]) {
    const desktop = cutout(img, 1024, 0.04);
    add(name === "white" ? "resources/icon.png" : "resources/icon-black.png", desktop);
    if (name === "white") add("build/icon.png", desktop);
    // the logo inside the app: the tile edge to edge, the page adds its own shadow
    add(`src/renderer/src/assets/logo-${name}.png`, shrink(cutout(img, 1024, 0), 256));
    const phone = fullBleed(img, 1024);
    const ios = name === "white" ? "AppIcon" : "AppIconBlack";
    if (name === "white") add("ios/Resources/AppIcon.png", phone);
    add(`ios/Resources/${ios}60x60@2x.png`, shrink(phone, 120));
    add(`ios/Resources/${ios}60x60@3x.png`, shrink(phone, 180));
  }

  // the Store's logos, from the white icon
  const tile = cutout(white, 1024, 0.04);
  for (const [name, w, h, fill] of store) {
    const ctx = canvas(w, h).getContext("2d");
    const size = Math.round(h * fill);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(shrink(tile, size), Math.round((w - size) / 2), Math.round((h - size) / 2));
    result.files.push([`build/appx/${name}`, png(ctx.canvas)]);
  }
  return result;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html;charset=utf-8,<html><body></body></html>");
  const sources = { white: picture("white"), black: picture("black") };
  const r = await win.webContents.executeJavaScript(`(${draw.toString()})(${JSON.stringify(sources)}, ${JSON.stringify(TILE)}, ${JSON.stringify(store)})`);
  rmSync(join(root, "build/appx"), { recursive: true, force: true });
  for (const [path, data] of r.files) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), Buffer.from(data, "base64"));
  }
  console.log(`wrote ${r.files.length} icons: desktop (white and black), the logo in the app, Store logos and iPhone icons`);
  app.quit();
});
