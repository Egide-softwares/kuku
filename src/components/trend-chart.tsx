import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { scale } from '@/domain/reports';

export interface Point {
  label: string;
  value: number | null;
  /** What the breed guide expects, drawn as a dashed line. */
  guide?: number | null;
}

const HEIGHT = 180;
const PAD = { top: 10, right: 6, bottom: 24, left: 40 };

export function TrendChart({ title, data, kind, unit = '', show }: { title: string; data: Point[]; kind: 'line' | 'bar'; unit?: string; show: (n: number) => string }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.round(entry!.contentRect.width))));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const values = data.flatMap((d) => [d.value, d.guide]).filter((v): v is number => typeof v === 'number');
  const guided = data.some((d) => typeof d.guide === 'number');
  if (!data.some((d) => d.value !== null)) {
    return <figure ref={box as never} className="grid gap-2"><figcaption className="font-bold">{title}</figcaption><p className="py-8 text-center text-soft">{t('reports.noData')}</p></figure>;
  }
  const high = Math.max(...values, 0);
  const low = Math.min(...values);
  // Bars start at zero. A line may start higher, or small changes would not show.
  const ticks = scale(high || 1, kind === 'line' && low > high * 0.5 ? low - (high - low || high * 0.05) * 0.2 : 0, kind === 'bar');
  const [from, to] = [ticks[0]!, ticks.at(-1)!];
  const slot = (width - PAD.left - PAD.right) / data.length;
  const x = (i: number) => PAD.left + slot * (i + 0.5);
  const y = (v: number) => PAD.top + (1 - (v - from) / (to - from)) * (HEIGHT - PAD.top - PAD.bottom);
  const path = (of: (d: Point) => number | null | undefined) => {
    let pen = 'M';
    let d = '';
    data.forEach((p, i) => {
      const v = of(p);
      if (typeof v !== 'number') return void (pen = 'M');
      d += `${pen}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = 'L';
    });
    return d;
  };
  const bar = Math.max(1, Math.min(24, slot - 2));
  const last = data.findLastIndex((d) => d.value !== null);
  const at = active ?? last;
  const shown = data[at]!;
  const every = Math.ceil(data.length / Math.max(2, Math.floor((width - PAD.left) / 70)));
  const alone = (i: number) => data[i - 1]?.value == null && data[i + 1]?.value == null;
  return (
    <figure className="grid min-w-0 gap-1">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-bold">{title}</span>
        <span className="num text-sm text-soft" aria-live="polite">
          {shown.label}: <strong className="text-base text-ink">{shown.value === null ? '–' : `${show(shown.value)}${unit}`}</strong>
          {typeof shown.guide === 'number' && ` · ${t('reports.guide')} ${show(shown.guide)}${unit}`}
        </span>
      </figcaption>
      <div ref={box} className="min-w-0">
        <svg width={width} height={HEIGHT} role="img" aria-label={`${title}. ${t('reports.chartHint')}`} tabIndex={0} className="block max-w-full touch-pan-y rounded-lg"
          onPointerMove={(e) => {
            const left = e.currentTarget.getBoundingClientRect().left;
            setActive(Math.max(0, Math.min(data.length - 1, Math.floor((e.clientX - left - PAD.left) / slot))));
          }}
          onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (move) { e.preventDefault(); setActive(Math.max(0, Math.min(data.length - 1, at + move))); }
          }}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} className="stroke-line" />
              <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end" className="num fill-soft text-[11px]">{show(v)}</text>
            </g>
          ))}
          {data.map((d, i) => i % every === 0 && <text key={i} x={x(i)} y={HEIGHT - 6} textAnchor="middle" className="fill-soft text-[11px]">{d.label}</text>)}
          {active !== null && <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="stroke-soft/50" />}
          {kind === 'bar' && data.map((d, i) => d.value !== null && d.value > 0 && (
            <path key={i} className={i === at ? 'fill-brand' : 'fill-brand/55'}
              d={roundTop(x(i) - bar / 2, y(d.value), bar, HEIGHT - PAD.bottom - y(d.value))} />
          ))}
          {guided && <path d={path((d) => d.guide)} fill="none" strokeWidth={2} strokeDasharray="5 4" className="stroke-soft" />}
          {kind === 'line' && (
            <>
              <path d={path((d) => d.value)} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-brand" />
              {data.map((d, i) => d.value !== null && (i === at || alone(i)) && <circle key={i} cx={x(i)} cy={y(d.value)} r={4} strokeWidth={2} className="fill-brand stroke-card" />)}
            </>
          )}
        </svg>
      </div>
      {guided && (
        <p className="flex gap-4 text-xs text-soft">
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-brand" />{t('reports.yours')}</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-soft" />{t('reports.guideLong')}</span>
        </p>
      )}
    </figure>
  );
}

function roundTop(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`;
}
