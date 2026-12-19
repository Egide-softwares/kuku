import { useQuery } from '@powersync/react';
import { addDays, farmDate } from '@/domain/dates';
import type { Target } from '@/domain/health';
import { COUNTED } from '@/domain/stock';
import { useFarm } from './farm';
import type { ConsultationRow, DoseRow, LotRow, MedicineRow, PlanItemRow, RuleRow, TargetRow, TemplateRow, TreatmentRow, VetRow, WeightRow } from './schema';
import { where } from './where';

const current = (table: string, alias: string) => `NOT EXISTS (SELECT 1 FROM ${table} c WHERE c.corrects_id = ${alias}.id)`;

export interface BreedView { id: string; name: string; supplier: string | null; purpose: string | null; lay_start_week: number | null; market_weight_g: number | null }

export function useBreeds() {
  const farm = useFarm();
  return useQuery<BreedView>('SELECT id, name, supplier, purpose, lay_start_week, market_weight_g FROM breeds WHERE farm_id = ? ORDER BY created_at, name', [farm.id]);
}

export const useTargets = (breedId: string | null | undefined) =>
  useQuery<TargetRow & Target>('SELECT * FROM breed_targets WHERE breed_id = ? ORDER BY age_week', [breedId ?? '']);

export function usePlans() {
  const farm = useFarm();
  return useQuery<TemplateRow & { rules: number; breed: string | null }>(
    `SELECT p.*, b.name AS breed, (SELECT COUNT(*) FROM plan_rules r WHERE r.template_id = p.id AND r.is_removed = 0) AS rules
     FROM plan_templates p LEFT JOIN breeds b ON b.id = p.breed_id WHERE p.farm_id = ? ORDER BY p.version DESC, p.created_at DESC`,
    [farm.id],
  );
}

export const usePlanRules = (templateId: string) =>
  useQuery<RuleRow & { medicine: string | null }>(
    `SELECT r.*, m.name AS medicine FROM plan_rules r LEFT JOIN medicines m ON m.id = r.medicine_id
     WHERE r.template_id = ? AND r.is_removed = 0
     ORDER BY CASE r.trigger WHEN 'age_day' THEN 0 WHEN 'weight_g' THEN 1 ELSE 2 END, r.value, r.title`,
    [templateId],
  );

export interface CopiedRule {
  action: string;
  title: string;
  instructions: string | null;
  trigger: string;
  value: number;
  window_days: number;
  min_gap_days: number | null;
  risk_level: string;
}
export type PlanItem = PlanItemRow & { type: string; template_version: number; rule: CopiedRule; medicine: string | null; has_dose: number };

/** The batch's own plan, oldest first. Items still waiting for a weight or laying rate come last. A dose confirmed here counts before the server has answered. */
export function useBatchPlan(batchId: string) {
  const { data, isLoading } = useQuery<Omit<PlanItem, 'rule'>>(
    `SELECT i.*, p.type,
            CASE WHEN i.status = 'supplier_to_confirm' AND EXISTS (SELECT 1 FROM prior_vaccinations v WHERE v.batch_plan_rule_id = i.id) THEN 'done' ELSE i.status END AS status,
            p.template_version, m.name AS medicine,
            EXISTS (SELECT 1 FROM tasks t WHERE t.source_rule_id = i.id AND t.status = 'done') AS has_dose
     FROM batch_plan_rules i JOIN batch_plans p ON p.id = i.batch_plan_id LEFT JOIN medicines m ON m.id = i.medicine_id
     WHERE i.batch_id = ? ORDER BY i.due_date IS NULL, i.due_date`,
    [batchId],
  );
  return { data: data.map((i): PlanItem => ({ ...i, rule: JSON.parse(i.copied_rule ?? '{}') as CopiedRule })), isLoading };
}

export type WeightView = WeightRow & { house: string | null; person: string | null; is_corrected: number };
export const useWeights = (batchId: string) =>
  useQuery<WeightView>(
    `SELECT w.*, h.name AS house, p.full_name AS person, NOT (${current('weight_samples', 'w')}) AS is_corrected
     FROM weight_samples w LEFT JOIN houses h ON h.id = w.house_id LEFT JOIN profiles p ON p.id = w.created_by
     WHERE w.batch_id = ? ORDER BY w.sample_date DESC, w.recorded_at DESC`,
    [batchId],
  );

