// Broilers: how heavy they are, when they reach market weight, and how much feed one kilo of meat took.

/** Market weight when the breed gives none. */
export const DEFAULT_MARKET_WEIGHT_G = 2000;
/** A day-old chick, when the batch has no arrival weight. */
export const DAY_OLD_G = 40;

export interface WeighIn { date: string; birds: number; average_g: number }

export interface BroilerInput {
  today: string;
  hatchDate: string;
  arrivalDate: string;
  arrivalWeightG: number | null;
  placed: number;
  live: number;
  weighIns: WeighIn[];
  soldBirds: number;
  soldKg: number;
  feedKg: number;
  marketWeightG: number | null;
}

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);

/** Every house weighed on one day is one weigh-in, its average weighted by the birds weighed. */
export function byDay(samples: WeighIn[]): WeighIn[] {
  const days = new Map<string, { birds: number; grams: number }>();
  for (const s of samples) {
    const d = days.get(s.date) ?? { birds: 0, grams: 0 };
    d.birds += s.birds;
    d.grams += s.birds * s.average_g;
    days.set(s.date, d);
  }
  return [...days].map(([date, d]) => ({ date, birds: d.birds, average_g: d.grams / d.birds })).sort((a, b) => a.date.localeCompare(b.date));
}

export function broilerFigures(input: BroilerInput) {
  const target = input.marketWeightG ?? DEFAULT_MARKET_WEIGHT_G;
  const start = { date: input.arrivalDate, average_g: input.arrivalWeightG || (input.arrivalDate === input.hatchDate ? DAY_OLD_G : null) };
  const weighIns = byDay(input.weighIns);
  const latest = weighIns.at(-1) ?? null;
  // Gain from the weigh-in before, or from arrival: one weigh-in a week is enough.
  const before = weighIns.length > 1 ? weighIns.at(-2)! : start.average_g ? { date: start.date, average_g: start.average_g } : null;
  const span = latest && before ? days(before.date, latest.date) : 0;
  const gainPerDay = latest && before && span > 0 ? Math.max(0, (latest.average_g - before.average_g) / span) : null;
  const ready = !!latest && latest.average_g >= target;
  // From the latest weigh-in, at the latest gain. Never in the past.
  const daysToMarket = ready ? 0 : latest && gainPerDay ? Math.max(0, Math.ceil((target - latest.average_g) / gainPerDay) - days(latest.date, input.today)) : null;

  // Meat made: what is alive now and what was sold, less what the chicks weighed when they came.
  const liveKg = latest ? (input.live * latest.average_g) / 1000 : null;
  const startKg = (input.placed * (start.average_g ?? 0)) / 1000;
  const meatKg = liveKg === null ? null : liveKg + input.soldKg - startKg;
  const feedPerKg = meatKg && meatKg > 0 && input.feedKg > 0 ? input.feedKg / meatKg : null;

  return {
    target,
    latest,
    gainPerDay,
    ready,
    daysToMarket,
    marketDay: daysToMarket === null ? null : addDays(input.today, daysToMarket),
    liveKg,
    soldAvgKg: input.soldBirds > 0 && input.soldKg > 0 ? input.soldKg / input.soldBirds : null,
    feedPerKg,
  };
}
