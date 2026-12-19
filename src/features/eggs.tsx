import { ChevronRight, Egg, PackageCheck, PackageMinus, PackageX, Scale, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { StockAsOf } from '@/components/stock-as-of';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { Back } from '@/components/back';
import { EggsChart } from '@/components/day-charts';
import { ClosedRecords, FilterBy, OlderRecords, ListEnd, ListFilters, useListFilter, type Period } from '@/components/list-filters';
import { CorrectSheet, RecordRow } from '@/components/record-row';
import { AmountInput, CountField, DESTINATIONS, SaveBar, SavedScreen, toNumber } from '@/components/recording';
import { Button, Card, Empty, Field, Input, Page, Segmented, Sheet } from '@/components/ui';
import { DayField, useDay } from '@/components/when';
import { correctEggMovement, correctEggs, moveEggs, recordEggs } from '@/data/actions';
import { useCanCorrect, useFarm } from '@/data/farm';
import { useWithdrawals } from '@/data/health';
import { eggsIn, layingOf, useCollections, useEggMovements, useEggStore, useHouses, type CollectionView, type EggMovementView, type HouseView } from '@/data/queries';
import { collectsEggs } from '@/domain/laying';
import { useSession } from '@/data/session';
import { addDays, dayStart, isToCome, momentOn, NOON } from '@/domain/dates';
import { brokenPercent, toTrays, TRAY } from '@/domain/eggs';
import { isCounted, needsApproval } from '@/domain/stock';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

const SIZES = ['small', 'medium', 'large', 'extra_large'];

/** "12 trays + 4 eggs", the way eggs are counted on the farm. */
function useTrays() {
  const { t } = useTranslation();
  return (eggs: number) => {
    const { trays, single } = toTrays(eggs);
    return [trays !== 0 && t('eggs.trays', { count: trays }), (single !== 0 || trays === 0) && t('eggs.single', { count: single })].filter(Boolean).join(' + ');
  };
}

/** Full trays and loose eggs, added up as they are typed. */
function TrayFields({ trays, setTrays, single, setSingle, label }: {
  trays: string; setTrays: (v: string) => void; single: string; setSingle: (v: string) => void; label: string;
}) {
  const { t } = useTranslation();
  const digits = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return (
    <fieldset className="grid grid-cols-2 gap-3">
      <legend className="mb-1.5 text-sm font-semibold">{label}</legend>
      <Field label={t('eggs.fullTrays')} hint={t('eggs.trayOf', { count: TRAY })}>
        {(p) => <Input {...p} inputMode="numeric" autoComplete="off" maxLength={4} placeholder="–" value={trays} onChange={(e) => setTrays(digits(e.target.value))} className="num h-16 text-center font-display text-3xl font-bold" />}
      </Field>
      <Field label={t('eggs.loose')}>
        {(p) => <Input {...p} inputMode="numeric" autoComplete="off" maxLength={5} placeholder="–" value={single} onChange={(e) => setSingle(digits(e.target.value))} className="num h-16 text-center font-display text-3xl font-bold" />}
      </Field>
    </fieldset>
  );
}
const sum = (trays: string, single: string) => Number(trays || 0) * TRAY + Number(single || 0);

export function CollectEggs() {
  const { t } = useTranslation();
  const { houseId = '' } = useParams();
  const format = useFormat();
  const farm = useFarm();
  const { db } = useSession();
  const trays = useTrays();
  const { data: houses, isLoading } = useHouses();
  const house = houses.find((h) => h.id === houseId);
  const when = useDay(house?.placed_on);
  const { day, past } = when;
  const { data: sameDay } = useCollections({ houseId, from: day, until: dayStart(addDays(day, 1), farm.time_zone) });
  const held = useWithdrawals(day);
  const [full, setFull] = useState('');
  const [single, setSingle] = useState('');
  const [broken, setBroken] = useState('');
  const [dirty, setDirty] = useState('');
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [weight, setWeight] = useState('');
  const [time, setTime] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ count: number; day: string; all: number } | null>(null);

  if (isLoading) return null;
  if (!house?.batch_id) return <Page title={t('eggs.collect')} back={<Back to="/record" />}><p className="text-soft">{t('record.noBatch')}</p></Page>;

  const already = sameDay.filter((e) => !e.is_corrected).reduce((n, e) => n + eggsIn(e), 0);
  const good = sum(full, single);
  const total = good + Number(broken || 0) + Number(dirty || 0);
  const graded = Object.values(sizes).reduce((n, v) => n + Number(v || 0), 0);
  const grams = toNumber(weight);
  const badWeight = grams !== undefined && !(grams > 0 && grams < 200);
  const at = time || past ? momentOn(day, time || NOON, farm.time_zone) : undefined;
  const tooLate = !!at && isToCome(at);
  const ready = total > 0 && graded <= total && !badWeight && when.valid && !tooLate;

  async function save() {
    if (!ready || busy || !house?.batch_id) return;
    setBusy(true);
    try {
      await recordEggs(db, { farmId: farm.id, userId: farm.userId, today: day, at }, {
        batch_id: house.batch_id, house_id: house.id, good, broken: Number(broken || 0), dirty: Number(dirty || 0),
        sizes: Object.fromEntries(Object.entries(sizes).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)])),
        sample_weight_g: grams,
      });
      setSaved({ count: total, day, all: already + total });
      for (const clear of [setFull, setSingle, setBroken, setDirty, setWeight, setTime]) clear('');
      setSizes({});
      when.today();
    } catch {
      toast.error(t('recording.notSaved'));
    }
    setBusy(false);
  }

  const hold = held.get(house.batch_id);
  const keepApart = hold?.eggs && (
    <div role="alert" data-testid="hold-warning" className="flex max-w-4xl gap-3 rounded-2xl bg-warn-tint p-4 text-left text-warn">
      <TriangleAlert className="size-6 shrink-0" aria-hidden />
      <div><p className="font-bold">{t('eggs.holdTitle')}</p><p>{t('eggs.holdText', { medicine: hold.medicine, date: format.date(hold.eggs) })}</p></div>
    </div>
  );

  if (saved !== null) {
    return (
      <SavedScreen notice={keepApart} text={t(saved.day < farm.today ? 'eggs.savedOn' : 'eggs.savedText', { count: saved.count, house: house.name, today: format.number(saved.all), date: format.shortDate(saved.day) })}>
        <Button variant="outline" size="lg" onClick={() => setSaved(null)}>{t('record.another')}</Button>
      </SavedScreen>
    );
  }

  return (
    <Page back={<Back to="/" />} title={t('eggs.collect')}
      subtitle={<span className="num">{house.name} · {house.batch_code} · {t(past ? 'eggs.soFarOn' : 'eggs.todaySoFar', { count: already, date: format.shortDate(day) })}</span>}>
      {keepApart}
      <form className="grid max-w-4xl grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid min-w-0 grid-cols-1 content-start gap-4">
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-shell px-5 py-3 text-shell-ink lg:py-6" aria-live="polite">
            <p className={cn('num font-display text-5xl leading-none font-bold lg:text-6xl', !total && 'opacity-35')} data-testid="egg-total">{format.number(total)}</p>
            <p className="text-right text-sm text-shell-soft">{total ? trays(total) : t('eggs.enter')}</p>
          </div>
          <Card className="grid grid-cols-1 gap-4">
            <TrayFields label={t('eggs.good')} trays={full} setTrays={setFull} single={single} setSingle={setSingle} />
            <Field label={t('eggs.broken')}>{({ id }) => <CountField id={id} value={broken} onChange={setBroken} label={t('eggs.broken')} />}</Field>
            <Field label={t('eggs.dirty')}>{({ id }) => <CountField id={id} value={dirty} onChange={setDirty} label={t('eggs.dirty')} />}</Field>
          </Card>
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-4">
          {already + total > house.live && total > 0 && <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('eggs.moreThanBirds', { count: house.live })}</p>}
          <details open className="group rounded-2xl border bg-card">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between px-4 font-semibold sm:px-5">
              <span>{t('eggs.more')} <span className="font-normal text-soft">({t('common.optional')})</span></span>
              <ChevronRight className="size-5 text-soft transition group-open:rotate-90" aria-hidden />
            </summary>
            <div className="grid grid-cols-2 gap-3 px-4 pb-4 sm:px-5 sm:pb-5">
              <div className="col-span-2"><DayField value={when} /></div>
              <Field label={t('eggs.time')} error={tooLate ? t('eggs.timeLater') : undefined}>
                {(p) => <Input {...p} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}
              </Field>
              <Field label={t('eggs.weight')} error={badWeight ? t('recording.badNumber') : undefined}>
                {(p) => <AmountInput {...p} unit="g" className="h-12" value={weight} onChange={(e) => setWeight(e.target.value)} />}
              </Field>
              {SIZES.map((s) => (
                <Field key={s} label={t(`eggs.sizes.${s}`)}>
                  {(p) => <Input {...p} inputMode="numeric" autoComplete="off" maxLength={5} className="num" value={sizes[s] ?? ''} onChange={(e) => setSizes((all) => ({ ...all, [s]: e.target.value.replace(/\D/g, '') }))} />}
                </Field>
              ))}
              {graded > total && <p role="alert" className="col-span-2 text-sm text-danger">{t('eggs.tooManyGraded', { graded: format.number(graded), total: format.number(total) })}</p>}
            </div>
          </details>
        </div>
        <SaveBar className="lg:col-span-2" busy={busy} disabled={!ready}>{total ? t('eggs.save', { count: total }) : t('eggs.enter')}{total > 0 && past && ` · ${format.shortDate(day)}`}</SaveBar>
      </form>
    </Page>
  );
}