export function useMedicines() {
  const farm = useFarm();
  return useQuery<MedicineRow>('SELECT * FROM medicines WHERE farm_id = ? ORDER BY name', [farm.id]);
}

export interface LotView extends LotRow {
  medicine: string;
  category: string;
  unit: string;
  available: number;
}
/**
 * Lots with what is left of them: the server's balance, plus what this device recorded and has not uploaded yet.
 * Doses the server has not booked yet are already taken off.
 */
export function useLots(medicineId?: string) {
  const farm = useFarm();
  return useQuery<LotView>(
    `WITH moves AS MATERIALIZED (
       SELECT id, lot_id, type, quantity, corrects_id, received_at IS NULL AS fresh FROM medicine_movements WHERE ${COUNTED}
       UNION ALL SELECT id, lot_id, 'used', quantity, NULL, 1 FROM treatment_doses d
       WHERE d.received_at IS NULL AND d.lot_id IS NOT NULL AND d.corrects_id IS NULL),
     worth AS MATERIALIZED (SELECT id, lot_id, corrects_id, fresh, CASE WHEN type IN ('received', 'adjusted_up') THEN quantity ELSE -quantity END AS n FROM moves),
     change AS (
       SELECT lot_id, n FROM worth WHERE fresh
       UNION ALL SELECT c.lot_id, -c.n FROM worth r JOIN worth c ON c.id = r.corrects_id WHERE r.fresh)
     SELECT l.*, m.name AS medicine, m.category, m.unit,
       IFNULL(b.available, 0) + IFNULL((SELECT SUM(n) FROM change x WHERE x.lot_id = l.id), 0) AS available
     FROM medicine_lots l JOIN medicines m ON m.id = l.medicine_id LEFT JOIN stock_balances b ON b.id = 'medicine:' || l.id
     WHERE l.farm_id = ? AND (? IS NULL OR l.medicine_id = ?) ORDER BY l.expiry_date`,
    [farm.id, medicineId ?? null, medicineId ?? null],
  );
}

export function useVets() {
  const farm = useFarm();
  return useQuery<VetRow>('SELECT * FROM vet_contacts WHERE farm_id = ? ORDER BY name', [farm.id]);
}

