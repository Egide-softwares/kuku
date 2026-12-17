import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useFarm, useWho } from '@/data/farm';
import { expiresSoon, useLots, useMedicines, useTargets } from '@/data/health';
import { giveDose, recordWeight } from '@/data/health-actions';
import { useBatches, useHouses, usePeople, type TaskView } from '@/data/queries';
import type { MedicineRow } from '@/data/schema';
import { useSession } from '@/data/session';
import { addDays, ageOf } from '@/domain/dates';
import { belowTarget, targetAt } from '@/domain/health';
import { useFormat } from '@/lib/format';
import { AmountInput, CountField, toNumber } from './recording';
import { Button, Field, Input, Select, Sheet } from './ui';
import { DayField, useDay } from './when';

const digits = (text: string) => text.replace(/\D/g, '').slice(0, 6);
export const isAmount = (n: number | undefined, max = 1_000_000) => n !== undefined && n > 0 && n <= max;

/** A planned vaccination or a day of a treatment, recorded the moment it is given. */
export function DoseSheet({ task, onClose }: { task: TaskView; onClose: () => void }) {
  const { data } = useMedicines();
  const { data: houses } = useHouses();
  const medicine = data.find((m) => m.id === task.medicine_id);
  const house = houses.find((h) => h.id === task.house_id);
  return medicine && house ? <DoseForm task={task} medicine={medicine} live={Math.max(0, house.live)} onClose={onClose} /> : null;
}

