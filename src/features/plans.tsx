import { ClipboardPen, Pencil, Plus, Syringe, Trash2, Wheat } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { Back } from '@/components/back';
import { toNumber } from '@/components/recording';
import { Badge, Button, Card, Empty, Field, Input, Page, Segmented, Select, Sheet } from '@/components/ui';
import { useFarm, useWho } from '@/data/farm';
import { useAdvice, useBreeds, type BreedView, useMedicines, usePlanRules, usePlans, useTargets, type CopiedRule } from '@/data/health';
import { addBreed, editBreed, discardDraft, draftPlan, removeRule, saveRule, saveTarget, type TargetInput } from '@/data/health-actions';
import type { RuleRow, TargetRow, TemplateRow } from '@/data/schema';
import { useSession } from '@/data/session';
import { farmDate } from '@/domain/dates';
import { DEFAULT_MARKET_WEIGHT_G } from '@/domain/broilers';
import { DEFAULT_LAY_START_WEEK } from '@/domain/laying';
import { errorText, useFormat } from '@/lib/format';

const TYPES = [['feeding', Wheat], ['medication', Syringe]] as const;
const ACTIONS = { feeding: ['feed_change', 'weighing', 'other'], medication: ['vaccination', 'medication', 'weighing', 'other'] } as const;
const NEEDS_MEDICINE = ['vaccination', 'medication'];
const TONE: Record<string, 'brand' | 'warn' | 'plain'> = { active: 'brand', draft: 'warn', retired: 'plain' };

function useCanEditPlan() {
  const farm = useFarm();
  return (type: string | null) => farm.can(type === 'feeding' ? 'feedplan.edit' : 'medplan.draft');
}

export function Plans() {
  const { t } = useTranslation();
  const format = useFormat();
  const { data: breeds } = useBreeds();
  const [chosen, setBreed] = useState('');
  const [adding, setAdding] = useState<BreedView | 'new' | null>(null);
  const mayAddBreed = useFarm().can('house.manage');
  const breed = breeds.find((b) => b.id === chosen) ?? breeds[0];
  return (
    <Page title={t('plans.title')} subtitle={t('plans.subtitle')}
      action={mayAddBreed && <Button variant="outline" onClick={() => setAdding('new')}><Plus aria-hidden />{t('plans.addBreed')}</Button>}>
      {breeds.length > 1 && breed && (
        <Segmented label={t('plans.breed')} value={breed.id} onChange={setBreed} options={breeds.map((b) => ({ value: b.id, label: b.name }))} />
      )}
      {breed && (
        <>
          <p className="flex flex-wrap items-center gap-2 text-soft" data-testid="breed-info">
            <span className="font-semibold text-ink">{breed.name}</span>
            <Badge>{t(`plans.purposes.${breed.purpose ?? 'eggs'}`)}</Badge>
            {breed.purpose !== 'meat' ? <span>{t('plans.laysFrom', { week: breed.lay_start_week ?? DEFAULT_LAY_START_WEEK })}</span>
              : <span>{t('plans.marketAt', { kg: format.fixed((breed.market_weight_g ?? DEFAULT_MARKET_WEIGHT_G) / 1000, 2) })}</span>}
            {mayAddBreed && <Button variant="ghost" size="sm" onClick={() => setAdding(breed)}><Pencil aria-hidden />{t('common.edit')}</Button>}
          </p>
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
            {TYPES.map(([type, Icon]) => <PlanCard key={type} type={type} icon={<Icon className="size-5 text-brand" aria-hidden />} breed={breed} />)}
          </div>
          <Targets breedId={breed.id} />
        </>
      )}
      {adding && <BreedSheet key={adding === 'new' ? 'new' : adding.id} breed={adding === 'new' ? undefined : adding} onClose={() => setAdding(null)} onAdded={setBreed} />}
    </Page>
  );
}

