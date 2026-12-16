import { ChevronRight, Flag, House, ListChecks, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DeathsChart, EggsChart } from '@/components/day-charts';
import { HouseCard } from '@/components/house-card';
import { MovementList, readFlags } from '@/components/movement-list';
import { TaskList } from '@/components/task-list';
import { Button, Card, Empty } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { eggsIn, useApprovals, useChecks, useCollections, useDailyDeaths, useDailyEggs, useEggMovements, useHouses, useMovements } from '@/data/queries';
import { useSession } from '@/data/session';
import { addDays, farmDate } from '@/domain/dates';
import { layingPercent } from '@/domain/eggs';
import { useFormat } from '@/lib/format';
import { CheckList } from './daily';
import { CollectionList } from './eggs';

export function Home() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { account } = useSession();
  const { data: houses, isLoading } = useHouses();
  const { data: flagged } = useMovements({ flagged: true, limit: 5 });
  const { data: approvals } = useApprovals();
  const deaths = useDailyDeaths(1)[0]!.value;
  const eggs = useDailyEggs(1)[0]!.value;
  const { data: collections } = useCollections({ from: addDays(farm.today, -6) });
  const yesterday = addDays(farm.today, -1);
  const { data: checks, isLoading: checking } = useChecks({ from: addDays(farm.today, -6) });
  const { data: store } = useEggMovements(50);

  const occupied = houses.filter((h) => h.batch_id);
  const live = occupied.reduce((sum, h) => sum + h.live, 0);
  // Young hens in a laying house count once their first eggs are collected.
  const hens = occupied.filter((h) => collections.some((e) => e.house_id === h.id && !e.is_corrected && eggsIn(e) > 0)).reduce((sum, h) => sum + h.live, 0);
  const laying = layingPercent(eggs, hens);
  // Today can still be filled in, so only yesterday counts as missing.
  const missed = checking ? [] : occupied.filter((h) =>
    (h.placed_on ?? farm.today) <= yesterday && !checks.some((c) => c.house_id === h.id && c.check_date === yesterday));
  const isFlagged = (r: { review_flags: string | null; is_corrected?: number }) => !r.is_corrected && readFlags(r.review_flags).length > 0;
  const oddChecks = checks.filter(isFlagged);
  const oddEggs = collections.filter(isFlagged);
  const oddStore = store.filter((m) => isFlagged(m) && farmDate(m.recorded_at!, farm.time_zone) >= addDays(farm.today, -6)).length;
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
            [t('home.deathsToday'), format.number(deaths)],
            [t('home.eggsToday'), format.number(eggs)],
            [t('home.layingToday'), laying === null ? '–' : `${format.number(Math.round(laying))}%`],
          ].map(([label, value]) => (
            <div key={label} className="flex flex-col justify-between gap-1">
              <dt className="text-sm leading-snug text-shell-soft">{label}</dt>
              <dd className="num font-display text-2xl font-bold">{value}</dd>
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

      {missed.length > 0 && (
        <p role="status" data-testid="missed" className="flex items-center gap-3 rounded-2xl bg-warn-tint px-4 py-3 font-semibold text-warn">
          <TriangleAlert className="size-5 shrink-0" aria-hidden />{t('home.missed', { houses: missed.map((h) => h.name).join(', ') })}
        </p>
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
          {/* Workers see their houses first, managers the tasks. */}
          {farm.can('house.all') && <TaskList />}
          <section className="grid grid-cols-1 gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">{t('nav.houses')}</h2>
              <Link to="/houses" className="inline-flex min-h-11 items-center gap-1 font-semibold text-brand">{t('common.seeAll')}<ChevronRight className="size-4" aria-hidden /></Link>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(occupied.length ? occupied : houses).map((h) => <HouseCard key={h.id} house={h} />)}
            </div>
          </section>
          {!farm.can('house.all') && <TaskList />}
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
            <Card>
              <h2 className="mb-1 text-lg font-bold">{t('home.deathsChart')}</h2>
              <DeathsChart />
            </Card>
            {hens > 0 && (
              <Card>
                <h2 className="mb-1 text-lg font-bold">{t('eggs.perDay')}</h2>
                <EggsChart />
              </Card>
            )}
            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><Flag className="size-5 text-danger" aria-hidden />{t('home.review')}</h2>
              {flagged.length + oddChecks.length + oddEggs.length + oddStore === 0 && <p className="text-soft">{t('home.reviewEmpty')}</p>}
              <div className="grid grid-cols-1 gap-4">
                {flagged.length > 0 && <MovementList movements={flagged} />}
                {oddChecks.length > 0 && <CheckList checks={oddChecks} showDay showHouse />}
                {oddEggs.length > 0 && <CollectionList collections={oddEggs} showHouse />}
                {oddStore > 0 && (
                  <Link to="/eggs" className="flex min-h-12 items-center gap-3 rounded-xl bg-sunken px-3 py-2 font-semibold">
                    <span className="flex-1">{t('home.reviewStore', { count: oddStore })}</span><ChevronRight className="size-5 text-soft" aria-hidden />
                  </Link>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
