import type { CommonPowerSyncDatabase } from '@powersync/common';
import { withdrawalEnd } from '@/domain/health';
import { addPhotos, insert, update, type Values, type Who } from './actions';
import type { ConsultationRow, DoseRow, MedicineRow, RuleRow, TaskRow, TreatmentRow, WeightRow } from './schema';

// Plans, weighing, medicines, vet advice and treatments. Like everything else these are written on the device first.
// Activating a plan, adding one to a running batch and shortening a withdrawal period need internet: see src/data/health.ts.

type Db = CommonPowerSyncDatabase;
const now = () => new Date().toISOString();

// Breeds and plans ---------------------------------------------------------------------------------

export interface BreedInput { name: string; supplier: string | null; purpose: 'eggs' | 'meat'; lay_start_week: number | null; market_weight_g: number | null }
export const addBreed = (db: Db, who: Who, breed: BreedInput) => insert(db, 'breeds', who, { ...breed });
export const editBreed = (db: Db, id: string, breed: BreedInput) => update(db, 'breeds', id, { ...breed });

export type TargetInput = { age_week: number } & Partial<Record<'feed_g_min' | 'feed_g_max' | 'weight_g_min' | 'weight_g_max' | 'laying_pct', number | null>>;
export const saveTarget = (db: Db, who: Who, breedId: string, id: string | undefined, target: TargetInput) => {
  const { age_week, ...values } = target;
  return id ? update(db, 'breed_targets', id, values) : insert(db, 'breed_targets', who, { breed_id: breedId, age_week, ...values });
};

/** A new draft, empty or copied from the version in use. */
export const draftPlan = (
  db: Db,
  who: Who,
  plan: { breed_id: string; type: string; name: string; version: number },
  rules: RuleRow[] = [],
) =>
  db.writeTransaction(async (tx) => {
    // The server counts versions itself. This number only fills the gap until the next sync.
    const id = await insert(tx, 'plan_templates', who, { ...plan, status: 'draft' });
    for (const r of rules) await insert(tx, 'plan_rules', who, { ...ruleValues(r), template_id: id, is_removed: 0 });
    return id;
  });
export const discardDraft = (db: Db, id: string) => update(db, 'plan_templates', id, { status: 'retired' });

export type RuleInput = Pick<RuleRow, 'action' | 'title' | 'instructions' | 'trigger' | 'value' | 'window_days' | 'min_gap_days' | 'medicine_id' | 'risk_level'>;
const ruleValues = (r: RuleInput): Values => ({
  action: r.action, title: r.title, instructions: r.instructions, trigger: r.trigger, value: r.value,
  window_days: r.window_days, min_gap_days: r.min_gap_days, medicine_id: r.medicine_id, risk_level: r.risk_level,
});
export const saveRule = (db: Db, who: Who, templateId: string, id: string | undefined, rule: RuleInput) =>
  id ? update(db, 'plan_rules', id, ruleValues(rule)) : insert(db, 'plan_rules', who, { ...ruleValues(rule), template_id: templateId, is_removed: 0 });
export const removeRule = (db: Db, id: string) => update(db, 'plan_rules', id, { is_removed: 1 });

/** A running batch changes only item by item, each with a reason. */
export const moveItem = (db: Db, id: string, dueDate: string, reason: string) =>
  update(db, 'batch_plan_rules', id, { status: 'scheduled', due_date: dueDate, change_reason: reason });
export const skipItem = (db: Db, id: string, reason: string) =>
  update(db, 'batch_plan_rules', id, { status: 'skipped', change_reason: reason });

/** The supplier's record shows this dose was given. The app never assumes it. */
export const confirmPrior = (
  db: Db,
  who: Who,
  item: { id: string; batch_id: string | null; medicine_id: string | null },
  givenOn: string,
  photos: string[],
) =>
  db.writeTransaction(async (tx) => {
    const id = await insert(tx, 'prior_vaccinations', who, {
      batch_id: item.batch_id, medicine_id: item.medicine_id, batch_plan_rule_id: item.id, given_on: givenOn, recorded_at: now(),
    });
    await addPhotos(tx, who, 'prior_vaccinations', id, photos);
  });
