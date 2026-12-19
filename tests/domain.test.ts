import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { CLEANING_STEPS, cleaningState, mustClean } from '@/domain/cleaning';
import { alertText } from '@/domain/alert-text';
import { addDays, ageOf, dayStart, farmDate, momentOn, clockOf, olderMonths, utcShift } from '@/domain/dates';
import { belowTarget, targetAt, withdrawalEnd } from '@/domain/health';
import { brokenPercent, layingPercent, toTrays } from '@/domain/eggs';
import { daysOfFeed, feedTarget, isLittleFeed } from '@/domain/feed';
import { effective, liveCount, type Movement } from '@/domain/live-count';
import { DEFAULT_SETTINGS, isHighDeaths, readSettings } from '@/domain/settings';
import { broilerFigures, byDay } from '@/domain/broilers';
import { collectsEggs, layingState, mismatch, nextMove, pickHouse } from '@/domain/laying';
import { needsApproval } from '@/domain/stock';
import en from '@/i18n/locales/en.json';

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
    expect(momentOn('2026-12-14', '09:30', 'Africa/Kigali')).toBe('2026-12-14T07:30:00.000Z');
    expect(momentOn('2026-12-14', '00:30', 'Africa/Kigali')).toBe('2026-12-13T22:30:00.000Z');
    expect(clockOf('2026-12-13T22:30:00.000Z', 'Africa/Kigali')).toBe('00:30');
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
  it('knows when a farm day begins, for comparing with the times in records', () => {
    expect(dayStart('2026-12-17', 'Africa/Kigali')).toBe('2026-12-16T22:00');
    expect(dayStart('2026-12-17', 'America/New_York')).toBe('2026-12-17T05:00');
    expect('2026-12-16T22:00:00.000000Z' >= dayStart('2026-12-17', 'Africa/Kigali')).toBe(true);
    expect('2026-12-16T21:59:59.999Z' >= dayStart('2026-12-17', 'Africa/Kigali')).toBe(false);
  });
});

describe('feed', () => {
  const guide = [{ age_week: 17, feed_g_min: 80, feed_g_max: 90 }, { age_week: 19, feed_g_min: 100, feed_g_max: 110 }]
    .map((t) => ({ weight_g_min: null, weight_g_max: null, laying_pct: null, ...t }));

  it('is live birds × target grams ÷ 1000', () => {
    expect(feedTarget(guide, '2026-01-01', '2026-04-30', 500)).toEqual({ from: 40, to: 45, least: 40 }); // day 119 = week 17
    expect(feedTarget(guide, '2026-01-01', '2026-05-07', 1000)).toMatchObject({ from: 90, to: 100 }); // halfway
    expect(feedTarget(guide, '2026-01-01', '2026-01-10', 1000)).toBeNull();
  });
  it('counts the days of feed left', () => {
    expect(daysOfFeed(700, 700, 7)).toBe(7);
    expect(daysOfFeed(250, 200, 2)).toBe(2);
    expect(daysOfFeed(-20, 200, 2)).toBe(0);
    expect(daysOfFeed(700, null, 1)).toBeNull();
  });
  it('flags only a clearly lower amount', () => {
    expect(isLittleFeed(36, 40, 10)).toBe(false);
    expect(isLittleFeed(35.9, 40, 10)).toBe(true);
  });
});

describe('a stock change that needs the owner', () => {
  it('is over 5 percent or the fixed limit, whichever is smaller', () => {
    expect(needsApproval(50, 2000, 50, DEFAULT_SETTINGS)).toBe(false);
    expect(needsApproval(51, 2000, 50, DEFAULT_SETTINGS)).toBe(true);
    expect(needsApproval(6, 100, 50, DEFAULT_SETTINGS)).toBe(true);
    expect(needsApproval(5, 100, 50, DEFAULT_SETTINGS)).toBe(false);
    expect(needsApproval(1, -5, null, DEFAULT_SETTINGS)).toBe(true);
    expect(needsApproval(1, 1000, null, DEFAULT_SETTINGS, true)).toBe(true); // an antibiotic
  });
});

