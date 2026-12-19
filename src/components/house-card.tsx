import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { CircleCheck, ClipboardList, Egg, Plus, Skull, SprayCan, TriangleAlert } from 'lucide-react';
import { statusOf, useCleaning } from '@/data/care';
import { useFarm } from '@/data/farm';
import { useWithdrawals } from '@/data/health';
import { layingOf, useChecks, useDailyEggs, type HouseView } from '@/data/queries';
import { collectsEggs, DEFAULT_LAY_START_WEEK, mismatch } from '@/domain/laying';
import { CLEANING_STEPS } from '@/domain/cleaning';
import { ageOf } from '@/domain/dates';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge, Button } from './ui';

/** How full a house is. Over capacity fills the bar and turns red. */
export function CapacityBar({ live, capacity }: { live: number; capacity: number }) {
  const share = Math.max(0, live / capacity);
  return (
    <div className="h-2.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
      <div className={cn('h-full rounded-full transition-[width]', share > 1 ? 'bg-danger' : 'bg-yolk')} style={{ width: `${Math.min(1, share) * 100}%` }} />
    </div>
  );
}

export function HouseCard({ house }: { house: HouseView }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const hold = useWithdrawals().get(house.batch_id ?? '');
  const cleaning = useCleaning().get(house.id);
  const status = statusOf(house, cleaning);
  const capacity = house.capacity ?? 1;
  const weeks = house.hatch_date ? ageOf(house.hatch_date, farm.today).weeks : 0;
  const wrong = house.batch_id ? mismatch(house.type, layingOf(house, farm.today)) : null;
  return (
    <article data-testid="house-card" className="relative flex flex-col gap-4 rounded-2xl border bg-card p-4 transition hover:border-ring sm:p-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 truncate text-lg font-bold">
            <Link to={`/houses/${house.id}`} className="after:absolute after:inset-0 after:rounded-2xl">{house.name}</Link>
          </h3>
          <Badge tone={house.batch_id ? 'brand' : 'plain'}>
            {house.batch_id ? t(`houses.types.${house.type}`) : t(`houses.statuses.${status}`)}
          </Badge>
        </div>
        <p className="truncate text-sm text-soft">
          {house.batches.length > 1 ? t('isolation.batches', { codes: house.batches.map((b) => b.batch_code).join(', ') }) : house.batch_id ? `${house.batch_code} · ${t('batches.weeks', { count: weeks })}` : cleaning ? t('care.cleaning.empty', { count: cleaning.daysEmpty }) : t('houses.noBatch')}
        </p>
      </div>
      <div className="grid gap-2">
        <p className="flex items-baseline gap-2">
          <span className={cn('num font-display text-4xl font-bold tracking-tight', house.live < 0 && 'text-danger')} data-testid="live-count">
            {format.number(house.live)}
          </span>
          <span className="num text-sm text-soft">{t('houses.of', { capacity: format.number(capacity) })}</span>
        </p>
        <CapacityBar live={house.live} capacity={capacity} />
        {house.live < 0 && <p className="text-sm text-danger">{t('houses.negative')}</p>}
        {house.live > capacity && <p className="text-sm font-semibold text-danger">{t('houses.overCapacity')}</p>}
        {wrong && <p className="flex"><Badge tone="warn" data-testid="house-mismatch"><TriangleAlert aria-hidden />{t(`houses.mismatch.${wrong}`, { week: house.lay_start_week ?? DEFAULT_LAY_START_WEEK })}</Badge></p>}
      </div>
      {hold?.eggs && <p className="flex"><Badge tone="warn" data-testid="hold-badge"><TriangleAlert aria-hidden />{t('eggs.heldBadge', { date: format.shortDate(hold.eggs) })}</Badge></p>}
      {house.batch_id && <Today house={house} />}
      {status === 'cleaning' && cleaning && farm.can('record.enter') && (
        <Button asChild variant="yolk" className="relative z-10 mt-auto">
          <Link to={`/care?house=${house.id}`}><SprayCan aria-hidden />{t('care.cleaning.clean')} · {cleaning.done.length}/{CLEANING_STEPS.length}</Link>
        </Button>
      )}
      {!house.batch_id && farm.can('batch.open') && status !== 'out_of_use' && status !== 'cleaning' && (
        <Button asChild variant="outline" className="relative z-10 mt-auto">
          <Link to={`/batches/new?house=${house.id}`}><Plus aria-hidden />{t('houses.placeBatch')}</Link>
        </Button>
      )}
    </article>
  );
}

/** What is recorded today, and the way to record the rest. */
function Today({ house }: { house: HouseView }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data: checks } = useChecks({ houseId: house.id, from: farm.today });
  const eggs = useDailyEggs(1, house.id)[0]!.value;
  // An isolation house has a record for each batch inside: the first one missing is next.
  const next = house.batches.find((b) => !checks.some((c) => c.batch_id === b.batch_id));
  const done = !next;
  const lays = house.type !== 'isolation' && collectsEggs(layingOf(house, farm.today), eggs);
  if (!farm.can('record.enter')) {
    return (
      <p className="mt-auto flex flex-wrap gap-2">
        <Badge tone={done ? 'brand' : 'warn'}>{t(done ? 'daily.done' : 'daily.missing')}</Badge>
        {lays && <Badge>{t('eggs.count', { count: eggs })}</Badge>}
      </p>
    );
  }
  const button = 'h-auto min-h-14 px-3 whitespace-normal leading-tight';
  return (
    <div className="relative z-10 mt-auto grid grid-cols-[1fr_auto] gap-2">
      <Button asChild variant={done ? 'outline' : 'yolk'} className={cn(button, lays && 'col-span-2')}>
        <Link to={`/record/${house.id}/day${next && house.batches.length > 1 ? `?batch=${next.batch_id}` : ''}`}>{done ? <CircleCheck className="text-brand" aria-hidden /> : <ClipboardList aria-hidden />}{t(done ? 'daily.done' : 'daily.title')}</Link>
      </Button>
      {lays && (
        <Button asChild variant="outline" className={button}>
          <Link to={`/record/${house.id}/eggs`}><Egg aria-hidden />{eggs ? t('eggs.today', { eggs: format.number(eggs) }) : t('eggs.collect')}</Link>
        </Button>
      )}
      <Button asChild variant="outline" className={button}>
        <Link to={`/record/${house.id}`}><Skull aria-hidden />{t('houses.deaths')}</Link>
      </Button>
    </div>
  );
}
