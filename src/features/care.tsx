import { Check, Layers, Plus, SprayCan, Truck, UserRound, type LucideIcon } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { isAmount } from '@/components/health-sheets';
import { FilterBy, ListEnd, OlderRecords, ListFilters, useListFilter, type ListFilter } from '@/components/list-filters';
import { RecordRow } from '@/components/record-row';
import { Chips, toNumber } from '@/components/recording';
import { Badge, Button, Card, Field, Input, Page, Segmented, Select, Sheet } from '@/components/ui';
import { DayField, useDay } from '@/components/when';
import { useCare, useCleaning, useManureWeek, type CareTable, type CareView } from '@/data/care';
import { recordCleaning, recordLitter, recordManure, recordVisitor, type Change } from '@/data/care-actions';
import { useCanCorrect, useFarm, useWho } from '@/data/farm';
import { useHouses, usePeople, type HouseView } from '@/data/queries';
import { useSession } from '@/data/session';
import { CLEANING_STEPS, readList } from '@/domain/cleaning';
import { addDays } from '@/domain/dates';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

const TABS = ['cleaning', 'manure', 'litter', 'visitors'] as const;
type Tab = (typeof TABS)[number];
interface TabProps { houses: HouseView[]; houseId: string | undefined; filter: ListFilter }

export function Care() {
  const { t } = useTranslation();
  const farm = useFarm();
  const [params, setParams] = useSearchParams();
  const { data: houses } = useHouses();
  const record = farm.can('record.enter');
  const tabs = TABS.filter((v) => v !== 'visitors' || record); // personal data: not for viewers
  const tab = tabs.find((v) => v === params.get('tab')) ?? 'cleaning';
  const houseId = houses.find((h) => h.id === params.get('house'))?.id;
  // Workers' phones keep two weeks, and every phone keeps visitors for 90 days.
  const days = `${farm.settings.history_days}` as const;
  const filter = useListFilter(tab === 'visitors' ? ['90', '7', '30', 'own'] : farm.can('house.all') ? ['30', '7', '90', '365', 'all', 'own'] : [days, '7']);
  const View = { cleaning: Cleaning, manure: Manure, litter: Litter, visitors: Visitors }[tab];
  return (
    <Page title={t('care.title')}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_14rem]">
        <Segmented<Tab> label={t('care.title')} value={tab} onChange={(v) => setParams({ tab: v, ...(houseId && { house: houseId }) }, { replace: true })} options={tabs.map((v) => ({ value: v, label: t(`care.tabs.${v}`) }))} />
        {houses.length > 1 && (
          <Select aria-label={t('care.house')} value={houseId ?? ''} onChange={(e) => filter.set('house', e.target.value)}>
            <option value="">{t('care.allHouses')}</option>
            {houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </Select>
        )}
      </div>
      <View key={tab} houses={houses} houseId={houseId} filter={filter} />
      {tab !== 'visitors' && <OlderRecords filter={filter} />}
    </Page>
  );
}

