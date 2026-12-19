import { useQuery } from '@powersync/react';
import { Drumstick } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFarm } from '@/data/farm';
import type { BatchView } from '@/data/queries';
import { broilerFigures, type WeighIn } from '@/domain/broilers';
import { useFormat } from '@/lib/format';
import { Badge, Card } from './ui';

const CURRENT = (table: string, alias: string) => `NOT EXISTS (SELECT 1 FROM ${table} c WHERE c.corrects_id = ${alias}.id)`;

/** Meat birds: weight, the day they reach market weight, what was sold and the feed for each kilo. */
export function BroilerCard({ batch }: { batch: BatchView }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data: weighIns } = useQuery<WeighIn>(
    `SELECT sample_date AS date, birds_weighed AS birds, average_g FROM weight_samples w
     WHERE w.batch_id = ? AND w.birds_weighed > 0 AND ${CURRENT('weight_samples', 'w')}`, [batch.id]);
  const { data: [sold] = [] } = useQuery<{ birds: number; kg: number }>(
    `SELECT IFNULL(SUM(quantity), 0) AS birds, IFNULL(SUM(weight_kg), 0) AS kg FROM bird_movements m
     WHERE m.batch_id = ? AND m.type = 'removed' AND m.cause = 'sold' AND ${CURRENT('bird_movements', 'm')}`, [batch.id]);
  const { data: [feed] = [] } = useQuery<{ kg: number }>(
    `SELECT IFNULL(SUM(feed_kg), 0) AS kg FROM daily_checks d WHERE d.batch_id = ? AND ${CURRENT('daily_checks', 'd')}`, [batch.id]);

  const f = broilerFigures({
    today: batch.closed_date ?? farm.today, hatchDate: batch.hatch_date!, arrivalDate: batch.arrival_date!, arrivalWeightG: batch.arrival_weight_g,
    placed: batch.placed, live: batch.live, weighIns, soldBirds: sold?.birds ?? 0, soldKg: sold?.kg ?? 0, feedKg: feed?.kg ?? 0, marketWeightG: batch.market_weight_g,
  });
  const kg = (g: number) => `${format.fixed(g / 1000, 2)} kg`;
  const market = f.ready ? <Badge tone="brand">{t('broilers.ready')}</Badge>
    : f.daysToMarket === null ? '—' : t('broilers.inDays', { count: f.daysToMarket, date: format.shortDate(f.marketDay!) });
  return (
    <Card data-testid="broilers">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><Drumstick className="size-5 text-soft" aria-hidden />{t('broilers.title')}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-soft">{t('broilers.weight')}</dt>
        <dd data-testid="broiler-weight">{f.latest ? <>{kg(f.latest.average_g)} <span className="text-soft">· {format.shortDate(f.latest.date)}</span></> : t('broilers.notWeighed')}</dd>
        <dt className="text-soft">{t('broilers.gain')}</dt><dd>{f.gainPerDay === null ? '—' : t('broilers.perDay', { grams: format.number(Math.round(f.gainPerDay)) })}</dd>
        <dt className="text-soft">{t('broilers.market', { weight: kg(f.target) })}</dt><dd data-testid="broiler-market">{market}</dd>
        <dt className="text-soft">{t('broilers.sold')}</dt>
        <dd data-testid="broiler-sold">{sold?.birds ? t('broilers.soldText', { count: sold.birds, kg: format.number(Math.round(sold.kg * 10) / 10) }) + (f.soldAvgKg ? ` · ${t('broilers.each', { kg: format.fixed(f.soldAvgKg, 2) })}` : '') : '—'}</dd>
        <dt className="text-soft">{t('broilers.feedPerKg')}</dt><dd data-testid="broiler-fcr">{f.feedPerKg === null ? '—' : `${format.fixed(f.feedPerKg, 2)} kg`}</dd>
      </dl>
      <p className="mt-3 text-sm text-soft">{t('broilers.hint')}</p>
    </Card>
  );
}
