import { CalendarClock, CircleCheck, CircleHelp, HeartPulse, Scale, SkipForward, Syringe } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { WeighSheet } from '@/components/health-sheets';
import { useParts } from '@/components/list-filters';
import { CorrectSheet, RecordRow } from '@/components/record-row';
import { usePhotoDrafts } from '@/components/recording';
import { Badge, Button, Card, Empty, Field, Input, Sheet } from '@/components/ui';
import { useCanCorrect, useFarm, useWho } from '@/data/farm';
import { useBatchPlan, useDoses, usePlans, useTargets, useTreatments, useWeights, type DoseView, type PlanItem, type WeightView } from '@/data/health';
import { clearHealthWarning, confirmPrior, correctDose, correctWeight, moveItem, skipItem } from '@/data/health-actions';
import { useOpenPlacements, type BatchView } from '@/data/queries';
import { useSession } from '@/data/session';
import { addDays } from '@/domain/dates';
import { belowTarget } from '@/domain/health';
import { errorText, useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { SummaryButton } from './batch-summary';
import { StartTreatment, TreatmentList } from './health';
import { useRuleText } from './plans';

// What one batch has coming, what it was given, and how it grows.

const ICON = { scheduled: CalendarClock, supplier_to_confirm: CircleHelp, done: CircleCheck, skipped: SkipForward } as const;
const ICON_TONE: Record<string, string> = { supplier_to_confirm: 'bg-warn-tint text-warn', done: 'bg-brand text-brand-ink', scheduled: 'bg-brand-tint text-brand' };

export function BatchPlan({ batch }: { batch: BatchView }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { client, db } = useSession();
  const { data: items, isLoading } = useBatchPlan(batch.id);
  const { data: plans } = usePlans();
  const [open, setOpen] = useState<PlanItem | null>(null);
  const [busy, setBusy] = useState(false);
  if (isLoading) return null;
  const manage = farm.can('house.manage') && batch.status !== 'closed';
  const missing = plans.filter((p) => p.status === 'active' && p.breed_id === batch.breed_id && !items.some((i) => i.type === p.type));
  const unconfirmed = items.filter((i) => i.status === 'supplier_to_confirm');
  const groups = [
    ['batchPlan.toConfirm', unconfirmed],
    ['batchPlan.next', items.filter((i) => i.status === 'scheduled')],
    ['batchPlan.before', items.filter((i) => i.status === 'done' || i.status === 'skipped')],
  ] as const;
  return (
    <>
      {!items.length && <Empty icon={<CalendarClock />} title={t('batchPlan.none')}>{t('batchPlan.noneText')}</Empty>}
      {manage && missing.map((p) => (
        <Button key={p.id} variant="outline" busy={busy} className="h-auto min-h-11 justify-self-start py-2 whitespace-normal" onClick={async () => {
          setBusy(true);
          const { error } = await client.rpc('apply_plan', { p_batch: batch.id, p_template: p.id });
          setBusy(false);
          if (error) return void toast.error(errorText(t, error));
          toast.success(t('batchPlan.started'));
        }}>{t('batchPlan.use', { n: p.version, name: p.name })}</Button>
      ))}
      {batch.health_warning && manage && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {unconfirmed.length > 0 ? <p className="text-soft">{t('batchPlan.warningLeft', { count: unconfirmed.length })}</p> : (
            <Button variant="outline" onClick={async () => {
              await clearHealthWarning(db, batch.id);
              toast.success(t('batchPlan.cleared'));
            }}><CircleCheck aria-hidden />{t('batchPlan.clearWarning')}</Button>
          )}
        </div>
      )}
      {groups.map(([title, list]) => list.length > 0 && (
        <Card key={title}>
          <h2 className="mb-3 text-lg font-bold">{t(title)}</h2>
          <ul className="divide-y">{list.map((i) => <Item key={i.id} item={i} onOpen={manage && !i.has_dose && i.status !== 'done' ? () => setOpen(i) : undefined} />)}</ul>
        </Card>
      ))}
      {open && <ItemSheet key={open.id} item={open} batch={batch} onClose={() => setOpen(null)} />}
    </>
  );
}