function Cleaning({ houses, houseId, filter }: TabProps) {
  const { t } = useTranslation();
  const farm = useFarm();
  const cleaning = useCleaning();
  const { data: people } = usePeople();
  const { data, isLoading } = useCare('cleaning_records', { ...filter, houseId, flagged: filter.get('show') === 'review' });
  const [open, setOpen] = useState<{ house?: string; original?: CareView<'cleaning_records'> } | null>(null);
  const empty = houses.filter((h) => cleaning.has(h.id) && h.status !== 'out_of_use' && (!houseId || h.id === houseId));
  return (
    <>
      {empty.length > 0 && (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={t('care.cleaning.waiting')}>
          {empty.map((h) => {
            const state = cleaning.get(h.id)!;
            return (
              <Card key={h.id} data-testid="cleaning-house" className="grid content-between gap-4">
                <div className="grid gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-lg font-bold">{h.name}</h2>
                    <Badge tone={state.complete ? 'brand' : 'warn'}>{t('care.cleaning.progress', { done: state.done.length, all: CLEANING_STEPS.length })}</Badge>
                  </div>
                  <ul className="grid gap-1.5 text-sm">
                    {CLEANING_STEPS.map((s) => {
                      const done = state.done.includes(s);
                      return (
                        <li key={s} className={cn('flex items-center gap-2', !done && 'text-soft')}>
                          <span className={cn('grid size-5 shrink-0 place-items-center rounded-full border', done && 'border-brand bg-leaf text-leaf-ink')} aria-hidden>{done && <Check className="size-3.5" />}</span>
                          {t(`care.cleaning.steps.${s}`)}{done && <span className="sr-only">: {t('common.done')}</span>}
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-sm text-soft">{t('care.cleaning.empty', { count: state.daysEmpty })}{state.complete && ` · ${t('care.cleaning.ready')}`}</p>
                </div>
                {farm.can('record.enter') && !state.complete && <Button variant="yolk" onClick={() => setOpen({ house: h.id })}><SprayCan aria-hidden />{t('care.cleaning.clean')}</Button>}
              </Card>
            );
          })}
        </section>
      )}
      <Log rows={data} filter={filter} waiting={isLoading} testId="cleaning" icon={SprayCan} add={t('care.cleaning.record')} onAdd={() => setOpen({})} onEdit={(original) => setOpen({ original })}
        title={(r) => { const n = readList(r.checklist).length; return n === CLEANING_STEPS.length ? t('care.cleaning.all') : readList(r.checklist).map((s) => t(`care.cleaning.steps.${s}`)).join(' · '); }}
        detail={(r) => [r.house, [r.product, r.dilution].filter(Boolean).join(' '), r.done_by !== r.created_by && t('care.cleaning.by', { name: people.find((p) => p.user_id === r.done_by)?.full_name ?? '–' }), r.remarks]}
        day={(r) => r.cleaned_on} />
      {open && <CleaningSheet houses={houses} houseId={open.house ?? houseId} original={open.original} onClose={() => setOpen(null)} />}
    </>
  );
}

function Manure({ houses, houseId, filter }: TabProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const { data, isLoading } = useCare('manure_records', { ...filter, houseId, flagged: filter.get('show') === 'review' });
  const [open, setOpen] = useState<{ original?: CareView<'manure_records'> } | null>(null);
  const amount = (n: number, unit: string) => (unit === 'kg' ? `${format.number(n)} kg` : t('care.manure.amount.bags', { count: n }));
  const week = useManureWeek(houseId);
  return (
    <>
      <Log rows={data} filter={filter} waiting={isLoading} testId="manure" icon={Truck} add={t('care.manure.record')} onAdd={() => setOpen({})} onEdit={(original) => setOpen({ original })}
        note={week.length > 0 && <p className="text-sm text-soft">{t('care.manure.week')}: <span className="num font-semibold text-ink" data-testid="manure-week">{week.map(({ unit, n }) => amount(n, unit)).join(', ')}</span></p>}
        title={(m) => <span className="num">{amount(m.quantity!, m.unit!)}</span>}
        detail={(m) => [m.house, m.destination ? t(`care.manure.destinations.${m.destination}`) : t('care.manure.stored'), m.storage]}
        day={(m) => m.removed_on} />
      {open && <ManureSheet houses={houses} houseId={houseId} original={open.original} onClose={() => setOpen(null)} />}
    </>
  );
}

function Litter({ houses, houseId, filter }: TabProps) {
  const { t } = useTranslation();
  const { data, isLoading } = useCare('litter_records', { ...filter, houseId, flagged: filter.get('show') === 'review' });
  const [open, setOpen] = useState<{ original?: CareView<'litter_records'> } | null>(null);
  return (
    <>
      <Log rows={data} filter={filter} waiting={isLoading} testId="litter" icon={Layers} add={t('care.litter.record')} onAdd={() => setOpen({})} onEdit={(original) => setOpen({ original })}
        title={(l) => t(`care.litter.actions.${l.action}`)}
        detail={(l) => [l.house, l.material, l.condition && t(`care.litter.conditions.${l.condition}`)]}
        day={(l) => l.done_on} />
      {open && <LitterSheet houses={houses} houseId={houseId} original={open.original} onClose={() => setOpen(null)} />}
    </>
  );
}

function Visitors({ houses, houseId, filter }: TabProps) {
  const { t } = useTranslation();
  const { data, isLoading } = useCare('visitors', { ...filter, houseId, flagged: filter.get('show') === 'review' });
  const [open, setOpen] = useState<{ original?: CareView<'visitors'> } | null>(null);
  return (
    <>
      <Log rows={data} filter={filter} waiting={isLoading} testId="visitor" icon={UserRound} add={t('care.visitors.record')} onAdd={() => setOpen({})} onEdit={(original) => setOpen({ original })}
        note={<p className="text-sm text-soft">{t('care.visitors.privacy')}</p>}
        title={(v) => v.name}
        detail={(v) => [v.purpose, readList(v.house_ids).map((id) => houses.find((h) => h.id === id)?.name ?? '–').join(', ') || t('care.visitors.none')]}
        at={(v) => v.entered_at} />
      {open && <VisitorSheet houses={houses} houseId={houseId} original={open.original} onClose={() => setOpen(null)} />}
    </>
  );
}

/** One kind of record: the button to add one, and everything recorded so far. */
function Log<T extends CareTable>({ rows, filter, waiting, testId, icon, add, onAdd, onEdit, note, title, detail, at, day }: {
  /** One more than are shown, when there are more. */
  rows: readonly CareView<T>[];
  filter: ListFilter;
  waiting: boolean;
  testId: string;
  icon: LucideIcon;
  add: string;
  onAdd: () => void;
  onEdit: (row: CareView<T>) => void;
  note?: ReactNode;
  title: (row: CareView<T>) => ReactNode;
  detail: (row: CareView<T>) => (string | false | null | undefined)[];
  /** When it happened, or only the day. */
  at?: (row: CareView<T>) => string | null;
  day?: (row: CareView<T>) => string | null;
}) {
  const { t } = useTranslation();
  const farm = useFarm();
  const canCorrect = useCanCorrect();
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-lg font-bold">{t('care.history')}</h2>{note}</div>
        {farm.can('record.enter') && <Button onClick={onAdd}><Plus aria-hidden />{add}</Button>}
      </div>
      <ListFilters filter={filter} label={t('care.history')} className="mb-4">
        {testId !== 'cleaning' && <FilterBy filter={filter} by="show" label={t('filters.which')} all={t('filters.records')} options={[{ value: 'review', label: t('filters.review') }]} />}
      </ListFilters>
      <ul className="divide-y">
        {rows.slice(0, filter.size).map((r) => (
          <RecordRow key={r.id} testId={testId} icon={icon} incoming={false} row={{ ...r, is_corrected: r.is_corrected || r.cancelled ? 1 : 0 }}
            title={title(r)} detail={[...detail(r), r.correction_reason]} at={at?.(r)} day={day?.(r)}
            onEdit={farm.can('record.enter') && !r.cancelled && canCorrect(r) ? () => onEdit(r) : undefined} />
        ))}
      </ul>
      <ListEnd filter={filter} count={rows.length} waiting={waiting} />
    </Card>
  );
}

interface SheetProps<T extends CareTable> { houses: HouseView[]; houseId?: string; original?: CareView<T>; onClose: () => void }

/** The frame of every form here. Correcting asks for a reason, and offers to take the record back. */
function CareSheet<Row extends { id: string }>({ title, original, valid, save, onClose, children }: {
  title: string;
  original: Row | undefined;
  valid: boolean;
  save: (change?: Change<Row>) => Promise<unknown>;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (cancel: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await save(original && { original, why: why.trim(), cancel });
      toast.success(t('common.saved'));
      onClose();
    } catch {
      toast.error(t('recording.notSaved'));
      setBusy(false);
    }
  };
  return (
    <Sheet open onOpenChange={onClose} title={original ? t('care.correct') : title}>
      <form className="grid grid-cols-1 gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); if (valid && (!original || why.trim())) void submit(false); }}>
        {children}
        {original && <Field label={t('care.why')}>{(p) => <Input {...p} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>}
        <Button type="submit" size="lg" busy={busy} disabled={!valid || (!!original && !why.trim())}>{t('common.save')}</Button>
        {original && <Button variant="ghost" disabled={busy || !valid || !why.trim()} onClick={() => void submit(true)}>{t('care.cancel')}</Button>}
      </form>
    </Sheet>
  );
}

/** A correction stays in its house. */
function HouseField({ houses, value, onChange, fixed }: { houses: HouseView[]; value: string; onChange: (id: string) => void; fixed: boolean }) {
  const { t } = useTranslation();
  return (
    <Field label={t('care.house')}>
      {(p) => <Select {...p} disabled={fixed} value={value} onChange={(e) => onChange(e.target.value)}>{houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select>}
    </Field>
  );
}

const optional = (label: string, t: (key: string) => string) => `${label} (${t('common.optional')})`;
const text = (value: string) => value.trim() || undefined;

function CleaningSheet({ houses, houseId, original, onClose }: SheetProps<'cleaning_records'>) {
  const { t } = useTranslation();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const cleaning = useCleaning();
  const { data: people } = usePeople();
  const [picked, setHouse] = useState(original?.house_id ?? houseId);
  const house = picked ?? houses.find((h) => cleaning.has(h.id) && !cleaning.get(h.id)!.complete)?.id ?? houses[0]?.id ?? '';
  const [steps, setSteps] = useState(() => readList(original?.checklist));
  const [product, setProduct] = useState(original?.product ?? '');
  const [dilution, setDilution] = useState(original?.dilution ?? '');
  const [doneBy, setDoneBy] = useState(original?.done_by ?? farm.userId);
  const [remarks, setRemarks] = useState(original?.remarks ?? '');
  const when = useDay(houses.find((h) => h.id === house)?.empty_day);
  const earlier = original ? [] : (cleaning.get(house)?.done ?? []);
  const disinfected = steps.includes('disinfected');
  const valid = !!house && (!!original || when.valid) && steps.length > 0 && (!disinfected || (!!product.trim() && !!dilution.trim()));
  const helpers = people.filter((p) => p.role_code !== 'viewer' || p.user_id === doneBy);
  return (
    <CareSheet title={t('care.cleaning.record')} original={original} valid={valid} onClose={onClose}
      save={(change) => recordCleaning(db, { ...who, ...when.when }, {
        house_id: house, steps: CLEANING_STEPS.filter((s) => steps.includes(s)), done_by: doneBy, remarks: text(remarks),
        product: disinfected ? text(product) : undefined, dilution: disinfected ? text(dilution) : undefined,
      }, change)}>
      <HouseField houses={houses} value={house} onChange={setHouse} fixed={!!original} />
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">{t('care.cleaning.what')}</legend>
        <div className="divide-y rounded-xl border px-3">
          {CLEANING_STEPS.map((s) => (
            <label key={s} className="flex min-h-12 items-center gap-3 py-2">
              <input type="checkbox" className="size-5 shrink-0 accent-brand" checked={steps.includes(s)} onChange={(e) => setSteps((all) => (e.target.checked ? [...all, s] : all.filter((x) => x !== s)))} />
              <span className="flex-1">{t(`care.cleaning.steps.${s}`)}</span>
              {earlier.includes(s) && <Badge tone="brand">{t('care.cleaning.already')}</Badge>}
            </label>
          ))}
        </div>
      </fieldset>
      {disinfected && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('care.cleaning.product')} hint={t('care.cleaning.productHint')}>{(p) => <Input {...p} maxLength={200} value={product} onChange={(e) => setProduct(e.target.value)} />}</Field>
          <Field label={t('care.cleaning.dilution')} hint={t('care.cleaning.dilutionHint')}>{(p) => <Input {...p} maxLength={200} value={dilution} onChange={(e) => setDilution(e.target.value)} />}</Field>
        </div>
      )}
      <Field label={t('care.cleaning.who')}>
        {(p) => <Select {...p} value={doneBy} onChange={(e) => setDoneBy(e.target.value)}>{helpers.map((x) => <option key={x.user_id} value={x.user_id}>{x.full_name}</option>)}</Select>}
      </Field>
      {!original && <DayField value={when} />}
      <Field label={optional(t('care.cleaning.remarks'), t)}>{(p) => <Input {...p} maxLength={2000} value={remarks} onChange={(e) => setRemarks(e.target.value)} />}</Field>
    </CareSheet>
  );
}

function ManureSheet({ houses, houseId, original, onClose }: SheetProps<'manure_records'>) {
  const { t } = useTranslation();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const [house, setHouse] = useState(original?.house_id ?? houseId ?? houses[0]?.id ?? '');
  const [date, setDate] = useState(original?.removed_on ?? farm.today);
  const [quantity, setQuantity] = useState(original ? String(original.quantity) : '');
  const [unit, setUnit] = useState(original?.unit ?? 'bags');
  const [storage, setStorage] = useState(original?.storage ?? '');
  const [destination, setDestination] = useState(original?.destination ?? '');
  const n = toNumber(quantity);
  const dateOk = date === original?.removed_on || (date >= addDays(farm.today, -7) && date <= farm.today);
  const valid = !!house && dateOk && isAmount(n, 999_999);
  return (
    <CareSheet title={t('care.manure.record')} original={original} valid={valid} onClose={onClose}
      save={(change) => recordManure(db, who, { house_id: house, removed_on: date, quantity: n!, unit, storage: text(storage), destination: destination || undefined }, change)}>
      <HouseField houses={houses} value={house} onChange={setHouse} fixed={!!original} />
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('care.manure.quantity')} error={n !== undefined && !isAmount(n, 999_999) ? t('recording.badNumber') : undefined}>
          {(p) => <Input {...p} inputMode="decimal" autoComplete="off" maxLength={9} className="num h-14 text-xl font-bold" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}
        </Field>
        <div className="grid content-start gap-1.5">
          <span className="text-sm font-semibold">{t('care.manure.unit')}</span>
          <Segmented label={t('care.manure.unit')} value={unit} onChange={setUnit} options={['bags', 'kg'].map((v) => ({ value: v, label: t(`care.manure.units.${v}`) }))} />
        </div>
      </div>
      <Field label={t('care.manure.date')} error={dateOk ? undefined : t('care.manure.dateWrong')}>
        {(p) => <Input {...p} type="date" required min={addDays(farm.today, -7)} max={farm.today} value={date} onChange={(e) => setDate(e.target.value)} />}
      </Field>
      <Chips label={optional(t('care.manure.destination'), t)} value={destination} onChange={setDestination}
        options={['own_crops', 'given_away', 'collected'].map((v) => ({ value: v, label: t(`care.manure.destinations.${v}`) }))} />
      <Field label={optional(t('care.manure.storage'), t)}>{(p) => <Input {...p} maxLength={200} value={storage} onChange={(e) => setStorage(e.target.value)} />}</Field>
    </CareSheet>
  );
}

function LitterSheet({ houses, houseId, original, onClose }: SheetProps<'litter_records'>) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const [house, setHouse] = useState(original?.house_id ?? houseId ?? houses[0]?.id ?? '');
  const [action, setAction] = useState(original?.action ?? '');
  const [material, setMaterial] = useState(original?.material ?? '');
  const [condition, setCondition] = useState(original?.condition ?? '');
  const when = useDay();
  const valid = !!house && (!!original || when.valid) && !!action && (action !== 'checked' || !!condition);
  return (
    <CareSheet title={t('care.litter.record')} original={original} valid={valid} onClose={onClose}
      save={(change) => recordLitter(db, { ...who, ...when.when }, { house_id: house, action, material: action === 'checked' ? undefined : text(material), condition: condition || undefined }, change)}>
      <HouseField houses={houses} value={house} onChange={setHouse} fixed={!!original} />
      <Chips label={t('care.litter.action')} value={action} onChange={setAction}
        options={['checked', 'topped_up', 'added', 'changed'].map((v) => ({ value: v, label: t(`care.litter.actions.${v}`) }))} />
      {action && action !== 'checked' && (
        <Field label={optional(t('care.litter.material'), t)} hint={t('care.litter.materialHint')}>{(p) => <Input {...p} maxLength={200} value={material} onChange={(e) => setMaterial(e.target.value)} />}</Field>
      )}
      <Chips label={action === 'checked' ? t('care.litter.condition') : optional(t('care.litter.condition'), t)} value={condition} onChange={setCondition}
        options={['dry', 'damp', 'wet'].map((v) => ({ value: v, label: t(`care.litter.conditions.${v}`) }))} />
      {condition === 'wet' && <p role="status" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('care.litter.wet')}</p>}
      {!original && <DayField value={when} />}
    </CareSheet>
  );
}

