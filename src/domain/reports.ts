import { ageOf, addDays, daysBetween } from './dates';
import { brokenPercent, layingPercent } from './eggs';
import { targetAt, type Target } from './health';

// The formulas of the reports. The server sends numbers for each batch, house and day (app.report_rows), nothing worked out.

export interface ReportRow {
  day: string;
  batch_id: string;
  house_id: string;
  birds_start: number;
  birds_end: number;
  /** Birds the day counts for: those left in the evening, or those there in the morning when the house was emptied. */
  birds: number;
  placed: number;
  moved_in: number;
  moved_out: number;
  died: number;
  culled: number;
  removed: number;
  adjusted: number;
  good: number;
  broken: number;
  dirty: number;
  egg_records: number;
  egg_weight: number | null;
  checked: boolean;
  feed_kg: number | null;
  water_l: number | null;
}

export interface BatchTotals {
  id: string;
  code: string;
  breed_id: string;
  breed: string | null;
  source: string | null;
  arrival_type: 'day_old' | 'month_old';
  hatch_date: string;
  hatch_date_estimated: boolean;
  arrival_date: string;
  closed_date: string | null;
  placed: number;
  live: number;
  died: number;
  culled: number;
  removed: number;
  birds_week5: number | null;
  died_week5: number | null;
  eggs: number;
  broken: number;
  first_egg: string | null;
  hens_housed: number | null;
  feed_kg: number;
  lay_feed_kg: number;
  lay_eggs: number;
  egg_weight: number | null;
  weight: { date: string; grams: number } | null;
  purpose: 'eggs' | 'meat' | null;
  market_weight_g: number | null;
  arrival_weight_g: number | null;
  /** Meat batches only: each day birds were weighed, every house together. */
  weigh_ins: { date: string; birds: number; average_g: number }[] | null;
  sold: number;
  sold_kg: number;
  isolated: number;
  recovered: number;
  lost_isolated: number;
}

export interface Dose { date: string; batch_id: string; house_id: string | null; title: string | null; medicine: string; category: string; lot: string | null; birds: number; eggs_until: string | null }
export interface TreatmentLine { batch_id: string; medicine: string; category: string; reason: string; dose: string | null; route: string | null; start: string; end: string; status: string; eggs_until: string | null; meat_until: string | null; vet: string | null }
export interface WeightLine { date: string; batch_id?: string; house_id?: string | null; birds: number; grams: number }

export interface FarmReport {
  from: string;
  to: string;
  today: string;
  rows: ReportRow[];
  houses: { id: string; name: string }[];
  batches: BatchTotals[];
  doses: Dose[];
  treatments: TreatmentLine[];
  weights: WeightLine[];
  tasks: { title: string; type: string; due: string; done: string | null; batch_id: string | null; house_id: string | null; reason: string | null; result: 'done' | 'late' | 'missed' | 'skipped' }[];
  manure: { date: string; house_id: string; quantity: number; unit: string; storage: string | null; destination: string | null }[];
  feed: { name: string; received: number; used: number; wasted: number; stock: number }[];
  eggs_out: { type: 'out' | 'broken' | 'discarded' | 'adjusted_down' | 'adjusted_up'; destination: string | null; eggs: number }[];
  egg_stock: { available: number; on_hold: number };
}

export interface BatchReport {
  farm: string;
  from: string;
  to: string;
  today: string;
  warning: string | null;
  batch: BatchTotals;
  houses: { id: string; name: string }[];
  rows: ReportRow[];
  doses: Dose[];
  treatments: TreatmentLine[];
  prior: { date: string; medicine: string }[];
  plan: { title: string; due: string | null; status: string; reason: string | null }[];
  weights: WeightLine[];
  advice: { date: string; vet: string | null; channel: string; advice: string }[];
}

/** Feed used ÷ (eggs ÷ 12) */
export const feedPerDozen = (feedKg: number, eggs: number) => (feedKg > 0 && eggs > 0 ? feedKg / (eggs / 12) : null);
/** Feed used ÷ egg mass. Nothing without weighed eggs. */
export const feedConversion = (feedKg: number, eggs: number, eggGrams: number | null) =>
  feedKg > 0 && eggs > 0 && eggGrams ? feedKg / ((eggs * eggGrams) / 1000) : null;
export const mortality = (died: number, birds: number | null) => (birds && birds > 0 ? (died / birds) * 100 : null);
export const perHenHoused = (eggs: number, hens: number | null) => (hens && hens > 0 ? eggs / hens : null);

const sum = (rows: ReportRow[], of: (r: ReportRow) => number | null) => rows.reduce((n, r) => n + (of(r) ?? 0), 0);
export const eggsOf = (r: ReportRow) => r.good + r.broken + r.dirty;

