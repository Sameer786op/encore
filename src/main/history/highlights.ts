import type { DatabaseSync } from "node:sqlite";
import type { HighlightSummary, Rewind } from "@shared/types";

// Highlights: on the 1st of each month Vyse Music tells the month that just ended, and on 31 December
// the whole year, the Wrap. Each is made once from your history and kept as it was made, so it reads the
// same whenever it's opened. A month missed because the computer was off is made the next time Vyse
// Music runs (and older missed months quietly, without a notification). The Wrap is made on the 31st
// and keeps counting through that day; the first run in the new year settles it.

/** a Wrap still being counted is brought up to date when it's older than this */
const COUNTING_STALE_MS = 15 * 60_000;

interface Row {
  period: string;
  made_at: string;
  final: number;
  data: string;
  seen_at: string | null;
  notified_at: string | null;
}

export interface HighlightsOptions {
  /** the time now (a test clock can stand in) */
  now(): Date;
  /** every month with any listening, as { year, month 1–12 }, the current one included */
  months(): { year: number; month: number }[];
  /** the story for a month (1–12), or for a whole year (month 0) */
  make(year: number, month: number): Promise<Rewind>;
  /** tell the person a new one is ready */
  notify(highlight: HighlightSummary, story: Rewind): void;
  changed(list: HighlightSummary[]): void;
}

export const periodOf = (year: number, month: number) => (month === 0 ? String(year) : `${year}-${String(month).padStart(2, "0")}`);

export function parsePeriod(period: string): { year: number; month: number } | null {
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(period);
  if (!m) return null;
  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : 0;
  return month >= 0 && month <= 12 && (m[2] === undefined || month >= 1) ? { year, month } : null;
}

function summary(row: Row): HighlightSummary {
  const story = JSON.parse(row.data) as Rewind;
  return {
    period: row.period,
    year: story.year,
    month: story.month,
    ms: story.totals.ms,
    plays: story.totals.plays,
    madeAt: row.made_at,
    final: row.final === 1,
    seen: row.seen_at !== null,
    artwork: story.topSongs
      .map((s) => s.track?.artwork)
      .filter((a): a is string => !!a)
      .slice(0, 5),
  };
}

/** newest first; a year's Wrap before that year's months */
const order = (a: HighlightSummary, b: HighlightSummary) => b.year - a.year || (b.month || 13) - (a.month || 13);

export class Highlights {
  private running: Promise<void> | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly options: HighlightsOptions,
  ) {}

  private rows(): Row[] {
    return this.db.prepare("SELECT period, made_at, final, data, seen_at, notified_at FROM highlights").all() as unknown as Row[];
  }

  private row(period: string): Row | undefined {
    return this.db.prepare("SELECT period, made_at, final, data, seen_at, notified_at FROM highlights WHERE period = ?").get(period) as Row | undefined;
  }

  list(): HighlightSummary[] {
    return this.rows().map(summary).sort(order);
  }

  /** the story to show, marked seen; a Wrap still being counted on its day is brought up to date first */
  async open(period: string): Promise<Rewind> {
    if (!parsePeriod(period)) throw new Error("Expected a month or a year");
    // a check that's under way may be making this one right now
    await this.running;
    let row = this.row(period);
    if (!row) throw new Error("These highlights aren't ready yet");
    if (row.final === 0 && this.stale(row) && this.stillCounting(period)) {
      await this.save(period, await this.options.make(Number(period), 0), false);
      row = this.row(period)!;
    }
    if (row.seen_at === null) {
      this.db.prepare("UPDATE highlights SET seen_at = ? WHERE period = ?").run(this.options.now().toISOString(), period);
      this.options.changed(this.list());
    }
    return JSON.parse(row.data) as Rewind;
  }

  /** put it away from Home without opening it */
  seen(period: string): void {
    const result = this.db.prepare("UPDATE highlights SET seen_at = ? WHERE period = ? AND seen_at IS NULL").run(this.options.now().toISOString(), period);
    if (Number(result.changes) > 0) this.options.changed(this.list());
  }

  /** forget them all, with the history they came from */
  clear(): void {
    this.db.exec("DELETE FROM highlights");
    this.options.changed([]);
  }

  /** make whatever is due; safe to call often (at start, at midnight, after sleep, when the window opens) */
  check(): Promise<void> {
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  private stale(row: Row): boolean {
    return this.options.now().getTime() - Date.parse(row.made_at) > COUNTING_STALE_MS;
  }

  /** a year's Wrap is counted on 31 December of that year only */
  private stillCounting(period: string): boolean {
    const now = this.options.now();
    return now.getFullYear() === Number(period) && now.getMonth() === 11 && now.getDate() === 31;
  }

  private async save(period: string, story: Rewind, final: boolean, seen = false): Promise<Row> {
    const now = this.options.now().toISOString();
    this.db
      .prepare(
        `INSERT INTO highlights (period, made_at, final, data, seen_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(period) DO UPDATE SET made_at = excluded.made_at, final = excluded.final, data = excluded.data`,
      )
      .run(period, now, final ? 1 : 0, JSON.stringify(story), seen ? now : null);
    return this.row(period)!;
  }

  private tell(row: Row, story: Rewind): void {
    if (row.notified_at !== null) return;
    this.db.prepare("UPDATE highlights SET notified_at = ? WHERE period = ?").run(this.options.now().toISOString(), row.period);
    this.options.notify(summary(row), story);
  }

  private async run(): Promise<void> {
    const now = this.options.now();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const lastMonth = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
    const have = new Map(this.rows().map((r) => [r.period, r]));
    const listened = this.options.months();
    let changed = false;

    // months that are over, oldest first, so the newest is told last
    const over = listened.filter((m) => m.year < year || (m.year === year && m.month < month)).sort((a, b) => a.year - b.year || a.month - b.month);
    for (const m of over) {
      const period = periodOf(m.year, m.month);
      if (have.has(period)) continue;
      const fresh = m.year === lastMonth.year && m.month === lastMonth.month;
      const story = await this.options.make(m.year, m.month);
      const row = await this.save(period, story, true, !fresh);
      changed = true;
      if (fresh) this.tell(row, story);
    }

    // years: earlier ones settled, this one counted on its last day
    const years = [...new Set(listened.map((m) => m.year))].sort((a, b) => a - b);
    for (const y of years) {
      const period = periodOf(y, 0);
      const row = have.get(period);
      if (y < year) {
        if (row?.final === 1) continue;
        const story = await this.options.make(y, 0);
        // a Wrap counted on the 31st is settled without telling again; one missed is told in January only
        const fresh = !row && y === year - 1 && month === 1;
        const saved = await this.save(period, story, true, !row && !fresh);
        changed = true;
        if (fresh) this.tell(saved, story);
      } else if (y === year && this.stillCounting(period) && (!row || this.stale(row))) {
        const story = await this.options.make(y, 0);
        const saved = await this.save(period, story, false);
        changed = true;
        this.tell(saved, story);
      }
    }

    if (changed) this.options.changed(this.list());
  }
}
