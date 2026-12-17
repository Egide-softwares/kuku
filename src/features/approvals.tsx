import { Check, ListChecks, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { FilterBy, ListEnd, ListFilters, useListFilter } from '@/components/list-filters';
import { Badge, Button, Card, Empty, Page } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { useApprovals, type ApprovalView } from '@/data/queries';
import { useSession } from '@/data/session';
import { readParams, stockChange } from '@/domain/alert-text';
import { errorText, useFormat } from '@/lib/format';

export function Approvals() {
  const { t, i18n } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { client } = useSession();
  const { data: waiting, isLoading } = useApprovals({ pending: true });
  const filter = useListFilter(['all', '30', '90', '365', 'own'], '', 20);
  const status = ['approved', 'rejected'].find((v) => v === filter.get('result'));
  const { data: decided, isLoading: loading } = useApprovals({ ...filter, pending: false, status });
  const [busy, setBusy] = useState('');
  const decide = async (id: string, approve: boolean) => {
    setBusy(id);
    const { error } = await client.rpc('decide_approval', { p_approval: id, p_approve: approve });
    setBusy('');
    if (error) toast.error(errorText(t, error));
    else toast.success(t(`approvals.statuses.${approve ? 'approved' : 'rejected'}`));
  };
  const list = (rows: readonly ApprovalView[]) => (
    <ul className="grid max-w-3xl gap-3">
      {rows.map((a) => (
        <li key={a.id} data-testid="approval">
          <Card className="flex flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1 basis-60">
              {a.action_type === 'stock.adjust'
                ? <p className="text-lg font-bold">{t('approvals.stock', { what: stockChange(t, i18n.language, readParams(a.payload)) })}</p>
                : <Link to={`/batches/${a.target_id}`} className="text-lg font-bold hover:underline">{t('approvals.close', { code: a.batch_code })}</Link>}
              <p>{a.reason}</p>
              <p className="text-sm text-soft">{t('approvals.askedBy', { name: a.person ?? '—' })} · {format.day(a.requested_at!)}</p>
            </div>
            {a.status === 'pending' && farm.can('approval.decide') ? (
              <div className="flex w-full gap-2 sm:w-auto">
                <Button variant="outline" className="flex-1" disabled={!!busy} onClick={() => void decide(a.id, false)}><X aria-hidden />{t('approvals.reject')}</Button>
                <Button className="flex-1" busy={busy === a.id} onClick={() => void decide(a.id, true)}><Check aria-hidden />{t('approvals.approve')}</Button>
              </div>
            ) : (
              <Badge tone={a.status === 'approved' ? 'brand' : a.status === 'pending' ? 'warn' : 'plain'}>
                {a.status === 'pending' ? t('approvals.waitingOwner') : t(`approvals.statuses.${a.status}`)}
              </Badge>
            )}
          </Card>
        </li>
      ))}
    </ul>
  );
  return (
    <Page title={t('approvals.title')}>
      {!isLoading && !waiting.length && <Empty icon={<ListChecks />} title={t('approvals.none')}>{t('approvals.noneText')}</Empty>}
      {waiting.length > 0 && list(waiting)}
      {(decided.length > 0 || filter.changed) && (
        <section className="grid max-w-3xl gap-3">
          <h2 className="text-lg font-bold">{t('approvals.decided')}</h2>
          <ListFilters filter={filter} label={t('approvals.decided')} className="max-w-md">
            <FilterBy filter={filter} by="result" label={t('filters.result')} all={t('filters.results')} options={['approved', 'rejected'].map((v) => ({ value: v, label: t(`approvals.statuses.${v}`) }))} />
          </ListFilters>
          {list(decided.slice(0, filter.size))}
          <ListEnd filter={filter} count={decided.length} waiting={loading} />
        </section>
      )}
    </Page>
  );
}
