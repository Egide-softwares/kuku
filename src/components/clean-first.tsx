import { SprayCan, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { HouseView } from '@/data/queries';
import { DOWNTIME_DAYS, mustClean, type CleaningState } from '@/domain/cleaning';

/** Under a choice of houses: which ones must be cleaned first, and whether the chosen one had time to rest. */
export function CleanFirst({ houses, chosen, cleaning, batch }: { houses: HouseView[]; chosen?: HouseView; cleaning: Map<string, CleaningState>; batch?: string }) {
  const { t } = useTranslation();
  const waiting = houses.filter((h) => mustClean(cleaning.get(h.id), h.last_batch, batch));
  const rest = chosen && chosen.last_batch !== batch ? cleaning.get(chosen.id) : undefined;
  return (
    <>
      {waiting.length > 0 && (
        <div data-testid="clean-first" className="grid gap-2 rounded-xl bg-warn-tint p-3 text-sm text-warn">
          <p className="font-semibold">{t('care.cleaning.must', { houses: waiting.map((h) => h.name).join(', ') })}</p>
          <p>{t('care.cleaning.mustText')}</p>
          <Link to={`/care?house=${waiting[0]!.id}`} className="inline-flex min-h-11 items-center gap-2 font-semibold underline"><SprayCan className="size-4" aria-hidden />{t('care.cleaning.clean')}: {waiting[0]!.name}</Link>
        </div>
      )}
      {rest?.complete && rest.daysEmpty < DOWNTIME_DAYS && (
        <p data-testid="short-rest" className="flex gap-2 rounded-xl bg-warn-tint p-3 text-sm font-medium text-warn"><TriangleAlert className="size-4 shrink-0" aria-hidden />{t('care.cleaning.short', { house: chosen!.name, count: rest.daysEmpty })}</p>
      )}
    </>
  );
}