function Item({ item, onOpen }: { item: PlanItem; onOpen?: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const text = useRuleText();
  const status = item.status as keyof typeof ICON;
  const Icon = ICON[status];
  const late = status === 'scheduled' && !!item.due_date && addDays(item.due_date, item.rule.window_days) < farm.today;
  const date = item.due_date ? format.date(item.due_date) : status === 'scheduled' && <span className="font-normal text-soft">{t('batchPlan.waits')}</span>;
  return (
    <li data-testid="plan-item" data-status={status} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-soft', ICON_TONE[status])}><Icon className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
          <span className={cn(status === 'skipped' && 'text-soft')}>{item.rule.title}</span>
          <Badge>{t(`plans.actions.${item.rule.action}`)}</Badge>
          {late && <Badge tone="danger">{t('tasks.late')}</Badge>}
          {status === 'skipped' && <Badge>{t('batchPlan.statuses.skipped')}</Badge>}
        </p>
        <p className="num text-sm font-semibold sm:hidden">{date}</p>
        <p className="text-sm text-soft">{[text.when(item.rule), item.medicine, text.more(item.rule), item.change_reason].filter(Boolean).join(' · ')}</p>
      </div>
      <span className="num w-24 shrink-0 text-right text-sm font-semibold max-sm:hidden" data-testid="item-date">{date}</span>
      {onOpen && (
        <Button variant={status === 'supplier_to_confirm' ? 'yolk' : 'ghost'} size={status === 'supplier_to_confirm' ? 'md' : 'icon'} className={cn(status !== 'supplier_to_confirm' && 'text-soft')}
          aria-label={`${t(status === 'supplier_to_confirm' ? 'batchPlan.statuses.supplier_to_confirm' : 'batchPlan.move')}: ${item.rule.title}`} onClick={onOpen}>
          {status === 'supplier_to_confirm' ? t('batchPlan.statuses.supplier_to_confirm') : <CalendarClock />}
        </Button>
      )}
    </li>
  );
}

/** Confirm a dose from before the birds came, or change the date of one item, or leave it out with a reason. */
function ItemSheet({ item, batch, onClose }: { item: PlanItem; batch: BatchView; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const photos = usePhotoDrafts();
  const asks = item.status === 'supplier_to_confirm';
  const [changing, setChanging] = useState(!asks);
  const [given, setGiven] = useState(item.due_date ?? batch.arrival_date!);
  const [date, setDate] = useState(item.due_date && item.due_date > farm.today ? item.due_date : farm.today);
  const [reason, setReason] = useState('');
  const done = () => {
    toast.success(t('common.saved'));
    onClose();
  };
  if (!changing) {
    const valid = given >= batch.hatch_date! && given <= farm.today;
    return (
      <Sheet open onOpenChange={onClose} title={t('batchPlan.confirmTitle')} description={`${item.rule.title}. ${t('batchPlan.confirmText')}`}>
        <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          try {
            await photos.keep();
            await confirmPrior(db, who, item, given, photos.ids);
            done();
          } catch {
            await photos.drop();
            toast.error(t('recording.notSaved'));
          }
        }}>
          <Field label={t('batchPlan.givenOn')}>{(p) => <Input {...p} type="date" required min={batch.hatch_date!} max={farm.today} value={given} onChange={(e) => setGiven(e.target.value)} />}</Field>
          <div className="grid gap-1.5"><span className="text-sm font-semibold">{t('batchPlan.proof')} <span className="font-normal text-soft">({t('common.optional')})</span></span>{photos.picker}</div>
          <Button type="submit" size="lg" busy={photos.busy} disabled={!valid}>{t('batchPlan.confirm')}</Button>
          <Button variant="ghost" onClick={() => setChanging(true)}>{t('batchPlan.notGiven')}</Button>
        </form>
      </Sheet>
    );
  }
  const why = reason.trim();
  return (
    <Sheet open onOpenChange={onClose} title={item.rule.title} description={t('batchPlan.moveText')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!why || date < farm.today) return;
        await moveItem(db, item.id, date, why);
        done();
      }}>
        <Field label={t('batchPlan.newDate')}>{(p) => <Input {...p} type="date" required min={farm.today} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label={t('batchPlan.why')}>{(p) => <Input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" size="lg" disabled={!why || item.status === 'skipped'} onClick={async () => { await skipItem(db, item.id, why); done(); }}>{t('batchPlan.skip')}</Button>
          <Button type="submit" size="lg" disabled={!why}>{t('batchPlan.move')}</Button>
        </div>
      </form>
    </Sheet>
  );
}

