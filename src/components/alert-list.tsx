import { ArrowUpRight, BellRing, Check, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { takeOn, type AlertItem } from '@/data/alerts';
import { useFarm, type Permission } from '@/data/farm';
import { useSession } from '@/data/session';
import { alertText } from '@/domain/alert-text';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge, Button } from './ui';

export const URGENT = new Set(['high_deaths', 'deaths_doubled', 'medicine_late']);

/** Where the thing can be dealt with. */
function target(a: AlertItem, can: (p: Permission) => boolean): [key: string, to: string] | null {
  switch (a.metric) {
    case 'approval_needed': return can('approval.decide') ? ['approvals', '/approvals'] : null;
    case 'vaccination_soon': case 'vaccination_prep': case 'window_closing': case 'medicine_late': case 'task_due': return ['tasks', '/'];
    case 'record_missing': return can('record.enter') && a.house_id ? ['record', `/record/${a.house_id}/day`] : null;
    case 'sync_refused': case 'sync_stuck': case 'backup_late': return can('house.manage') ? ['sync', '/sync'] : null;
    case 'feed_low': return ['feed', '/feed'];
    case 'weekly_summary': return can('reports.view') ? ['reports', '/reports'] : null;
    case 'medicine_low': case 'medicine_expiring': return ['health', '/health?tab=medicines'];
    default: return a.batch_id ? ['batch', `/batches/${a.batch_id}`] : null;
  }
}

export function AlertList({ alerts }: { alerts: AlertItem[] }) {
  const { t, i18n } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { db } = useSession();
  return (
    <ul className="divide-y">
      {alerts.map((a) => {
        const { title, text, advice } = alertText(t, i18n.language, a.metric, a.params);
        const go = a.open ? target(a, farm.can) : null;
        const urgent = URGENT.has(a.metric);
        return (
          <li key={a.id} data-testid="alert" data-metric={a.metric} className="flex gap-3 py-4 first:pt-0 last:pb-0">
            <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', !a.open ? 'bg-sunken text-soft' : urgent ? 'bg-danger-tint text-danger' : 'bg-warn-tint text-warn')}>
              {!a.open ? <Check className="size-5" aria-hidden /> : urgent ? <TriangleAlert className="size-5" aria-hidden /> : <BellRing className="size-5" aria-hidden />}
            </span>
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-bold">
                {title}
                {a.escalated_at && <Badge tone="danger"><ArrowUpRight aria-hidden />{t('alerts.toOwner')}</Badge>}
              </p>
              <p className="break-words">{text}</p>
              {a.open && advice && <p className="text-sm"><span className="font-semibold">{t('alerts.what')}:</span> {advice}</p>}
              <p className="text-sm text-soft">
                {format.day(a.raised_at)}, <span className="num">{format.time(a.raised_at)}</span>
                {!a.open && ` · ${a.acted_at ? t('alerts.taken', { name: a.acted_name ?? '—' }) : t('alerts.over')}`}
              </p>
              {a.open && (go || farm.can('house.manage')) && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {go && <Button asChild variant="outline"><Link to={go[1]}>{t(`alerts.go.${go[0]}`)}</Link></Button>}
                  {farm.can('house.manage') && a.metric !== 'approval_needed' && (
                    <Button variant="ghost" className="px-3" onClick={async () => { await takeOn(db, a.id, farm.userId); toast.success(t('common.saved')); }}><Check aria-hidden />{t('alerts.act')}</Button>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
