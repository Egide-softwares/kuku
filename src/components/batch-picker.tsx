import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { slotOf, useHouses } from '@/data/queries';
import { Segmented } from './ui';

/** A house and the batch being recorded in it. An isolation house with several batches asks which one. */
export function useHouseBatch(houseId: string) {
  const { t } = useTranslation();
  const { data: houses, isLoading } = useHouses();
  const [params, setParams] = useSearchParams();
  const whole = houses.find((h) => h.id === houseId);
  const house = whole && slotOf(whole, params.get('batch'));
  const picker = whole && house && whole.batches.length > 1 && (
    <Segmented label={t('isolation.which')} value={house.batch_id!}
      onChange={(v) => setParams((p) => { p.set('batch', v); return p; }, { replace: true })}
      options={whole.batches.map((b) => ({ value: b.batch_id!, label: `${b.batch_code} (${b.live})` }))} />
  );
  return { house, whole, picker: picker || null, isLoading };
}