const WHEN = { now: 0, hour: 60, hours: 180, day: 1440 };

function VisitorSheet({ houses, houseId, original, onClose }: SheetProps<'visitors'>) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const [name, setName] = useState(original?.name ?? '');
  const [purpose, setPurpose] = useState(original?.purpose ?? '');
  const [contact, setContact] = useState(original ? (original.recent_poultry_contact ? 'yes' : 'no') : '');
  const [entered, setEntered] = useState(() => (original ? readList(original.house_ids) : houseId ? [houseId] : []));
  const [when, setWhen] = useState<keyof typeof WHEN>('now');
  const valid = !!name.trim() && !!purpose.trim() && !!contact;
  return (
    <CareSheet title={t('care.visitors.record')} original={original} valid={valid} onClose={onClose}
      save={(change) => recordVisitor(db, who, {
        name: name.trim(), purpose: purpose.trim(), contact: contact === 'yes', houses: entered,
        entered_at: original?.entered_at ?? new Date(Date.now() - WHEN[when] * 60_000).toISOString(),
      }, change)}>
      <Field label={t('care.visitors.name')}>{(p) => <Input {...p} autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={t('care.visitors.purpose')} hint={t('care.visitors.purposeHint')}>{(p) => <Input {...p} maxLength={200} value={purpose} onChange={(e) => setPurpose(e.target.value)} />}</Field>
      <div className="grid gap-1.5">
        <span className="text-sm font-semibold">{t('care.visitors.contact')}</span>
        <Segmented label={t('care.visitors.contact')} value={contact} onChange={setContact} options={['no', 'yes'].map((v) => ({ value: v, label: t(`care.visitors.${v}`) }))} />
      </div>
      {contact === 'yes' && <p role="status" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('care.visitors.contactWarn')}</p>}
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">{optional(t('care.visitors.houses'), t)}</legend>
        <div className="flex flex-wrap gap-2">
          {houses.map((h) => (
            <button key={h.id} type="button" aria-pressed={entered.includes(h.id)} onClick={() => setEntered((all) => (all.includes(h.id) ? all.filter((x) => x !== h.id) : [...all, h.id]))}
              className="min-h-11 rounded-full border bg-card px-4 font-medium transition aria-pressed:border-brand aria-pressed:bg-brand-tint aria-pressed:text-link">{h.name}</button>
          ))}
        </div>
      </fieldset>
      {!original && (
        <Chips label={t('care.visitors.when')} value={when} onChange={(v) => setWhen((v || 'now') as keyof typeof WHEN)}
          options={Object.keys(WHEN).map((v) => ({ value: v, label: t(`care.visitors.whens.${v}`) }))} />
      )}
    </CareSheet>
  );
}
