import { describe, expect, it } from 'vitest';
import { addDays, ageOf, farmDate, minutesSince, utcShift } from '@/domain/dates';
import { belowTarget, targetAt, withdrawalEnd } from '@/domain/health';
import { brokenPercent, layingPercent, toTrays } from '@/domain/eggs';
import { effective, liveCount, type Movement } from '@/domain/live-count';
import { DEFAULT_SETTINGS, isHighDeaths, readSettings } from '@/domain/settings';

const move = (id: string, type: string, quantity: number, extra: Partial<Movement> = {}): Movement => ({
  id,
  type,
  quantity,
  house_id: 'H1',
  to_house_id: null,
  corrects_id: null,
  ...extra,
});

describe('live count', () => {
  it('adds every kind of movement', () => {
    const all = [
      move('1', 'placed', 1000),
      move('2', 'died', 5),
      move('3', 'culled', 2),
      move('4', 'removed', 10),
      move('5', 'adjusted_up', 4),
      move('6', 'adjusted_down', 1),
      move('7', 'transfer', 100, { to_house_id: 'H2' }),
    ];
    expect(liveCount(all, 'H1')).toBe(886);
    expect(liveCount(all, 'H2')).toBe(100);
    expect(liveCount(all)).toBe(986);
  });

  it('does not depend on the order records arrive in', () => {
    const all = [move('1', 'placed', 1000), move('2', 'died', 5), move('3', 'died', 3), move('4', 'culled', 2), move('5', 'died', 1)];
    expect(liveCount(all)).toBe(989);
    expect(liveCount([...all].reverse())).toBe(989);
  });

  it('follows a chain of corrections and lets zero cancel a record', () => {
    const all = [
      move('1', 'placed', 100),
      move('2', 'died', 9),
      move('3', 'died', 6, { corrects_id: '2' }),
      move('4', 'died', 0, { corrects_id: '3' }),
    ];
    expect(effective(all).map((m) => m.id)).toEqual(['1', '4']);
    expect(liveCount(all)).toBe(100);
  });

  it('may go below zero, because an earlier record can still be on another phone', () => {
    expect(liveCount([move('1', 'placed', 5), move('2', 'died', 4), move('3', 'died', 4)])).toBe(-3);
  });
});

describe('high deaths', () => {
  const check = (deathsToday: number, birdsAtStartOfDay: number, dailyAverage = 0) =>
    isHighDeaths({ deathsToday, birdsAtStartOfDay, dailyAverage }, DEFAULT_SETTINGS);
  it('warns above half a percent of the birds', () => {
    expect(check(5, 1000)).toBe(false);
    expect(check(6, 1000)).toBe(true);
  });
  it('warns at double the usual number, but never for one or two birds', () => {
    expect(check(2, 1000, 0.5)).toBe(false);
    expect(check(3, 1000, 1)).toBe(true);
  });
  it('survives broken settings', () => expect(readSettings('not json')).toEqual(DEFAULT_SETTINGS));
});

describe('farm dates', () => {
  it('uses the farm time zone for the day', () => {
    expect(farmDate('2026-12-16T22:30:00Z', 'Africa/Kigali')).toBe('2026-12-17');
    expect(farmDate('2026-12-16T21:30:00Z', 'Africa/Kigali')).toBe('2026-12-16');
  });
  it('counts age from the hatch date', () => {
    expect(ageOf('2026-12-01', '2026-12-16')).toEqual({ days: 15, weeks: 2 });
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('eggs', () => {
  it('counts in trays of 30', () => {
    expect(toTrays(799)).toEqual({ trays: 26, single: 19 });
    expect(toTrays(29)).toEqual({ trays: 0, single: 29 });
  });
  it('gives laying and broken shares, and nothing when there is nothing to divide by', () => {
    expect(layingPercent(789, 962)).toBeCloseTo(82.02, 2);
    expect(layingPercent(10, 0)).toBeNull();
    expect(brokenPercent(3, 300)).toBe(1);
    expect(brokenPercent(0, 0)).toBeNull();
  });
  it('reads a clock time by the farm, not the phone', () => {
    const now = new Date('2026-12-16T15:29:00Z'); // 17:29 in Kigali
    expect(minutesSince('09:30', 'Africa/Kigali', now)).toBe(479);
    expect(minutesSince('23:59', 'Africa/Kigali', now)).toBeLessThan(0);
  });
});

describe('health', () => {
  const week = (age_week: number, weight_g_min: number | null, laying_pct: number | null = null) =>
    ({ age_week, weight_g_min, weight_g_max: weight_g_min && weight_g_min + 20, laying_pct, feed_g_min: null, feed_g_max: null });
  const targets = [week(8, 671), week(4, 268), week(20, null, 37.8)];
  it('draws a straight line between two weeks of the guide, and nothing outside it', () => {
    expect(targetAt(targets, 'weight_g_min', 28)).toBe(268);
    expect(targetAt(targets, 'weight_g_min', 42)).toBeCloseTo(469.5);
    expect(targetAt(targets, 'weight_g_min', 27)).toBeNull();
    expect(targetAt(targets, 'weight_g_min', 57)).toBeNull();
    expect(targetAt(targets, 'feed_g_min', 42)).toBeNull();
  });
  it('tells how far birds are below target', () => {
    expect(belowTarget(603.9, targets, '2026-01-01', '2026-02-26')).toBeCloseTo(10);
    expect(belowTarget(800, targets, '2026-01-01', '2026-02-26')).toBe(0);
    expect(belowTarget(800, targets, '2026-01-01', '2026-01-02')).toBeNull();
  });
  it('holds eggs through the last withdrawal day', () => expect(withdrawalEnd('2026-12-30', 7)).toBe('2027-01-06'));
  it('gives SQLite the distance from UTC', () => {
    const now = new Date('2026-12-16T23:30:45Z');
    expect(utcShift('Africa/Kigali', now)).toBe('+120 minutes');
    expect(utcShift('America/New_York', now)).toBe('-300 minutes');
  });
});
