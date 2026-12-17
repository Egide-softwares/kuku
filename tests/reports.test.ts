import { describe, expect, it } from 'vitest';
import { feedConversion, feedPerDozen, figures, mortality, periods, perHenHoused, scale, stepOf, toCsv, weekOfLife, type Guide, type ReportRow } from '@/domain/reports';
import { deviceLabel } from '@/lib/monitor';
import { totp } from './totp';

const row = (day: string, extra: Partial<ReportRow> = {}): ReportRow => ({
  day, batch_id: 'B', house_id: 'H', birds_start: 100, birds_end: 100, birds: 100, placed: 0, moved_in: 0, moved_out: 0, died: 0, culled: 0, removed: 0, adjusted: 0,
  good: 0, broken: 0, dirty: 0, egg_records: 0, egg_weight: null, checked: true, feed_kg: null, water_l: null, ...extra,
});
const guide: Guide = { batches: new Map(), targets: new Map(), today: '2026-12-17' };

describe('figures of a period', () => {
  it('counts a day without egg records as not written down, not as a day without eggs', () => {
    const f = figures([row('2026-12-01', { good: 78, broken: 2, egg_records: 2 }), row('2026-12-02')], guide);
    expect(f.laying).toBe(80);
    expect(f.eggs).toBe(80);
    expect(f.brokenPct).toBe(2.5);
  });
  it('weighs houses by their birds', () => {
    const f = figures([row('2026-12-01', { good: 90, egg_records: 1 }), row('2026-12-01', { house_id: 'H2', birds: 300, birds_end: 300, good: 150, egg_records: 1 })], guide);
    expect(f.laying).toBe(60);
    expect(f.birds).toBe(400);
  });
  it('compares feed and eggs only over days that have both', () => {
    const f = figures([row('2026-12-01', { feed_kg: 12 }), row('2026-12-02', { feed_kg: 12, good: 96, egg_records: 1, egg_weight: 62.5 })], guide);
    expect(f.feedG).toBe(120);
    expect(f.perDozen).toBe(1.5);
    expect(f.conversion).toBe(2);
  });
  it('misses a record only for a day that is over', () => {
    expect(figures([row('2026-12-16', { checked: false }), row('2026-12-17', { checked: false })], guide).missing).toBe(1);
  });
  it('has no answer instead of a wrong one when something is not known', () => {
    const f = figures([], guide);
    expect([f.laying, f.feedG, f.perDozen, f.conversion, f.brokenPct]).toEqual([null, null, null, null, null]);
    expect([feedPerDozen(10, 0), feedConversion(10, 100, null), mortality(3, 0), perHenHoused(100, null)]).toEqual([null, null, null, null]);
  });
});

it('puts long periods into weeks', () => {
  expect(stepOf('2026-12-01', '2026-12-31')).toBe(1);
  expect(stepOf('2026-11-01', '2026-12-31')).toBe(7);
  const weeks = periods([row('2026-12-01'), row('2026-12-07'), row('2026-12-08')], '2026-12-01', '2026-12-10', 7);
  expect(weeks.map((w) => [w.from, w.rows.length])).toEqual([['2026-12-01', 2], ['2026-12-08', 1]]);
});

it('starts week 5 on day 28', () => {
  expect([weekOfLife('2026-12-01', '2026-12-01'), weekOfLife('2026-12-01', '2026-12-28'), weekOfLife('2026-12-01', '2026-12-29')]).toEqual([1, 4, 5]);
});

describe('CSV', () => {
  it('opens in Excel with every letter and comma in place', () => {
    expect(toCsv(['Name', 'n'], [['Muhire, "Jo"', 1.234], ['é', null]])).toBe('﻿Name,n\r\n"Muhire, ""Jo""",1.23\r\né,\r\n');
  });
  it('never hands a formula to the spreadsheet, but keeps numbers', () => {
    expect(toCsv(['x'], [['=1+1'], ['@cmd'], [-5]])).toBe("﻿x\r\n'=1+1\r\n'@cmd\r\n-5\r\n");
  });
});

it('gives charts round steps, whole ones for birds', () => {
  expect(scale(11, 0, true)).toEqual([0, 5, 10, 15]);
  expect(scale(1, 0, true)).toEqual([0, 1]);
  expect(scale(94.3, 83)).toEqual([80, 85, 90, 95]);
});

it('names a phone without saying more than needed', () => {
  expect(deviceLabel('Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36')).toBe('Android 14, Chrome');
  expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('iPhone, Safari');
});

it('the test codes follow the standard', () => {
  // RFC 6238, appendix B, with its key "12345678901234567890" in base 32.
  expect(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
});
