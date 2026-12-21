// QR codes (ISO/IEC 18004), just enough for a short web address: byte mode, error correction level M,
// versions 1 to 6, whichever of the eight masks scores best. qrModules() gives the grid, true for dark;
// draw it with a light border of 4 modules.

/** per version (1–6) at level M: all codewords, blocks, and error correction codewords per block */
const LEVEL_M = [null, { total: 26, blocks: 1, ec: 10 }, { total: 44, blocks: 1, ec: 16 }, { total: 70, blocks: 1, ec: 26 }, { total: 100, blocks: 2, ec: 18 }, { total: 134, blocks: 2, ec: 24 }, { total: 172, blocks: 4, ec: 16 }] as const;

/** the format's error correction bits for level M */
const LEVEL_M_BITS = 0;

/** GF(256) multiplication, modulo x^8 + x^4 + x^3 + x^2 + 1 */
function multiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

/** the Reed–Solomon generator for `degree` error codewords, highest power first, its leading 1 left out */
function divisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = multiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = multiply(root, 0x02);
  }
  return result;
}

/** the error correction codewords for one block of data codewords */
export function errorCodewords(data: readonly number[], degree: number): number[] {
  const gen = divisor(degree);
  const result = new Array<number>(degree).fill(0);
  for (const b of data) {
    const factor = b ^ (result.shift() as number);
    result.push(0);
    gen.forEach((coef, i) => (result[i] ^= multiply(coef, factor)));
  }
  return result;
}

/** the 15 format bits for level M and a mask */
export function formatBits(mask: number): number {
  const data = (LEVEL_M_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

const dataCodewords = (version: number) => LEVEL_M[version]!.total - LEVEL_M[version]!.blocks * LEVEL_M[version]!.ec;

/** the codewords for `bytes`, error correction included, interleaved in the order they're drawn */
export function codewords(bytes: Uint8Array, version: number): number[] {
  const { blocks, ec } = LEVEL_M[version]!;
  const capacity = dataCodewords(version);
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4); // byte mode
  put(bytes.length, 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((v, bit) => (v << 1) | bit, 0));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  // every block holds the same number of data codewords in versions 1 to 6
  const size = capacity / blocks;
  const split = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
  const checks = split.map((block) => errorCodewords(block, ec));
  const out: number[] = [];
  for (let i = 0; i < size; i++) for (const block of split) out.push(block[i]);
  for (let i = 0; i < ec; i++) for (const check of checks) out.push(check[i]);
  return out;
}

/** the smallest version that holds this many bytes, or 0 when none of 1–6 does */
export function versionFor(length: number): number {
  for (let v = 1; v <= 6; v++) if (4 + 8 + length * 8 <= dataCodewords(v) * 8) return v;
  return 0;
}

const maskAt = (mask: number, x: number, y: number): boolean => {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
};

/** how badly a finished symbol might scan: the standard's four penalty rules */
function penalty(grid: boolean[][]): number {
  const n = grid.length;
  let score = 0;
  const lines: boolean[][] = [];
  for (let i = 0; i < n; i++) {
    lines.push(grid[i]);
    lines.push(grid.map((row) => row[i]));
  }
  for (const line of lines) {
    // runs of five or more alike
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    // the finder's 1:1:3:1:1 with four light modules on one side
    const text = line.map((d) => (d ? "1" : "0")).join("");
    for (const pattern of ["10111010000", "00001011101"]) {
      for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40;
    }
  }
  // 2x2 blocks alike
  for (let y = 0; y + 1 < n; y++) {
    for (let x = 0; x + 1 < n; x++) {
      const c = grid[y][x];
      if (c === grid[y][x + 1] && c === grid[y + 1][x] && c === grid[y + 1][x + 1]) score += 3;
    }
  }
  // far from half dark
  const dark = grid.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  score += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

/** the QR code for `text` (UTF-8), as rows of modules, true for dark */
export function qrModules(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = versionFor(bytes.length);
  if (!version) throw new Error("Too long for a QR code here");
  const size = 17 + 4 * version;
  const grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    grid[y][x] = dark;
    fixed[y][x] = true;
  };

  // timing lines
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // the three finders, each with its light border
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  // the one alignment pattern of versions 2 to 6
  if (version >= 2) {
    const c = size - 7;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // the format bits' places (filled in for real once the mask is chosen), and the module that's always dark
  const drawFormat = (bits: number) => {
    const bit = (i: number) => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);

  // the data, two columns at a time, up and down from the right, skipping the timing column
  const words = codewords(bytes, version);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (fixed[y][x]) continue;
        // what's left after the last codeword (the remainder bits) stays light
        if (i < words.length * 8) grid[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
        i++;
      }
    }
  }

  const applyMask = (mask: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && maskAt(mask, x, y)) grid[y][x] = !grid[y][x];
  };
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    drawFormat(formatBits(mask));
    const score = penalty(grid);
    if (score < bestScore) {
      best = mask;
      bestScore = score;
    }
    applyMask(mask); // masking twice undoes it
  }
  applyMask(best);
  drawFormat(formatBits(best));
  return grid;
}
