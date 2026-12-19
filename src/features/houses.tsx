import { ClipboardList, Egg, House as HouseIcon, Pencil, Plus, Scale, Skull, SprayCan } from 'lucide-react';
import { IsolateButton, IsolationCard } from '@/components/isolation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Back } from '@/components/back';
import { DeathsChart, EggsChart } from '@/components/day-charts';
import { WeighSheet } from '@/components/health-sheets';
import { CapacityBar, HouseCard } from '@/components/house-card';
import { ClosedRecords, FilterBy, ListEnd, ListFilters, useListFilter, type ListFilter } from '@/components/list-filters';
import { MovementList } from '@/components/movement-list';
import { Badge, Button, Card, Empty, Field, Input, Page, Segmented, Select, Sheet } from '@/components/ui';
import { addHouse, editHouse, type HouseInput } from '@/data/actions';
import { statusOf, useCleaning } from '@/data/care';
import { useFarm } from '@/data/farm';
import { useWithdrawals } from '@/data/health';
import { layingOf, useAssignments, useChecks, useCollections, useHouses, useMovements, usePeople, type HouseView } from '@/data/queries';
import { collectsEggs, HOUSE_TYPES } from '@/domain/laying';
import { useSession } from '@/data/session';
import { MOVEMENT_TYPES } from '@/domain/live-count';
import { useFormat } from '@/lib/format';

import { CheckList } from './daily';
import { CollectionList } from './eggs';

export function Houses() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { data: houses, isLoading } = useHouses();
  const [params, setParams] = useSearchParams();
  const manage = farm.can('house.manage');
  const adding = manage && params.has('add');
  const add = <Button onClick={() => setParams({ add: '1' })}><Plus aria-hidden />{t('houses.add')}</Button>;
  return (
    <Page title={t('houses.title')} action={manage && houses.length > 0 && add}>
      {!isLoading && !houses.length ? (
        <Empty icon={<HouseIcon />} title={t(manage ? 'home.noHouses' : 'home.noAssigned')} action={manage && add}>
          {t(manage ? 'home.noHousesText' : 'home.noAssignedText')}
        </Empty>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4 xl:grid-cols-3">{houses.map((h) => <HouseCard key={h.id} house={h} />)}</div>
      )}
      {adding && <HouseSheet houses={houses} onClose={() => setParams({})} />}
    </Page>
  );
}