/** The egg store for those who see every house, and the collections for everyone. */
export function Eggs() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { data: houses } = useHouses();
  const collectIn = farm.can('record.enter') ? houses.filter((h) => h.batch_id && h.type !== 'isolation' && collectsEggs(layingOf(h, farm.today))) : [];
  return (
    <Page title={t('nav.eggs')}>
      {farm.can('house.all') && <Store />}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
        <div className="grid grid-cols-1 gap-5">
          {collectIn.length > 0 && (
            <Card className="grid gap-3">
              <h2 className="text-lg font-bold">{t('eggs.collect')}</h2>
              {collectIn.map((h) => (
                <Button key={h.id} asChild variant="outline" size="lg" className="justify-between px-4 text-base">
                  <Link to={`/record/${h.id}/eggs`}><span className="flex items-center gap-3"><Egg aria-hidden />{h.name}</span><ChevronRight aria-hidden /></Link>
                </Button>
              ))}
            </Card>
          )}
          <Card><h2 className="mb-1 text-lg font-bold">{t('eggs.perDay')}</h2><EggsChart /></Card>
          {farm.can('house.all') && <StoreHistory />}
        </div>
        <Card>
          <h2 className="mb-3 text-lg font-bold">{t('eggs.collections')}</h2>
          <Collections houses={houses} />
        </Card>
      </div>
    </Page>
  );
}

