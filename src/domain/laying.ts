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

/** Age in weeks at which birds usually leave a house of this type, and the types they go to, best first. */
export const MOVE_WEEKS = { brooding: 6, broilerBrooding: 3 } as const;

export function nextMove(houseType: string | null, input: LayingInput): { week: number; to: HouseType[] } | null {
  const meat = input.purpose === 'meat';
  const start = input.layStartWeek ?? DEFAULT_LAY_START_WEEK;
  const move = (week: number, to: HouseType[]) => (input.ageWeeks >= week ? { week, to } : null);
  switch (houseType) {
    case 'brooding':
      return meat ? move(MOVE_WEEKS.broilerBrooding, ['fattening']) : move(MOVE_WEEKS.brooding, ['rearing', 'laying']);
    case 'rearing':
      // Into the laying house before the first eggs, so they are laid where they are collected.
      return meat ? move(MOVE_WEEKS.broilerBrooding, ['fattening']) : move(start - EARLY_WEEKS, ['laying']);
    default:
      return null;
  }
}

/** The free house to suggest: of the first type that has one, big enough for every bird if possible. */
export function pickHouse<H extends { type: string | null; capacity: number | null }>(to: HouseType[], free: H[], birds: number): H | undefined {
  for (const type of to) {
    const fit = free.filter((h) => h.type === type).sort((a, b) => (a.capacity ?? 0) - (b.capacity ?? 0));
    const house = fit.find((h) => (h.capacity ?? 0) >= birds) ?? fit.at(-1);
    if (house) return house;
  }
  return undefined;
}
