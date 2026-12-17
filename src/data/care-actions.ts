import type { CommonPowerSyncDatabase } from '@powersync/common';
import { insert, type Who } from './actions';
import type { CleaningRow, LitterRow, ManureRow, VisitorRow } from './schema';

type Db = CommonPowerSyncDatabase;

/** The record this one replaces. `cancel` takes the original back without putting anything in its place. */
export interface Change<Row> {
  original: Row;
  why: string;
  cancel?: boolean;
}

const correction = (change?: Change<{ id: string }>) =>
  change && { corrects_id: change.original.id, correction_reason: change.why, cancelled: change.cancel ? 1 : 0 };
const now = () => new Date().toISOString();

export interface CleaningInput {
  house_id: string;
  steps: string[];
  product?: string;
  dilution?: string;
  done_by: string;
  remarks?: string;
}
export const recordCleaning = (db: Db, who: Who, { steps, ...c }: CleaningInput, change?: Change<CleaningRow>) =>
  insert(db, 'cleaning_records', who, {
    ...c, checklist: JSON.stringify(steps), cleaned_on: change?.original.cleaned_on ?? who.today, recorded_at: now(), ...correction(change),
  });

export interface ManureInput {
  house_id: string;
  removed_on: string;
  quantity: number;
  unit: string;
  storage?: string;
  destination?: string;
}
export const recordManure = (db: Db, who: Who, m: ManureInput, change?: Change<ManureRow>) =>
  insert(db, 'manure_records', who, { ...m, recorded_at: now(), ...correction(change) });

export interface LitterInput {
  house_id: string;
  action: string;
  material?: string;
  condition?: string;
}
export const recordLitter = (db: Db, who: Who, l: LitterInput, change?: Change<LitterRow>) =>
  insert(db, 'litter_records', who, { ...l, done_on: change?.original.done_on ?? who.today, recorded_at: now(), ...correction(change) });

export interface VisitorInput {
  name: string;
  purpose: string;
  contact: boolean;
  houses: string[];
  entered_at: string;
}
export const recordVisitor = (db: Db, who: Who, { contact, houses, ...v }: VisitorInput, change?: Change<VisitorRow>) =>
  insert(db, 'visitors', who, { ...v, recent_poultry_contact: contact ? 1 : 0, house_ids: JSON.stringify(houses), recorded_at: now(), ...correction(change) });