function PlanCard({ type, icon, breed }: { type: 'feeding' | 'medication'; icon: React.ReactNode; breed: { id: string; name: string } }) {
  const { t } = useTranslation();
  const format = useFormat();
  const canEdit = useCanEditPlan()(type);
  const { db } = useSession();
  const who = useWho();
  const farm = useFarm();
  const navigate = useNavigate();
  const { data } = usePlans();
  const plans = data.filter((p) => p.breed_id === breed.id && p.type === type);
  const active = plans.find((p) => p.status === 'active');
  const draft = plans.find((p) => p.status === 'draft');
  const older = plans.filter((p) => p.status === 'retired' && p.activated_at);
  return (
    <Card className="grid gap-4" data-testid={`plan-${type}`}>
      <h2 className="flex items-center gap-2 text-lg font-bold">{icon}{t(`plans.${type}`)}</h2>
      {active ? (
        <Link to={`/plans/${active.id}`} className="rounded-xl bg-sunken p-4 transition hover:brightness-95">
          <span className="flex flex-wrap items-center gap-2 font-bold">{active.name}<Badge tone="brand">{t('plans.inUse')}</Badge></span>
          <span className="block text-sm text-soft">{[t('plans.version', { n: active.version }), t('plans.items', { count: active.rules }), active.activated_at && t('plans.since', { date: format.shortDate(farmDate(active.activated_at, farm.time_zone)) })].filter(Boolean).join(' · ')}</span>
        </Link>
      ) : (
        <p className="text-soft">{t('plans.none')} {type === 'medication' && t('plans.noMedText')}</p>
      )}
      {draft ? (
        <Button asChild variant="yolk"><Link to={`/plans/${draft.id}`}><ClipboardPen aria-hidden />{t('plans.openDraft')}</Link></Button>
      ) : canEdit && !active && (
        <Button variant="outline" onClick={async () => {
          const id = await draftPlan(db, who, { breed_id: breed.id, type, name: `${breed.name}, ${t(`plans.${type}`).toLowerCase()}`, version: 1 + (plans[0]?.version ?? 0) });
          void navigate(`/plans/${id}`);
        }}><Plus aria-hidden />{t('plans.newDraft')}</Button>
      )}
      {older.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-soft">{t('plans.older')}:
          {older.map((p) => <Link key={p.id} to={`/plans/${p.id}`} className="inline-flex min-h-9 items-center font-semibold text-link">{t('plans.version', { n: p.version })}</Link>)}
        </p>
      )}
    </Card>
  );
}

export function useRuleText() {
  const { t } = useTranslation();
  const format = useFormat();
  return {
    when: (r: Pick<CopiedRule, 'trigger' | 'value'>) => t(`plans.when.${r.trigger}`, { value: format.number(r.value) }),
    more: (r: CopiedRule) => [
      r.instructions,
      r.window_days > 0 && t('plans.windowShort', { count: r.window_days }),
      r.min_gap_days && t('plans.gapShort', { count: r.min_gap_days }),
    ].filter(Boolean).join(' · '),
  };
}

