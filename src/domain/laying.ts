/** When birds lay, from their breed and age. The house type no longer decides: birds move, and some breeds start early. */

export const HOUSE_TYPES = ['brooding', 'rearing', 'laying', 'fattening', 'isolation'] as const;
export type HouseType = (typeof HOUSE_TYPES)[number];

/** Used for a breed for eggs without its own week, as in the ISA Brown guide. */
export const DEFAULT_LAY_START_WEEK = 18;
/** The first eggs of a flock come before most of it lays. The egg button appears this many weeks early. */
export const EARLY_WEEKS = 2;

export interface LayingInput {
  purpose: string | null;
  layStartWeek: number | null;
  ageWeeks: number;
}

/** 'yes' once the breed's week is reached, 'soon' in the weeks just before, 'no' for meat birds and young ones. */
export function layingState({ purpose, layStartWeek, ageWeeks }: LayingInput): 'yes' | 'soon' | 'no' {
  if (purpose === 'meat') return 'no';
  const start = layStartWeek ?? DEFAULT_LAY_START_WEEK;
  if (ageWeeks >= start) return 'yes';
  return ageWeeks >= start - EARLY_WEEKS ? 'soon' : 'no';
}

/** Whether to offer egg collection. Eggs already recorded today keep it, whatever the age says. */
export const collectsEggs = (input: LayingInput, eggsToday = 0) => eggsToday > 0 || layingState(input) !== 'no';

/** A house that does not suit its birds: young or meat birds in a laying house. */
export function mismatch(houseType: string | null, input: LayingInput): 'too_young' | 'meat_in_laying' | null {
  if (houseType !== 'laying') return null;
  if (input.purpose === 'meat') return 'meat_in_laying';
  return layingState(input) === 'no' ? 'too_young' : null;
}
