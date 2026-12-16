import { ArrowRightLeft, CirclePlus, CloudUpload, Flag, LogOut, Pencil, Scale, Scissors, Skull, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { correctMovement } from '@/data/actions';
import { useFarm } from '@/data/farm';
import type { MovementView } from '@/data/queries';
import { useSession } from '@/data/session';
import { farmDate } from '@/domain/dates';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge, Button, Field, Input, Sheet } from './ui';

const ICONS: Record<string, LucideIcon> = {
  placed: CirclePlus, transfer: ArrowRightLeft, died: Skull, culled: Scissors, removed: LogOut, adjusted_up: Scale, adjusted_down: Scale,
};

function readFlags(json: string | null): string[] {
  try {
    const flags: unknown = JSON.parse(json || '[]');
    return Array.isArray(flags) ? (flags as string[]) : [];
  } catch {
    return [];
  }
}

export function MovementList({ movements, showHouse = true }: { movements: MovementView[]; showHouse?: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const [editing, setEditing] = useState<MovementView | null>(null);
  if (!movements.length) return <p className="py-6 text-center text-soft">{t('movement.none')}</p>;

  const canCorrect = (m: MovementView) => {
    if (m.is_corrected) return false;
    const ownType = m.type === 'died' || m.type === 'culled';
    if (farm.can('record.correct.any')) return true;
    return (
      ownType && farm.can('record.correct.own_same_day') && m.created_by === farm.userId &&
      farmDate(m.event_at!, farm.time_zone) === farm.today
    );
  };

  return (
    <>
      <ul className="divide-y">
        {movements.map((m) => {
          const Icon = ICONS[m.type ?? ''] ?? Scale;
          const incoming = m.type === 'placed' || m.type === 'adjusted_up';
          return (
            <li key={m.id} data-testid="movement" className={cn('flex gap-3 py-3 first:pt-0 last:pb-0', !!m.is_corrected && 'opacity-60')}>
              <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', incoming ? 'bg-brand-tint text-brand' : 'bg-sunken text-soft')}>
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                  <span className={cn(!!m.is_corrected && 'line-through')}>
                    {t(`record.${m.type}`)} <span className="num">{format.number(m.quantity ?? 0)}</span>
                  </span>
                  {!!m.is_corrected && <Badge>{t('movement.corrected')}</Badge>}
                  {m.corrects_id && <Badge>{t('movement.correction')}</Badge>}
                  {!m.received_at && <Badge tone="warn"><CloudUpload aria-hidden />{t('movement.waiting')}</Badge>}
                  {readFlags(m.review_flags).map((f) => (
                    <Badge key={f} tone="danger"><Flag aria-hidden />{t(`movement.flags.${f}`)}</Badge>
                  ))}
                </p>
                <p className="text-sm text-soft">
                  {[
                    showHouse && m.house,
                    m.to_house && t('movement.toHouse', { house: m.to_house }),
                    m.cause && t([`record.causes.${m.cause}`, `record.destinations.${m.cause}`], { defaultValue: m.cause }),
                    m.reason,
                    m.correction_reason,
                  ].filter(Boolean).join(' · ')}
                </p>
                <p className="text-sm text-soft">
                  {format.day(m.recorded_at!)}, <span className="num">{format.time(m.recorded_at!)}</span>
                  {m.person && ` · ${m.person}`}
                </p>
              </div>
              {canCorrect(m) && (
                <Button variant="ghost" size="icon" className="text-soft" aria-label={t('movement.correct')} onClick={() => setEditing(m)}>
                  <Pencil />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {editing && <CorrectSheet key={editing.id} movement={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CorrectSheet({ movement, onClose }: { movement: MovementView; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const [quantity, setQuantity] = useState(String(movement.quantity ?? 0));
  const [why, setWhy] = useState('');
  const valid = /^\d{1,6}$/.test(quantity) && Number(quantity) !== movement.quantity && why.trim().length > 0;
  return (
    <Sheet open onOpenChange={onClose} title={t('movement.correct')} description={t('movement.correctText')}>
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          await correctMovement(db, { farmId: farm.id, userId: farm.userId, today: farm.today }, movement, {
            quantity: Number(quantity), why: why.trim(),
          });
          toast.success(t('common.saved'));
          onClose();
        }}
      >
        <Field label={t('movement.right')}>
          {(p) => <Input {...p} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))} />}
        </Field>
        <Field label={t('movement.why')}>{(p) => <Input {...p} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
