import { useQuery, useSyncStream } from '@powersync/react';
import { ChevronDown, History, SearchX } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useFarm } from '@/data/farm';
import { useClosedBatches, useSync } from '@/data/queries';
import { addDays, dayStart, olderMonths } from '@/domain/dates';
import { cn } from '@/lib/utils';
import { Button, Input, Select } from './ui';

// Long lists: a period and a few other filters, kept in the address so that going back shows the same list, and a
// screenful at a time. The page asks the database for one row more than it shows, to know whether there are more.

export type Period = 'all' | 'own' | `${number}`;
export const PAGE = 30;

export interface ListFilter {
  /** Calendar days on the farm, both included. Null is open. */
  from: string | null;
  to: string | null;
  /** The same as moments in UTC: from `since` until just before `until`. */
  since: string | null;
  until: string | null;
  /** How many rows to ask for: one more than are shown. */
  limit: number;
  size: number;
  more: () => void;
  get: (key: string) => string;
  set: (key: string, value: string) => void;
  changed: boolean;
  clear: () => void;
  period: Period;
  periods: readonly Period[];
  wrong: boolean;
}

const isDay = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));

/** `name` keeps two lists on one page apart. The first period is the one a page opens with. */
export function useListFilter(periods: readonly Period[], name = '', page = PAGE): ListFilter {
  const farm = useFarm();
  const [params, setParams] = useSearchParams();
  const at = (key: string) => (name ? `${name}-${key}` : key);
  const get = (key: string) => params.get(at(key)) ?? '';
  const period = periods.find((p) => p === get('period')) ?? periods[0]!;
  const days = Number(period);
  const own = (key: string) => (isDay(get(key)) ? get(key) : null);
  const from = period === 'own' ? own('from') : days ? addDays(farm.today, 1 - days) : null;
  const to = period === 'own' ? own('to') : null;
  // Any other choice starts again at the top.
  const keys = [...params.keys()].filter((k) => (name ? k.startsWith(`${name}-`) : !k.includes('-')) && k !== 'tab' && k !== 'view');
  const choice = keys.map((k) => `${k}=${params.get(k)}`).join('&') + farm.id;
  const [shown, setShown] = useState({ choice, size: page });
  const size = shown.choice === choice ? shown.size : page;
  // From the address itself: two quick choices would otherwise both start from what was last drawn, and one be lost.
  const change = (edit: (p: URLSearchParams) => void) => {
    const now = new URLSearchParams(window.location.search);
    edit(now);
    setParams(now, { replace: true });
  };
  return {
    period, periods, from, to, size, get,
    wrong: !!from && !!to && to < from,
    since: from && dayStart(from, farm.time_zone),
    until: to && dayStart(addDays(to, 1), farm.time_zone),
    limit: size + 1,
    more: () => setShown({ choice, size: size + page }),
    set: (key, value) => change((p) => {
      if (value && !(key === 'period' && value === periods[0])) p.set(at(key), value); else p.delete(at(key));
      if (key === 'period' && value === 'own') {
        p.set(at('from'), from ?? addDays(farm.today, -29));
        p.set(at('to'), farm.today);
      } else if (key === 'period') for (const k of ['from', 'to']) p.delete(at(k));
    }),
    changed: keys.length > 0,
    clear: () => change((p) => keys.forEach((k) => p.delete(k))),
  };
}

/** The period, and next to it whatever else the list can be narrowed by. */
export function ListFilters({ filter, label, children, className }: { filter: ListFilter; label: string; children?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  const farm = useFarm();
  return (
    <div role="group" aria-label={t('filters.of', { list: label })} className={cn('grid grid-cols-2 gap-2 [&>select]:pr-1 [&>select]:pl-2.5 [&>select]:text-ellipsis sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]', className)}>
      <Select aria-label={t('filters.period')} value={filter.period} onChange={(e) => filter.set('period', e.target.value)}>
        {filter.periods.map((p) => <option key={p} value={p}>{p === 'all' || p === 'own' ? t(`filters.${p}`) : t('filters.days', { count: Number(p) })}</option>)}
      </Select>
      {children}
      {filter.period === 'own' && (
        <div className="col-span-full grid gap-2 min-[360px]:grid-cols-2">
          {(['from', 'to'] as const).map((key) => (
            <label key={key} className="grid min-w-0 gap-1 text-sm font-semibold">{t(`filters.${key}`)}
              <Input type="date" className="min-w-0 px-2.5" max={farm.today} aria-invalid={filter.wrong} value={filter[key] ?? ''} onChange={(e) => filter.set(key, e.target.value)} />
            </label>
          ))}
          {filter.wrong && <p role="alert" className="col-span-full text-sm text-danger">{t('filters.wrong')}</p>}
        </div>
      )}
    </div>
  );
}

/** One more thing to narrow a list by. Without a choice it shows everything. */
export function FilterBy({ filter, by, label, all, options }: { filter: ListFilter; by: string; label: string; all: string; options: readonly { value: string; label: string }[] }) {
  const value = options.find((o) => o.value === filter.get(by))?.value ?? '';
  return (
    <Select aria-label={label} value={value} onChange={(e) => filter.set(by, e.target.value)}>
      <option value="">{all}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  );
}

/** Below a list: the button for older records, or why there are none. */
export function ListEnd({ filter, count, none, waiting }: { filter: ListFilter; count: number; /** Shown when the list is empty without any filter. */ none?: ReactNode; waiting?: boolean }) {
  const { t } = useTranslation();
  if (!count) {
    if (waiting) return null;
    if (none && !filter.changed) return none;
    return (
      <div className="grid justify-items-center gap-3 py-6 text-center text-soft">
        <SearchX className="size-7" aria-hidden />
        <p>{filter.changed ? t('filters.none') : filter.period === 'all' ? t('movement.none') : t('filters.nothing', { count: Number(filter.period) })}</p>
        {filter.changed && <Button variant="outline" onClick={filter.clear}>{t('filters.clear')}</Button>}
      </div>
    );
  }
  return count > filter.size ? <MoreButton onClick={filter.more} /> : null;
}

export function MoreButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  const { t } = useTranslation();
  return <Button variant="outline" className="mt-4 w-full" busy={busy} onClick={onClick}><ChevronDown aria-hidden />{t('filters.more')}</Button>;
}

