/**
 * Farm thresholds. All are guesses to tune after the first batch. app.setting() in the database holds the
 * same defaults.
 */
export const DEFAULT_SETTINGS = {
  high_death_pct: 0.5,
  high_death_multiplier: 2,
  high_death_min: 3,
  history_days: 14,
  /** Days of stock movements and farm care every phone keeps. Older months come on demand. */
  phone_days: 30,
  low_feed_pct: 10,
  stock_adjust_pct: 5,
  stock_adjust_feed_kg: 50,
  stock_adjust_eggs: 60,
};
export type FarmSettings = typeof DEFAULT_SETTINGS;

export function readSettings(json: string | null | undefined): FarmSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(json || '{}') as Partial<FarmSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Mirrors the high_deaths flag in app.flag_movement(), so the warning shows before any sync. */
export function isHighDeaths(
  input: { deathsToday: number; birdsAtStartOfDay: number; dailyAverage: number },
  settings: FarmSettings,
): boolean {
  const { deathsToday, birdsAtStartOfDay, dailyAverage } = input;
  if (deathsToday < settings.high_death_min) return false;
  return (
    deathsToday > (birdsAtStartOfDay * settings.high_death_pct) / 100 ||
    (dailyAverage > 0 && deathsToday > dailyAverage * settings.high_death_multiplier)
  );
}
