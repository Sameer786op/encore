// A station's cover. Half of them have no logo, or one the size of a stamp, so those get a cover made here: the station's name
// over a pool of lava (or water, or whichever its name falls on), with its waves going out. A good logo is shown as it is.

interface Picture {
  type: "png" | "jpeg" | "webp" | "gif";
  width: number;
  height: number;
}

/** the kind and size of a picture, from its first bytes; null when it's something else */
export function pictureSize(b: Uint8Array): Picture | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const says = (at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (b.length < 30) return null;
  if (b[0] === 0x89 && says(1, "PNG")) return { type: "png", width: view.getUint32(16), height: view.getUint32(20) };
  if (says(0, "GIF8")) return { type: "gif", width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (says(0, "RIFF") && says(8, "WEBP")) {
    if (says(12, "VP8X")) return { type: "webp", width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (says(12, "VP8L")) return { type: "webp", width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | (b[22] >> 6)) };
    return { type: "webp", width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) {
      at++;
      continue;
    }
    const kind = b[at + 1];
    if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) return { type: "jpeg", width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    if (kind === 0xff) at++;
    else at += 2 + (kind >= 0xd0 && kind <= 0xd9 ? 0 : view.getUint16(at + 2));
  }
  return null;
}

/** a logo smaller than this looks worse than none */
const SMALL = 110;
const SIDE = 512;

/** each pool's stone, body, glow and heart */
const POOLS = [
  ["#1c0906", "#8a1f0d", "#ff5a1f", "#ffd9a0"],
  ["#170f05", "#7d4a08", "#ffae1f", "#fff0b8"],
  ["#1a0610", "#84133f", "#ff4679", "#ffcdd3"],
  ["#04131a", "#0c506c", "#2fbbe9", "#cdf6ff"],
  ["#100819", "#4a1c90", "#a865ff", "#ecd6ff"],
  ["#05150d", "#10603b", "#3ad486", "#d8ffe4"],
];

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function poolFor(name: string): string[] {
  let h = 7;
  for (const c of name) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return POOLS[h % POOLS.length];
}

/** the name in lines that fit the cover, and how big they can be */
export function setName(name: string): { lines: string[]; size: number } {
  const words = name.split(/\s+/).filter((word) => /[\p{L}\p{N}&+]/u.test(word));
  for (const [size, wide, most] of [[92, 8, 2], [78, 9.5, 3], [64, 11.5, 4], [52, 14.5, 5], [42, 18, 6]] as const) {
    const lines: string[] = [];
    for (const word of words) {
      const last = lines.at(-1);
      if (last !== undefined && [...last].length + 1 + [...word].length <= wide) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    if (lines.length <= most && lines.every((l) => [...l].length <= wide)) return { lines, size };
  }
  const short = words.reduce<string[]>((lines, word) => {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= 18) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word.length > 18 ? `${word.slice(0, 17)}…` : word);
    return lines;
  }, []);
  return { lines: short.slice(0, 6), size: 42 };
}

/** the cover as a picture that can be drawn at any size; `logo` is the station's own, if it has one */
export function stationCover(name: string, logo: Uint8Array | null): string {
  const [stone, body, glow, heart] = poolFor(name);
  const size = logo && pictureSize(logo);
  const good = size && Math.min(size.width, size.height) >= SMALL;
  const data = good ? `data:image/${size.type};base64,${Buffer.from(logo!).toString("base64")}` : "";
  const ground = `<rect width="${SIDE}" height="${SIDE}" fill="${stone}"/><rect width="${SIDE}" height="${SIDE}" fill="url(#pool)"/>`;
  const waves = [96, 168, 246, 330, 420, 516].map((r, i) => `<circle cx="424" cy="548" r="${r}" fill="none" stroke="#fff" stroke-opacity="${(0.42 - i * 0.065).toFixed(3)}" stroke-width="${(3.4 - i * 0.36).toFixed(2)}"/>`).join("");
  const light = `<rect width="${SIDE}" height="${SIDE}" fill="url(#light)"/>`;
  let inside: string;
  if (good) {
    const square = size.width / size.height;
    // near enough square, it fills the cover; a wide one stands on a white card, as most are made for white
    inside =
      square > 0.86 && square < 1.16
        ? `<image href="${data}" width="${SIDE}" height="${SIDE}" preserveAspectRatio="xMidYMid slice"/>`
        : `${ground}${waves}<rect x="62" y="122" width="388" height="268" rx="44" fill="#fff"/><image href="${data}" x="92" y="146" width="328" height="220" preserveAspectRatio="xMidYMid meet"/>`;
  } else {
    const { lines, size: font } = setName(name);
    const top = 58 + font * 0.76;
    const text = lines.map((line, i) => `<text x="44" y="${(top + i * font * 1.03).toFixed(1)}">${escape(line)}</text>`).join("");
    inside = `${ground}${waves}${light}<g font-family="'Segoe UI Variable Display','Segoe UI','Nirmala UI',sans-serif" font-weight="700" font-size="${font}" letter-spacing="${(-font * 0.035).toFixed(2)}" fill="#fff7f1">${text}</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIDE}" height="${SIDE}" viewBox="0 0 ${SIDE} ${SIDE}"><defs><radialGradient id="pool" gradientUnits="userSpaceOnUse" cx="424" cy="560" r="560"><stop offset="0" stop-color="${heart}"/><stop offset=".2" stop-color="${glow}"/><stop offset=".56" stop-color="${body}"/><stop offset="1" stop-color="${body}" stop-opacity="0"/></radialGradient><radialGradient id="light" cx=".2" cy="0" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>${inside}</svg>`;
}
