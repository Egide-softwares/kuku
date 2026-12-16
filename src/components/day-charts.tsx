import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDailyDeaths, useDailyEggs } from '@/data/queries';
import { useFormat } from '@/lib/format';

export function DeathsChart({ days = 14, houseId, batchId }: { days?: number; houseId?: string; batchId?: string }) {
  return <DayChart data={useDailyDeaths(days, { houseId, batchId })} />;
}

export function EggsChart({ days = 14, houseId }: { days?: number; houseId?: string }) {
  return <DayChart data={useDailyEggs(days, houseId)} />;
}

/** One bar per day. Today is drawn solid, the days before it lighter. */
function DayChart({ data }: { data: { date: string; value: number }[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(4, ...data.map((d) => d.value));
  const shown = data[active ?? data.length - 1]!;
  return (
    <figure className="grid gap-3">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-soft">{shown.date === data.at(-1)!.date ? t('common.today') : format.shortDate(shown.date)}</span>
        <span className="num text-lg font-bold">{format.number(shown.value)}</span>
      </figcaption>
      <div className="relative mt-4 flex h-32 items-end border-b" onMouseLeave={() => setActive(null)}>
        <span className="absolute inset-x-0 top-0 border-t border-dashed" aria-hidden />
        <span className="num absolute -top-5 left-0 text-xs text-soft" aria-hidden>{format.number(max)}</span>
        {data.map((d, i) => (
          <button
            key={d.date}
            type="button"
            className="group flex h-full flex-1 items-end justify-center px-[1.5px]"
            aria-label={`${format.shortDate(d.date)}: ${d.value}`}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            onClick={() => setActive(i)}
          >
            <span
              className={`w-full max-w-6 rounded-t bg-brand transition-opacity group-hover:opacity-100 ${i === (active ?? data.length - 1) ? '' : 'opacity-45'}`}
              style={{ height: d.value ? `${(d.value / max) * 100}%` : '2px' }}
            />
          </button>
        ))}
      </div>
      <div className="flex justify-between text-xs text-soft" aria-hidden>
        <span>{format.shortDate(data[0]!.date)}</span>
        <span>{t('common.today')}</span>
      </div>
    </figure>
  );
}