function DoseForm({ task, medicine, live, onClose }: { task: TaskView; medicine: MedicineRow; live: number; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const { data: all } = useLots(medicine.id);
  const { data: people } = usePeople();
  const seesStock = farm.can('house.all');
  const [birds, setBirds] = useState(String(live || ''));
  const [day, setDay] = useState(farm.today);
  const [chosen, setLot] = useState<string>();
  // Vaccines are counted in doses, one for each bird. Anything else the person measures.
  const perBird = medicine.category === 'vaccine' && /dose/i.test(medicine.unit ?? '');
  const [amount, setAmount] = useState<string>();
  const [by, setBy] = useState(farm.userId);
  const lots = all.filter((l) => l.expiry_date! >= day && (!seesStock || l.available > 0));
  const lot = chosen ?? lots[0]?.id ?? '';
  const used = amount ?? (perBird ? birds : '');
  const quantity = toNumber(used);
  const n = Number(birds);
  const valid = n > 0 && day <= farm.today && day >= addDays(farm.today, -7) && (quantity === undefined || quantity >= 0);
  return (
    <Sheet open onOpenChange={onClose} title={t('health.giveTitle')} description={[task.title, task.house, task.details].filter(Boolean).join(' · ')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await giveDose(db, who, task, medicine, {
          birds_treated: n, lot_id: lot || undefined, quantity: lot ? quantity : undefined, given_by: by,
          given_at: day === farm.today ? new Date().toISOString() : `${day}T12:00:00.000Z`,
        }, day);
        toast.success(t('common.saved'));
        onClose();
      }}>
        <Field label={t('health.birdsTreated')} hint={n > live ? t('record.exceeds', { count: live }) : undefined}>
          {({ id }) => <CountField id={id} value={birds} onChange={setBirds} label={t('health.birdsTreated')} />}
        </Field>
        <Field label={t('health.lot')} hint={lot ? undefined : t('health.noLotText')}>
          {(p) => (
            <Select {...p} value={lot} onChange={(e) => setLot(e.target.value)}>
              {lots.map((l) => (
                <option key={l.id} value={l.id}>
                  {[l.lot_number, t('health.lotUntil', { date: format.date(l.expiry_date) }), seesStock && t('health.lotLeft', { count: l.available, unit: l.unit })].filter(Boolean).join(' · ')}
                </option>
              ))}
              <option value="">{t('health.noLot')}</option>
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          {lot && (
            <Field label={`${t('health.used')} (${t('common.optional')})`} error={quantity !== undefined && !(quantity >= 0) ? t('recording.badNumber') : undefined}>
              {(p) => <AmountInput {...p} unit={medicine.unit ?? ''} className="h-12 pr-16 text-base" value={used} onChange={(e) => setAmount(e.target.value)} />}
            </Field>
          )}
          <Field label={t('health.givenOn')}>
            {(p) => <Input {...p} type="date" required min={addDays(farm.today, -7)} max={farm.today} value={day} onChange={(e) => setDay(e.target.value)} />}
          </Field>
        </div>
        {farm.can('house.manage') && (
          <Field label={t('health.givenBy')}>
            {(p) => (
              <Select {...p} value={by} onChange={(e) => setBy(e.target.value)}>
                {people.filter((x) => x.role_code !== 'viewer').map((x) => <option key={x.user_id} value={x.user_id}>{x.full_name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Button type="submit" size="lg" variant="yolk" disabled={!valid}>{t('health.saveGiven')}</Button>
      </form>
    </Sheet>
  );
}

/** Average weight of a sample, compared with the breed at this age while it is typed. */
export function WeighSheet({ batchId, houseId, taskId, onClose }: { batchId: string; houseId: string; taskId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const who = useWho();
  const { db } = useSession();
  const { data: batches } = useBatches();
  const { data: houses } = useHouses();
  const batch = batches.find((b) => b.id === batchId);
  const { data: targets } = useTargets(batch?.breed_id);
  const [birds, setBirds] = useState('20');
  const [average, setAverage] = useState('');
  const [uniformity, setUniformity] = useState('');
  const when = useDay(houses.find((h) => h.id === houseId)?.placed_on);
  if (!batch) return null;
  const grams = toNumber(average);
  const even = toNumber(uniformity);
  const bad = { grams: grams !== undefined && !isAmount(grams, 9999), even: even !== undefined && !(even >= 0 && even <= 100) };
  const valid = Number(birds) > 0 && isAmount(grams, 9999) && !bad.even && when.valid;
  const age = ageOf(batch.hatch_date!, when.day).days;
  const [from, to] = [targetAt(targets, 'weight_g_min', age), targetAt(targets, 'weight_g_max', age)];
  const below = isAmount(grams) ? belowTarget(grams!, targets, batch.hatch_date!, when.day) : null;
  return (
    <Sheet open onOpenChange={onClose} title={t('weights.weigh')}
      description={[houses.find((h) => h.id === houseId)?.name, batch.code, t('batches.daysOld', { count: age })].filter(Boolean).join(' · ')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await recordWeight(db, { ...who, ...when.when }, { batch_id: batchId, house_id: houseId, birds_weighed: Number(birds), average_g: grams!, uniformity_pct: even }, taskId);
        toast.success(t('common.saved'));
        onClose();
      }}>
        <Field label={t('weights.average')} error={bad.grams ? t('recording.badNumber') : undefined}
          hint={from && to ? t('weights.target', { from: format.number(Math.round(from)), to: format.number(Math.round(to)) }) : undefined}>
          {(p) => <AmountInput {...p} unit="g" value={average} onChange={(e) => setAverage(e.target.value)} />}
        </Field>
        {below !== null && below >= 10 && <p role="alert" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('weights.belowText', { percent: Math.round(below) })}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('weights.birds')}>{(p) => <Input {...p} inputMode="numeric" className="num" value={birds} onChange={(e) => setBirds(digits(e.target.value))} />}</Field>
          <Field label={`${t('weights.uniformity')} (${t('common.optional')})`} error={bad.even ? t('recording.badNumber') : undefined}>
            {(p) => <AmountInput {...p} unit="%" className="h-12 text-base" value={uniformity} onChange={(e) => setUniformity(e.target.value)} />}
          </Field>
        </div>
        <DayField value={when} />
        <Button type="submit" size="lg" variant="yolk" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

export const lotTone = (lot: { expiry_date: string | null }, today: string) =>
  lot.expiry_date! < today ? 'danger' : expiresSoon(lot, today) ? 'warn' : 'plain';

export { digits };
