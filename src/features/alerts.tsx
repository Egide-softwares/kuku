import { BellRing, Settings } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AlertList } from '@/components/alert-list';
import { Back } from '@/components/back';
import { FilterBy, ListEnd, ListFilters, useListFilter } from '@/components/list-filters';
import { Button, Card, Empty, Input, Page } from '@/components/ui';
import { changeRule, markRead, useAlertRules, useAlerts, useUnread } from '@/data/alerts';
import { useFarm } from '@/data/farm';
import type { AlertRuleRow } from '@/data/schema';
import { useSession } from '@/data/session';
import { cn } from '@/lib/utils';

export function Alerts() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const { data: open, isLoading } = useAlerts({ open: true });
  const unread = useUnread();
  const ids = unread.map((n) => n.id).join(',');
  useEffect(() => {
    if (ids) void markRead(db, ids.split(','));
  }, [db, ids]);
  // Phones keep what is over for 30 days.
  const filter = useListFilter(['30', '7', 'own'], '', 20);
  const metric = RULES.find(([m]) => m === filter.get('kind'))?.[0];
  const { data: earlier, isLoading: waiting } = useAlerts({ ...filter, open: false, metric });
  return (
    <Page title={t('alerts.title')} action={farm.can('alerts.manage') && <Button asChild variant="outline"><Link to="/alerts/settings"><Settings aria-hidden />{t('alerts.settings')}</Link></Button>}>
      <div className="grid max-w-3xl grid-cols-1 gap-5">
        {!isLoading && !open.length && <Empty icon={<BellRing />} title={t('alerts.none')}>{t('alerts.noneText')}</Empty>}
        {open.length > 0 && <Card><h2 className="mb-4 text-lg font-bold">{t('alerts.open')}</h2><AlertList alerts={open} /></Card>}
        {(earlier.length > 0 || filter.changed) && (
          <Card>
            <h2 className="mb-3 text-lg font-bold">{t('alerts.earlier')}</h2>
            <ListFilters filter={filter} label={t('alerts.earlier')} className="mb-4">
              <FilterBy filter={filter} by="kind" label={t('filters.kind')} all={t('filters.kinds')} options={RULES.map(([m]) => ({ value: m, label: t(`alerts.rules.${m}`) }))} />
            </ListFilters>
            <AlertList alerts={earlier.slice(0, filter.size)} />
            <ListEnd filter={filter} count={earlier.length} waiting={waiting} />
          </Card>
        )}
      </div>
    </Page>
  );
}

// Who can be told: a worker only when the alert is about one house or one person, and only the owner decides requests.
const EVERYONE = ['owner', 'manager', 'worker'];
const OFFICE = ['owner', 'manager'];
const RULES: [metric: string, people: string[]][] = [
  ['high_deaths', EVERYONE], ['deaths_doubled', EVERYONE], ['medicine_late', EVERYONE], ['window_closing', EVERYONE], ['vaccination_prep', EVERYONE], ['vaccination_soon', EVERYONE],
  ['record_missing', EVERYONE], ['task_due', ['worker']], ['laying_drop', OFFICE], ['water_drop', EVERYONE], ['low_weight', EVERYONE], ['feed_low', OFFICE], ['feed_change_soon', OFFICE],
  ['medicine_low', OFFICE], ['medicine_expiring', OFFICE], ['withdrawal_ended', OFFICE], ['approval_needed', ['owner']],
  ['sync_refused', OFFICE], ['sync_stuck', OFFICE], ['backup_late', OFFICE], ['weekly_summary', OFFICE],
];

export function AlertSettings() {
  const { t } = useTranslation();
  const { data } = useAlertRules();
  return (
    <Page back={<Back to="/alerts" />} title={t('alerts.settings')} subtitle={<span className="block max-w-2xl">{t('alerts.settingsText')}</span>}>
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {RULES.map(([metric, people]) => {
          const rule = data.find((r) => r.metric === metric);
          return rule && <RuleCard key={rule.id} rule={rule} people={people} />;
        })}
      </div>
    </Page>
  );
}

function RuleCard({ rule, people }: { rule: AlertRuleRow; people: string[] }) {
  const { t } = useTranslation();
  const { db } = useSession();
  const [limit, setLimit] = useState(String(rule.threshold ?? ''));
  const name = t(`alerts.rules.${rule.metric}`);
  const told = JSON.parse(rule.recipients ?? '[]') as string[];
  const tick = 'size-6 shrink-0 accent-(--color-brand)';
  return (
    <Card data-testid="alert-rule" data-metric={rule.metric} className="grid gap-3">
      <label className="flex min-h-11 items-center justify-between gap-3 text-lg font-bold">
        {name}
        <input type="checkbox" className={tick} checked={!!rule.is_on} onChange={(e) => void changeRule(db, rule.id, { is_on: e.target.checked ? 1 : 0 })} />
      </label>
      {!!rule.is_on && (
        <>
          {rule.threshold !== null && (
            <label className="flex items-center justify-between gap-3">
              {t(`alerts.limits.${rule.metric}`)}
              <Input type="number" inputMode="decimal" min={1} max={100} step="any" className="num w-24" value={limit} onChange={(e) => setLimit(e.target.value)}
                onBlur={() => {
                  const n = Number(limit);
                  if (n > 0 && n <= 100) void changeRule(db, rule.id, { threshold: n });
                  else setLimit(String(rule.threshold));
                }} />
            </label>
          )}
          {people.length > 1 && (
            <div role="group" aria-label={`${t('alerts.tell')}: ${name}`} className="flex flex-wrap gap-2">
              {people.map((who) => {
                const on = told.includes(who);
                return (
                  <button key={who} type="button" aria-pressed={on} disabled={on && told.length === 1} title={on && told.length === 1 ? t('alerts.someone') : undefined}
                    onClick={() => void changeRule(db, rule.id, { recipients: JSON.stringify(on ? told.filter((x) => x !== who) : [...told, who]) })}
                    className={cn('h-11 rounded-xl border px-4 font-semibold', on ? 'border-brand bg-brand-tint text-link' : 'bg-card text-soft')}>
                    {t(`alerts.people.${who}`)}
                  </button>
                );
              })}
            </div>
          )}
          {people.includes('manager') && !told.includes('owner') && (
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className={tick} checked={!!rule.escalate} onChange={(e) => void changeRule(db, rule.id, { escalate: e.target.checked ? 1 : 0 })} />
              {t('alerts.escalate')}
            </label>
          )}
        </>
      )}
    </Card>
  );
}