/** How long records fetched on demand stay on the phone after the page that asked for them closes. */
export const ON_DEMAND_TTL = 3 * 24 * 60 * 60;

/**
 * A phone keeps the records of open batches only. When the period goes back to batches that are closed by now,
 * this gets theirs from the server, for as long as the page is open and a few days after. For "All time" it
 * waits until the person asks, as that may be years of records.
 */
export function ClosedRecords({ filter, houseId }: { filter: ListFilter; houseId?: string }) {
  const farm = useFarm();
  // Workers hold two weeks of their own houses, and no more.
  return farm.can('house.all') ? <OnRequest filter={filter}><FetchClosed filter={filter} houseId={houseId} /></OnRequest> : null;
}
function FetchClosed({ filter, houseId }: { filter: ListFilter; houseId?: string }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { connected } = useSync();
  const { data: batches } = useClosedBatches({ houseId, from: filter.from ?? '2000-01-01', to: filter.to ?? farm.today });
  return <div className="mt-3 empty:hidden [&>p+p]:hidden">{batches.map((b) => <Fetch key={b.id} stream="batch_history" parameters={{ batch_id: b.id }} text={t(connected ? 'filters.closedLoading' : 'filters.closedOffline')} />)}</div>;
}
function Fetch({ stream, parameters, text }: { stream: string; parameters: Record<string, string>; text: string }) {
  const status = useSyncStream({ name: stream, parameters, ttl: ON_DEMAND_TTL });
  return status?.subscription.hasSynced ? null : <p role="status" data-testid="closed-records" className="rounded-xl bg-sunken p-3 text-sm">{text}</p>;
}

/**
 * Stock movements and farm care stay on a phone for 30 days. A period that reaches further back gets those
 * months from the server, one month at a time, kept a few days after the page closes.
 */
export function OlderRecords({ filter }: { filter: ListFilter }) {
  const farm = useFarm();
  return farm.can('house.all') ? <OnRequest filter={filter}><FetchMonths filter={filter} /></OnRequest> : null;
}
function FetchMonths({ filter }: { filter: ListFilter }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { connected } = useSync();
  const { data } = useQuery<{ first: string | null }>('SELECT MIN(start_date) AS first FROM batch_placements WHERE farm_id = ?', [farm.id]);
  const first = filter.from ?? data[0]?.first;
  const months = first ? olderMonths(first, filter.to, farm.today, farm.settings.phone_days) : [];
  return <div className="mt-3 empty:hidden [&>p+p]:hidden">{months.map((m) => <Fetch key={m} stream="older_records" parameters={{ month: m }} text={t(connected ? 'filters.olderLoading' : 'filters.olderOffline')} />)}</div>;
}

/** A bounded period fetches at once. "All time" fetches when the person asks. */
function OnRequest({ filter, children }: { filter: ListFilter; children: ReactNode }) {
  const { t } = useTranslation();
  const [asked, setAsked] = useState('');
  const key = `${filter.period}`;
  if (filter.period !== 'all' || asked === key) return children;
  return <Button variant="outline" className="mt-3 w-full" data-testid="older-records" onClick={() => setAsked(key)}><History aria-hidden />{t('filters.getOlder')}</Button>;
}

/** For lists that are on the page anyway and only need to be shown in parts. */
export function useParts<T>(rows: readonly T[], page: number): [shown: T[], more: ReactNode] {
  const [size, setSize] = useState(page);
  return [rows.slice(0, size), rows.length > size && <MoreButton onClick={() => setSize(size + page)} />];
}