export interface Figures {
  birds: number;
  died: number;
  culled: number;
  good: number;
  broken: number;
  dirty: number;
  eggs: number;
  brokenPct: number | null;
  /** Over the days with eggs on record. A day without any was most likely not written down. */
  laying: number | null;
  layingGuide: number | null;
  feedKg: number;
  /** Grams for each bird and day, over the days with feed on record. */
  feedG: number | null;
  feedGuide: number | null;
  perDozen: number | null;
  conversion: number | null;
  eggWeight: number | null;
  waterL: number;
  /** Days on which a house with birds has no daily record. */
  missing: number;
}

export interface Guide {
  batches: Map<string, { hatch_date: string; breed_id: string }>;
  targets: Map<string, Target[]>;
  today: string;
}

/** Everything about a set of rows: a day, a week, a house or the whole period. */
export function figures(rows: ReportRow[], guide: Guide): Figures {
  const laying = rows.filter((r) => r.egg_records > 0);
  const fed = rows.filter((r) => r.feed_kg && r.birds > 0);
  const both = laying.filter((r) => r.feed_kg);
  const weighed = rows.filter((r) => r.egg_weight);
  const eggWeight = weighed.length ? sum(weighed, (r) => r.egg_weight) / weighed.length : null;
  const last = rows.reduce((day, r) => (r.day > day ? r.day : day), '');
  const wanted = (of: ReportRow[], measure: 'laying_pct' | 'feed_g_min') => {
    let birds = 0;
    let total = 0;
    for (const r of of) {
      const batch = guide.batches.get(r.batch_id);
      const value = batch && targetAt(guide.targets.get(batch.breed_id) ?? [], measure, ageOf(batch.hatch_date, r.day).days);
      if (value === null || value === undefined) continue;
      birds += r.birds;
      total += value * r.birds;
    }
    return birds > 0 ? total / birds : null;
  };
  const eggs = sum(rows, eggsOf);
  return {
    birds: sum(rows.filter((r) => r.day === last), (r) => r.birds_end),
    died: sum(rows, (r) => r.died),
    culled: sum(rows, (r) => r.culled),
    good: sum(rows, (r) => r.good),
    broken: sum(rows, (r) => r.broken),
    dirty: sum(rows, (r) => r.dirty),
    eggs,
    brokenPct: brokenPercent(sum(rows, (r) => r.broken), eggs),
    laying: layingPercent(sum(laying, eggsOf), sum(laying, (r) => r.birds)),
    layingGuide: wanted(laying, 'laying_pct'),
    feedKg: sum(rows, (r) => r.feed_kg),
    feedG: fed.length ? (sum(fed, (r) => r.feed_kg) * 1000) / sum(fed, (r) => r.birds) : null,
    feedGuide: wanted(fed, 'feed_g_min'),
    perDozen: feedPerDozen(sum(both, (r) => r.feed_kg), sum(both, eggsOf)),
    conversion: feedConversion(sum(both, (r) => r.feed_kg), sum(both, eggsOf), eggWeight),
    eggWeight,
    waterL: sum(rows, (r) => r.water_l),
    missing: rows.filter((r) => !r.checked && r.birds_start > 0 && r.day < guide.today).length,
  };
}

/** Days up to a month, weeks beyond it. Weeks are counted from the first day of the period. */
export const stepOf = (from: string, to: string) => (daysBetween(from, to) <= 31 ? 1 : 7);

export function periods(rows: ReportRow[], from: string, to: string, step = stepOf(from, to)) {
  const found: { from: string; to: string; rows: ReportRow[] }[] = [];
  for (let day = from; day <= to; day = addDays(day, step)) {
    const end = addDays(day, step - 1);
    found.push({ from: day, to: end < to ? end : to, rows: [] });
  }
  for (const r of rows) found[Math.floor(daysBetween(from, r.day) / step)]?.rows.push(r);
  return found;
}

/** The week of life a day belongs to. The first seven days are week 1. */
export const weekOfLife = (hatchDate: string, day: string) => ageOf(hatchDate, day).weeks + 1;

export type Cell = string | number | null | undefined;
/** For Excel and Sheets. Text that looks like a formula is kept as text. */
export function toCsv(head: string[], lines: Cell[][]): string {
  const cell = (v: Cell) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(Math.round(v * 100) / 100);
    const text = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `\uFEFF${[head, ...lines].map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** A round step, so that the grid has three to five lines. */
export function scale(max: number, min = 0, whole = false) {
  const span = Math.max(max - min, 1e-6);
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((s) => span / s <= 4.5 && (!whole || Number.isInteger(s))) ?? power * 10;
  const from = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let i = 0; from + i * step < max + step * 0.999; i++) ticks.push(Number((from + i * step).toPrecision(10)));
  if (ticks.length < 2) ticks.push(from + step);
  return ticks;
}
