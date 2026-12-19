import { HeartPulse, PackagePlus, Pencil, Phone, Pill, Plus, Scale, Stethoscope } from 'lucide-react';
import { StockAsOf } from '@/components/stock-as-of';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { digits, isAmount, lotTone } from '@/components/health-sheets';
import { ClosedRecords, FilterBy, ListEnd, ListFilters, useListFilter } from '@/components/list-filters';
import { AmountInput, Chips, Photos, toNumber, usePhotoDrafts } from '@/components/recording';
import { Badge, Button, Card, Empty, Field, Input, Page, Segmented, Select, Sheet, Textarea } from '@/components/ui';
import { useFarm, useWho } from '@/data/farm';
import { useAdvice, useLots, useMedicines, useTreatments, useVets, type AdviceView, type LotView, type TreatmentView } from '@/data/health';
import { addDocument, endTreatment, moveMedicine, receiveMedicine, recordAdvice, saveMedicine, saveVet, startTreatment, withdrawalDays } from '@/data/health-actions';
import { useBatches } from '@/data/queries';
import type { MedicineRow, VetRow } from '@/data/schema';
import { useSession } from '@/data/session';
import { addDays, daysBetween } from '@/domain/dates';
import { withdrawalEnd } from '@/domain/health';
import { needsApproval } from '@/domain/stock';
import { errorText, useFormat } from '@/lib/format';

const TABS = ['treatments', 'medicines', 'vet'] as const;
const ROUTES = ['water', 'feed', 'injection', 'eye_drop', 'spray', 'wing', 'other'];
const CATEGORIES = ['antibiotic', 'vaccine', 'vitamin', 'other'];

export function Health() {
  const { t } = useTranslation();
  const farm = useFarm();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((x) => x === params.get('tab')) ?? 'treatments';
  const [adding, setAdding] = useState(false);
  const allowed = farm.can({ treatments: 'treatment.start', medicines: 'house.manage', vet: 'vet.record' }[tab] as 'house.manage');
  const label = { treatments: 'health.start', medicines: 'health.addMedicine', vet: 'health.record' }[tab];
  const close = () => setAdding(false);
  return (
    <Page title={t('health.title')} action={allowed && <Button onClick={() => setAdding(true)}><Plus aria-hidden />{t(label)}</Button>}>
      <Segmented label={t('health.title')} value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })}
        options={TABS.map((v) => ({ value: v, label: t(`health.tabs.${v}`) }))} />
      {tab === 'treatments' && <Treatments />}
      {tab === 'medicines' && <Medicines />}
      {tab === 'vet' && <VetAdvice />}
      {adding && tab === 'treatments' && <StartTreatment onClose={close} />}
      {adding && tab === 'medicines' && <MedicineSheet onClose={close} />}
      {adding && tab === 'vet' && <AdviceSheet onClose={close} />}
    </Page>
  );
}

// Treatments --------------------------------------------------------------------------------------

function Treatments() {
  const { t } = useTranslation();
  const { data: batches } = useBatches();
  const filter = useListFilter(['all', '7', '30', '90', '365', 'own']);
  const { data, isLoading } = useTreatments({ ...filter, batchId: batches.find((b) => b.id === filter.get('batch'))?.id });
  if (!filter.changed && !data.length) return isLoading ? null : <Empty icon={<HeartPulse />} title={t('health.none')}>{t('health.noneText')}</Empty>;
  return (
    <Card>
      <ListFilters filter={filter} label={t('health.tabs.treatments')} className="mb-4 max-w-md">
        <FilterBy filter={filter} by="batch" label={t('filters.batch')} all={t('filters.batches')} options={batches.map((b) => ({ value: b.id, label: b.code! }))} />
      </ListFilters>
      <TreatmentList treatments={data.slice(0, filter.size)} showBatch />
      <ListEnd filter={filter} count={data.length} waiting={isLoading} />
      <ClosedRecords filter={filter} />
    </Card>
  );
}

