import { ChevronRight, Flag, House, ListChecks } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DeathsChart } from '@/components/deaths-chart';
import { HouseCard } from '@/components/house-card';
import { MovementList } from '@/components/movement-list';
import { Button, Card, Empty } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { useApprovals, useBatches, useDailyDeaths, useHouses, useMovements } from '@/data/queries';
import { useSession } from '@/data/session';
import { useFormat } from '@/lib/format';

export function Home() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { account } = useSession();
  const { data: houses, isLoading } = useHouses();
  const { data: batches } = useBatches();
  const { data: flagged } = useMovements({ flagged: true, limit: 5 });
  const { data: approvals } = useApprovals();
  const week = useDailyDeaths(7);

  const occupied = houses.filter((h) => h.batch_id);
  const live = occupied.reduce((sum, h) => sum + h.live, 0);
  const pending = farm.can('approval.decide') ? approvals.filter((a) => a.status === 'pending').length : 0;
  const hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: farm.time_zone }).format(new Date()));
  const greeting = hour < 12 ? 'home.morning' : hour < 18 ? 'home.afternoon' : 'home.evening';

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-5 px-4 py-5 sm:px-6 lg:gap-6 lg:px-8 lg:py-8">
      <section className="grid grid-cols-1 gap-6 rounded-3xl bg-shell p-5 text-shell-ink sm:p-7 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <h1 className="text-lg font-semibold text-shell-soft">{t(greeting, { name: account.name.split(' ')[0] })}</h1>
          <p className="num mt-3 font-display text-6xl leading-none font-bold tracking-tight sm:text-7xl" data-testid="farm-live">{format.number(live)}</p>
          <p className="mt-2 text-shell-soft">{t('home.live')} {t('home.inHouses', { count: occupied.length })}</p>
        </div>
        <dl className="grid grid-cols-3 gap-4 border-t border-white/15 pt-5 lg:gap-8 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
          {[
            [t('home.deathsToday'), week.at(-1)!.deaths],
            [t('home.deaths7'), week.reduce((s, d) => s + d.deaths, 0)],
            [t('home.openBatches'), batches.filter((b) => b.status !== 'closed').length],
          ].map(([label, value]) => (
            <div key={label} className="flex flex-col justify-between gap-1">
              <dt className="text-sm leading-snug text-shell-soft">{label}</dt>
              <dd className="num font-display text-2xl font-bold">{format.number(Number(value))}</dd>
            </div>
          ))}
        </dl>
      </section>

      {pending > 0 && (
        <Link to="/approvals" className="flex min-h-14 items-center gap-3 rounded-2xl bg-yolk px-4 py-3 font-semibold text-yolk-ink">
          <ListChecks className="size-5 shrink-0" aria-hidden />
          <span className="flex-1">{t('home.pendingApprovals', { count: pending })}</span>
          <ChevronRight className="size-5 shrink-0" aria-hidden />
        </Link>
      )}

      {!isLoading && houses.length === 0 ? (
        farm.can('house.manage') ? (
          <Empty icon={<House />} title={t('home.noHouses')} action={<Button asChild><Link to="/houses?add=1">{t('houses.add')}</Link></Button>}>
            {t('home.noHousesText')}
          </Empty>
        ) : (
          <Empty icon={<House />} title={t('home.noAssigned')}>{t('home.noAssignedText')}</Empty>
        )
      ) : (
        <>
          <section className="grid gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">{t('nav.houses')}</h2>
              <Link to="/houses" className="inline-flex min-h-11 items-center gap-1 font-semibold text-brand">{t('common.seeAll')}<ChevronRight className="size-4" aria-hidden /></Link>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(occupied.length ? occupied : houses).map((h) => <HouseCard key={h.id} house={h} />)}
            </div>
          </section>
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
            <Card>
              <h2 className="mb-1 text-lg font-bold">{t('home.deathsChart')}</h2>
              <DeathsChart />
            </Card>
            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><Flag className="size-5 text-danger" aria-hidden />{t('home.review')}</h2>
              {flagged.length ? <MovementList movements={flagged} /> : <p className="text-soft">{t('home.reviewEmpty')}</p>}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