export function BatchHealth({ batch }: { batch: BatchView }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { data: treatments } = useTreatments({ batchId: batch.id });
  const { data: doses } = useDoses(batch.id);
  const { data: placements } = useOpenPlacements(batch.id);
  const [shownTreatments, moreTreatments] = useParts(treatments, 10);
  const [sheet, setSheet] = useState<'treat' | 'weigh' | null>(null);
  const open = batch.status !== 'closed';
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 lg:col-span-2"><p className="text-soft">{t('summary.text')}</p><SummaryButton batchId={batch.id} /></div>
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{t('health.tabs.treatments')}</h2>
          {open && farm.can('treatment.start') && <Button variant="outline" onClick={() => setSheet('treat')}><HeartPulse aria-hidden />{t('health.start')}</Button>}
        </div>
        {treatments.length ? <><TreatmentList treatments={shownTreatments} />{moreTreatments}</> : <p className="text-soft">{t('health.none')}</p>}
        <h2 className="mt-6 mb-3 text-lg font-bold">{t('health.given')}</h2>
        <Doses doses={doses} />
      </Card>
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{t('weights.title')}</h2>
          {placements[0] && farm.can('record.enter') && <Button variant="outline" onClick={() => setSheet('weigh')}><Scale aria-hidden />{t('weights.weigh')}</Button>}
        </div>
        <Weights batch={batch} />
      </Card>
      {sheet === 'treat' && <StartTreatment batchId={batch.id} onClose={() => setSheet(null)} />}
      {sheet === 'weigh' && <WeighSheet batchId={batch.id} houseId={placements[0]!.house_id!} onClose={() => setSheet(null)} />}
    </div>
  );
}

function Doses({ doses }: { doses: DoseView[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const canCorrect = useCanCorrect();
  const who = useWho();
  const { db } = useSession();
  const [editing, setEditing] = useState<DoseView | null>(null);
  const [shown, more] = useParts(doses, 10);
  if (!doses.length) return <p className="text-soft">{t('health.noDoses')} <Link to="/" className="font-semibold text-brand">{t('tasks.title')}</Link></p>;
  return (
    <>
      <ul className="divide-y">
        {shown.map((d) => (
          <RecordRow key={d.id} testId="dose" row={d} icon={Syringe} incoming title={d.title ?? d.medicine}
            detail={[d.title !== d.medicine && d.medicine, t('health.doseLine', { birds: format.number(d.birds_treated!) }), d.quantity && `${format.number(d.quantity)} ${d.unit}`, d.lot, d.house, d.correction_reason]}
            at={d.given_at!} onEdit={canCorrect(d) && d.birds_treated! > 0 ? () => setEditing(d) : undefined} />
        ))}
      </ul>
      {more}
      {editing && (
        <CorrectSheet key={editing.id} decimals description={t('health.correctDoseText')} onClose={() => setEditing(null)}
          fields={[{ key: 'birds', label: t('health.birdsTreated'), value: editing.birds_treated! }, { key: 'used', label: t('health.used'), value: editing.quantity ?? 0 }]}
          onSave={(v, why) => correctDose(db, who, editing, { birds_treated: Math.round(v.birds!), quantity: v.birds ? v.used! : 0, why })} />
      )}
    </>
  );
}

function Weights({ batch }: { batch: BatchView }) {
  const { t } = useTranslation();
  const format = useFormat();
  const canCorrect = useCanCorrect();
  const who = useWho();
  const { db } = useSession();
  const { data } = useWeights(batch.id);
  const { data: targets } = useTargets(batch.breed_id);
  const [editing, setEditing] = useState<WeightView | null>(null);
  const [shown, more] = useParts(data, 10);
  if (!data.length) return <p className="text-soft">{t('weights.none')}</p>;
  return (
    <>
      <ul className="divide-y">
        {shown.map((w) => {
          const below = belowTarget(w.average_g!, targets, batch.hatch_date!, w.sample_date!);
          return (
            <RecordRow key={w.id} testId="weight" row={w} icon={Scale} incoming
              title={<span className="flex flex-wrap items-center gap-2"><span className="num">{format.number(w.average_g!)} g</span>
                {below !== null && !w.is_corrected && <Badge tone={below >= 10 ? 'danger' : below >= 1 ? 'warn' : 'brand'}>{below >= 1 ? t('weights.below', { percent: Math.round(below) }) : t('weights.on')}</Badge>}</span>}
              detail={[w.house, t('weights.of', { count: w.birds_weighed! }), w.uniformity_pct && `${t('weights.uniformity')} ${format.number(w.uniformity_pct)}%`, w.correction_reason]}
              at={w.recorded_at!} onEdit={canCorrect(w) ? () => setEditing(w) : undefined} />
          );
        })}
      </ul>
      {more}
      {editing && (
        <CorrectSheet key={editing.id} decimals onClose={() => setEditing(null)}
          fields={[{ key: 'grams', label: `${t('weights.average')} (g)`, value: editing.average_g! }, { key: 'birds', label: t('weights.birds'), value: editing.birds_weighed! }]}
          onSave={(v, why) => correctWeight(db, who, editing, { average_g: v.grams!, birds_weighed: Math.round(v.birds!), why })} />
      )}
    </>
  );
}