const YEAR: Period[] = ['7', '30', '90', '365', 'own'];

function Collections({ houses }: { houses: HouseView[] }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const all = farm.can('house.all');
  const filter = useListFilter(all ? YEAR : ['7', `${farm.settings.history_days}`]);
  const laying = houses.filter((h) => h.type === 'laying' || (h.batch_id && h.type !== 'isolation' && collectsEggs(layingOf(h, farm.today))));
  const houseId = laying.find((h) => h.id === filter.get('house'))?.id;
  const { data, isLoading } = useCollections({ houseId, from: filter.from ?? '2000-01-01', until: filter.until, flagged: filter.get('show') === 'review', limit: filter.limit });
  return (
    <>
      <ListFilters filter={filter} label={t('eggs.collections')} className="mb-4">
        {laying.length > 1 && <FilterBy filter={filter} by="house" label={t('filters.house')} all={t('filters.houses')} options={laying.map((h) => ({ value: h.id, label: h.name! }))} />}
        <FilterBy filter={filter} by="show" label={t('filters.which')} all={t('filters.records')} options={[{ value: 'review', label: t('filters.review') }]} />
      </ListFilters>
      {data.length > 0 && <CollectionList collections={data.slice(0, filter.size)} showHouse />}
      <ListEnd filter={filter} count={data.length} waiting={isLoading} none={<Empty icon={<Egg />} title={t('eggs.none')}>{t('eggs.noneText')}</Empty>} />
      <ClosedRecords filter={filter} houseId={houseId} />
    </>
  );
}

type Move = 'out' | 'broken' | 'count' | 'discarded';

