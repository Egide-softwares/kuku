import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Plus, Skull } from 'lucide-react';
import { useFarm } from '@/data/farm';
import type { HouseView } from '@/data/queries';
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
  const capacity = house.capacity ?? 1;
  const weeks = house.hatch_date ? ageOf(house.hatch_date, farm.today).weeks : 0;
  return (
    <article data-testid="house-card" className="relative grid content-between gap-4 rounded-2xl border bg-card p-4 transition hover:border-ring sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-lg font-bold">
            <Link to={`/houses/${house.id}`} className="after:absolute after:inset-0 after:rounded-2xl">{house.name}</Link>
          </h3>
          <p className="truncate text-sm text-soft">
            {house.batch_id ? `${house.batch_code} · ${t('batches.weeks', { count: weeks })}` : t('houses.noBatch')}
          </p>
        </div>
        <Badge tone={house.batch_id ? 'brand' : 'plain'}>
          {house.batch_id ? t(`houses.types.${house.type}`) : t(`houses.statuses.${house.status === 'occupied' ? 'empty' : house.status}`)}
        </Badge>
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
      </div>
      {house.batch_id && farm.can('record.enter') && (
        <Button asChild variant="outline" className="relative z-10">
          <Link to={`/record/${house.id}`}><Skull aria-hidden />{t('houses.record')}</Link>
        </Button>
      )}
      {!house.batch_id && farm.can('batch.open') && house.status !== 'out_of_use' && (
        <Button asChild variant="outline" className="relative z-10">
          <Link to={`/batches/new?house=${house.id}`}><Plus aria-hidden />{t('houses.placeBatch')}</Link>
        </Button>
      )}
    </article>
  );
}
