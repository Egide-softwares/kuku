import { CloudUpload, Flag, Pencil, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { readFlags } from './movement-list';
import { When } from './when';
import { toNumber } from './recording';
import { Badge, Button, Field, Input, Sheet } from './ui';

/** One line of a history: what happened, when, by whom, and whether it was corrected, flagged or still waits to sync. */
export function RecordRow({ row, icon: Icon, incoming, title, detail, at, day, onEdit, testId }: {
  row: { approval_status?: string | null; is_corrected: number; corrects_id: string | null; received_at: string | null; recorded_at: string | null; review_flags: string | null; person: string | null };
  icon: LucideIcon;
  incoming: boolean;
  title: ReactNode;
  detail: (string | number | false | null | undefined)[];
  /** When it happened. Only `day` when no time is known. Without either, it is when it was written down. */
  at?: string | null;
  day?: string | null;
  onEdit?: () => void;
  testId: string;
}) {
  const { t } = useTranslation();
  return (
    <li data-testid={testId} className={cn('flex gap-3 py-3 first:pt-0 last:pb-0', (!!row.is_corrected || row.approval_status === 'rejected') && 'opacity-60')}>
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', incoming ? 'bg-brand-tint text-brand' : 'bg-sunken text-soft')}><Icon className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
          <span className={cn((!!row.is_corrected || row.approval_status === 'rejected') && 'line-through')}>{title}</span>
          {!!row.is_corrected && <Badge>{t('movement.corrected')}</Badge>}
          {row.corrects_id && <Badge>{t('movement.correction')}</Badge>}
          {row.approval_status && row.approval_status !== 'none' && <Badge tone={row.approval_status === 'pending' ? 'warn' : row.approval_status === 'approved' ? 'brand' : 'danger'}>{t(`stock.statuses.${row.approval_status}`)}</Badge>}
          {!row.received_at && <Badge tone="warn"><CloudUpload aria-hidden />{t('movement.waiting')}</Badge>}
          {readFlags(row.review_flags).map((f) => <Badge key={f} tone="danger"><Flag aria-hidden />{t(`movement.flags.${f}`)}</Badge>)}
        </p>
        <p className="text-sm break-words text-soft">{detail.filter(Boolean).join(' · ')}</p>
        <p className="text-sm text-soft"><When day={day} at={at} recordedAt={row.recorded_at!} />{row.person && ` · ${row.person}`}</p>
      </div>
      {onEdit && <Button variant="ghost" size="icon" className="text-soft" aria-label={t('movement.correct')} onClick={onEdit}><Pencil /></Button>}
    </li>
  );
}

/** Corrects counts. With decimals it takes measured amounts. The record itself stays, this adds a new version. */
export function CorrectSheet({ fields, description, decimals, onSave, onClose }: {
  fields: { key: string; label: string; value: number }[];
  onSave: (values: Record<string, number>, why: string) => Promise<unknown>;
  onClose: () => void;
  description?: string;
  decimals?: boolean;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.key, String(f.value)])));
  const [why, setWhy] = useState('');
  const read = (key: string) => (decimals ? toNumber(values[key]!) : values[key] === '' ? undefined : Number(values[key]));
  const changed = fields.some((f) => read(f.key) !== f.value);
  const valid = changed && fields.every((f) => (read(f.key) ?? -1) >= 0) && why.trim().length > 0;
  return (
    <Sheet open onOpenChange={onClose} title={t('movement.correct')} description={description ?? t('movement.correctText')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await onSave(Object.fromEntries(fields.map((f) => [f.key, read(f.key)!])), why.trim());
        toast.success(t('common.saved'));
        onClose();
      }}>
        <div className={cn('grid gap-3', fields.length === 2 && 'grid-cols-2', fields.length > 2 && 'grid-cols-3')}>
          {fields.map((f) => (
            <Field key={f.key} label={f.label}>
              {(p) => <Input {...p} inputMode={decimals ? 'decimal' : 'numeric'} maxLength={8} className="num" value={values[f.key]} onChange={(e) => setValues((all) => ({ ...all, [f.key]: decimals ? e.target.value : e.target.value.replace(/\D/g, '') }))} />}
            </Field>
          ))}
        </div>
        <Field label={t('movement.why')}>{(p) => <Input {...p} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
