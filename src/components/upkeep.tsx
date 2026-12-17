import { Bug, DatabaseBackup, Smartphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParts } from '@/components/list-filters';
import { Badge, Card } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { useOnline } from '@/data/reports';
import { useSession } from '@/data/session';
import { useFormat } from '@/lib/format';

interface Upkeep {
  phones: { id: string; person: string; label: string | null; version: string | null; seen_at: string; waiting: number; waiting_since: string | null }[];
  errors: { message: string; last_at: string; times: number; people: number; version: string | null }[];
  backup: { last_ok: string | null; last_error: string | null };
}

/** For managers: whether every phone gets its records through, and whether the backups run. */
export function UpkeepCards() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { client } = useSession();
  const { data } = useOnline<Upkeep>(`${farm.id}:upkeep`, () => client.rpc('farm_upkeep', { p_farm: farm.id }));
  const [phones, more] = useParts(data?.phones ?? [], 10);
  if (!data) return null;
  const when = (at: string) => `${format.day(at)}, ${format.time(at)}`;
  return (
    <>
      <Card data-testid="phones">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Smartphone className="size-5 text-brand" aria-hidden />{t('upkeep.phones')}</h2>
        <p className="mb-2 text-soft">{t('upkeep.phonesText')}</p>
        {!data.phones.length && <p>{t('upkeep.noPhones')}</p>}
        <ul className="divide-y">
          {phones.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 last:pb-0">
              <div className="min-w-0"><p className="font-semibold">{p.person}</p><p className="text-sm text-soft">{p.label}</p></div>
              <div className="text-right">
                {p.waiting > 0 && <Badge tone="warn">{t('sync.waiting', { count: p.waiting })}</Badge>}
                <p className="num text-sm text-soft">{t('upkeep.seen', { when: when(p.seen_at) })}</p>
              </div>
            </li>
          ))}
        </ul>
        {more}
      </Card>
      <Card data-testid="backup">
        <h2 className="flex items-center gap-2 text-lg font-bold"><DatabaseBackup className="size-5 text-brand" aria-hidden />{t('upkeep.backup')}</h2>
        <p>{data.backup.last_ok ? t('upkeep.lastBackup', { when: when(data.backup.last_ok) }) : t('upkeep.noBackup')}</p>
        {data.backup.last_error && <p className="mt-1 font-medium text-danger">{t('upkeep.backupFailed')}</p>}
      </Card>
      {data.errors.length > 0 && (
        <Card data-testid="app-errors">
          <h2 className="flex items-center gap-2 text-lg font-bold"><Bug className="size-5 text-danger" aria-hidden />{t('upkeep.errors')}</h2>
          <p className="mb-2 text-soft">{t('upkeep.errorsText')}</p>
          <ul className="divide-y">
            {data.errors.map((e) => (
              <li key={e.message} className="py-2.5 last:pb-0">
                <p className="font-mono text-sm break-words">{e.message}</p>
                <p className="num text-sm text-soft">{[when(e.last_at), t('upkeep.times', { count: e.times }), e.version].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