function HouseSheet({ house, houses, onClose }: { house?: HouseView; houses: HouseView[]; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const state = useCleaning().get(house?.id ?? '');
  // A used house gets ready through its checklist, not by choosing.
  const statuses = state ? [state.complete ? 'ready' : 'cleaning', 'out_of_use'] : ['empty', 'cleaning', 'ready', 'out_of_use'];
  const { register, handleSubmit, control, formState } = useForm<HouseInput>({
    defaultValues: house
      ? { name: house.name!, type: house.type!, capacity: house.capacity!, status: statusOf(house, state) }
      : { name: '', type: 'laying', status: 'empty' },
  });
  const type = useWatch({ control, name: 'type' });
  return (
    <Sheet open onOpenChange={onClose} title={t(house ? 'houses.editTitle' : 'houses.add')}>
      <form className="grid gap-4" onSubmit={handleSubmit(async (input) => {
        const who = { farmId: farm.id, userId: farm.userId, today: farm.today };
        const values = { ...input, name: input.name.trim() };
        await (house ? editHouse(db, house.id, house.batch_id ? { ...values, status: undefined } : values) : addHouse(db, who, values));
        toast.success(t('common.saved'));
        onClose();
      })}>
        <Field label={t('houses.name')} error={formState.errors.name && t('errors.23505')}>
          {(p) => <Input {...p} autoFocus {...register('name', {
            required: true,
            validate: (v) => !houses.some((h) => h.id !== house?.id && h.name?.toLowerCase() === v.trim().toLowerCase()),
          })} />}
        </Field>
        <Field label={t('houses.type')} hint={t(`houses.typeHints.${type}`)}>
          {(p) => <Select {...p} {...register('type')}>{HOUSE_TYPES.map((v) => <option key={v} value={v}>{t(`houses.types.${v}`)}</option>)}</Select>}
        </Field>
        <Field label={t('houses.capacity')} hint={t('houses.capacityHint')}>
          {(p) => <Input {...p} type="number" inputMode="numeric" min={1} max={1000000} step={1} required {...register('capacity', { valueAsNumber: true, min: 1 })} />}
        </Field>
        {!house?.batch_id && (
          <Field label={t('houses.status')}>
            {(p) => (
              <Select {...p} {...register('status')}>
                {statuses.map((s) => <option key={s} value={s}>{t(`houses.statuses.${s}`)}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Button type="submit" size="lg">{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

export function HousePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const format = useFormat();
  const farm = useFarm();
  const { data: houses, isLoading } = useHouses();
  const house = houses.find((h) => h.id === id);
  const { data: assignments } = useAssignments();
  const { data: people } = usePeople();
  const cleaning = useCleaning().get(id);
  const [editing, setEditing] = useState(false);
  const [weighing, setWeighing] = useState(false);
  const hold = useWithdrawals().get(house?.batch_id ?? '');
  if (!house) return isLoading ? null : <Page title={t('houses.title')} back={<Back to="/houses" />}>{t('home.noAssignedText')}</Page>;
  const workers = assignments.filter((a) => a.house_id === id).map((a) => people.find((p) => p.user_id === a.user_id)?.full_name).filter(Boolean);

  return (
    <Page
      back={<Back to="/houses" />}
      title={house.name}
      subtitle={house.batches.length > 1 ? t('isolation.batches', { codes: house.batches.map((b) => b.batch_code).join(', ') }) : house.batch_id ? <Link className="font-semibold text-link" to={`/batches/${house.batch_id}`}>{house.batch_code}</Link> : t('houses.noBatch')}
      action={
        <>
          {farm.can('house.manage') && <Button variant="outline" onClick={() => setEditing(true)}><Pencil aria-hidden />{t('common.edit')}</Button>}
          <Button asChild variant="outline"><Link to={`/care?house=${id}`}><SprayCan aria-hidden />{t('nav.care')}</Link></Button>
          {house.batch_id && farm.can('record.enter') && <>
            <Button asChild variant="outline"><Link to={`/record/${id}`}><Skull aria-hidden />{t('houses.deaths')}</Link></Button>
            {house.batches.length === 1 && <Button variant="outline" onClick={() => setWeighing(true)}><Scale aria-hidden />{t('weights.weigh')}</Button>}
            <IsolateButton house={house} houses={houses} />
            {house.type !== 'isolation' && collectsEggs(layingOf(house, farm.today)) && <Button asChild variant="outline"><Link to={`/record/${id}/eggs`}><Egg aria-hidden />{t('eggs.collect')}</Link></Button>}
            <Button asChild><Link to={`/record/${id}/day`}><ClipboardList aria-hidden />{t('daily.title')}</Link></Button>
          </>}
          {!house.batch_id && farm.can('batch.open') && !(cleaning && !cleaning.complete) && <Button asChild><Link to={`/batches/new?house=${id}`}><Plus aria-hidden />{t('houses.placeBatch')}</Link></Button>}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1fr_22rem] lg:gap-6">
        <div className="grid gap-5 lg:order-2">
          <IsolationCard house={house} houses={houses} />
          <Card className="grid gap-3">
            <p className="flex items-baseline gap-2">
              <span className="num font-display text-5xl font-bold tracking-tight" data-testid="live-count">{format.number(house.live)}</span>
              <span className="num text-soft">{t('houses.of', { capacity: format.number(house.capacity!) })}</span>
            </p>
            <CapacityBar live={house.live} capacity={house.capacity!} />
            {house.live < 0 && <p className="text-sm text-danger">{t('houses.negative')}</p>}
            <div className="flex flex-wrap gap-2">
              <Badge tone="brand">{t(`houses.types.${house.type}`)}</Badge>
              <Badge>{t(`houses.statuses.${statusOf(house, cleaning)}`)}</Badge>
              {cleaning && <Badge>{t('care.cleaning.empty', { count: cleaning.daysEmpty })}</Badge>}
              {hold?.eggs && <Badge tone="warn">{t('eggs.heldBadge', { date: format.shortDate(hold.eggs) })}</Badge>}
            </div>
            {farm.can('house.manage') && (
              <p className="border-t pt-3 text-sm"><span className="text-soft">{t('houses.workers')}: </span>{workers.join(', ') || t('houses.noWorkers')}</p>
            )}
          </Card>
          <Card>
            <h2 className="mb-1 text-lg font-bold">{t('home.deathsChart')}</h2>
            <DeathsChart houseId={id} />
          </Card>
          {hasEggs(house, farm.today) && (
            <Card>
              <h2 className="mb-1 text-lg font-bold">{t('eggs.perDay')}</h2>
              <EggsChart houseId={id} />
            </Card>
          )}
        </div>
        <HouseHistory house={house} />
      </div>
      {weighing && house.batch_id && <WeighSheet batchId={house.batch_id} houseId={id} onClose={() => setWeighing(false)} />}
      {editing && <HouseSheet house={house} houses={houses} onClose={() => setEditing(false)} />}
    </Page>
  );
}

type View = 'days' | 'eggs' | 'birds';

/** Egg charts and lists: where birds lay now, and in laying houses for what was collected before. */
const hasEggs = (house: HouseView, today: string) => house.type === 'laying' || (!!house.batch_id && house.type !== 'isolation' && collectsEggs(layingOf(house, today)));

/** What was recorded in this house. The three lists share one period. */
function HouseHistory({ house }: { house: HouseView }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const all = farm.can('house.all');
  const days = `${farm.settings.history_days}` as const;
  const filter = useListFilter(all ? ['14', '7', '30', '90', '365', 'own'] : [days, '7']);
  const views: View[] = hasEggs(house, farm.today) ? ['days', 'eggs', 'birds'] : ['days', 'birds'];
  const view = views.find((v) => v === filter.get('view')) ?? 'days';
  const View = { days: Days, eggs: EggsOf, birds: Birds }[view];
  return (
    <Card>
      <Segmented label={t('houses.history')} value={view} onChange={(v) => filter.set('view', v === 'days' ? '' : v)}
        options={views.map((v) => ({ value: v, label: t({ days: 'daily.records', eggs: 'nav.eggs', birds: 'houses.birds' }[v]) }))} />
      <ListFilters filter={filter} label={t('houses.history')} className="my-4">
        {view === 'birds' && <FilterBy filter={filter} by="kind" label={t('filters.kind')} all={t('filters.kinds')} options={MOVEMENT_TYPES.map((k) => ({ value: k, label: t(`record.${k}`) }))} />}
      </ListFilters>
      <View houseId={house.id} filter={filter} />
      <ClosedRecords filter={filter} houseId={house.id} />
    </Card>
  );
}

type ListProps = { houseId: string; filter: ListFilter };

function Days({ houseId, filter }: ListProps) {
  const { data, isLoading } = useChecks({ houseId, from: filter.from ?? '2000-01-01', to: filter.to, limit: filter.limit });
  return <>{data.length > 0 && <CheckList checks={data.slice(0, filter.size)} showDay />}<ListEnd filter={filter} count={data.length} waiting={isLoading} /></>;
}
function EggsOf({ houseId, filter }: ListProps) {
  const { data, isLoading } = useCollections({ houseId, from: filter.from ?? '2000-01-01', until: filter.until, limit: filter.limit });
  return <>{data.length > 0 && <CollectionList collections={data.slice(0, filter.size)} />}<ListEnd filter={filter} count={data.length} waiting={isLoading} /></>;
}
function Birds({ houseId, filter }: ListProps) {
  const { data, isLoading } = useMovements({ ...filter, houseId, type: filter.get('kind') });
  return <>{data.length > 0 && <MovementList movements={data.slice(0, filter.size)} showHouse={false} />}<ListEnd filter={filter} count={data.length} waiting={isLoading} /></>;
}