export interface AdviceView extends ConsultationRow {
  vet: string | null;
  medicine: string | null;
  batch_code: string | null;
  has_photo: number;
}
export function useAdvice(filter: { batchId?: string; from?: string | null; to?: string | null; limit?: number } = {}) {
  const farm = useFarm();
  const only = where(['c.farm_id = ?', farm.id], !!filter.batchId && ['c.batch_id = ?', filter.batchId],
    !!filter.from && ['c.consulted_on >= ?', filter.from], !!filter.to && ['c.consulted_on <= ?', filter.to]);
  return useQuery<AdviceView>(
    `SELECT c.*, v.name AS vet, m.name AS medicine, b.code AS batch_code, EXISTS (SELECT 1 FROM attachments a WHERE a.linked_id = c.id) AS has_photo
     FROM vet_consultations c LEFT JOIN vet_contacts v ON v.id = c.vet_id LEFT JOIN medicines m ON m.id = c.medicine_id LEFT JOIN batches b ON b.id = c.batch_id
     WHERE ${only.sql} ORDER BY c.consulted_on DESC, c.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
}

export interface TreatmentView extends TreatmentRow {
  medicine: string | null;
  category: string | null;
  batch_code: string | null;
  document_status: string | null;
  given: number;
  due: number;
}
/** A period holds every treatment that ran, or still held eggs or meat, on one of its days. */
export function useTreatments(filter: { batchId?: string; from?: string | null; to?: string | null; limit?: number }) {
  const farm = useFarm();
  const only = where(['t.farm_id = ?', farm.id], !!filter.batchId && ['t.batch_id = ?', filter.batchId],
    !!filter.from && ["MAX(t.end_date, IFNULL(t.egg_withdrawal_end, ''), IFNULL(t.meat_withdrawal_end, '')) >= ?", filter.from], !!filter.to && ['t.start_date <= ?', filter.to]);
  return useQuery<TreatmentView>(
    `SELECT t.*, m.name AS medicine, m.category, b.code AS batch_code, c.document_status,
       (SELECT COUNT(*) FROM tasks k WHERE k.treatment_id = t.id AND k.status = 'done') AS given,
       (SELECT COUNT(*) FROM tasks k WHERE k.treatment_id = t.id AND k.status <> 'cancelled') AS due
     FROM treatments t LEFT JOIN medicines m ON m.id = t.medicine_id LEFT JOIN batches b ON b.id = t.batch_id
     LEFT JOIN vet_consultations c ON c.id = t.consultation_id
     WHERE ${only.sql} ORDER BY t.start_date DESC, t.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
}

export interface DoseView extends DoseRow {
  medicine: string | null;
  unit: string | null;
  lot: string | null;
  house: string | null;
  person: string | null;
  title: string | null;
  is_corrected: number;
}
export const useDoses = (batchId: string) =>
  useQuery<DoseView>(
    `SELECT d.*, m.name AS medicine, m.unit, l.lot_number AS lot, h.name AS house, p.full_name AS person, t.title,
            NOT (${current('treatment_doses', 'd')}) AS is_corrected
     FROM treatment_doses d LEFT JOIN medicines m ON m.id = d.medicine_id LEFT JOIN medicine_lots l ON l.id = d.lot_id
     LEFT JOIN houses h ON h.id = d.house_id LEFT JOIN profiles p ON p.id = d.given_by LEFT JOIN tasks t ON t.id = d.task_id
     WHERE d.batch_id = ? ORDER BY d.given_at DESC, d.recorded_at DESC`,
    [batchId],
  );

export interface Withdrawal {
  batch_id: string;
  medicine: string;
  eggs: string | null;
  meat: string | null;
}
/** Batches whose eggs or meat may not be used on a day, with the last day of each. */
export function useWithdrawals(on?: string) {
  const farm = useFarm();
  const day = on ?? farm.today;
  const { data } = useQuery<{ batch_id: string; medicine: string; start: string; eggs: string; meat: string; egg_days: number; meat_days: number }>(
    `SELECT t.batch_id, m.name AS medicine, t.start_date AS start, t.egg_withdrawal_end AS eggs, t.meat_withdrawal_end AS meat,
            t.egg_withdrawal_days AS egg_days, t.meat_withdrawal_days AS meat_days
     FROM treatments t JOIN medicines m ON m.id = t.medicine_id WHERE t.farm_id = ? AND t.status <> 'cancelled'
     UNION ALL
     SELECT d.batch_id, m.name, d.given_at, d.egg_withdrawal_end, d.meat_withdrawal_end, m.egg_withdrawal_days, m.meat_withdrawal_days
     FROM treatment_doses d JOIN medicines m ON m.id = d.medicine_id
     WHERE d.farm_id = ? AND d.treatment_id IS NULL AND d.birds_treated > 0 AND ${current('treatment_doses', 'd')}`,
    [farm.id, farm.id],
  );
  const held = new Map<string, Withdrawal>();
  for (const row of data) {
    const start = row.start.length > 10 ? farmDate(row.start, farm.time_zone) : row.start;
    if (start > day) continue;
    const eggs = row.egg_days > 0 && row.eggs >= day ? row.eggs : null;
    const meat = row.meat_days > 0 && row.meat && row.meat >= day ? row.meat : null;
    if (!eggs && !meat) continue;
    const other = held.get(row.batch_id);
    const later = (a: string | null | undefined, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
    held.set(row.batch_id, {
      batch_id: row.batch_id, medicine: other && other.medicine !== row.medicine ? `${other.medicine}, ${row.medicine}` : row.medicine,
      eggs: later(other?.eggs, eggs), meat: later(other?.meat, meat),
    });
  }
  return held;
}

/** A lot that can still be used, but not for long. */
export const expiresSoon = (lot: { expiry_date: string | null }, today: string) => lot.expiry_date! >= today && lot.expiry_date! <= addDays(today, 30);
