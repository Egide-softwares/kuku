import { useQuery } from '@powersync/react';
import { CircleCheck, Flag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { insert } from '@/data/actions';
import { useFarm, useWho } from '@/data/farm';
import { useSession } from '@/data/session';
import { useFormat } from '@/lib/format';
import { Badge, Button } from './ui';

/** The reasons the server or the phone flagged a record, from their JSON. */
export function readFlags(json: string | null): string[] {
  try {
    const flags: unknown = JSON.parse(json || '[]');
    return Array.isArray(flags) ? (flags as string[]) : [];
  } catch {
    return [];
  }
}

/** Why a record was flagged, and who checked it. A manager clears a flag in one tap; the record itself stays as it is. */
export function Flags({ id, flags }: { id: string; flags: string | null }) {
  const list = readFlags(flags);
  return list.length ? <Review id={id} flags={list} /> : null;
}

function Review({ id, flags }: { id: string; flags: string[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const who = useWho();
  const { db } = useSession();
  const { data } = useQuery<{ person: string | null; created_at: string }>(
    'SELECT p.full_name AS person, r.created_at FROM record_reviews r LEFT JOIN profiles p ON p.id = r.created_by WHERE r.record_id = ?', [id]);
  const checked = data[0];
  if (checked) {
    return (
      <Badge data-testid="flag-checked" title={flags.map((f) => t(`movement.flags.${f}`)).join(', ')}>
        <CircleCheck aria-hidden />{t('review.checkedBy', { person: checked.person ?? '', date: format.shortDate(checked.created_at.slice(0, 10)) })}
      </Badge>
    );
  }
  return (
    <>
      {flags.map((f) => <Badge key={f} tone="danger"><Flag aria-hidden />{t(`movement.flags.${f}`)}</Badge>)}
      {farm.can('record.correct.any') && (
        <Button variant="outline" size="sm" className="relative z-10 h-8 px-2.5" onClick={async () => {
          await insert(db, 'record_reviews', who, { record_id: id, created_at: new Date().toISOString() });
          toast.success(t('review.done'));
        }}><CircleCheck aria-hidden />{t('review.check')}</Button>
      )}
    </>
  );
}

/** Ids of flagged records that somebody has checked, for counts such as the home screen's. */
export function useChecked() {
  const farm = useFarm();
  const { data } = useQuery<{ record_id: string }>('SELECT record_id FROM record_reviews WHERE farm_id = ?', [farm.id]);
  return new Set(data.map((r) => r.record_id));
}
