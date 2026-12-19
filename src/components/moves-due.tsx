import { ArrowRightLeft } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCleaning } from '@/data/care';
import { useFarm } from '@/data/farm';
import { layingOf, type HouseView } from '@/data/queries';
import { mustClean } from '@/domain/cleaning';
import { nextMove, pickHouse } from '@/domain/laying';
import { TransferSheet } from '@/features/batches';
import { Button, Card } from './ui';

/** week: how old the birds are now. */
interface Due { house: HouseView; to: HouseView | undefined; week: number }

/** Birds old enough for their next house, with a free clean house to suggest. */
export function useMovesDue(houses: HouseView[]): Due[] {
  const farm = useFarm();
  const cleaning = useCleaning();
  const free = houses.filter((h) => !h.batch_id && h.status !== 'out_of_use');
  return houses.flatMap((house) => {
    if (!house.batch_id || house.live <= 0) return [];
    const laying = layingOf(house, farm.today);
    const move = nextMove(house.type, laying);
    if (!move) return [];
    const clean = free.filter((h) => !mustClean(cleaning.get(h.id), h.last_batch, house.batch_id!));
    return [{ house, week: laying.ageWeeks, to: pickHouse(move.to, clean, house.live) }];
  });
}

/** One line for each house whose birds should move, with the move filled in. */
export function MovesDue({ houses }: { houses: HouseView[] }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const due = useMovesDue(houses);
  const [open, setOpen] = useState<Due | null>(null);
  if (!farm.can('house.manage') || due.length === 0) return null;
  return (
    <Card data-testid="moves-due">
      <h2 className="mb-2 flex items-center gap-2 text-lg font-bold"><ArrowRightLeft className="size-5 text-soft" aria-hidden />{t('moves.title')}</h2>
      <ul className="divide-y">
        {due.map((d) => (
          <li key={d.house.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{d.house.name}, {d.house.batch_code}</span>
              <span className="block text-sm text-soft">
                {d.to ? t('moves.text', { week: d.week, house: d.to.name, type: t(`houses.types.${d.to.type}`) }) : t('moves.noHouse', { week: d.week })}
              </span>
            </span>
            {d.to && <Button variant="outline" onClick={() => setOpen(d)}>{t('moves.move')}</Button>}
          </li>
        ))}
      </ul>
      {open && <TransferSheet batch={{ id: open.house.batch_id! }} from={open.house.id} to={open.to?.id} all onClose={() => setOpen(null)} />}
    </Card>
  );
}