export function TreatmentList({ treatments, showBatch }: { treatments: TreatmentView[]; showBatch?: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const [ending, setEnding] = useState<TreatmentView | null>(null);
  const [shortening, setShortening] = useState<TreatmentView | null>(null);
  return (
    <>
      <ul className="divide-y">
        {treatments.map((x) => {
          const status = x.status === 'active' && x.end_date! < farm.today ? 'finished' : x.status!;
          const live = status !== 'cancelled';
          const eggs = live && x.egg_withdrawal_days! > 0 && x.egg_withdrawal_end! >= farm.today;
          const meat = live && x.meat_withdrawal_days! > 0 && x.meat_withdrawal_end! >= farm.today;
          return (
            <li key={x.id} data-testid="treatment" className="grid gap-2 py-4 first:pt-0 last:pb-0">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {x.medicine}<Badge tone={status === 'active' ? 'brand' : 'plain'}>{t(`health.statuses.${status}`)}</Badge>
                {live && x.document_status === 'awaiting_document' && <Badge tone="danger">{t('health.awaiting')}</Badge>}
              </p>
              <p className="text-sm text-soft">
                {showBatch && <><Link to={`/batches/${x.batch_id}?tab=health`} className="font-semibold text-link">{x.batch_code}</Link> · </>}
                {[`${format.shortDate(x.start_date!)} – ${format.shortDate(x.end_date!)}`, x.dose, t(`health.routes.${x.route}`), x.reason, live && x.due > 0 && t('health.days', { given: x.given, due: x.due }), x.change_reason].filter(Boolean).join(' · ')}
              </p>
              {(eggs || meat) && (
                <p className="flex flex-wrap gap-2">
                  {eggs && <Badge tone="warn">{t('health.eggsUntil', { date: format.date(x.egg_withdrawal_end) })}</Badge>}
                  {meat && <Badge tone="warn">{t('health.meatUntil', { date: format.date(x.meat_withdrawal_end) })}</Badge>}
                </p>
              )}
              {((status === 'active' && farm.can('treatment.start')) || ((eggs || meat) && farm.can('withdrawal.shorten'))) && (
                <div className="flex flex-wrap gap-2">
                  {status === 'active' && farm.can('treatment.start') && <Button variant="outline" onClick={() => setEnding(x)}>{t('health.stop')}</Button>}
                  {(eggs || meat) && farm.can('withdrawal.shorten') && <Button variant="ghost" className="text-soft" onClick={() => setShortening(x)}>{t('health.shorten')}</Button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {ending && <EndSheet key={ending.id} treatment={ending} onClose={() => setEnding(null)} />}
      {shortening && <ShortenSheet key={shortening.id} treatment={shortening} onClose={() => setShortening(null)} />}
    </>
  );
}

const covers = (a: AdviceView, batch: string, medicine: string) => a.batch_id === batch && a.medicine_id === medicine;
const complete = (a: AdviceView) => !!a.dose && a.duration_days !== null && a.egg_withdrawal_days !== null && a.meat_withdrawal_days !== null;

export function StartTreatment({ batchId, onClose }: { batchId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const { data: all } = useBatches();
  const { data: medicines } = useMedicines();
  const { data: allAdvice } = useAdvice();
  const batches = all.filter((b) => b.status !== 'closed');
  const [batch, setBatch] = useState(batchId ?? '');
  const [medicineId, setMedicine] = useState('');
  const [adviceId, setAdvice] = useState<string>();
  const [dose, setDose] = useState<string>();
  const [route, setRoute] = useState('water');
  const [reason, setReason] = useState('');
  const [start, setStart] = useState(farm.today);
  const [last, setEnd] = useState<string>();
  const batchRow = batches.find((b) => b.id === batch) ?? batches[0];
  const medicine = medicines.find((m) => m.id === medicineId);
  const antibiotic = medicine?.category === 'antibiotic';
  const fitting = batchRow && medicine ? allAdvice.filter((a) => covers(a, batchRow.id, medicine.id) && (!antibiotic || complete(a))) : [];
  const advice = adviceId === '' && !antibiotic ? undefined : (fitting.find((a) => a.id === adviceId) ?? fitting[0]);
  // The vet's dose and duration are the starting point.
  const shownDose = dose ?? advice?.dose ?? '';
  const end = last ?? addDays(start || farm.today, Math.max(1, advice?.duration_days ?? 1) - 1);
  const wrongDates = !start || !end || end < start ? 'health.badDates' : daysBetween(start, end) > 59 ? 'health.tooLong' : undefined;
  const days = medicine && withdrawalDays(medicine, advice);
  const blocked = antibiotic && !advice;
  const valid = batchRow && medicine && !blocked && !wrongDates && shownDose.trim() && reason.trim() && start >= addDays(farm.today, -7);
  return (
    <Sheet open onOpenChange={onClose} title={t('health.startTitle')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await startTreatment(db, who, { batch_id: batchRow.id, medicine, advice, reason: reason.trim(), dose: shownDose.trim(), route, start_date: start, end_date: end });
        toast.success(t('common.saved'));
        onClose();
      }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('health.batch')}>
            {(p) => <Select {...p} value={batchRow?.id} onChange={(e) => setBatch(e.target.value)}>{batches.map((b) => <option key={b.id} value={b.id}>{[b.code, b.houses].filter(Boolean).join(' · ')}</option>)}</Select>}
          </Field>
          <Field label={t('health.medicine')}>
            {(p) => (
              <Select {...p} value={medicineId} onChange={(e) => { setMedicine(e.target.value); setAdvice(undefined); setDose(undefined); setEnd(undefined); }}>
                <option value="">{t('plans.chooseMedicine')}</option>
                {medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            )}
          </Field>
        </div>
        {blocked ? <p role="alert" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('health.antibioticNeeds')}</p> : medicine && <>
          {fitting.length > 0 && (
            <Field label={t('health.advice')}>
              {(p) => (
                <Select {...p} value={advice?.id ?? ''} onChange={(e) => setAdvice(e.target.value)}>
                  {fitting.map((a) => <option key={a.id} value={a.id}>{[format.date(a.consulted_on), a.vet, t(`health.channels.${a.channel}`)].filter(Boolean).join(' · ')}</option>)}
                  {!antibiotic && <option value="">{t('health.noAdvice')}</option>}
                </Select>
              )}
            </Field>
          )}
          <Field label={t('health.why')}>{(p) => <Input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('health.dose')}>{(p) => <Input {...p} maxLength={200} value={shownDose} onChange={(e) => setDose(e.target.value)} />}</Field>
            <Field label={t('health.route')}>{(p) => <Select {...p} value={route} onChange={(e) => setRoute(e.target.value)}>{ROUTES.map((r) => <option key={r} value={r}>{t(`health.routes.${r}`)}</option>)}</Select>}</Field>
            <Field label={t('health.first')}>{(p) => <Input {...p} type="date" required min={addDays(farm.today, -7)} max={addDays(farm.today, 14)} value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
            <Field label={t('health.last')} error={wrongDates && t(wrongDates)}>{(p) => <Input {...p} type="date" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
          </div>
          {days && !wrongDates && (
            <p role="status" data-testid="withdrawal" className={days.eggs > 0 ? 'rounded-xl bg-warn-tint p-3 font-medium text-warn' : 'rounded-xl bg-sunken p-3'}>
              {days.eggs > 0 ? t('health.willHold', { eggs: format.date(withdrawalEnd(end, days.eggs)), meat: format.date(withdrawalEnd(end, days.meat)) }) : t('health.noHold')}
            </p>
          )}
        </>}
        <Button type="submit" size="lg" disabled={!valid}>{t('health.start')}</Button>
      </form>
    </Sheet>
  );
}

function EndSheet({ treatment, onClose }: { treatment: TreatmentView; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const [why, setWhy] = useState('');
  const started = treatment.start_date! <= farm.today;
  const end = async (status: 'stopped' | 'cancelled') => {
    const last = status === 'stopped' && treatment.end_date! > farm.today ? farm.today : treatment.end_date!;
    await endTreatment(db, treatment, { status, end_date: last, why: why.trim() });
    toast.success(t('common.saved'));
    onClose();
  };
  return (
    <Sheet open onOpenChange={onClose} title={t('health.stopTitle')} description={started ? t('health.stopText') : undefined}>
      <form className="grid grid-cols-1 gap-4" onSubmit={(e) => { e.preventDefault(); if (why.trim()) void end(started ? 'stopped' : 'cancelled'); }}>
        <Field label={t('batchPlan.why')}>{(p) => <Input {...p} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
        {started && <Button type="submit" size="lg" disabled={!why.trim()}>{t('health.stop')}</Button>}
        {treatment.given === 0 && (
          <div className="grid gap-1.5">
            <Button variant="outline" size="lg" disabled={!why.trim()} onClick={() => void end('cancelled')}>{t('health.cancelIt')}</Button>
            <p className="text-center text-sm text-soft">{t('health.cancelText')}</p>
          </div>
        )}
      </form>
    </Sheet>
  );
}

function ShortenSheet({ treatment, onClose }: { treatment: TreatmentView; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { client } = useSession();
  const { data } = useAdvice({ batchId: treatment.batch_id! });
  const [busy, setBusy] = useState('');
  const newer = data.filter((a) => a.medicine_id === treatment.medicine_id && a.id !== treatment.consultation_id && a.document_status === 'on_file' && !!a.received_at
    && a.received_at > (treatment.received_at ?? '9'));
  return (
    <Sheet open onOpenChange={onClose} title={t('health.shorten')} description={t('health.shortenText')}>
      {!newer.length ? <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('health.shortenNone')}</p> : (
        <ul className="grid gap-3">
          {newer.map((a) => (
            <li key={a.id} className="grid gap-2 rounded-xl border p-3">
              <p className="font-semibold">{[format.date(a.consulted_on), a.vet].filter(Boolean).join(' · ')}</p>
              <p className="text-sm text-soft">{a.advice}</p>
              <p className="text-sm">{t('health.withdrawal', { eggs: a.egg_withdrawal_days ?? '–', meat: a.meat_withdrawal_days ?? '–' })}</p>
              <Button busy={busy === a.id} disabled={!!busy} onClick={async () => {
                setBusy(a.id);
                const { error } = await client.rpc('shorten_withdrawal', { p_treatment: treatment.id, p_consultation: a.id });
                setBusy('');
                if (error) return void toast.error(errorText(t, error));
                toast.success(t('health.shortened'));
                onClose();
              }}>{t('health.use')}</Button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

// Medicines ---------------------------------------------------------------------------------------

function Medicines() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data: medicines, isLoading } = useMedicines();
  const { data: lots } = useLots();
  const [editing, setEditing] = useState<MedicineRow | null>(null);
  const [receiving, setReceiving] = useState<MedicineRow | null>(null);
  const [changing, setChanging] = useState<LotView | null>(null);
  const manage = farm.can('house.manage');
  if (isLoading) return null;
  if (!medicines.length) return <Empty icon={<Pill />} title={t('health.noMedicines')}>{t('health.noMedicinesText')}</Empty>;
  return (
    <>
      <StockAsOf className="mb-4 text-soft" />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {medicines.map((m) => {
          const mine = lots.filter((l) => l.medicine_id === m.id && l.available !== 0);
          const usable = mine.filter((l) => l.expiry_date! >= farm.today).reduce((n, l) => n + l.available, 0);
          return (
            <Card key={m.id} data-testid="medicine" className="grid gap-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold">{m.name}<Badge tone={m.category === 'antibiotic' ? 'warn' : 'plain'}>{t(`health.categories.${m.category}`)}</Badge></h2>
                  <p className="text-sm text-soft">{t('health.withdrawal', { eggs: m.egg_withdrawal_days, meat: m.meat_withdrawal_days })}</p>
                </div>
                {manage && <Button variant="ghost" size="icon" className="-mt-1 -mr-2 text-soft" aria-label={`${t('common.edit')}: ${m.name}`} onClick={() => setEditing(m)}><Pencil /></Button>}
              </div>
              <p className="num font-display text-2xl font-bold">{t('health.inStock', { count: format.number(usable) as unknown as number, unit: m.unit })}{m.min_stock !== null && usable < m.min_stock && <Badge tone="danger" className="ml-2 align-middle font-sans">{t('health.low')}</Badge>}</p>
              {mine.length > 0 && (
                <ul className="divide-y border-t">
                  {mine.map((l) => {
                    const tone = lotTone(l, farm.today);
                    return (
                      <li key={l.id} data-testid="lot" className="flex min-h-12 items-center gap-3 py-1">
                        <span className="min-w-0 flex-1 text-sm">
                          <span className="font-semibold">{l.lot_number}</span> <span className="text-soft">· {t('health.lotUntil', { date: format.date(l.expiry_date) })}</span>
                          {tone !== 'plain' && <Badge tone={tone} className="ml-2">{t(tone === 'danger' ? 'health.expired' : 'health.soon')}</Badge>}
                        </span>
                        <span className="num text-sm font-semibold">{format.number(l.available)} {m.unit}</span>
                        {manage && <Button variant="ghost" size="icon" className="-mr-2 text-soft" aria-label={t('health.change', { lot: l.lot_number })} onClick={() => setChanging(l)}><Scale /></Button>}
                      </li>
                    );
                  })}
                </ul>
              )}
              {manage && <Button variant="outline" className="justify-self-start" onClick={() => setReceiving(m)}><PackagePlus aria-hidden />{t('health.receive')}</Button>}
            </Card>
          );
        })}
      </div>
      {editing && <MedicineSheet key={editing.id} medicine={editing} onClose={() => setEditing(null)} />}
      {receiving && <ReceiveSheet key={receiving.id} medicine={receiving} onClose={() => setReceiving(null)} />}
      {changing && <LotSheet key={changing.id} lot={changing} onClose={() => setChanging(null)} />}
    </>
  );
}

/** Saves, says so and closes. Nothing is closed when saving fails. */
function useSave(onClose: () => void) {
  const { t } = useTranslation();
  return (valid: boolean, save: () => Promise<unknown>) => async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    try {
      await save();
    } catch {
      return void toast.error(t('recording.notSaved'));
    }
    toast.success(t('common.saved'));
    onClose();
  };
}

function MedicineSheet({ medicine, onClose }: { medicine?: MedicineRow; onClose: () => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const save = useSave(onClose);
  const [name, setName] = useState(medicine?.name ?? '');
  const [category, setCategory] = useState(medicine?.category ?? '');
  const [unit, setUnit] = useState(medicine?.unit ?? '');
  const [eggs, setEggs] = useState(medicine ? String(medicine.egg_withdrawal_days) : '');
  const [meat, setMeat] = useState(medicine ? String(medicine.meat_withdrawal_days) : '');
  const [min, setMin] = useState(String(medicine?.min_stock ?? ''));
  const least = toNumber(min);
  const valid = !!name.trim() && !!category && !!unit.trim() && eggs !== '' && meat !== '' && (least === undefined || least >= 0);
  return (
    <Sheet open onOpenChange={onClose} title={t(medicine ? 'health.editMedicine' : 'health.addMedicine')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={save(valid, () => saveMedicine(db, who, medicine?.id, {
        name: name.trim(), category, unit: unit.trim(), egg_withdrawal_days: Number(eggs), meat_withdrawal_days: Number(meat), min_stock: least ?? null,
      }))}>
        <Field label={t('health.name')}>{(p) => <Input {...p} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        {!medicine && <Chips label={t('health.category')} value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c, label: t(`health.categories.${c}`) }))} />}
        <Field label={t('health.unit')} hint={t('health.unitHint')}>{(p) => <Input {...p} maxLength={20} value={unit} onChange={(e) => setUnit(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('health.eggDays')} hint={t('health.daysHint')}>{(p) => <Input {...p} inputMode="numeric" className="num" value={eggs} onChange={(e) => setEggs(digits(e.target.value).slice(0, 3))} />}</Field>
          <Field label={t('health.meatDays')}>{(p) => <Input {...p} inputMode="numeric" className="num" value={meat} onChange={(e) => setMeat(digits(e.target.value).slice(0, 3))} />}</Field>
        </div>
        <Field label={t('health.minStock')} hint={t('health.minStockHint')}>{(p) => <AmountInput {...p} unit={unit.trim().slice(0, 6)} className="pr-16" value={min} onChange={(e) => setMin(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

function ReceiveSheet({ medicine, onClose }: { medicine: MedicineRow; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const save = useSave(onClose);
  const { data: lots } = useLots(medicine.id);
  const [number, setNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [quantity, setQuantity] = useState('');
  const known = lots.find((l) => l.lot_number!.toLowerCase() === number.trim().toLowerCase());
  const until = known?.expiry_date ?? expiry;
  const n = toNumber(quantity);
  const valid = !!number.trim() && until >= farm.today && isAmount(n);
  return (
    <Sheet open onOpenChange={onClose} title={t('health.receive')} description={medicine.name!}>
      <form className="grid grid-cols-1 gap-4" onSubmit={save(valid, () => receiveMedicine(db, who, { medicine_id: medicine.id, lot_id: known?.id, lot_number: number.trim(), expiry_date: until, quantity: n! }))}>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('health.lotNumber')}>{(p) => <Input {...p} maxLength={60} autoCapitalize="characters" value={number} onChange={(e) => setNumber(e.target.value)} />}</Field>
          <Field label={t('health.expiry')} error={until && until < farm.today ? t('health.expired') : undefined}>{(p) => <Input {...p} type="date" min={farm.today} disabled={!!known} value={until} onChange={(e) => setExpiry(e.target.value)} />}</Field>
        </div>
        <Field label={t('health.quantity')} error={n !== undefined && !isAmount(n) ? t('recording.badNumber') : undefined}>{(p) => <AmountInput {...p} unit={medicine.unit!} className="pr-16" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

function LotSheet({ lot, onClose }: { lot: LotView; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const who = useWho();
  const { db } = useSession();
  const save = useSave(onClose);
  const farm = useFarm();
  const [kind, setKind] = useState<'wasted' | 'count'>('wasted');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const n = toNumber(quantity);
  const difference = (n ?? 0) - lot.available;
  const valid = !!reason.trim() && n !== undefined && (kind === 'wasted' ? isAmount(n) : n >= 0 && difference !== 0);
  const waits = kind === 'count' && n !== undefined && n >= 0 && !farm.can('approval.decide') && needsApproval(Math.abs(difference), lot.available, null, farm.settings, lot.category === 'antibiotic');
  return (
    <Sheet open onOpenChange={onClose} title={t('health.change', { lot: lot.lot_number })} description={`${lot.medicine} · ${t('health.lotLeft', { count: format.number(lot.available) as unknown as number, unit: lot.unit })}`}>
      <form className="grid grid-cols-1 gap-4" onSubmit={save(valid, () => moveMedicine(db, who, {
        lot_id: lot.id, reason: reason.trim(), ...(kind === 'wasted' ? { type: 'wasted', quantity: n! } : { type: difference > 0 ? 'adjusted_up' : 'adjusted_down', quantity: Math.abs(difference), waits }),
      }))}>
        <Segmented label={t('health.change', { lot: lot.lot_number })} value={kind} onChange={setKind} options={(['wasted', 'count'] as const).map((v) => ({ value: v, label: t(`health.changes.${v}`) }))} />
        <Field label={t(kind === 'count' ? 'health.counted' : 'health.quantity')} error={n !== undefined && !(n >= 0) ? t('recording.badNumber') : undefined}>{(p) => <AmountInput {...p} unit={lot.unit} className="pr-16" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
        {waits && <p data-testid="needs-approval" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('stock.needsApproval')}</p>}
        <Field label={t('health.reason')}>{(p) => <Input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

// Vet ---------------------------------------------------------------------------------------------

function VetAdvice() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data: vets } = useVets();
  const { data: batches } = useBatches();
  const filter = useListFilter(['all', '30', '90', '365', 'own'], '', 20);
  const { data: advice, isLoading } = useAdvice({ ...filter, batchId: batches.find((b) => b.id === filter.get('batch'))?.id });
  const [editing, setEditing] = useState<VetRow | 'new' | null>(null);
  const [adding, setAdding] = useState<AdviceView | null>(null);
  const write = farm.can('vet.record');
  if (isLoading && !advice.length && !filter.changed) return null;
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1fr_22rem] lg:gap-6">
      {farm.can('house.manage') && (
        <Card className="grid gap-3 lg:order-2">
          <h2 className="text-lg font-bold">{t('health.vets')}</h2>
          {vets.map((v) => (
            <div key={v.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{v.name}</span><span className="num block text-sm text-soft">{[v.phone, v.licence_number].filter(Boolean).join(' · ')}</span></span>
              {write && <Button variant="ghost" size="icon" className="text-soft" aria-label={`${t('common.edit')}: ${v.name}`} onClick={() => setEditing(v)}><Pencil /></Button>}
              <a href={`tel:${v.phone}`} aria-label={t('health.call', { name: v.name })} className="grid size-11 place-items-center rounded-xl bg-leaf text-leaf-ink"><Phone className="size-5" aria-hidden /></a>
            </div>
          ))}
          {write && <Button variant="outline" onClick={() => setEditing('new')}><Plus aria-hidden />{t('health.addVet')}</Button>}
        </Card>
      )}
      {!advice.length && !filter.changed ? <Empty icon={<Stethoscope />} title={t('health.noAdviceYet')}>{t('health.noAdviceText')}</Empty> : (
        <Card>
          <ListFilters filter={filter} label={t('health.tabs.vet')} className="mb-4 max-w-md">
            <FilterBy filter={filter} by="batch" label={t('filters.batch')} all={t('filters.batches')} options={batches.map((b) => ({ value: b.id, label: b.code! }))} />
          </ListFilters>
          <ul className="divide-y">
            {advice.slice(0, filter.size).map((a) => (
              <li key={a.id} data-testid="advice" className="grid gap-1.5 py-4 first:pt-0 last:pb-0">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {format.date(a.consulted_on)}<Badge>{t(`health.channels.${a.channel}`)}</Badge>
                  <Badge tone={a.document_status === 'on_file' ? 'brand' : 'warn'}>{t(a.document_status === 'on_file' ? 'health.onFile' : 'health.awaiting')}</Badge>
                  {!a.received_at && <Badge tone="warn">{t('movement.waiting')}</Badge>}
                </p>
                <p>{a.advice}</p>
                <p className="text-sm text-soft">{[a.vet, a.batch_code ?? t('health.aboutPlan'), a.medicine, a.dose, a.duration_days && t('health.forDays', { count: a.duration_days }),
                  a.egg_withdrawal_days !== null && t('health.withdrawal', { eggs: a.egg_withdrawal_days, meat: a.meat_withdrawal_days ?? '–' })].filter(Boolean).join(' · ')}</p>
                <Photos linkedId={a.id} />
                {write && a.document_status !== 'on_file' && <Button variant="outline" className="mt-1 justify-self-start" onClick={() => setAdding(a)}>{t('health.addPhoto')}</Button>}
              </li>
            ))}
          </ul>
          <ListEnd filter={filter} count={advice.length} waiting={isLoading} />
          <ClosedRecords filter={filter} />
        </Card>
      )}
      {editing && <VetSheet key={editing === 'new' ? 'new' : editing.id} vet={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {adding && <DocumentSheet key={adding.id} advice={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function VetSheet({ vet, onClose }: { vet?: VetRow; onClose: () => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const save = useSave(onClose);
  const [name, setName] = useState(vet?.name ?? '');
  const [phone, setPhone] = useState(vet?.phone ?? '');
  const [licence, setLicence] = useState(vet?.licence_number ?? '');
  const valid = !!name.trim() && !!phone.trim();
  return (
    <Sheet open onOpenChange={onClose} title={t(vet ? 'health.editVet' : 'health.addVet')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={save(valid, () => saveVet(db, who, vet?.id, { name: name.trim(), phone: phone.trim(), licence_number: licence.trim() || null }))}>
        <Field label={t('health.name')}>{(p) => <Input {...p} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('settings.phone')}>{(p) => <Input {...p} type="tel" maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
        <Field label={`${t('health.licence')} (${t('common.optional')})`}>{(p) => <Input {...p} maxLength={60} value={licence} onChange={(e) => setLicence(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

function AdviceSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const save = useSave(onClose);
  const photos = usePhotoDrafts();
  const { data: vets } = useVets();
  const { data: batches } = useBatches();
  const { data: medicines } = useMedicines();
  const [f, setF] = useState({ vet: '', on: farm.today, channel: 'visit', batch: '', advice: '', medicine: '', dose: '', days: '', eggs: '', meat: '' });
  const set = (change: Partial<typeof f>) => setF((old) => ({ ...old, ...change }));
  const vet = f.vet || vets[0]?.id;
  const valid = !!vet && !!f.on && f.on <= farm.today && !!f.advice.trim() && (f.days === '' || Number(f.days) > 0);
  const number = (key: 'days' | 'eggs' | 'meat', label: string) => (
    <Field label={label}>{(p) => <Input {...p} inputMode="numeric" className="num" value={f[key]} onChange={(e) => set({ [key]: digits(e.target.value).slice(0, 3) })} />}</Field>
  );
  return (
    <Sheet open onOpenChange={onClose} title={t('health.recordTitle')}>
      {!vets.length ? <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('health.addVetFirst')}</p> : (
        <form className="grid grid-cols-1 gap-4" onSubmit={save(valid, async () => {
          const n = (text: string) => (f.medicine && text !== '' ? Number(text) : null);
          try {
            await photos.keep();
            await recordAdvice(db, who, {
              vet_id: vet!, batch_id: f.batch || null, consulted_on: f.on, channel: f.channel, advice: f.advice.trim(), medicine_id: f.medicine || null,
              dose: (f.medicine && f.dose.trim()) || null, duration_days: n(f.days), egg_withdrawal_days: n(f.eggs), meat_withdrawal_days: n(f.meat),
            }, photos.ids);
          } catch (error) {
            await photos.drop();
            throw error;
          }
        })}>
          <div className="grid gap-1.5">
            <span className="text-sm font-semibold">{t('health.channel')}</span>
            <Segmented label={t('health.channel')} value={f.channel} onChange={(channel) => set({ channel })} options={['visit', 'phone', 'message'].map((v) => ({ value: v, label: t(`health.channels.${v}`) }))} />
            {f.channel !== 'visit' && <p className="text-sm text-soft">{t('health.channelHint')}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('health.vet')}>{(p) => <Select {...p} value={vet} onChange={(e) => set({ vet: e.target.value })}>{vets.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>}</Field>
            <Field label={t('health.on')}>{(p) => <Input {...p} type="date" required max={farm.today} value={f.on} onChange={(e) => set({ on: e.target.value })} />}</Field>
            <Field label={t('health.about')}>
              {(p) => <Select {...p} value={f.batch} onChange={(e) => set({ batch: e.target.value })}><option value="">{t('health.aboutPlan')}</option>{batches.filter((b) => b.status !== 'closed').map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}</Select>}
            </Field>
            <Field label={t('health.medicine')}>
              {(p) => <Select {...p} value={f.medicine} onChange={(e) => set({ medicine: e.target.value })}><option value="">{t('health.anyMedicine')}</option>{medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>}
            </Field>
          </div>
          <Field label={t('health.said')}>{(p) => <Textarea {...p} maxLength={4000} className="min-h-20" value={f.advice} onChange={(e) => set({ advice: e.target.value })} />}</Field>
          {f.medicine && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('health.dose')}>{(p) => <Input {...p} maxLength={200} value={f.dose} onChange={(e) => set({ dose: e.target.value })} />}</Field>
              {number('days', t('health.duration'))}{number('eggs', t('health.eggDays'))}{number('meat', t('health.meatDays'))}
            </div>
          )}
          <div className="grid gap-1.5"><span className="text-sm font-semibold">{t('health.photo')} <span className="font-normal text-soft">({t('common.optional')})</span></span>{photos.picker}</div>
          <Button type="submit" size="lg" busy={photos.busy} disabled={!valid}>{t('common.save')}</Button>
        </form>
      )}
    </Sheet>
  );
}

function DocumentSheet({ advice, onClose }: { advice: AdviceView; onClose: () => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const photos = usePhotoDrafts();
  const save = useSave(onClose);
  return (
    <Sheet open onOpenChange={onClose} title={t('health.photo')} description={advice.advice!}>
      <form className="grid gap-4" onSubmit={save(photos.ids.length > 0, async () => {
        await photos.keep();
        await addDocument(db, who, advice.id, photos.ids);
      })}>
        {photos.picker}
        <Button type="submit" size="lg" busy={photos.busy} disabled={!photos.ids.length}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