function Store() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const trays = useTrays();
  const store = useEggStore();
  const [sheet, setSheet] = useState<Move | null>(null);
  return (
    <section className="grid grid-cols-1 gap-5 hero rounded-3xl p-5 sm:p-7 lg:grid-cols-[1fr_auto] lg:items-end">
      <div>
        <h2 className="text-lg font-semibold text-shell-soft">{t('eggs.inStore')}</h2>
        <p className="num mt-2 font-display text-6xl leading-none font-bold tracking-tight sm:text-7xl" data-testid="egg-store">{format.number(store.available)}</p>
        <p className="mt-2 text-shell-soft">{trays(store.available)}</p>
        <StockAsOf className="mt-3 text-shell-soft" />
        {store.available < 0 && <p className="mt-2 font-medium text-lime">{t(store.on_hold > 0 ? 'eggs.soldHeld' : 'eggs.belowZero')}</p>}
        {store.on_hold > 0 && (
          <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 font-medium text-lime">
            <span data-testid="eggs-on-hold">{t('eggs.onHold', { count: store.on_hold })}</span>
            {farm.can('stock.adjust') && <Button variant="ghost" className="bg-veil hover:brightness-95" onClick={() => setSheet('discarded')}><Trash2 aria-hidden />{t('eggs.do.discarded')}</Button>}
          </p>
        )}
      </div>
      {farm.can('stock.adjust') && (
        <div className="grid grid-cols-3 gap-2">
          {([['out', PackageMinus], ['broken', PackageX], ['count', Scale]] as const).map(([move, Icon]) => (
            <Button key={move} variant={move === 'out' ? 'yolk' : 'ghost'} onClick={() => setSheet(move)}
              className={cn('h-auto min-h-16 flex-col gap-1 px-2 py-2 text-sm whitespace-normal lg:min-w-28', move !== 'out' && 'bg-veil hover:brightness-95')}>
              <Icon className="!size-5" aria-hidden />{t(`eggs.do.${move}`)}
            </Button>
          ))}
        </div>
      )}
      {sheet && <MoveSheet move={sheet} available={sheet === 'discarded' ? store.on_hold : store.available} onClose={() => setSheet(null)} />}
    </section>
  );
}

function MoveSheet({ move, available, onClose }: { move: Move; available: number; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { db } = useSession();
  const trays = useTrays();
  const [full, setFull] = useState('');
  const [single, setSingle] = useState('');
  const [destination, setDestination] = useState('sold');
  const [reason, setReason] = useState('');
  const when = useDay();
  const quantity = sum(full, single);
  const entered = full !== '' || single !== '';
  const difference = quantity - available;
  const waits = move === 'count' && entered && !farm.can('approval.decide') && needsApproval(Math.abs(difference), available, farm.settings.stock_adjust_eggs, farm.settings);
  const valid = move === 'count' ? entered && difference !== 0 && reason.trim().length > 0 : quantity > 0 && when.valid;
  return (
    <Sheet open onOpenChange={onClose} title={t(`eggs.do.${move}`)} description={t(move === 'discarded' ? 'eggs.heldHas' : 'eggs.storeHas', { count: available, eggs: format.number(available), trays: trays(available) })}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await moveEggs(db, { farmId: farm.id, userId: farm.userId, today: move === 'count' ? farm.today : when.day }, move === 'count'
          ? { type: difference > 0 ? 'adjusted_up' : 'adjusted_down', quantity: Math.abs(difference), reason: reason.trim(), waits }
          : { type: move, quantity, destination: move === 'out' ? destination : undefined, reason: reason.trim() || undefined });
        toast.success(t(waits ? 'stock.sent' : 'common.saved'));
        onClose();
      }}>
        <TrayFields label={t(move === 'count' ? 'eggs.counted' : 'eggs.howMany')} trays={full} setTrays={setFull} single={single} setSingle={setSingle} />
        {move === 'count' && entered && (
          <p className="rounded-xl bg-sunken p-3 font-medium" role="status">
            {difference === 0 ? t('eggs.matches') : t(difference > 0 ? 'eggs.foundMore' : 'eggs.foundLess', { count: Math.abs(difference) })}
          </p>
        )}
        {waits && <p data-testid="needs-approval" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('stock.needsApproval')}</p>}
        {move !== 'count' && quantity > available && <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('eggs.notThere')}</p>}
        {move === 'out' && (
          <Segmented label={t('record.destination')} value={destination} onChange={setDestination}
            options={DESTINATIONS.map((d) => ({ value: d, label: t(`record.destinations.${d}`) }))} />
        )}
        {move !== 'count' && <DayField value={when} />}
        <Field label={move === 'count' ? t('eggs.whyDifferent') : `${t('eggs.note')} (${t('common.optional')})`}>
          {(p) => <Input {...p} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

const STORE_ICONS: Record<string, LucideIcon> = { in: PackageCheck, out: PackageMinus, broken: PackageX, adjusted_up: Scale, adjusted_down: Scale, discarded: Trash2 };

function StoreHistory() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const canCorrect = useCanCorrect();
  const { db } = useSession();
  const who = { farmId: farm.id, userId: farm.userId, today: farm.today };
  const filter = useListFilter(['30', '7', '90', '365', 'all', 'own'], 'store', 20);
  const kind = filter.get('kind');
  const { data: movements, isLoading } = useEggMovements({ ...filter, type: kind === 'review' ? undefined : kind, flagged: kind === 'review' });
  const store = useEggStore();
  const [editing, setEditing] = useState<EggMovementView | null>(null);
  return (
    <Card>
      <h2 className="mb-3 text-lg font-bold">{t('eggs.history')}</h2>
      <ListFilters filter={filter} label={t('eggs.history')} className="mb-4">
        <FilterBy filter={filter} by="kind" label={t('filters.kind')} all={t('filters.kinds')}
          options={[{ value: 'review', label: t('filters.review') }, ...Object.keys(STORE_ICONS).map((k) => ({ value: k, label: t(`eggs.moves.${k}`) }))]} />
      </ListFilters>
      <ul className="divide-y">
        {movements.slice(0, filter.size).map((m) => (
          <RecordRow key={m.id} testId="egg-movement" row={m} icon={STORE_ICONS[m.type ?? ''] ?? Scale} incoming={m.type === 'in' || m.type === 'adjusted_up'}
            title={<>{t(`eggs.moves.${m.type}`)} <span className="num">{format.number(m.quantity ?? 0)}</span></>}
            detail={[m.batch_code, m.destination && t(`record.destinations.${m.destination}`, { defaultValue: m.destination }), m.reason, m.correction_reason]}
            day={m.moved_on}
            // Eggs that came in are corrected where they were collected.
            onEdit={m.type !== 'in' && m.approval_status !== 'rejected' && farm.can('stock.adjust') && canCorrect(m) ? () => setEditing(m) : undefined} />
        ))}
      </ul>
      <ListEnd filter={filter} count={movements.length} waiting={isLoading} />
      <OlderRecords filter={filter} />
      {editing && (
        <CorrectSheet key={editing.id} fields={[{ key: 'quantity', label: t('movement.right'), value: editing.quantity ?? 0 }]} onClose={() => setEditing(null)}
          onSave={(v, why) => {
            const was = isCounted(editing.approval_status) ? editing.quantity! : 0;
            const have = store.available + (editing.type === 'adjusted_up' ? -was : was);
            return correctEggMovement(db, who, editing, { quantity: v.quantity!, why, waits: editing.type!.startsWith('adjusted') && !farm.can('approval.decide')
              && needsApproval(Math.abs(v.quantity! - was), have, farm.settings.stock_adjust_eggs, farm.settings) });
          }} />
      )}
    </Card>
  );
}

