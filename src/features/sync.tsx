import { usePowerSync } from '@powersync/react';
import { CircleCheck, CloudOff, CloudUpload, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge, Button, Card, Field, Input, Page, Sheet } from '@/components/ui';
import { UpkeepCards } from '@/components/upkeep';
import { dismissLocalRejection, resolveRejection } from '@/data/actions';
import { useFarm } from '@/data/farm';
import { useHouses, useSync } from '@/data/queries';
import { useSession } from '@/data/session';
import { errorText, useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

const LOOK = {
  ok: { icon: CircleCheck, className: 'bg-brand-tint text-brand' },
  waiting: { icon: CloudUpload, className: 'bg-warn-tint text-warn' },
  offline: { icon: CloudOff, className: 'bg-sunken text-ink' },
  attention: { icon: TriangleAlert, className: 'bg-danger-tint text-danger' },
};
const TABLES = ['houses', 'batches', 'batch_placements', 'bird_movements', 'daily_checks', 'egg_collections', 'egg_movements', 'feed_movements', 'cleaning_records', 'manure_records', 'litter_records', 'visitors', 'alerts', 'notifications', 'tasks', 'attachments', 'house_assignments', 'farm_members', 'approvals', 'sync_rejections'];

export function SyncPage({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { db } = useSession();
  const sync = useSync();
  const { data: houses } = useHouses();
  const [resolving, setResolving] = useState<string | null>(null);
  const [what, setWhat] = useState('');
  const { icon: Icon, className } = LOOK[sync.state];
  const who = { farmId: farm.id, userId: farm.userId, today: farm.today };

  function describe(table: string | null, payload: string | null) {
    const p = JSON.parse(payload || '{}') as Record<string, string | number>;
    if (table === 'bird_movements') return `${t(`record.${p.type}`)} ${p.quantity} · ${houses.find((h) => h.id === p.house_id)?.name ?? ''}`;
    if (table === 'egg_collections') return `${t('eggs.good')} ${p.good}, ${t('eggs.broken')} ${p.broken}, ${t('eggs.dirty')} ${p.dirty} · ${houses.find((h) => h.id === p.house_id)?.name ?? ''}`;
    if (table === 'feed_movements') return `${t(`feed.moves.${p.type}`)} ${p.kg} kg`;
    if (table === 'egg_movements') return `${t(`eggs.moves.${p.type}`)} ${p.quantity}`;
    if (table === 'daily_checks') {
      const amounts = [p.feed_kg && `${p.feed_kg} kg`, p.water_l && `${p.water_l} L`, p.temp_c && `${p.temp_c} °C`].filter(Boolean).join(', ');
      return [t('daily.title'), houses.find((h) => h.id === p.house_id)?.name, amounts].filter(Boolean).join(' · ');
    }
    const care: Record<string, string> = { cleaning_records: 'cleaning', manure_records: 'manure', litter_records: 'litter', visitors: 'visitors' };
    if (care[table ?? '']) return [t(`care.tabs.${care[table!]}`), p.name, p.quantity && `${p.quantity} ${t(`care.manure.units.${p.unit}`)}`, houses.find((h) => h.id === p.house_id)?.name].filter(Boolean).join(' · ');
    const known: Record<string, string> = { houses: 'nav.houses', batches: 'nav.batches', batch_placements: 'batches.place', house_assignments: 'people.assign', tasks: 'tasks.one', attachments: 'recording.photo' };
    return [t(known[table ?? ''] ?? 'nav.record'), p.name ?? p.code ?? p.title].filter(Boolean).join(' · ');
  }

  return (
    <Page title={t('sync.title')}>
      <div className="grid max-w-3xl gap-5">
        <section className={cn('flex gap-4 rounded-3xl p-5 sm:p-6', className)}>
          <Icon className="size-10 shrink-0" aria-hidden />
          <div>
            <h2 className="text-xl font-bold">
              {sync.expired ? t('sync.expired') : sync.state === 'waiting' ? t('sync.waiting', { count: sync.waiting }) : t(`sync.${sync.state}`)}
            </h2>
            <p>{t(sync.expired ? 'sync.expiredText' : `sync.${sync.state}Text`)}</p>
            <p className="num mt-2 text-sm">
              {t('sync.last')}: {sync.lastSyncedAt ? `${format.day(sync.lastSyncedAt)}, ${format.time(sync.lastSyncedAt)}` : t('sync.never')}
            </p>
            {sync.photos > 0 && <p className="mt-1 text-sm">{t('sync.photos', { count: sync.photos })}</p>}
            {sync.state === 'attention' && sync.waiting > 0 && <p className="mt-1 text-sm">{t('sync.waiting', { count: sync.waiting })}</p>}
            {sync.expired && <Button className="mt-3" onClick={onSignIn}>{t('sync.signIn')}</Button>}
          </div>
        </section>

        {sync.rejected.length > 0 && (
          <Card>
            <h2 className="text-lg font-bold">{t('sync.rejected')}</h2>
            <p className="mb-3 text-soft">{t('sync.rejectedText')}</p>
            <ul className="divide-y">
              {sync.rejected.map((r) => (
                <li key={r.id} data-testid="rejection" className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">{describe(r.table_name, r.payload)}{!!r.only_here && <Badge tone="warn">{t('sync.onlyHere')}</Badge>}</p>
                    <p className="text-sm text-danger">{errorText(t, { message: r.error ?? '' })}</p>
                    <p className="text-sm text-soft">
                      {r.person && `${t('sync.from', { name: r.person })} · `}{format.day(r.rejected_at!)}, {format.time(r.rejected_at!)}
                    </p>
                  </div>
                  {farm.can('record.correct.any') || r.only_here
                    ? <Button variant="outline" onClick={() => { setResolving(r.id); setWhat(''); }}>{t('sync.resolve')}</Button>
                    : <p className="text-sm text-soft">{t('sync.forManager')}</p>}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {farm.can('house.manage') && sync.connected && <UpkeepCards />}
        {import.meta.env.VITE_DEBUG_TOOLS === 'true' && <LocalRows />}
      </div>
      {resolving && (
        <Sheet open onOpenChange={() => setResolving(null)} title={t('sync.resolve')}>
          <form className="grid gap-4" onSubmit={async (e) => {
            e.preventDefault();
            const item = sync.rejected.find((r) => r.id === resolving);
            if (item?.only_here) await dismissLocalRejection(db, resolving);
            else await resolveRejection(db, who, resolving, what.trim());
            setResolving(null);
            toast.success(t('common.saved'));
          }}>
            <Field label={t('sync.resolveWhat')}>{(p) => <Input {...p} required pattern=".*\S.*" value={what} onChange={(e) => setWhat(e.target.value)} />}</Field>
            <Button type="submit" size="lg">{t('sync.resolve')}</Button>
          </form>
        </Sheet>
      )}
    </Page>
  );
}

/** For testing which rows reach which device. Left out of live builds by VITE_DEBUG_TOOLS. */
function LocalRows() {
  const { t } = useTranslation();
  const db = usePowerSync();
  const [rows, setRows] = useState<[string, number][]>();
  return (
    <Card>
      <h2 className="text-lg font-bold">{t('sync.debug')}</h2>
      <p className="mb-3 text-soft">{t('sync.debugText')}</p>
      {rows ? (
        <dl className="num grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 font-mono text-sm">
          {rows.map(([table, n]) => <div key={table} className="contents"><dt>{table}</dt><dd>{n}</dd></div>)}
        </dl>
      ) : (
        <Button variant="outline" onClick={async () => {
          const found: [string, number][] = [];
          for (const table of TABLES) found.push([table, (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)).n]);
          setRows(found);
        }}>{t('common.seeAll')}</Button>
      )}
    </Card>
  );
}