describe('alert texts', () => {
  const t = i18next.createInstance();
  void t.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  it('fill in every value and never name a medicine to give', () => {
    const params = { title: 'Fowl pox', house: 'House 1', batch: 'B1', date: '2026-12-20', count: 8, before: 4, now: 80, percent: 20, points: 6, grams: 900,
      days: 3, left: 400, unit: 'kg', lot: 'L1', what: 'eggs' as const, action: 'stock.adjust', reason: 'Counted', person: 'Jean', item: 'Layer mash', type: 'adjusted_down', quantity: 60,
      eggs: 5040, deaths: 3, feed: 720, missed: 1, open: 2 };
    for (const metric of Object.keys(en.alerts.rules)) {
      const { title, text } = alertText(t.t, 'en', metric, params);
      expect(`${title} ${text}`, metric).not.toMatch(/{{|alerts\.|undefined/);
      expect(text, metric).not.toContain('  ');
    }
    expect(alertText(t.t, 'en', 'medicine_late', params).text).toBe('Fowl pox for House 1, B1 was due by Dec 20.');
    expect(alertText(t.t, 'en', 'approval_needed', params).text).toBe('Jean asks to change the stock. Layer mash: -60 kg. Counted');
    expect(alertText(t.t, 'en', 'weekly_summary', params).text).toBe('Week from Dec 20: 5,040 eggs (week before: 4), 20% laying, 3 deaths, 720 kg feed. 80 birds now. Days without a daily record: 1. Open alerts: 2.');
    expect(alertText(t.t, 'en', 'high_deaths', params).advice).not.toMatch(/antibiotic|dose/i);
  });
});

describe('cleaning between batches', () => {
  const house = { id: 'h', empty_day: '2026-12-10' };
  const record = (cleaned_on: string, steps: string[], cancelled = 0, house_id = 'h') => ({ house_id, cleaned_on, checklist: JSON.stringify(steps), cancelled });
  const state = (...records: ReturnType<typeof record>[]) => cleaningState(house, records, '2026-12-16');

  it('adds up the steps since the last batch left', () => {
    const half = CLEANING_STEPS.slice(0, 3);
    expect(state()).toEqual({ done: [], complete: false, daysEmpty: 6 });
    expect(state(record('2026-12-10', half), record('2026-12-12', half))).toMatchObject({ done: half, complete: false });
    expect(state(record('2026-12-10', half), record('2026-12-12', CLEANING_STEPS.slice(3)))).toMatchObject({ complete: true });
  });
  it('ignores cleaning from before, taken back, or of another house', () => {
    expect(state(record('2026-12-09', CLEANING_STEPS), record('2026-12-11', CLEANING_STEPS, 1), record('2026-12-11', CLEANING_STEPS, 0, 'x'))!.done).toEqual([]);
  });
  it('asks nothing of a house that was never used, or of the batch that comes back', () => {
    expect(cleaningState({ id: 'h', empty_day: null }, [], '2026-12-16')).toBeNull();
    expect(mustClean(null, null)).toBe(false);
    expect(mustClean(state(), 'a')).toBe(true);
    expect(mustClean(state(), 'a', 'b')).toBe(true);
    expect(mustClean(state(), 'a', 'a')).toBe(false);
    expect(mustClean(state(record('2026-12-11', CLEANING_STEPS)), 'a', 'b')).toBe(false);
  });
});

describe('laying age', () => {
  const eggs = (ageWeeks: number, layStartWeek: number | null = 16) => ({ purpose: 'eggs', layStartWeek, ageWeeks });
  it('follows the breed: two weeks of early eggs, then laying', () => {
    expect(layingState(eggs(13))).toBe('no');
    expect(layingState(eggs(14))).toBe('soon');
    expect(layingState(eggs(16))).toBe('yes');
    expect(layingState(eggs(17, null))).toBe('soon'); // week 18 when the breed has none
  });
  it('meat birds never lay, but eggs written today keep the button', () => {
    expect(collectsEggs({ purpose: 'meat', layStartWeek: null, ageWeeks: 30 })).toBe(false);
    expect(collectsEggs(eggs(4), 12)).toBe(true);
    expect(collectsEggs(eggs(4))).toBe(false);
  });
  it('warns about birds that do not suit a laying house', () => {
    expect(mismatch('laying', eggs(4))).toBe('too_young');
    expect(mismatch('laying', { purpose: 'meat', layStartWeek: null, ageWeeks: 5 })).toBe('meat_in_laying');
    expect(mismatch('laying', eggs(15))).toBeNull();
    expect(mismatch('brooding', eggs(4))).toBeNull();
  });
});

describe('moves at the right age', () => {
  const layers = (ageWeeks: number) => ({ purpose: 'eggs', layStartWeek: 18, ageWeeks });
  it('suggests the next house when the birds are old enough', () => {
    expect(nextMove('brooding', layers(5))).toBeNull();
    expect(nextMove('brooding', layers(6))).toEqual({ week: 6, to: ['rearing', 'laying'] });
    expect(nextMove('rearing', layers(15))).toBeNull();
    expect(nextMove('rearing', layers(16))).toEqual({ week: 16, to: ['laying'] });
    expect(nextMove('brooding', { purpose: 'meat', layStartWeek: null, ageWeeks: 3 })).toEqual({ week: 3, to: ['fattening'] });
    expect(nextMove('laying', layers(40))).toBeNull();
    expect(nextMove('isolation', layers(40))).toBeNull();
  });
  it('picks the smallest free house that holds every bird', () => {
    const free = [{ id: 'a', type: 'laying', capacity: 2000 }, { id: 'b', type: 'laying', capacity: 900 }, { id: 'c', type: 'laying', capacity: 500 }];
    expect(pickHouse(['laying'], free, 800)?.id).toBe('b');
    expect(pickHouse(['laying'], free, 5000)?.id).toBe('a');
    expect(pickHouse(['rearing', 'laying'], free, 100)?.id).toBe('c');
    expect(pickHouse(['fattening'], free, 100)).toBeUndefined();
  });
});

describe('broilers', () => {
  const base = {
    today: '2026-12-18', hatchDate: '2026-11-20', arrivalDate: '2026-11-20', arrivalWeightG: null, placed: 1000, live: 980,
    weighIns: [] as { date: string; birds: number; average_g: number }[], soldBirds: 0, soldKg: 0, feedKg: 0, marketWeightG: 2200,
  };
  it('weighs a day as one, with each house counted by the birds weighed', () => {
    expect(byDay([{ date: 'd', birds: 10, average_g: 1000 }, { date: 'd', birds: 30, average_g: 1400 }])).toEqual([{ date: 'd', birds: 40, average_g: 1300 }]);
  });
  it('tells the days to market from the latest gain', () => {
    const f = broilerFigures({ ...base, weighIns: [{ date: '2026-12-11', birds: 50, average_g: 1000 }, { date: '2026-12-18', birds: 50, average_g: 1420 }] });
    expect(f.gainPerDay).toBe(60);
    expect(f.daysToMarket).toBe(13);
    expect(f.marketDay).toBe('2026-12-31');
    expect(f.liveKg).toBeCloseTo(1391.6);
  });
  it('counts from the chicks when there is one weigh-in, and says nothing without any', () => {
    expect(broilerFigures({ ...base, weighIns: [{ date: '2026-12-10', birds: 50, average_g: 1040 }] }).gainPerDay).toBe(50);
    expect(broilerFigures(base)).toMatchObject({ latest: null, daysToMarket: null, feedPerKg: null });
  });
  it('is ready at market weight, and counts the meat sold in the feed per kilo', () => {
    const f = broilerFigures({ ...base, live: 500, soldBirds: 480, soldKg: 1080, feedKg: 3700, weighIns: [{ date: '2026-12-18', birds: 50, average_g: 2300 }] });
    expect(f.ready).toBe(true);
    expect(f.daysToMarket).toBe(0);
    expect(f.soldAvgKg).toBe(2.25);
    expect(f.feedPerKg).toBeCloseTo(3700 / (1150 + 1080 - 40)); // 1.69
  });
});

describe('older months on demand', () => {
  it('asks only for the months before the last 30 days', () => {
    expect(olderMonths('2026-12-01', null, '2026-12-18', 30)).toEqual([]);
    expect(olderMonths('2026-09-10', null, '2026-12-18', 30)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(olderMonths('2025-11-20', '2026-01-05', '2026-12-18', 30)).toEqual(['2025-11', '2025-12', '2026-01']);
  });
});