export function CollectionList({ collections, showHouse }: { collections: CollectionView[]; showHouse?: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { db } = useSession();
  const who = { farmId: farm.id, userId: farm.userId, today: farm.today };
  const canCorrect = useCanCorrect();
  const [editing, setEditing] = useState<CollectionView | null>(null);
  if (!collections.length) return <Empty icon={<Egg />} title={t('eggs.none')}>{t('eggs.noneText')}</Empty>;
  return (
    <>
      <ul className="divide-y">
        {collections.map((e) => {
          const share = brokenPercent(e.broken ?? 0, eggsIn(e));
          return (
            <RecordRow key={e.id} testId="egg-collection" row={e} icon={Egg} incoming
              title={<span className="num">{t('eggs.count', { count: eggsIn(e) })}</span>}
              detail={[
                showHouse && e.house,
                !!e.broken && `${t('eggs.broken')} ${e.broken}${share ? ` (${format.number(Math.round(share * 10) / 10)}%)` : ''}`,
                !!e.dirty && `${t('eggs.dirty')} ${e.dirty}`,
                e.sample_weight_g && `${format.number(e.sample_weight_g)}\u00a0g`,
                e.correction_reason,
              ]}
              at={e.collected_at!}
              onEdit={canCorrect(e) ? () => setEditing(e) : undefined} />
          );
        })}
      </ul>
      {editing && (
        <CorrectSheet key={editing.id} onClose={() => setEditing(null)}
          fields={(['good', 'broken', 'dirty'] as const).map((key) => ({ key, label: t(`eggs.${key}`), value: editing[key] ?? 0 }))}
          onSave={(v, why) => correctEggs(db, who, editing, { good: v.good!, broken: v.broken!, dirty: v.dirty!, why })} />
      )}
    </>
  );
}