export const clearHealthWarning = (db: Db, batchId: string) => update(db, 'batches', batchId, { health_warning: null });

// Weighing ----------------------------------------------------------------------------------------

export const recordWeight = (
  db: Db,
  who: Who,
  w: { batch_id: string; house_id: string; birds_weighed: number; average_g: number; uniformity_pct?: number },
  taskId?: string,
) =>
  db.writeTransaction(async (tx) => {
    const at = now();
    await insert(tx, 'weight_samples', who, { ...w, sample_date: who.today, recorded_at: at });
    if (taskId) await update(tx, 'tasks', taskId, { status: 'done', done_at: at, skip_reason: null });
  });

export const correctWeight = (db: Db, who: Who, original: WeightRow, change: { birds_weighed: number; average_g: number; why: string }) =>
  insert(db, 'weight_samples', who, {
    batch_id: original.batch_id, house_id: original.house_id, sample_date: original.sample_date, uniformity_pct: original.uniformity_pct,
    birds_weighed: change.birds_weighed, average_g: change.average_g, recorded_at: now(),
    corrects_id: original.id, correction_reason: change.why,
  });

// Medicines ---------------------------------------------------------------------------------------

export type MedicineInput = Pick<MedicineRow, 'name' | 'category' | 'unit' | 'egg_withdrawal_days' | 'meat_withdrawal_days' | 'min_stock'>;
export const saveMedicine = (db: Db, who: Who, id: string | undefined, m: MedicineInput) => {
  const { category, ...rest } = m;
  return id ? update(db, 'medicines', id, rest) : insert(db, 'medicines', who, { category, ...rest });
};

/** Received stock names its lot. A lot seen before only gets more stock. */
export const receiveMedicine = (
  db: Db,
  who: Who,
  r: { medicine_id: string; lot_id?: string; lot_number: string; expiry_date: string; quantity: number },
) =>
  db.writeTransaction(async (tx) => {
    const lot = r.lot_id ?? (await insert(tx, 'medicine_lots', who, { medicine_id: r.medicine_id, lot_number: r.lot_number, expiry_date: r.expiry_date }));
    await insert(tx, 'medicine_movements', who, { lot_id: lot, type: 'received', quantity: r.quantity, recorded_at: now() });
  });
export const moveMedicine = (db: Db, who: Who, m: { lot_id: string; type: 'wasted' | 'adjusted_up' | 'adjusted_down'; quantity: number; reason: string; waits?: boolean }) => {
  const { waits, ...values } = m;
  return insert(db, 'medicine_movements', who, { ...values, approval_status: waits ? 'pending' : 'none', recorded_at: now() });
};

// Vet advice and treatments -----------------------------------------------------------------------

export const saveVet = (db: Db, who: Who, id: string | undefined, vet: { name: string; phone: string; licence_number: string | null }) =>
  id ? update(db, 'vet_contacts', id, vet) : insert(db, 'vet_contacts', who, vet);

export type ConsultationInput = Pick<ConsultationRow,
  'vet_id' | 'batch_id' | 'consulted_on' | 'channel' | 'advice' | 'medicine_id' | 'dose' | 'duration_days' | 'egg_withdrawal_days' | 'meat_withdrawal_days'>;
export const recordAdvice = (db: Db, who: Who, c: ConsultationInput, photos: string[]) =>
  db.writeTransaction(async (tx) => {
    const id = await insert(tx, 'vet_consultations', who, {
      ...c, document_status: c.channel === 'visit' ? 'on_file' : 'awaiting_document', recorded_at: now(),
    });
    await addPhotos(tx, who, 'vet_consultations', id, photos);
    return id;
  });
