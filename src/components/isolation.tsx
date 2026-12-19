import { useQuery } from '@powersync/react';
import { ShieldPlus, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useFarm } from '@/data/farm';
import type { HouseView } from '@/data/queries';
import { TransferSheet } from '@/features/batches';
import { useFormat } from '@/lib/format';
import { Button, Card } from './ui';

type Move = { batch: string; from: string; to?: string; all?: boolean };

/** Where the birds of each batch in an isolation house came from: the house they go back to. */
function useOrigins(houseId: string) {
  const { data } = useQuery<{ batch_id: string; house_id: string }>(
    `SELECT batch_id, house_id FROM bird_movements m
     WHERE m.to_house_id = ? AND m.type = 'transfer' AND m.quantity > 0
       AND NOT EXISTS (SELECT 1 FROM bird_movements c WHERE c.corrects_id = m.id)
     ORDER BY m.event_at`, [houseId]);
  return new Map(data.map((m) => [m.batch_id, m.house_id]));
}

/** In an isolation house: the birds of each batch, and the way back to their own house. */
export function IsolationCard({ house, houses }: { house: HouseView; houses: HouseView[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const origins = useOrigins(house.id);
  const [move, setMove] = useState<Move | null>(null);
  if (house.type !== 'isolation' || house.batches.length === 0) return null;
  return (
    <Card data-testid="isolation">
      <h2 className="mb-1 text-lg font-bold">{t('isolation.here')}</h2>
      <p className="mb-3 text-sm text-soft">{t('isolation.hereText')}</p>
      <ul className="divide-y">
        {house.batches.map((b) => {
          const home = houses.find((h) => h.id === origins.get(b.batch_id!));
          // Back home, unless another batch moved in meanwhile.
          const free = home && (!home.batch_id || home.batches.some((x) => x.batch_id === b.batch_id) || home.type === 'isolation');
          return (
            <li key={b.batch_id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0" data-testid="isolated">
              <span className="min-w-0 flex-1">
                <Link to={`/batches/${b.batch_id}`} className="block font-semibold text-link">{b.batch_code}</Link>
                <span className="block text-sm text-soft">
                  {t('isolation.birds', { count: b.live, birds: format.number(b.live) })}{home && ` · ${t('isolation.from', { house: home.name })}`}
                </span>
              </span>
              {farm.can('house.manage') && b.live > 0 && (
                <Button variant="outline" onClick={() => setMove({ batch: b.batch_id!, from: house.id, to: free ? home.id : undefined, all: true })}>
                  <Undo2 aria-hidden />{free ? t('isolation.back', { house: home.name }) : t('isolation.out')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {move && <TransferSheet batch={{ id: move.batch }} from={move.from} to={move.to} all={move.all} onClose={() => setMove(null)} />}
    </Card>
  );
}

/** In any other house: sick birds go to the isolation house, whichever batches are there already. */
export function IsolateButton({ house, houses }: { house: HouseView; houses: HouseView[] }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const [open, setOpen] = useState(false);
  const isolation = houses.find((h) => h.type === 'isolation' && h.status !== 'out_of_use' && h.id !== house.id);
  if (!isolation || !house.batch_id || house.type === 'isolation' || !farm.can('house.manage')) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><ShieldPlus aria-hidden />{t('isolation.send')}</Button>
      {open && <TransferSheet batch={{ id: house.batch_id }} from={house.id} to={isolation.id} onClose={() => setOpen(false)} />}
    </>
  );
}
