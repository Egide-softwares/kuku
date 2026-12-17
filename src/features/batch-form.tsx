import { useQuery } from '@powersync/react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Back } from '@/components/back';
import { CleanFirst } from '@/components/clean-first';
import { Button, Card, Field, Input, Page, Segmented, Select } from '@/components/ui';
import { openBatch } from '@/data/actions';
import { useCleaning } from '@/data/care';
import { useFarm } from '@/data/farm';
import { useBatches, useHouses, type HouseView } from '@/data/queries';
import { useSession } from '@/data/session';
import { mustClean } from '@/domain/cleaning';
import { addDays, ageOf } from '@/domain/dates';

interface Form {
  code: string;
  breed_id: string;
  source: string;
  arrival_type: 'day_old' | 'month_old';
  hatch_date: string;
  estimated: boolean;
  arrival_date: string;
  weight: string;
  opening_count: number;
  record: 'complete' | 'missing';
  house_id: string;
  reason: string;
}

export function OpenBatch() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: breeds } = useQuery<{ id: string; name: string }>('SELECT id, name FROM breeds WHERE farm_id = ? ORDER BY name', [farm.id]);
  const { data: houses } = useHouses();
  const { data: batches } = useBatches();
  const free = houses.filter((h) => !h.batch_id && h.status !== 'out_of_use');
  const cleaning = useCleaning();
  const dirty = (h: HouseView) => mustClean(cleaning.get(h.id), h.last_batch);
  const { register, handleSubmit, control, getValues, setValue, formState: { errors, isSubmitting } } = useForm<Form>({
    defaultValues: {
      code: '', source: '', arrival_type: 'day_old', hatch_date: farm.today, arrival_date: farm.today, estimated: false, weight: '',
      record: 'complete', reason: '', house_id: params.get('house') ?? '',
    },
  });
  const form = { ...getValues(), ...useWatch({ control }) };
  const house = free.find((h) => h.id === form.house_id && !dirty(h));
  const over = !!house && form.opening_count > house.capacity!;

  const save = handleSubmit(async (f) => {
    const who = { farmId: farm.id, userId: farm.userId, today: farm.today };
    const id = await openBatch(
      db,
      who,
      {
        code: f.code.trim(),
        breed_id: f.breed_id || breeds[0]!.id,
        source: f.source.trim(),
        arrival_type: f.arrival_type,
        hatch_date: f.hatch_date,
        hatch_date_estimated: f.estimated ? 1 : 0,
        arrival_date: f.arrival_date,
        arrival_weight_g: f.weight ? Number(f.weight) : undefined,
        opening_count: f.opening_count,
        health_warning: f.record === 'missing' ? t('batches.healthWarning', { lng: 'en' }) : undefined,
      },
      house && { houseId: house.id, quantity: f.opening_count, overCapacityReason: over ? f.reason.trim() : undefined },
    );
    toast.success(t('batches.opened', { code: f.code.trim() }));
    void navigate(`/batches/${id}`, { replace: true });
  });

  return (
    <Page title={t('batches.open')} subtitle={t('batches.openText')} back={<Back to="/batches" />}>
      <form onSubmit={save} className="grid max-w-3xl gap-5">
        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Segmented label={t('batches.arrivalType')} value={form.arrival_type}
              onChange={(v) => { setValue('arrival_type', v); setValue('hatch_date', v === 'day_old' ? form.arrival_date : addDays(form.arrival_date, -30)); }}
              options={[{ value: 'day_old', label: t('batches.day_old') }, { value: 'month_old', label: t('batches.month_old') }]} />
          </div>
          <Field label={t('batches.code')} error={errors.code && t('batches.duplicateCode')}>
            {(p) => <Input {...p} required maxLength={40} placeholder="ISA-2612" {...register('code', {
              validate: (v) => !batches.some((b) => b.code?.toLowerCase() === v.trim().toLowerCase()),
            })} />}
          </Field>
          <Field label={t('batches.breed')}>
            {(p) => <Select {...p} {...register('breed_id')}>{breeds.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}
          </Field>
          <Field label={t('batches.source')} className="sm:col-span-2">{(p) => <Input {...p} required {...register('source')} />}</Field>
          <Field label={t('batches.arrivalDate')} error={errors.arrival_date && t('batches.future')}>
            {(p) => <Input {...p} type="date" required max={farm.today} {...register('arrival_date', { validate: (v) => v <= farm.today })} />}
          </Field>
          <Field label={t('batches.hatchDate')} error={errors.hatch_date && t('batches.dateOrder')}
            hint={form.hatch_date && t('batches.daysOld', { count: ageOf(form.hatch_date, farm.today).days })}>
            {(p) => <Input {...p} type="date" required max={form.arrival_date} {...register('hatch_date', { validate: (v, all) => v <= all.arrival_date })} />}
          </Field>
          <label className="flex min-h-11 items-center gap-3 sm:col-span-2">
            <input type="checkbox" className="size-5 accent-brand" {...register('estimated')} />{t('batches.estimated')}
          </label>
        </Card>
        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t('batches.count')}>
            {(p) => <Input {...p} type="number" inputMode="numeric" min={1} max={1000000} step={1} required {...register('opening_count', { valueAsNumber: true })} />}
          </Field>
          <Field label={t('batches.house')}>
            {(p) => (
              <Select {...p} value={house?.id ?? ''} onChange={(e) => setValue('house_id', e.target.value)}>
                <option value="">{t('batches.placeLater')}</option>
                {free.map((h) => <option key={h.id} value={h.id} disabled={dirty(h)}>{h.name} ({h.capacity}){dirty(h) && `, ${t('care.cleaning.option')}`}</option>)}
              </Select>
            )}
          </Field>
          <div className="grid content-start gap-3 empty:hidden sm:col-span-2"><CleanFirst houses={free} chosen={house} cleaning={cleaning} /></div>
          {over && (
            <Field className="sm:col-span-2" label={t('batches.reasonOver')} hint={t('batches.overBy', { after: form.opening_count, capacity: house.capacity })}>
              {(p) => <Input {...p} required pattern=".*\S.*" {...register('reason')} />}
            </Field>
          )}
          <Field label={`${t('batches.weight')} (${t('common.optional')})`}>
            {(p) => <Input {...p} type="number" inputMode="decimal" min={0} step="any" {...register('weight')} />}
          </Field>
          <Field label={t('batches.vaccineRecord')} hint={form.record === 'missing' ? t('batches.healthWarning') : undefined}>
            {(p) => (
              <Select {...p} {...register('record')}>
                <option value="complete">{t('batches.recordComplete')}</option>
                <option value="missing">{t('batches.recordMissing')}</option>
              </Select>
            )}
          </Field>
        </Card>
        <Button type="submit" size="lg" busy={isSubmitting} className="sm:justify-self-start">{t('batches.open')}</Button>
      </form>
    </Page>
  );
}