export const addDocument = (db: Db, who: Who, consultationId: string, photos: string[]) =>
  db.writeTransaction((tx) => addPhotos(tx, who, 'vet_consultations', consultationId, photos));

export interface TreatmentInput {
  batch_id: string;
  medicine: MedicineRow;
  advice?: ConsultationRow;
  reason: string;
  dose: string;
  route: string;
  start_date: string;
  end_date: string;
}
/** The longer of the label and the vet, as the server will decide it. */
export const withdrawalDays = (medicine: MedicineRow, advice?: ConsultationRow) => ({
  eggs: Math.max(medicine.egg_withdrawal_days ?? 0, advice?.egg_withdrawal_days ?? 0),
  meat: Math.max(medicine.meat_withdrawal_days ?? 0, advice?.meat_withdrawal_days ?? 0),
});
export function startTreatment(db: Db, who: Who, t: TreatmentInput) {
  const days = withdrawalDays(t.medicine, t.advice);
  return insert(db, 'treatments', who, {
    batch_id: t.batch_id, medicine_id: t.medicine.id, consultation_id: t.advice?.id, reason: t.reason, dose: t.dose, route: t.route,
    start_date: t.start_date, end_date: t.end_date, status: 'active', recorded_at: now(),
    // Never uploaded. They let this device hold the eggs before the server has answered.
    egg_withdrawal_days: days.eggs, meat_withdrawal_days: days.meat,
    egg_withdrawal_end: withdrawalEnd(t.end_date, days.eggs), meat_withdrawal_end: withdrawalEnd(t.end_date, days.meat),
  });
}
export const endTreatment = (db: Db, t: TreatmentRow, change: { status: 'stopped' | 'cancelled'; end_date: string; why: string }) =>
  update(db, 'treatments', t.id, {
    status: change.status, end_date: change.end_date, change_reason: change.why,
    egg_withdrawal_end: withdrawalEnd(change.end_date, t.egg_withdrawal_days ?? 0),
    meat_withdrawal_end: withdrawalEnd(change.end_date, t.meat_withdrawal_days ?? 0),
  });

export interface DoseInput {
  birds_treated: number;
  lot_id?: string;
  quantity?: number;
  given_by: string;
  given_at: string;
}
/** Records the dose and ticks the task in one step, so one never arrives without the other. */
export const giveDose = (db: Db, who: Who, task: TaskRow, medicine: MedicineRow, dose: DoseInput, givenOn: string) =>
  db.writeTransaction(async (tx) => {
    await insert(tx, 'treatment_doses', who, {
      task_id: task.id, treatment_id: task.treatment_id, batch_id: task.batch_id, house_id: task.house_id, medicine_id: medicine.id, ...dose,
      egg_withdrawal_end: task.treatment_id ? undefined : withdrawalEnd(givenOn, medicine.egg_withdrawal_days ?? 0),
      meat_withdrawal_end: task.treatment_id ? undefined : withdrawalEnd(givenOn, medicine.meat_withdrawal_days ?? 0),
      recorded_at: now(),
    });
    await update(tx, 'tasks', task.id, { status: 'done', done_at: dose.given_at, skip_reason: null });
  });

/** Zero birds cancels the dose, and the server puts its task back on the list. */
export const correctDose = (db: Db, who: Who, original: DoseRow, change: { birds_treated: number; quantity: number; why: string }) =>
  insert(db, 'treatment_doses', who, {
    task_id: original.task_id, treatment_id: original.treatment_id, batch_id: original.batch_id, house_id: original.house_id,
    medicine_id: original.medicine_id, lot_id: original.lot_id, given_by: original.given_by, given_at: original.given_at,
    egg_withdrawal_end: original.egg_withdrawal_end, meat_withdrawal_end: original.meat_withdrawal_end, birds_treated: change.birds_treated, quantity: change.quantity,
    recorded_at: now(), corrects_id: original.id, correction_reason: change.why,
  });
