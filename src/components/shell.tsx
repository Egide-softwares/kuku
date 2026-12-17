import { useQuery } from '@powersync/react';
import { Bell, CalendarCheck, ChartColumn, ChevronsUpDown, CircleCheck, ClipboardPen, CloudOff, CloudUpload, Egg, HeartPulse, House, LayoutGrid, Layers, ListChecks, Settings, SprayCan, TriangleAlert, Users, Wheat, type LucideIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useMatch, useNavigate, Link, NavLink, Outlet } from 'react-router';
import { useUnread } from '@/data/alerts';
import { useFarm } from '@/data/farm';
import { useSync, type SyncState } from '@/data/queries';
import { cn } from '@/lib/utils';

const SYNC_ICON: Record<SyncState, LucideIcon> = { ok: CircleCheck, waiting: CloudUpload, offline: CloudOff, attention: TriangleAlert };

export function SyncPill({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { state, waiting } = useSync();
  const Icon = SYNC_ICON[state];
  return (
    <Link
      to="/sync"
      data-testid="sync-status"
      data-state={state}
      className={cn(
        'inline-flex min-h-11 items-center gap-2 shrink-0 rounded-full px-3.5 text-sm font-semibold transition max-md:whitespace-nowrap hover:brightness-110',
        state === 'attention' ? 'bg-danger-tint text-danger' : state === 'ok' ? 'bg-veil text-shell-ink' : 'bg-yolk text-yolk-ink',
        className,
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span role="status">{state === 'waiting' ? t('sync.waiting', { count: waiting }) : t(`sync.${state}`)}</span>
    </Link>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5 font-display text-xl font-bold', className)}>
      <img src="/icon.svg" alt="" className="size-9 rounded-xl ring-1 ring-white/40" />
      Kuku
    </span>
  );
}

export function Shell() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { data } = useQuery<{ n: number }>(`SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending' AND farm_id = ?`, [farm.id]);
  const pending = farm.can('approval.decide') ? (data[0]?.n ?? 0) : 0;
  const unread = useUnread().length;
  const navigate = useNavigate();
  // A push message was tapped while the app was open.
  useEffect(() => {
    const open = (e: MessageEvent<{ open?: string }>) => {
      const url = e.data?.open && new URL(e.data.open);
      if (url) void navigate(url.pathname + url.search);
    };
    navigator.serviceWorker?.addEventListener('message', open);
    return () => navigator.serviceWorker?.removeEventListener('message', open);
  }, [navigate]);
  // ... or this is the page it opened. It names its farm.
  const { search, pathname } = useLocation();
  const { choose, all } = farm;
  useEffect(() => {
    const from = new URLSearchParams(search).get('farm');
    if (!from) return;
    if (all.some((f) => f.id === from)) choose(from);
    void navigate(pathname, { replace: true });
  }, [search, pathname, choose, all, navigate]);
  const items = [
    { to: '/', icon: LayoutGrid, label: t('nav.home'), show: true },
    { to: '/houses', icon: House, label: t('nav.houses'), show: true },
    { to: '/record', icon: ClipboardPen, label: t('nav.record'), show: farm.can('record.enter'), main: true },
    { to: '/eggs', icon: Egg, label: t('nav.eggs'), show: true },
    { to: '/batches', icon: Layers, label: t('nav.batches'), show: true, wide: true },
    { to: '/feed', icon: Wheat, label: t('nav.feed'), show: farm.can('house.all'), wide: true },
    { to: '/health', icon: HeartPulse, label: t('nav.health'), show: farm.can('house.all'), wide: true },
    { to: '/care', icon: SprayCan, label: t('nav.care'), show: true, wide: true },
    { to: '/plans', icon: CalendarCheck, label: t('nav.plans'), show: farm.can('house.all'), wide: true },
    { to: '/reports', icon: ChartColumn, label: t('nav.reports'), show: farm.can('reports.view'), wide: true },
    { to: '/alerts', icon: Bell, label: t('nav.alerts'), show: true, wide: true, count: unread },
    { to: '/people', icon: Users, label: t('nav.people'), show: farm.can('house.manage'), wide: true },
    { to: '/approvals', icon: ListChecks, label: t('nav.approvals'), show: farm.can('batch.close.request'), wide: true, count: pending },
    { to: '/settings', icon: Settings, label: t('nav.settings'), show: true },
  ].filter((i) => i.show);
  // While entering a number the keypad and Save button need the whole phone screen.
  const entering = useMatch('/record/:houseId/*') !== null;

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[5.5rem_1fr] lg:grid-cols-[16rem_1fr]">
      {/* Tablets and desktops: side menu */}
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 bg-shell p-3 text-shell-ink md:flex lg:p-5">
        <Link to="/" className="mx-auto mt-2 lg:mx-0" aria-label={t('nav.home')}>
          <Logo className="max-lg:text-[length:0] max-lg:gap-0" />
        </Link>
        <nav aria-label={t('nav.main')} className="-mx-1 grid min-h-0 grid-cols-1 content-start gap-1 overflow-y-auto px-1 [scrollbar-width:none]">
          {items.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              end={i.to === '/'}
              className="relative flex min-h-12 items-center gap-3 rounded-xl px-3 font-semibold text-shell-soft transition hover:bg-veil hover:text-shell-ink aria-[current=page]:bg-here aria-[current=page]:text-here-ink max-lg:flex-col max-lg:justify-center max-lg:gap-1 max-lg:px-0.5 max-lg:py-2 max-lg:text-center max-lg:text-[.7rem] max-lg:leading-tight"
            >
              <i.icon className="size-5 shrink-0" aria-hidden />
              {i.label}
              {!!i.count && <Count n={i.count} className="max-lg:absolute max-lg:top-1 max-lg:right-2 lg:ml-auto" />}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto grid gap-3">
          <SyncPill className="max-lg:flex-col max-lg:rounded-xl max-lg:px-1 max-lg:py-2 max-lg:text-center max-lg:text-[.7rem] max-lg:leading-tight" />
          <Link to="/farms" aria-label={`${t('farms.title')}: ${farm.name}`} className="hidden items-center gap-2 rounded-xl px-2 py-1.5 transition hover:bg-veil lg:flex">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{farm.name}</span>
              <span className="block text-sm text-shell-soft">{t(`roles.${farm.role_code}`)}</span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-shell-soft" aria-hidden />
          </Link>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col">
        {/* Phones: slim top bar and bottom menu */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-shell px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2 text-shell-ink md:hidden">
          <Link to="/" className="flex min-w-0 items-center gap-2.5">
            <img src="/icon.svg" alt="" className="size-8 rounded-lg ring-1 ring-white/40" />
            <span className="truncate font-display font-bold">{farm.name}</span>
          </Link>
          <span className="flex shrink-0 items-center gap-1.5">
            <Link to="/alerts" data-testid="bell" aria-label={unread ? `${t('nav.alerts')}: ${unread}` : t('nav.alerts')} className="relative grid size-11 place-items-center rounded-full bg-veil">
              <Bell className="size-5" aria-hidden />
              {unread > 0 && <Count n={unread} className="absolute -top-0.5 -right-0.5" />}
            </Link>
            <SyncPill />
          </span>
        </header>
        {import.meta.env.VITE_APP_STAGE === 'test' && <p className="bg-yolk px-4 py-1 text-center text-sm font-semibold text-yolk-ink">{t('app.test')}</p>}
        <main className={cn('flex-1 md:pb-10', !entering && 'pb-28')}>
          {/* A new page for each farm, so that nothing typed for one ends up in another. */}
          <Outlet key={farm.id} />
        </main>
        <nav
          aria-label={t('nav.main')}
          className={cn('fixed inset-x-0 bottom-0 z-30 flex border-t bg-card/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden', entering && 'hidden')}
        >
          {items.filter((i) => !i.wide).map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              end={i.to === '/'}
              className="group flex min-h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-soft aria-[current=page]:text-link"
            >
              <span
                className={cn(
                  'relative grid h-8 w-14 place-items-center rounded-full transition group-aria-[current=page]:bg-brand-tint',
                  i.main && '-mt-5 size-14 bg-yolk text-yolk-ink shadow-lg ring-4 ring-bg group-aria-[current=page]:bg-yolk',
                )}
              >
                <i.icon className={i.main ? 'size-7' : 'size-5'} aria-hidden />
              </span>
              {i.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}

export const Count = ({ n, className }: { n: number; className?: string }) => (
  <span className={cn('num grid h-5 min-w-5 place-items-center rounded-full bg-yolk px-1.5 text-xs font-bold text-yolk-ink', className)}>{n}</span>
);
