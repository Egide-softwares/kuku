import { PackagePlus, Pencil, Plus, Scale, Trash2, Wheat, type LucideIcon } from 'lucide-react';
import { StockAsOf } from '@/components/stock-as-of';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { isAmount } from '@/components/health-sheets';
import { FilterBy, ListEnd, OlderRecords, ListFilters, useListFilter } from '@/components/list-filters';
import { CorrectSheet, RecordRow } from '@/components/record-row';
import { AmountInput, Chips, toNumber } from '@/components/recording';
import { Badge, Button, Card, Empty, Field, Input, Page, Segmented, Sheet } from '@/components/ui';
import { DayField, useDay } from '@/components/when';
import { useCanCorrect, useFarm, useWho } from '@/data/farm';
import { useFeedMovements, useFeeds, type FeedMovementView, type FeedView } from '@/data/feed';
import { correctFeed, moveFeed, saveFeed } from '@/data/feed-actions';
import { useTargets } from '@/data/health';
import { useChecks, useHouses, type HouseView } from '@/data/queries';
import { useSession } from '@/data/session';
import { feedTarget } from '@/domain/feed';
import { isCounted, needsApproval } from '@/domain/stock';
import { useFormat } from '@/lib/format';

const STAGES = ['starter', 'grower', 'pullet', 'pre_lay', 'layer'];
type Open = { what: 'edit' | 'receive' | 'change'; feed: FeedView };

export function Feed() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { data: feeds, isLoading } = useFeeds();
  const { data: houses } = useHouses();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const occupied = houses.filter((h) => h.batch_id);
  const manage = farm.can('house.manage');
  const add = manage && <Button onClick={() => setAdding(true)}><Plus aria-hidden />{t('feed.add')}</Button>;
  const close = () => setOpen(null);
  return (
    <Page title={t('feed.title')} action={feeds.length > 0 && add}>
      {feeds.length > 0 && <StockAsOf className="text-soft" />}
      {!isLoading && !feeds.length && <Empty icon={<Wheat />} title={t('feed.none')} action={add}>{t('feed.noneText')}</Empty>}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {feeds.map((f) => <FeedCard key={f.id} feed={f} onOpen={(what) => setOpen({ what, feed: f })} />)}
      </div>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
        {occupied.length > 0 && (
          <Card>
            <h2 className="text-lg font-bold">{t('feed.today')}</h2>
            <p className="mb-3 text-sm text-soft">{t('feed.todayText')}</p>
            <ul className="divide-y">{occupied.map((h) => <HouseFeed key={h.id} house={h} />)}</ul>
          </Card>
        )}
        {feeds.length > 0 && <History feeds={feeds} />}
      </div>
      {adding && <FeedSheet onClose={() => setAdding(false)} />}
      {open?.what === 'edit' && <FeedSheet feed={open.feed} onClose={close} />}
      {open?.what === 'receive' && <ReceiveSheet feed={open.feed} onClose={close} />}
      {open?.what === 'change' && <ChangeSheet feed={open.feed} onClose={close} />}
    </Page>
  );
}

function FeedCard({ feed, onOpen }: { feed: FeedView; onOpen: (what: Open['what']) => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const round = (n: number) => format.number(Math.round(n));
  const low = feed.daysLeft !== null && feed.daysLeft < 7;
  return (
    <Card data-testid="feed" className="grid gap-3">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex min-w-0 flex-wrap items-center gap-2 text-lg font-bold">{feed.name}<Badge>{t(`feed.stages.${feed.stage}`)}</Badge></h2>
        {farm.can('house.manage') && <Button variant="ghost" size="icon" className="-mt-1 -mr-2 text-soft" aria-label={`${t('common.edit')}: ${feed.name}`} onClick={() => onOpen('edit')}><Pencil /></Button>}
      </div>
      <p>
        <span className="num font-display text-4xl font-bold tracking-tight" data-testid="feed-stock">{round(feed.available)} kg</span>{' '}
        <span className="num text-sm text-soft">{t('feed.bags', { count: Math.round(Math.max(0, feed.available) / feed.bag_weight_kg!) })}</span>
      </p>
      {feed.available < 0 && <p className="text-sm font-medium text-danger">{t('feed.below')}</p>}
      <p className="flex flex-wrap items-center gap-2 text-sm">
        {feed.daysLeft === null ? <span className="text-soft">{t('feed.notUsed')}</span> : (
          <>
            <Badge tone={low ? 'danger' : 'brand'} data-testid="days-left">{t('feed.daysLeft', { count: feed.daysLeft })}</Badge>
            <span className="num text-soft">{t('feed.perDay', { kg: round(feed.perDay!) })}</span>
          </>
        )}
      </p>
      {farm.can('stock.adjust') && (
        <div className="flex flex-wrap gap-2">
          <Button variant={low ? 'yolk' : 'outline'} onClick={() => onOpen('receive')}><PackagePlus aria-hidden />{t('feed.receive')}</Button>
          <Button variant="outline" onClick={() => onOpen('change')}><Scale aria-hidden />{t('feed.change')}</Button>
        </div>
      )}
    </Card>
  );
}

function HouseFeed({ house }: { house: HouseView }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data: targets } = useTargets(house.breed_id);
  const { data: checks } = useChecks({ houseId: house.id, from: farm.today });
  const target = feedTarget(targets, house.hatch_date!, farm.today, house.live);
  const given = checks.some((c) => c.feed_kg !== null) ? checks.reduce((n, c) => n + (c.feed_kg ?? 0), 0) : null;
  const little = checks.some((c) => c.review_flags?.includes('low_feed'));
  return (
    <li data-testid="house-feed" className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <span className="min-w-0"><span className="block font-semibold">{house.name}</span><span className="block truncate text-sm text-soft">{house.batch_code} · {t('common.birds', { count: house.live })}</span></span>
      <span className="text-right">
        <span className="num block font-bold">{target ? format.range(target.from, target.to, 'kg') : t('feed.noTarget')}</span>
        <span className="flex items-center justify-end gap-2 text-sm text-soft">{little && <Badge tone="danger">{t('movement.flags.low_feed')}</Badge>}{given === null ? t('feed.notGiven') : t('feed.given', { kg: format.number(given) })}</span>
      </span>
    </li>
  );
}

