import { CloudOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSync } from '@/data/queries';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Stock on a phone is the server's last count plus what was recorded here since. Offline, that count may be
 * old, so the page says when it was made. Back online the count comes again at once and the note goes away.
 */
export function StockAsOf({ className }: { className?: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { connected, lastSyncedAt } = useSync();
  if (connected) return null;
  const at = lastSyncedAt?.toISOString();
  return (
    <p role="status" data-testid="stock-as-of" className={cn('flex items-start gap-2 text-sm', className)}>
      <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden />
      {at ? t('stock.asOf', { when: `${format.day(at)}, ${format.time(at)}` }) : t('stock.neverCounted')}
    </p>
  );
}
