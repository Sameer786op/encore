// How Home's wall is packed: square cells, tiles that cover one, two or four of them, and covers in every gap, so
// the wall always comes out as one full rectangle.

export interface WallTile<K extends string = string> {
  key: K;
  /** in cells */
  w: number;
  h: number;
}

export interface Placed<K extends string = string> extends WallTile<K> {
  x: number;
  y: number;
}

/** cells about this wide, and how many of them make a row */
export const CELL = 178;
export const wallColumns = (width: number) => Math.max(4, Math.min(9, Math.round(width / CELL)));

/**
 * Places `tiles` in reading order, each in the first gap it fits, on rows `columns` wide; `null` stands for "a
 * cover goes about here". Gaps left at the end are for covers too, at least `covers` of them when there are that
 * many. Returns the tiles, the cells for covers in reading order, and the number of rows.
 */
export function packWall<K extends string>(tiles: (WallTile<K> | null)[], columns: number, covers: number, available: number): { placed: Placed<K>[]; gaps: { x: number; y: number }[]; rows: number } {
  const taken: boolean[][] = [];
  const free = (x: number, y: number) => !taken[y]?.[x];
  const take = (x: number, y: number, w: number, h: number) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) (taken[j] ??= [])[i] = true;
  };
  const find = (w: number, h: number) => {
    for (let y = 0; ; y++)
      for (let x = 0; x + w <= columns; x++) {
        let fits = true;
        for (let j = y; j < y + h && fits; j++) for (let i = x; i < x + w && fits; i++) fits = free(i, j);
        if (fits) return { x, y };
      }
  };
  const placed: Placed<K>[] = [];
  const gaps: { x: number; y: number }[] = [];
  for (const tile of tiles) {
    if (tile === null) {
      if (gaps.length >= available) continue;
      const at = find(1, 1);
      take(at.x, at.y, 1, 1);
      gaps.push(at);
      continue;
    }
    const wide = Math.min(tile.w, columns);
    const at = find(wide, tile.h);
    take(at.x, at.y, wide, tile.h);
    placed.push({ ...tile, w: wide, ...at });
  }
  let rows = Math.max(0, ...placed.map((p) => p.y + p.h), ...gaps.map((g) => g.y + 1));
  const area = () => placed.reduce((sum, p) => sum + p.w * p.h, 0) + gaps.length;
  while (rows * columns - area() + gaps.length < Math.min(covers, available)) rows++;
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) if (free(x, y) && gaps.length < available) (take(x, y, 1, 1), gaps.push({ x, y }));
  gaps.sort((a, b) => a.y - b.y || a.x - b.x);
  return { placed, gaps, rows };
}

/** the wall's songs once `playing` starts: it changes places with the song in the big tile; a song from elsewhere
 *  takes the big tile and the one that was there moves to the first small one */
export function wallOrder<T extends { id: string }>(order: T[], playing: T | null, limit: number): T[] {
  if (!playing || order[0]?.id === playing.id) return order.slice(0, limit);
  const at = order.findIndex((t) => t.id === playing.id);
  const next = at > 0 ? order.map((t, i) => (i === 0 ? playing : i === at ? order[0] : t)) : [playing, ...order];
  return next.slice(0, limit);
}