const ICONS: Record<string, LucideIcon> = { received: PackagePlus, used: Wheat, wasted: Trash2, adjusted_up: Scale, adjusted_down: Scale };

function History({ feeds }: { feeds: FeedView[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const canCorrect = useCanCorrect();
  const filter = useListFilter(['30', '7', '90', '365', 'all', 'own']);
  const kind = filter.get('kind');
  const { data, isLoading } = useFeedMovements({ ...filter, feedId: feeds.find((f) => f.id === filter.get('feed'))?.id, type: kind === 'review' ? undefined : kind, flagged: kind === 'review' });
  const [editing, setEditing] = useState<FeedMovementView | null>(null);
  return (
    <Card>
      <h2 className="mb-3 text-lg font-bold">{t('feed.history')}</h2>
      <ListFilters filter={filter} label={t('feed.history')} className="mb-4">
        {feeds.length > 1 && <FilterBy filter={filter} by="feed" label={t('filters.feed')} all={t('filters.feeds')} options={feeds.map((f) => ({ value: f.id, label: f.name! }))} />}
        <FilterBy filter={filter} by="kind" label={t('filters.kind')} all={t('filters.kinds')}
          options={[{ value: 'review', label: t('filters.review') }, ...Object.keys(ICONS).map((k) => ({ value: k, label: t(`feed.moves.${k}`) }))]} />
      </ListFilters>
      <ul className="divide-y">
        {data.slice(0, filter.size).map((m) => (
          <RecordRow key={m.id} testId="feed-movement" row={m} icon={ICONS[m.type!] ?? Wheat} incoming={m.type === 'received' || m.type === 'adjusted_up'}
            title={<>{t(`feed.moves.${m.type}`)} <span className="num">{format.number(m.kg!)} kg</span></>}
            detail={[m.feed, m.house, m.expiry_date && `${t('feed.expiry')} ${format.date(m.expiry_date)}`, m.reason, m.correction_reason]}
            day={m.move_date}
            // What the birds ate is corrected in the daily record.
            onEdit={m.type !== 'used' && m.approval_status !== 'rejected' && farm.can('stock.adjust') && canCorrect(m) ? () => setEditing(m) : undefined} />
        ))}
      </ul>
      <ListEnd filter={filter} count={data.length} waiting={isLoading} />
      <OlderRecords filter={filter} />
      {editing && (
        <CorrectSheet key={editing.id} decimals fields={[{ key: 'kg', label: t('feed.correctKg'), value: editing.kg! }]} onClose={() => setEditing(null)}
          onSave={(v, why) => {
            const was = isCounted(editing.approval_status) ? editing.kg! : 0;
            const have = (feeds.find((f) => f.id === editing.feed_type_id)?.available ?? 0) + (editing.type === 'adjusted_up' ? -was : was);
            return correctFeed(db, who, editing, { kg: v.kg!, why, waits: editing.type!.startsWith('adjusted') && !farm.can('approval.decide')
              && needsApproval(Math.abs(v.kg! - was), have, farm.settings.stock_adjust_feed_kg, farm.settings) });
          }} />
      )}
    </Card>
  );
}

function useSubmit(onClose: () => void) {
  const { t } = useTranslation();
  return (valid: boolean, save: () => Promise<unknown>, done = t('common.saved')) => async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    await save();
    toast.success(done);
    onClose();
  };
}

function FeedSheet({ feed, onClose }: { feed?: FeedView; onClose: () => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { db } = useSession();
  const submit = useSubmit(onClose);
  const [name, setName] = useState(feed?.name ?? '');
  const [stage, setStage] = useState(feed?.stage ?? '');
  const [bag, setBag] = useState(String(feed?.bag_weight_kg ?? 50));
  const kg = toNumber(bag);
  const valid = !!name.trim() && !!stage && isAmount(kg, 1000);
  return (
    <Sheet open onOpenChange={onClose} title={t(feed ? 'feed.edit' : 'feed.add')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={submit(valid, () => saveFeed(db, who, feed?.id, { name: name.trim(), stage, bag_weight_kg: kg! }))}>
        <Field label={t('feed.name')}>{(p) => <Input {...p} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Chips label={t('feed.stage')} value={stage} onChange={setStage} options={STAGES.map((s) => ({ value: s, label: t(`feed.stages.${s}`) }))} />
        <Field label={t('feed.bag')}>{(p) => <AmountInput {...p} unit="kg" value={bag} onChange={(e) => setBag(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

function ReceiveSheet({ feed, onClose }: { feed: FeedView; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const submit = useSubmit(onClose);
  const [bags, setBags] = useState('');
  const [weight, setWeight] = useState<string>();
  const [expiry, setExpiry] = useState('');
  const when = useDay();
  const n = toNumber(bags);
  const kg = weight === undefined ? n && Math.round(n * feed.bag_weight_kg! * 10) / 10 : toNumber(weight);
  const valid = when.valid && isAmount(kg || undefined) && (n === undefined || isAmount(n)) && (!expiry || expiry >= farm.today);
  return (
    <Sheet open onOpenChange={onClose} title={t('feed.receive')} description={feed.name!}>
      <form className="grid grid-cols-1 gap-4" onSubmit={submit(valid, () => moveFeed(db, { ...who, ...when.when }, { feed_type_id: feed.id, type: 'received', kg: kg!, bags: n, expiry_date: expiry || undefined }))}>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('feed.howMany')}>{(p) => <Input {...p} inputMode="decimal" autoComplete="off" maxLength={6} className="num h-14 text-xl font-bold" value={bags} onChange={(e) => { setBags(e.target.value); setWeight(undefined); }} />}</Field>
          <Field label={t('feed.orKg')}>{(p) => <AmountInput {...p} unit="kg" value={weight ?? (kg ? String(kg) : '')} onChange={(e) => setWeight(e.target.value)} />}</Field>
        </div>
        <Field label={`${t('feed.expiry')} (${t('common.optional')})`}>{(p) => <Input {...p} type="date" min={farm.today} value={expiry} onChange={(e) => setExpiry(e.target.value)} />}</Field>
        <DayField value={when} />
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

function ChangeSheet({ feed, onClose }: { feed: FeedView; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const submit = useSubmit(onClose);
  const [kind, setKind] = useState<'count' | 'wasted'>('count');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const when = useDay();
  const n = toNumber(quantity);
  const difference = Math.round(((n ?? 0) - feed.available) * 100) / 100;
  const counted = kind === 'count' && n !== undefined && n >= 0;
  const valid = !!reason.trim() && n !== undefined && (kind === 'wasted' ? isAmount(n) && when.valid : n >= 0 && difference !== 0);
  const waits = counted && !farm.can('approval.decide') && needsApproval(Math.abs(difference), feed.available, farm.settings.stock_adjust_feed_kg, farm.settings);
  return (
    <Sheet open onOpenChange={onClose} title={t('feed.change')} description={`${feed.name} · ${format.number(Math.round(feed.available))} kg`}>
      <form className="grid grid-cols-1 gap-4" onSubmit={submit(valid, () => moveFeed(db, kind === 'wasted' ? { ...who, ...when.when } : who, { feed_type_id: feed.id, reason: reason.trim(), waits,
        ...(kind === 'wasted' ? { type: 'wasted', kg: n! } : { type: difference > 0 ? 'adjusted_up' : 'adjusted_down', kg: Math.abs(difference) }) }), waits ? t('stock.sent') : undefined)}>
        <Segmented label={t('feed.change')} value={kind} onChange={setKind} options={(['count', 'wasted'] as const).map((v) => ({ value: v, label: t(`feed.${v}`) }))} />
        <Field label={t(kind === 'count' ? 'feed.counted' : 'feed.quantity')} error={n !== undefined && !(n >= 0) ? t('recording.badNumber') : undefined}>{(p) => <AmountInput {...p} unit="kg" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
        {counted && (
          <p role="status" className="rounded-xl bg-sunken p-3 font-medium">
            {difference === 0 ? t('feed.same') : t(difference > 0 ? 'feed.more' : 'feed.less', { kg: format.number(Math.abs(difference)) })}
          </p>
        )}
        {waits && <p data-testid="needs-approval" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('stock.needsApproval')}</p>}
        {kind === 'wasted' && <DayField value={when} />}
        <Field label={t('feed.why')}>{(p) => <Input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
