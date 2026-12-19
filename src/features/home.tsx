import { readFlags, useChecked } from '@/components/flags';
import { useQuery } from '@powersync/react';
import { ChevronRight, Flag, House, ListChecks, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AlertList, URGENT } from '@/components/alert-list';
import { LanguageSwitch } from '@/components/language-switch';
import { DeathsChart, EggsChart } from '@/components/day-charts';
import { HouseCard } from '@/components/house-card';
import { MovementList } from '@/components/movement-list';
import { MovesDue } from '@/components/moves-due';
import { TaskList } from '@/components/task-list';
import { Button, Card, Empty } from '@/components/ui';
import { useAlerts } from '@/data/alerts';
import { useCareFlags, useCleaning } from '@/data/care';
import { useFarm } from '@/data/farm';
import { useFeeds } from '@/data/feed';
import { eggsIn, useApprovals, useChecks, useCollections, useDailyDeaths, useDailyEggs, useEggMovements, useEggStore, useHouses, useMovements } from '@/data/queries';
import { useSession } from '@/data/session';
import { addDays, dayStart } from '@/domain/dates';
import { layingPercent } from '@/domain/eggs';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CheckList } from './daily';
import { CollectionList } from './eggs';

export function Home() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { account } = useSession();
  const { data: houses, isLoading } = useHouses();
  const { data: flagged } = useMovements({ flagged: true, since: dayStart(addDays(farm.today, -7), farm.time_zone), limit: 5 });
  const { data: approvals } = useApprovals({ pending: true });
  const deaths = useDailyDeaths(1)[0]!.value;
  const eggs = useDailyEggs(1)[0]!.value;
  const { data: collections } = useCollections({ from: addDays(farm.today, -6) });
  const yesterday = addDays(farm.today, -1);
  const { data: checks, isLoading: checking } = useChecks({ from: addDays(farm.today, -6) });
  const { data: store } = useEggMovements({ flagged: true, since: dayStart(addDays(farm.today, -6), farm.time_zone) });

  const { data: me } = useQuery<{ two_step: number }>('SELECT two_step FROM farm_members WHERE farm_id = ? AND user_id = ?', [farm.id, farm.userId]);
  const cleaning = useCleaning();
  const careFlags = useCareFlags();
  const checked = useChecked();
  const { data: feeds } = useFeeds();
  const eggStore = useEggStore();
  // Requests have their own line. The urgent ones come first.
  const alerts = useAlerts({ open: true }).data.filter((a) => a.mine && a.metric !== 'approval_needed' && a.metric !== 'weekly_summary')
    .sort((a, b) => Number(URGENT.has(b.metric)) - Number(URGENT.has(a.metric)));

  const occupied = houses.filter((h) => h.batch_id);
  // An empty house that still needs cleaning is work too.
  const working = houses.filter((h) => h.batch_id || (h.status !== 'out_of_use' && cleaning.get(h.id)?.complete === false));
  const live = occupied.reduce((sum, h) => sum + h.live, 0);
  // Young hens in a laying house count once their first eggs are collected.
  const hens = occupied.filter((h) => collections.some((e) => e.house_id === h.id && !e.is_corrected && eggsIn(e) > 0)).reduce((sum, h) => sum + h.live, 0);
  const laying = layingPercent(eggs, hens);
  // Today can still be filled in, so only yesterday counts as missing.
  const missed = checking ? [] : occupied.filter((h) =>
    h.batches.some((b) => (b.placed_on ?? farm.today) <= yesterday && !checks.some((c) => c.house_id === h.id && c.batch_id === b.batch_id && c.check_date === yesterday)));
  const isFlagged = (r: { id: string; review_flags: string | null; is_corrected?: number }) => !r.is_corrected && readFlags(r.review_flags).length > 0 && !checked.has(r.id);
  const oddChecks = checks.filter(isFlagged);
  const oddEggs = collections.filter(isFlagged);
  const oddStore = store.length;
  const pending = farm.can('approval.decide') ? approvals.length : 0;
  const hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: farm.time_zone }).format(new Date()));
  const greeting = hour < 12 ? 'home.morning' : hour < 18 ? 'home.afternoon' : 'home.evening';

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-5 px-4 py-5 sm:px-6 lg:gap-6 lg:px-8 lg:py-8">
      <section className="grid grid-cols-1 gap-6 hero rounded-3xl p-5 sm:p-7 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <div className="flex items-start justify-between gap-3 lg:items-center lg:justify-start">
            <h1 className="min-w-0 text-lg font-semibold break-words text-shell-soft">{t(greeting, { name: account.name.split(' ')[0] })}</h1>
            <LanguageSwitch />
          </div>
          <p className="num mt-3 font-display text-6xl leading-none font-bold tracking-tight sm:text-7xl" data-testid="farm-live">{format.number(live)}</p>
          <p className="mt-2 text-shell-soft">{t('home.live')} {t('home.inHouses', { count: occupied.length })}</p>
        </div>
        <dl className="grid grid-cols-3 gap-4 border-t border-veil pt-5 lg:gap-8 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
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

      {farm.can('users.manage') && me[0] && !me[0].two_step && (
        <Link to="/settings#two-step" data-testid="two-step-nudge" className="flex min-h-14 items-center gap-3 rounded-2xl border bg-card px-4 py-3 font-semibold">
          <ShieldCheck className="size-5 shrink-0 text-brand" aria-hidden /><span className="flex-1">{t('twoStep.nudge')}</span><ChevronRight className="size-5 shrink-0 text-soft" aria-hidden />
        </Link>
      )}

      {alerts.length > 0 && (
        <Card data-testid="home-alerts">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">{t('home.alerts')} <span className="num font-normal text-soft">{alerts.length}</span></h2>
            <Link to="/alerts" className="inline-flex min-h-11 shrink-0 items-center gap-1 font-semibold text-link">{t('common.seeAll')}<ChevronRight className="size-4" aria-hidden /></Link>
          </div>
          <AlertList alerts={alerts.slice(0, 3)} />
        </Card>
      )}

      {missed.length > 0 && (
        <p role="status" data-testid="missed" className="flex items-center gap-3 rounded-2xl bg-warn-tint px-4 py-3 font-semibold text-warn">
          <TriangleAlert className="size-5 shrink-0" aria-hidden />{t('home.missed', { houses: missed.map((h) => h.name).join(', ') })}
        </p>
      )}

      <MovesDue houses={houses} />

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
              <Link to="/houses" className="inline-flex min-h-11 shrink-0 items-center gap-1 font-semibold text-link">{t('common.seeAll')}<ChevronRight className="size-4" aria-hidden /></Link>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(working.length ? working : houses).map((h) => <HouseCard key={h.id} house={h} />)}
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
            {farm.can('house.all') && (
              <Card data-testid="home-stock">
                <h2 className="mb-1 text-lg font-bold">{t('home.stock')}</h2>
                <ul className="divide-y">
                  {[
                    ...feeds.map((f) => ({ to: '/feed', name: f.name, amount: `${format.number(Math.round(f.available))} kg`, low: f.daysLeft !== null && f.daysLeft < 7, note: f.daysLeft === null ? '' : t('feed.daysLeft', { count: f.daysLeft }) })),
                    { to: '/eggs', name: t('home.eggsStore'), amount: format.number(eggStore.available), low: eggStore.available < 0, note: '' },
                  ].map((s) => (
                    <li key={s.name}>
                      <Link to={s.to} className="flex min-h-14 items-center gap-3 py-2">
                        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{s.name}</span>{s.note && <span className={cn('block text-sm', s.low ? 'font-semibold text-danger' : 'text-soft')}>{s.note}</span>}</span>
                        <span className={cn('num font-bold', s.low && 'text-danger')}>{s.amount}</span>
                        <ChevronRight className="size-4 text-soft" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><Flag className="size-5 text-danger" aria-hidden />{t('home.review')}</h2>
              {flagged.length + oddChecks.length + oddEggs.length + oddStore + careFlags.length === 0 && <p className="text-soft">{t('home.reviewEmpty')}</p>}
              <div className="grid grid-cols-1 gap-4">
                {flagged.length > 0 && <MovementList movements={flagged} />}
                {oddChecks.length > 0 && <CheckList checks={oddChecks} showDay showHouse />}
                {oddEggs.length > 0 && <CollectionList collections={oddEggs} showHouse />}
                {oddStore > 0 && (
                  <Link to="/eggs?store-kind=review&store-period=7" className="flex min-h-12 items-center gap-3 rounded-xl bg-sunken px-3 py-2 font-semibold">
                    <span className="flex-1">{t('home.reviewStore', { count: oddStore })}</span><ChevronRight className="size-5 text-soft" aria-hidden />
                  </Link>
                )}
                {careFlags.map(({ kind, n }) => {
                  const [tab, text] = ({ manure_records: ['manure', 'home.reviewManure'], litter_records: ['litter', 'home.reviewLitter'], visitors: ['visitors', 'home.reviewVisitors'] } as const)[kind];
                  return (
                    <Link key={kind} to={`/care?tab=${tab}&show=review&period=7`} className="flex min-h-12 items-center gap-3 rounded-xl bg-sunken px-3 py-2 font-semibold">
                      <span className="flex-1">{t(text, { count: n })}</span><ChevronRight className="size-5 text-soft" aria-hidden />
                    </Link>
                  );
                })}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