export function PlanPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const navigate = useNavigate();
  const canEdit = useCanEditPlan();
  const text = useRuleText();
  const { data: plans, isLoading } = usePlans();
  const { data: rules } = usePlanRules(id);
  const [editing, setEditing] = useState<RuleRow | 'new' | null>(null);
  const [activating, setActivating] = useState(false);
  const plan = plans.find((p) => p.id === id);
  if (!plan) return isLoading ? null : <Page title={t('plans.title')} back={<Back to="/plans" />}>{t('plans.none')}</Page>;
  const draft = plan.status === 'draft';
  const edit = draft && canEdit(plan.type);
  const siblings = plans.filter((p) => p.breed_id === plan.breed_id && p.type === plan.type);
  const mayActivate = farm.can(plan.type === 'feeding' ? 'feedplan.activate' : 'medplan.activate');
  return (
    <Page back={<Back to="/plans" />}
      title={<span className="flex flex-wrap items-center gap-3">{plan.name}<Badge tone={TONE[plan.status!]}>{t(`plans.statuses.${plan.status}`)}</Badge></span>}
      subtitle={[plan.breed, t('plans.version', { n: plan.version || siblings.length }), t(`plans.${plan.type}`)].join(' · ')}
      action={<>
        {edit && <Button variant="outline" onClick={() => setEditing('new')}><Plus aria-hidden />{t('plans.addItem')}</Button>}
        {draft && mayActivate && <Button disabled={!rules.length} onClick={() => setActivating(true)}>{t('plans.activate')}</Button>}
        {plan.status === 'active' && canEdit(plan.type) && !siblings.some((p) => p.status === 'draft') && (
          <Button variant="outline" onClick={async () => {
            const copy = await draftPlan(db, who, { breed_id: plan.breed_id!, type: plan.type!, name: plan.name!, version: Math.max(...siblings.map((p) => p.version ?? 0)) + 1 }, rules);
            void navigate(`/plans/${copy}`);
          }}><Pencil aria-hidden />{t('plans.newVersion')}</Button>
        )}
      </>}>
      <p className="text-soft">{t(draft ? 'plans.draftText' : 'plans.activeText')} {draft && !mayActivate && t('plans.needsOwner')}</p>
      {!rules.length ? <Empty icon={<ClipboardPen />} title={t('plans.empty')}>{t('plans.emptyText')}</Empty> : (
        <Card>
          <ul className="divide-y">
            {rules.map((r) => (
              <li key={r.id} data-testid="plan-rule" className="flex items-center gap-x-3 gap-y-1 max-sm:flex-wrap py-3 first:pt-0 last:pb-0 sm:gap-5">
                <span className="num w-full shrink-0 font-display font-bold sm:w-36">{text.when(r as unknown as CopiedRule)}</span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">{r.title}<Badge>{t(`plans.actions.${r.action}`)}</Badge>{r.risk_level === 'high' && <Badge tone="warn">{t('plans.highShort')}</Badge>}</p>
                  <p className="text-sm text-soft">{[r.medicine, text.more(r as unknown as CopiedRule)].filter(Boolean).join(' · ')}</p>
                </div>
                {edit && <>
                  <Button variant="ghost" size="icon" className="text-soft" aria-label={`${t('common.edit')}: ${r.title}`} onClick={() => setEditing(r)}><Pencil /></Button>
                  <Button variant="ghost" size="icon" className="-ml-3 text-soft" aria-label={`${t('common.remove')}: ${r.title}`} onClick={() => void removeRule(db, r.id)}><Trash2 /></Button>
                </>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {edit && <Button variant="ghost" className="justify-self-start text-danger" onClick={async () => {
        await discardDraft(db, plan.id);
        toast(t('plans.discarded'));
        void navigate('/plans');
      }}><Trash2 aria-hidden />{t('plans.discard')}</Button>}
      {editing && <RuleSheet key={editing === 'new' ? 'new' : editing.id} plan={plan} rule={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {activating && <ActivateSheet plan={plan} onClose={() => setActivating(false)} />}
    </Page>
  );
}

function RuleSheet({ plan, rule, onClose }: { plan: TemplateRow; rule?: RuleRow; onClose: () => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const { data: medicines } = useMedicines();
  const actions = ACTIONS[plan.type as 'feeding' | 'medication'];
  const [f, setF] = useState({
    action: rule?.action ?? actions[0], title: rule?.title ?? '', instructions: rule?.instructions ?? '', trigger: rule?.trigger ?? 'age_day',
    value: rule ? String(rule.value) : '', window: String(rule?.window_days ?? 0), gap: rule?.min_gap_days ? String(rule.min_gap_days) : '',
    medicine: rule?.medicine_id ?? '', high: rule?.risk_level === 'high',
  });
  const set = (change: Partial<typeof f>) => setF((old) => ({ ...old, ...change }));
  const gives = NEEDS_MEDICINE.includes(f.action);
  const value = toNumber(f.value);
  const ok = value !== undefined && value >= 0 && (f.trigger !== 'age_day' || (Number.isInteger(value) && value <= 1000)) && (f.trigger !== 'laying_pct' || value <= 100);
  const valid = f.title.trim().length > 0 && ok && (!gives || !!f.medicine);
  return (
    <Sheet open onOpenChange={onClose} title={t(rule ? 'plans.editItem' : 'plans.addItem')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await saveRule(db, who, plan.id, rule?.id, {
          action: f.action, title: f.title.trim(), instructions: f.instructions.trim() || null, trigger: f.trigger, value: value,
          window_days: Number(f.window || 0), min_gap_days: gives && Number(f.gap) ? Number(f.gap) : null, medicine_id: gives ? f.medicine : null,
          risk_level: f.high ? 'high' : 'standard',
        });
        toast.success(t('common.saved'));
        onClose();
      }}>
        <Field label={t('plans.action')}>
          {(p) => <Select {...p} value={f.action} onChange={(e) => set({ action: e.target.value })}>{actions.map((a) => <option key={a} value={a}>{t(`plans.actions.${a}`)}</option>)}</Select>}
        </Field>
        <Field label={t('plans.itemTitle')}>{(p) => <Input {...p} maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} />}</Field>
        {gives && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('plans.medicine')} hint={medicines.length ? undefined : t('plans.noMedicines')}>
              {(p) => (
                <Select {...p} value={f.medicine} onChange={(e) => set({ medicine: e.target.value })}>
                  <option value="">{t('plans.chooseMedicine')}</option>
                  {medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label={`${t('plans.instructions')} (${t('common.optional')})`}>{(p) => <Input {...p} maxLength={500} value={f.instructions} onChange={(e) => set({ instructions: e.target.value })} />}</Field>
          </div>
        )}
        <div className="grid gap-1.5">
          <span className="text-sm font-semibold">{t('plans.trigger')}</span>
          <Segmented label={t('plans.trigger')} value={f.trigger} onChange={(trigger) => set({ trigger })}
            options={['age_day', 'weight_g', 'laying_pct'].map((v) => ({ value: v, label: t(`plans.triggers.${v}`) }))} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t(`plans.values.${f.trigger}`)} error={f.value && !ok ? t('recording.badNumber') : undefined}
            hint={f.trigger === 'age_day' && ok ? t('plans.dayHint', { day: value, week: Math.floor(value / 7) + 1 }) : undefined}>
            {(p) => <Input {...p} inputMode="decimal" className="num" value={f.value} onChange={(e) => set({ value: e.target.value })} />}
          </Field>
          <Field label={t('plans.window')}>{(p) => <Input {...p} inputMode="numeric" className="num" maxLength={3} value={f.window} onChange={(e) => set({ window: e.target.value.replace(/\D/g, '') })} />}</Field>
        </div>
        {gives && <>
          <Field label={`${t('plans.gap')} (${t('common.optional')})`}>{(p) => <Input {...p} inputMode="numeric" className="num" maxLength={3} value={f.gap} onChange={(e) => set({ gap: e.target.value.replace(/\D/g, '') })} />}</Field>
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-brand" checked={f.high} onChange={(e) => set({ high: e.target.checked })} />{t('plans.high')}</label>
        </>}
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

function ActivateSheet({ plan, onClose }: { plan: TemplateRow & { breed: string | null }; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { client } = useSession();
  const { data } = useAdvice();
  const medication = plan.type === 'medication';
  const advice = data.filter((a) => a.document_status === 'on_file' && a.received_at);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const consultation = chosen || advice[0]?.id;
  return (
    <Sheet open onOpenChange={onClose} title={t('plans.activate')} description={t('plans.activateText', { breed: plan.breed, n: plan.version })}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const { error } = await client.rpc('activate_plan', { p_template: plan.id, p_consultation: medication ? consultation : null });
        setBusy(false);
        if (error) return void toast.error(errorText(t, error));
        toast.success(t('plans.activated'));
        onClose();
      }}>
        {medication ? advice.length ? (
          <Field label={t('plans.advice')} hint={t('common.needsInternet')}>
            {(p) => (
              <Select {...p} value={consultation} onChange={(e) => setChosen(e.target.value)}>
                {advice.map((a) => <option key={a.id} value={a.id}>{[format.date(a.consulted_on), a.vet, a.advice!.slice(0, 60)].filter(Boolean).join(' · ')}</option>)}
              </Select>
            )}
          </Field>
        ) : <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('plans.noAdvice')}</p> : <p className="rounded-xl bg-sunken p-3">{t('plans.confirmTargets')}</p>}
        <Button type="submit" size="lg" busy={busy} disabled={medication && !consultation}>{t('plans.activate')}</Button>
      </form>
    </Sheet>
  );
}

const MEASURES = ['feed_g_min', 'feed_g_max', 'weight_g_min', 'weight_g_max', 'laying_pct'] as const;

function Targets({ breedId }: { breedId: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data } = useTargets(breedId);
  const [editing, setEditing] = useState<TargetRow | 'new' | null>(null);
  const range = (a: number | null, b: number | null) => (a === null && b === null ? '–' : a === b || b === null ? format.number(a!) : `${a === null ? '' : format.number(a)}–${format.number(b)}`);
  return (
    <Card>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{t('plans.targets')}</h2>
        {farm.can('house.manage') && <Button variant="outline" size="sm" className="h-11" onClick={() => setEditing('new')}><Plus aria-hidden />{t('plans.addWeek')}</Button>}
      </div>
      <p className="mb-4 max-w-2xl text-sm text-soft">{t('plans.targetsText')}</p>
      <div className="overflow-x-auto"><table className="w-full text-left">
        <thead className="text-sm text-soft"><tr className="[&>th]:py-2 [&>th]:pr-2 [&>th]:font-medium"><th>{t('plans.week')}</th><th>{t('plans.feedG')}</th><th>{t('plans.weightG')}</th><th>{t('plans.laying')}</th><th /></tr></thead>
        <tbody className="num divide-y border-t">
          {data.map((x) => (
            <tr key={x.id} className="[&>td]:py-1.5 [&>td]:pr-2">
              <td className="font-bold">{x.age_week}</td><td>{range(x.feed_g_min, x.feed_g_max)}</td><td>{range(x.weight_g_min, x.weight_g_max)}</td><td>{x.laying_pct === null ? '–' : format.number(x.laying_pct)}</td>
              <td className="w-11">{farm.can('house.manage') && <Button variant="ghost" size="icon" className="text-soft" aria-label={`${t('common.edit')}: ${t('plans.editWeek', { week: x.age_week })}`} onClick={() => setEditing(x)}><Pencil /></Button>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {editing && <TargetSheet key={editing === 'new' ? 'new' : editing.id} breedId={breedId} target={editing === 'new' ? undefined : editing} taken={data.map((x) => x.age_week!)} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function TargetSheet({ breedId, target, taken, onClose }: { breedId: string; target?: TargetRow; taken: number[]; onClose: () => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const [week, setWeek] = useState('');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(MEASURES.map((m) => [m, target?.[m] == null ? '' : String(target[m])])));
  const n = (m: string) => toNumber(values[m] ?? '');
  const bad = MEASURES.some((m) => Number.isNaN(n(m))) || (n('laying_pct') ?? 0) > 100;
  const order = (n('feed_g_min') ?? 0) > (n('feed_g_max') ?? Infinity) || (n('weight_g_min') ?? 0) > (n('weight_g_max') ?? Infinity);
  const w = Number(week);
  const valid = !bad && !order && (target || (w >= 1 && w <= 120 && !taken.includes(w)));
  const field = (m: string, label: string) => <Field label={label}>{(p) => <Input {...p} inputMode="decimal" className="num" value={values[m]} onChange={(e) => setValues((v) => ({ ...v, [m]: e.target.value }))} />}</Field>;
  return (
    <Sheet open onOpenChange={onClose} title={target ? t('plans.editWeek', { week: target.age_week }) : t('plans.addWeek')}>
      <form className="grid grid-cols-2 gap-3" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        const input = Object.fromEntries(MEASURES.map((m) => [m, n(m) ?? null])) as Omit<TargetInput, 'age_week'>;
        await saveTarget(db, who, breedId, target?.id, { age_week: target?.age_week ?? w, ...input });
        toast.success(t('common.saved'));
        onClose();
      }}>
        {!target && <Field className="col-span-2" label={t('plans.week')} error={taken.includes(w) ? t('errors.23505') : undefined}>{(p) => <Input {...p} inputMode="numeric" className="num" maxLength={3} value={week} onChange={(e) => setWeek(e.target.value.replace(/\D/g, ''))} />}</Field>}
        {field('feed_g_min', `${t('plans.feedG')}, ${t('plans.from')}`)}{field('feed_g_max', `${t('plans.feedG')}, ${t('plans.to')}`)}
        {field('weight_g_min', `${t('plans.weightG')}, ${t('plans.from')}`)}{field('weight_g_max', `${t('plans.weightG')}, ${t('plans.to')}`)}
        {field('laying_pct', t('plans.laying'))}
        {(bad || order) && <p role="alert" className="col-span-2 text-sm text-danger">{t(order ? 'plans.badRange' : 'recording.badNumber')}</p>}
        <Button type="submit" size="lg" className="col-span-2 mt-1" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

function BreedSheet({ breed, onClose, onAdded }: { breed?: BreedView; onClose: () => void; onAdded: (id: string) => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const [name, setName] = useState(breed?.name ?? '');
  const [supplier, setSupplier] = useState(breed?.supplier ?? '');
  const [purpose, setPurpose] = useState<'eggs' | 'meat'>(breed?.purpose === 'meat' ? 'meat' : 'eggs');
  const [week, setWeek] = useState(String(breed?.lay_start_week ?? DEFAULT_LAY_START_WEEK));
  const [market, setMarket] = useState(String((breed?.market_weight_g ?? DEFAULT_MARKET_WEIGHT_G) / 1000));
  const marketOk = purpose === 'eggs' || (Number(market) >= 0.5 && Number(market) <= 6);
  const weekOk = purpose === 'meat' || (Number.isInteger(Number(week)) && Number(week) >= 8 && Number(week) <= 40);
  return (
    <Sheet open onOpenChange={onClose} title={t(breed ? 'plans.editBreed' : 'plans.addBreed')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || !weekOk || !marketOk) return;
        const values = { name: name.trim(), supplier: supplier.trim() || null, purpose, lay_start_week: purpose === 'meat' ? null : Number(week),
          market_weight_g: purpose === 'meat' ? Math.round(Number(market) * 1000) : null };
        if (breed) await editBreed(db, breed.id, values);
        else onAdded(await addBreed(db, who, values));
        toast.success(t('common.saved'));
        onClose();
      }}>
        <Field label={t('plans.breedName')}>{(p) => <Input {...p} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={`${t('plans.supplier')} (${t('common.optional')})`}>{(p) => <Input {...p} maxLength={120} value={supplier} onChange={(e) => setSupplier(e.target.value)} />}</Field>
        <div className="grid gap-1.5">
          <span className="text-sm font-semibold">{t('plans.purpose')}</span>
          <Segmented label={t('plans.purpose')} value={purpose} onChange={(v) => setPurpose(v as 'eggs' | 'meat')}
            options={(['eggs', 'meat'] as const).map((v) => ({ value: v, label: t(`plans.purposes.${v}`) }))} />
        </div>
        {purpose === 'eggs' && (
          <Field label={t('plans.layStart')} hint={t('plans.layStartHint')} error={weekOk ? undefined : t('plans.layStartRange')}>
            {(p) => <Input {...p} type="number" inputMode="numeric" min={8} max={40} step={1} value={week} onChange={(e) => setWeek(e.target.value)} />}
          </Field>
        )}
        {purpose === 'meat' && (
          <Field label={t('plans.marketWeight')} hint={t('plans.marketWeightHint')} error={marketOk ? undefined : t('plans.marketWeightRange')}>
            {(p) => <Input {...p} type="number" inputMode="decimal" min={0.5} max={6} step={0.05} value={market} onChange={(e) => setMarket(e.target.value)} />}
          </Field>
        )}
        <Button type="submit" size="lg" disabled={!name.trim() || !weekOk || !marketOk}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
