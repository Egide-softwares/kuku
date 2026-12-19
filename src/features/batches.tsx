import { useSyncStream } from '@powersync/react';
import { ArrowRightLeft, CalendarClock, ChevronRight, House, Layers, Lock, Plus, Scale, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { BroilerCard } from '@/components/broiler-card';
import { CleanFirst } from '@/components/clean-first';
import { DeathsChart } from '@/components/day-charts';
import { FilterBy, ListEnd, ListFilters, useListFilter } from '@/components/list-filters';
import { MovementList } from '@/components/movement-list';
import { Badge, Button, Card, Empty, Field, Input, Page, Segmented, Select, Sheet } from '@/components/ui';
import { placeBatch, transferBirds } from '@/data/actions';
import { useCleaning } from '@/data/care';
import { useFarm, useWho } from '@/data/farm';
import { useBatches, useHouses, useMovements, useOpenPlacements, type BatchView, type HouseView } from '@/data/queries';
import { useSession } from '@/data/session';
import { mustClean } from '@/domain/cleaning';
import { ageOf } from '@/domain/dates';
import { MOVEMENT_TYPES } from '@/domain/live-count';
import { errorText, useFormat } from '@/lib/format';
import { BatchHealth, BatchPlan } from './batch-health';

const STATUS_TONE = { open: 'brand', close_requested: 'warn', closed: 'plain' } as const;
const tone = (status: string | null) => STATUS_TONE[(status ?? 'open') as keyof typeof STATUS_TONE];

export function Batches() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data: batches, isLoading } = useBatches();
  const filter = useListFilter(['all', '90', '365', 'own'], '', 20);
  const closed = filter.get('view') === 'closed';
  // Closed ones add up over the years, so they have a list of their own, with the last one closed at the top.
  const rows = !closed ? batches.filter((b) => b.status !== 'closed')
    : batches.filter((b) => b.status === 'closed' && (!filter.from || b.closed_date! >= filter.from) && (!filter.to || b.closed_date! <= filter.to)).sort((a, b) => (a.closed_date! < b.closed_date! ? 1 : -1));
  const add = farm.can('batch.open') && <Button asChild><Link to="/batches/new"><Plus aria-hidden />{t('batches.open')}</Link></Button>;
  return (
    <Page title={t('batches.title')} action={batches.length > 0 && add}>
      {!isLoading && !batches.length ? (
        <Empty icon={<Layers />} title={t('batches.none')} action={add}>{t('batches.noneText')}</Empty>
      ) : (
        <div className="grid gap-3">
          <Segmented label={t('batches.show')} value={closed ? 'closed' : 'open'} onChange={(v) => filter.set('view', v === 'closed' ? v : '')}
            options={(['open', 'closed'] as const).map((v) => ({ value: v, label: t(`batches.statuses.${v}`) }))} />
          {closed && <ListFilters filter={filter} label={t('batches.title')} className="max-w-md" />}
          <ul className="grid gap-3">
            {rows.slice(0, closed ? filter.size : undefined).map((b) => (
              <li key={b.id}>
                <Link to={`/batches/${b.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 transition hover:border-ring sm:grid-cols-[1.4fr_1fr_1fr_1fr_auto] sm:p-5">
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-lg font-bold">{b.code}<Badge tone={tone(b.status)}>{t(`batches.statuses.${b.status}`)}</Badge></span>
                    <span className="block truncate text-sm text-soft">{[b.breed, b.houses].filter(Boolean).join(' · ')}</span>
                  </span>
                  <ChevronRight className="size-5 text-soft sm:order-last" aria-hidden />
                  <span className="col-span-2 flex flex-wrap justify-between gap-3 border-t pt-3 sm:grid sm:grid-cols-3 sm:col-span-3 sm:border-t-0 sm:pt-0">
                    <Figure label={t('home.live')} value={format.number(b.live)} />
                    <Figure label={t('batches.age')} value={t('batches.weeks', { count: ageOf(b.hatch_date!, b.closed_date ?? farm.today).weeks })} />
                    <Figure label={t('batches.mortality')} value={mortality(b)} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {closed ? <ListEnd filter={filter} count={rows.length} waiting={isLoading} /> : !rows.length && !isLoading && <p className="py-6 text-center text-soft">{t('batches.noOpen')}</p>}
        </div>
      )}
    </Page>
  );
}

const mortality = (b: BatchView) => (b.placed ? `${((b.died / b.placed) * 100).toFixed(1)}%` : '—');

const Figure = ({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) => (
  <span className="block">
    <span className="block text-sm text-soft">{label}</span>
    <span className="num block font-display text-lg leading-tight sm:text-xl font-bold" data-testid={testId}>{value}</span>
  </span>
);

const TABS = ['overview', 'plan', 'health'] as const;

type Open = 'place' | 'transfer' | 'close' | 'dates' | null;

export function BatchPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const format = useFormat();
  const farm = useFarm();
  const { data: batches, isLoading } = useBatches();
  const batch = batches.find((b) => b.id === id);
  const { data: placements } = useOpenPlacements(id);
  const [sheet, setSheet] = useState<Open>(null);
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((x) => x === params.get('tab')) ?? 'overview';
  if (!batch) return isLoading ? null : <Page title={t('batches.title')} back={<BackToBatches />}>{t('batches.none')}</Page>;

  const closed = batch.status === 'closed';
  const manage = farm.can('house.manage') && !closed;
  const unplaced = batch.opening_count! - batch.placed;
  return (
    <Page
      back={<BackToBatches />}
      title={<span className="flex flex-wrap items-center gap-3">{batch.code}<Badge tone={tone(batch.status)}>{t(`batches.statuses.${batch.status}`)}</Badge></span>}
      subtitle={[batch.breed, batch.source].filter(Boolean).join(' · ')}
      action={manage && (
        <>
          {placements.length > 0 && <Button variant="outline" onClick={() => setSheet('transfer')}><ArrowRightLeft aria-hidden />{t('batches.transfer')}</Button>}
          {placements[0] && <Button variant="outline" asChild><Link to={`/record/${placements[0].house_id}?type=adjusted_down`}><Scale aria-hidden />{t('batches.adjust')}</Link></Button>}
          {batch.status === 'open' && farm.can('batch.close.request') && <Button variant="outline" onClick={() => setSheet('close')}><Lock aria-hidden />{t('batches.close')}</Button>}
        </>
      )}
    >
      {closed && <ClosedHistory batchId={id} />}
      {batch.health_warning && (
        <p className="flex gap-3 rounded-2xl bg-warn-tint p-4 font-medium text-warn"><TriangleAlert className="size-5 shrink-0" aria-hidden />{batch.health_warning}</p>
      )}
      <Card className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Figure label={t('home.live')} value={format.number(batch.live)} testId="live-count" />
        <Figure label={t('batches.age')} value={t('batches.weeks', { count: ageOf(batch.hatch_date!, batch.closed_date ?? farm.today).weeks })} />
        <Figure label={t('batches.placed')} value={format.number(batch.placed)} />
        <Figure label={t('batches.mortality')} value={mortality(batch)} />
      </Card>
      {farm.can('house.all') && (
        <Segmented label={batch.code!} value={tab} onChange={(v) => setParams(v === 'overview' ? {} : { tab: v }, { replace: true })}
          options={TABS.map((v) => ({ value: v, label: t(`batches.tabs.${v}`) }))} />
      )}
      {tab === 'plan' && <BatchPlan batch={batch} />}
      {tab === 'health' && <BatchHealth batch={batch} />}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1fr_22rem] lg:gap-6">
          <div className="grid gap-5 lg:order-2">
            {!closed && (
              <Card className="grid gap-3">
                <h2 className="text-lg font-bold">{t('batches.where')}</h2>
                {placements.length === 0 && <p className="text-soft">{t('batches.notPlaced')}</p>}
                {placements.map((p) => (
                  <Link key={p.id} to={`/houses/${p.house_id}`} className="flex min-h-12 items-center gap-3 rounded-xl bg-sunken px-3 py-2">
                    <House className="size-5 text-soft" aria-hidden /><span className="flex-1 font-semibold">{p.house}</span><span className="num">{format.number(p.live)}</span>
                  </Link>
                ))}
                {manage && unplaced > 0 && <Button onClick={() => setSheet('place')}>{t('batches.place')}</Button>}
              </Card>
            )}
            {batch.purpose === 'meat' && <BroilerCard batch={batch} />}
            <Card>
              <h2 className="mb-1 text-lg font-bold">{t('home.deathsChart')}</h2>
              <DeathsChart batchId={id} />
            </Card>
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold">{t('batches.details')}</h2>
                {manage && <Button variant="ghost" size="sm" onClick={() => setSheet('dates')}><CalendarClock aria-hidden />{t('batches.fixDates')}</Button>}
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-soft">{t('batches.arrivalType')}</dt><dd>{t(`batches.${batch.arrival_type}`)}</dd>
                <dt className="text-soft">{t('batches.hatched')}</dt>
                <dd className="flex flex-wrap items-center gap-2">{format.date(batch.hatch_date)}{!!batch.hatch_date_estimated && <Badge tone="warn">{t('batches.ageEstimated')}</Badge>}</dd>
                <dt className="text-soft">{t('batches.arrived')}</dt><dd>{format.date(batch.arrival_date)}</dd>
                {batch.closed_date && <><dt className="text-soft">{t('batches.statuses.closed')}</dt><dd>{format.date(batch.closed_date)}</dd></>}
              </dl>
            </Card>
          </div>
          <Card>
            <h2 className="mb-3 text-lg font-bold">{t('houses.history')}</h2>
            <BatchHistory batch={batch} />
          </Card>
        </div>
      )}
      {sheet === 'transfer' && <TransferSheet batch={batch} onClose={() => setSheet(null)} />}
      {sheet === 'place' && <PlaceSheet batch={batch} birds={unplaced} onClose={() => setSheet(null)} />}
      {sheet === 'close' && <CloseSheet batch={batch} onClose={() => setSheet(null)} />}
      {sheet === 'dates' && <DatesSheet batch={batch} onClose={() => setSheet(null)} />}
    </Page>
  );
}

function BatchHistory({ batch }: { batch: BatchView }) {
  const { t } = useTranslation();
  const filter = useListFilter(batch.status === 'closed' ? ['all', 'own'] : ['all', '7', '30', '90', 'own']);
  const { data, isLoading } = useMovements({ ...filter, batchId: batch.id, type: filter.get('kind') });
  return (
    <>
      <ListFilters filter={filter} label={t('houses.history')} className="mb-4">
        <FilterBy filter={filter} by="kind" label={t('filters.kind')} all={t('filters.kinds')} options={MOVEMENT_TYPES.map((k) => ({ value: k, label: t(`record.${k}`) }))} />
      </ListFilters>
      {data.length > 0 && <MovementList movements={data.slice(0, filter.size)} />}
      <ListEnd filter={filter} count={data.length} waiting={isLoading} />
    </>
  );
}

const BackToBatches = () => {
  const { t } = useTranslation();
  return <Link to="/batches" className="-ml-2 inline-flex min-h-10 items-center rounded-xl px-2 text-sm font-semibold text-soft hover:bg-sunken">← {t('batches.title')}</Link>;
};

/** Closed batches are not kept on the device. Opening the page downloads this one. */
function ClosedHistory({ batchId }: { batchId: string }) {
  useSyncStream({ name: 'batch_history', parameters: { batch_id: batchId } });
  return null;
}

type SheetProps = { batch: BatchView; onClose: () => void };

/** Moves birds of one batch to another house. A suggested move comes with its houses and every bird filled in. */
export function TransferSheet({ batch, onClose, from: fromHouse, to: toHouse, all }: { batch: { id: string }; onClose: () => void; from?: string; to?: string; all?: boolean }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const { data: placements } = useOpenPlacements(batch.id);
  const { data: houses } = useHouses();
  const [fromId, setFrom] = useState(fromHouse ?? '');
  const [toId, setTo] = useState(toHouse ?? '');
  // A suggested move takes every bird, once the live count has loaded.
  const [typed, setQuantity] = useState<string | null>(all ? null : '');
  const [reason, setReason] = useState('');
  const from = placements.find((p) => p.house_id === fromId) ?? placements[0];
  const targets = houses.filter((h) => h.id !== from?.house_id && h.status !== 'out_of_use' && (!h.batch_id || h.batch_id === batch.id || h.type === 'isolation'));
  const cleaning = useCleaning();
  const dirty = (h: HouseView) => mustClean(cleaning.get(h.id), h.last_batch, batch.id);
  const to = targets.find((h) => h.id === toId && !dirty(h)) ?? targets.find((h) => !dirty(h));
  const quantity = typed ?? (from ? String(Math.max(0, from.live)) : '');
  const n = Number(quantity);
  const after = (to?.batch_id ? to.live : 0) + n;
  const over = !!to && n > 0 && after > to.capacity!;
  const tooMany = !!from && n > from.live;
  if (!from) return null;
  return (
    <Sheet open onOpenChange={onClose} title={t('batches.transferTitle')}>
      {!to ? <div className="grid gap-3"><p className="text-soft">{t('batches.noFreeHouse')}</p><CleanFirst houses={targets} cleaning={cleaning} batch={batch.id} /></div> : (
        <form className="grid gap-4" onSubmit={async (e) => {
          e.preventDefault();
          if (!n || tooMany) return;
          await transferBirds(db, who, {
            batchId: batch.id, fromPlacementId: from.id, fromHouseId: from.house_id!, toHouseId: to.id, quantity: n, live: from.live,
            reason: over ? reason.trim() : undefined,
          });
          toast.success(t('common.saved'));
          onClose();
        }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('batches.from')}>
              {(p) => <Select {...p} value={from.house_id!} onChange={(e) => setFrom(e.target.value)}>{placements.map((x) => <option key={x.id} value={x.house_id!}>{x.house}</option>)}</Select>}
            </Field>
            <Field label={t('batches.to')}>
              {(p) => <Select {...p} value={to.id} onChange={(e) => setTo(e.target.value)}>{targets.map((h) => <option key={h.id} value={h.id} disabled={dirty(h)}>{h.name}{dirty(h) && `, ${t('care.cleaning.option')}`}</option>)}</Select>}
            </Field>
          </div>
          <CleanFirst houses={targets} chosen={to} cleaning={cleaning} batch={batch.id} />
          <Field label={t('batches.howMany')} error={tooMany ? t('batches.tooMany', { count: from.live }) : undefined}>
            {(p) => (
              <div className="flex gap-2">
                <Input {...p} inputMode="numeric" required value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))} />
                <Button variant="outline" className="h-12" onClick={() => setQuantity(String(Math.max(0, from.live)))}>{t('batches.moveAll', { count: from.live })}</Button>
              </div>
            )}
          </Field>
          {over && (
            <Field label={t('batches.reasonOver')} hint={t('batches.overBy', { after, capacity: to.capacity })}>
              {(p) => <Input {...p} required pattern=".*\S.*" value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          )}
          <Button type="submit" size="lg" disabled={!n || tooMany}>{t('batches.move')}</Button>
        </form>
      )}
    </Sheet>
  );
}

function PlaceSheet({ batch, birds, onClose }: SheetProps & { birds: number }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const { data: houses } = useHouses();
  const free = houses.filter((h) => !h.batch_id && h.status !== 'out_of_use');
  const [houseId, setHouse] = useState('');
  const [quantity, setQuantity] = useState(String(birds));
  const [reason, setReason] = useState('');
  const cleaning = useCleaning();
  const dirty = (h: HouseView) => mustClean(cleaning.get(h.id), h.last_batch, batch.id);
  const house = free.find((h) => h.id === houseId && !dirty(h)) ?? free.find((h) => !dirty(h));
  const n = Number(quantity);
  const over = !!house && n > house.capacity!;
  return (
    <Sheet open onOpenChange={onClose} title={t('batches.place')}>
      {!house ? <div className="grid gap-3"><p className="text-soft">{t('batches.noFreeHouse')}</p><CleanFirst houses={free} cleaning={cleaning} batch={batch.id} /></div> : (
        <form className="grid gap-4" onSubmit={async (e) => {
          e.preventDefault();
          await placeBatch(db, who, batch.id, { houseId: house.id, quantity: n, overCapacityReason: over ? reason.trim() : undefined });
          toast.success(t('common.saved'));
          onClose();
        }}>
          <Field label={t('batches.house')}>
            {(p) => <Select {...p} value={house.id} onChange={(e) => setHouse(e.target.value)}>{free.map((h) => <option key={h.id} value={h.id} disabled={dirty(h)}>{h.name} ({h.capacity}){dirty(h) && `, ${t('care.cleaning.option')}`}</option>)}</Select>}
          </Field>
          <CleanFirst houses={free} chosen={house} cleaning={cleaning} batch={batch.id} />
          <Field label={t('batches.howMany')}>
            {(p) => <Input {...p} inputMode="numeric" required value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))} />}
          </Field>
          {over && (
            <Field label={t('batches.reasonOver')} hint={t('batches.overBy', { after: n, capacity: house.capacity })}>
              {(p) => <Input {...p} required pattern=".*\S.*" value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          )}
          <Button type="submit" size="lg" disabled={!n || n > birds}>{t('batches.place')}</Button>
        </form>
      )}
    </Sheet>
  );
}

function CloseSheet({ batch, onClose }: SheetProps) {
  const { t } = useTranslation();
  const { client } = useSession();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open onOpenChange={onClose} title={t('batches.closeTitle', { code: batch.code })} description={t('batches.closeText')}>
      <form className="grid gap-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const { error } = await client.rpc('request_batch_close', { p_batch: batch.id, p_reason: reason });
        setBusy(false);
        if (error) return void toast.error(errorText(t, error));
        toast.success(t('batches.requested'));
        onClose();
      }}>
        {batch.live > 0 && <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('batches.closeLive', { count: batch.live })}</p>}
        <Field label={t('batches.reason')} hint={t('common.needsInternet')}>
          {(p) => <Input {...p} required pattern=".*\S.*" value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        <Button type="submit" size="lg" busy={busy}>{t('batches.send')}</Button>
      </form>
    </Sheet>
  );
}

function DatesSheet({ batch, onClose }: SheetProps) {
  const { t } = useTranslation();
  const { client } = useSession();
  const [date, setDate] = useState(batch.hatch_date!);
  const [estimated, setEstimated] = useState(!!batch.hatch_date_estimated);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open onOpenChange={onClose} title={t('batches.datesTitle')}>
      <form className="grid gap-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const { error } = await client.rpc('correct_batch_dates', { p_batch: batch.id, p_hatch_date: date, p_estimated: estimated, p_reason: reason });
        setBusy(false);
        if (error) return void toast.error(errorText(t, error));
        toast.success(t('common.saved'));
        onClose();
      }}>
        <Field label={t('batches.hatchDate')}>{(p) => <Input {...p} type="date" required max={batch.arrival_date!} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-brand" checked={estimated} onChange={(e) => setEstimated(e.target.checked)} />{t('batches.estimated')}</label>
        <Field label={t('batches.reason')} hint={t('common.needsInternet')}>{(p) => <Input {...p} required pattern=".*\S.*" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <Button type="submit" size="lg" busy={busy}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
