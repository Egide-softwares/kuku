import { ClipboardList, CloudOff, FileDown, FileText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ReportTable, rightColumns, useShow, type ReportTableData } from '@/components/report-table';
import { TrendChart, type Point } from '@/components/trend-chart';
import { Button, Card, Empty, Field, Input, Page, Segmented, Select, Sheet as Dialog } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { guideOf, useFarmReport, useGuideTargets } from '@/data/reports';
import { addDays, ageOf, daysBetween } from '@/domain/dates';
import { targetAt } from '@/domain/health';
import { figures, periods, stepOf, type FarmReport } from '@/domain/reports';
import { errorText, useFormat } from '@/lib/format';
import { fileName, saveFile } from '@/lib/save-file';
import { cn } from '@/lib/utils';
import { useReportTables } from './report-tables';

const PERIODS = ['7', '30', '90', 'month', 'last_month', 'own'] as const;
type Period = (typeof PERIODS)[number];
const TABS = ['production', 'batches', 'meat', 'health', 'work'] as const;

/** Whole days only: today is still being filled in. */
function daysOf(period: Period, today: string): [from: string, to: string] {
  const yesterday = addDays(today, -1);
  const first = `${today.slice(0, 7)}-01`;
  if (period === 'month') return [first, first > yesterday ? today : yesterday];
  if (period === 'last_month') {
    const end = addDays(first, -1);
    return [`${end.slice(0, 7)}-01`, end];
  }
  return [addDays(today, -Number(period === 'own' ? 7 : period)), yesterday];
}

export function Reports() {
  const { t } = useTranslation();
  const farm = useFarm();
  const [params, setParams] = useSearchParams();
  const period = PERIODS.find((p) => p === params.get('period')) ?? '7';
  const isDay = (d: string | null) => (d && /^\d{4}-\d\d-\d\d$/.test(d) ? d : null);
  const [from, to] = period === 'own' ? [isDay(params.get('from')) ?? addDays(farm.today, -7), isDay(params.get('to')) ?? addDays(farm.today, -1)] : daysOf(period, farm.today);
  const set = (change: Record<string, string>) => {
    const now = new URLSearchParams(window.location.search); // what was last drawn may be one choice behind
    for (const [key, value] of Object.entries(change)) if (value) now.set(key, value); else now.delete(key);
    setParams(now, { replace: true });
  };
  const wrong = to < from || daysBetween(from, to) > 400 || from > farm.today;
  const [sheet, setSheet] = useState(false);
  return (
    <Page title={t('reports.title')} action={<Button variant="outline" onClick={() => setSheet(true)}><ClipboardList aria-hidden />{t('reports.paper')}</Button>}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Field label={t('reports.period')} className={cn('max-lg:col-span-2', period === 'own' && 'lg:col-span-2')}>
          {(p) => <Select {...p} value={period} onChange={(e) => set({ period: e.target.value, from, to })}>{PERIODS.map((v) => <option key={v} value={v}>{t(`reports.periods.${v}`)}</option>)}</Select>}
        </Field>
        {period === 'own' && (
          <>
            <Field label={t('batches.from')}>{(p) => <Input {...p} type="date" max={farm.today} value={from} onChange={(e) => e.target.value && set({ from: e.target.value })} />}</Field>
            <Field label={t('batches.to')} error={wrong ? t('reports.wrongPeriod') : undefined}>{(p) => <Input {...p} type="date" max={farm.today} value={to} onChange={(e) => e.target.value && set({ to: e.target.value })} />}</Field>
          </>
        )}
        {!wrong && <Answer key={farm.id} from={from} to={to} params={params} set={set} />}
      </div>
      {sheet && <PaperSheet onClose={() => setSheet(false)} />}
    </Page>
  );
}

/** The filters that depend on the answer, and everything below them. */
function Answer({ from, to, params, set }: { from: string; to: string; params: URLSearchParams; set: (change: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const { data: report, error, loading, again } = useFarmReport(from, to);
  const batch = report?.batches.find((b) => b.id === params.get('batch'))?.id ?? '';
  const house = report?.houses.find((h) => h.id === params.get('house'))?.id ?? '';
  return (
    <>
      <Field label={t('batches.one')}>
        {(p) => <Select {...p} value={batch} onChange={(e) => set({ batch: e.target.value })}><option value="">{t('reports.allBatches')}</option>{report?.batches.filter((b) => b.placed > 0).map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}</Select>}
      </Field>
      <Field label={t('houses.one')}>
        {(p) => <Select {...p} value={house} onChange={(e) => set({ house: e.target.value })}><option value="">{t('care.allHouses')}</option>{report?.houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select>}
      </Field>
      <div className={cn('col-span-full grid grid-cols-1 gap-5 pt-2 transition-opacity', loading && report && 'opacity-50')} aria-busy={loading}>
        {error ? (
          <Empty icon={<CloudOff />} title={errorText(t, error)} action={<Button onClick={again}>{t('reports.again')}</Button>}>{t('reports.online')}</Empty>
        ) : !report ? <p role="status" className="py-12 text-center text-soft">{t('reports.working')}</p> : <Body report={report} pick={{ batch, house }} params={params} set={set} />}
      </div>
    </>
  );
}

function Body({ report, pick, params, set }: { report: FarmReport; pick: { batch: string; house: string }; params: URLSearchParams; set: (change: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const format = useFormat();
  const show = useShow();
  const targets = useGuideTargets();
  const build = useReportTables();
  const [busy, setBusy] = useState(false);
  const split = params.get('by') === 'house';

  const guide = guideOf(report.batches, targets, report.today);
  const rows = report.rows.filter((r) => (!pick.batch || r.batch_id === pick.batch) && (!pick.house || r.house_id === pick.house));
  const all = figures(rows, guide);
  const tables = build(report, rows, guide, pick, split);
  // The meat tab is there when broilers are.
  const tabs = TABS.filter((x) => x !== 'meat' || tables.meatBatches.length > 0);
  const tab = tabs.find((x) => x === params.get('tab')) ?? 'production';
  // Weight by age of one meat batch against its breed: the one chosen, or the latest.
  const meatBatch = tables.meatBatches.at(-1);
  const meatTargets = meatBatch ? targets.get(meatBatch.breed_id) ?? [] : [];
  const weightChart: Point[] = (meatBatch?.weigh_ins ?? []).map((w) => {
    const days = ageOf(meatBatch!.hatch_date, w.date).days;
    return { label: t('reports.dayN', { day: days }), value: Math.round(w.average_g), guide: targetAt(meatTargets, 'weight_g_min', days) ?? undefined };
  });
  const period = `${report.from}_${report.to}`;
  const points = periods(rows, report.from, report.to).map((p) => ({ label: format.shortDate(p.from), f: figures(p.rows, guide), any: p.rows.length > 0 }));
  const trend = (of: (f: (typeof points)[number]['f']) => number | null, guideOf?: (f: (typeof points)[number]['f']) => number | null): Point[] =>
    points.map((p) => ({ label: p.label, value: p.any ? of(p.f) : null, guide: guideOf && p.any ? guideOf(p.f) : undefined }));
  const charts = [
    { title: t('reports.layingPct'), kind: 'line', unit: '%', data: trend((f) => f.laying, (f) => f.layingGuide), show: (n: number) => format.fixed(n, n % 1 ? 1 : 0) },
    { title: t('reports.died'), kind: 'bar', data: trend((f) => f.died), show: (n: number) => format.number(n) },
    { title: t('reports.feedG'), kind: 'line', unit: ' g', data: trend((f) => f.feedG, (f) => f.feedGuide), show: (n: number) => format.fixed(n, 0) },
    { title: t('reports.eggs'), kind: 'bar', data: trend((f) => (f.eggs || rows.some((r) => r.egg_records) ? f.eggs : null)), show: (n: number) => format.number(n) },
  ] as const;
  const pct = (n: number | null, digits = 1) => (n === null ? '–' : `${format.fixed(n, digits)}%`);
  const startBirds = rows.filter((r) => r.day === report.from).reduce((n, r) => n + r.birds_start, 0) + rows.reduce((n, r) => n + r.placed, 0);
  const facts: [string, string][] = [
    [t('home.live'), format.number(all.birds)],
    [t('reports.died'), `${format.number(all.died)}${startBirds > 0 ? ` (${pct((all.died / startBirds) * 100, 2)})` : ''}`],
    [t('reports.eggs'), format.number(all.eggs)],
    [t('reports.layingPct'), pct(all.laying)],
    [t('reports.brokenPct'), pct(all.brokenPct)],
    [t('reports.feedG'), all.feedG === null ? '–' : `${format.fixed(all.feedG, 0)} g`],
    [t('reports.perDozen'), all.perDozen === null ? '–' : `${format.fixed(all.perDozen, 2)} kg`],
    [t('reports.noRecord'), format.number(all.missing)],
  ];
  const results = (['done', 'late', 'missed', 'skipped'] as const).map((r): [string, string] => [t(`reports.results.${r}`), format.number(tables.tasks.filter((x) => x.result === r).length)]);

  async function pdf() {
    setBusy(true);
    try {
      const { Sheet } = await import('@/lib/pdf');
      const chosen = [report.batches.find((b) => b.id === pick.batch)?.code, report.houses.find((h) => h.id === pick.house)?.name].filter(Boolean).join(', ');
      const sheet = new Sheet(`${t('reports.title')}: ${farm.name}`, [`${format.date(report.from)} – ${format.date(report.to)}`, chosen || t('care.allHouses')].join(' · '), farm.name, true);
      sheet.facts(facts, 8);
      for (const c of charts) sheet.chart(c.title, [...c.data], c.kind, c.show, t('reports.guideLong'));
      const add = (table: ReportTableData) => sheet.table({ title: table.title, none: table.none, head: table.columns.map((c) => c.label), right: rightColumns(table), rows: table.rows.map((r) => r.map((cell, i) => show(cell, table.columns[i]!))) });
      if (weightChart.length) sheet.chart(t('reports.weightOf', { code: meatBatch!.code }), weightChart, 'line', (n) => format.number(n), t('reports.guideLong'));
      for (const table of [tables.production, tables.batches, ...(tables.meatBatches.length ? [tables.meat] : []), tables.feed, tables.eggsOut, tables.doses, tables.treatments, tables.isolation, tables.weights]) add(table);
      sheet.heading(t('reports.tasks'));
      sheet.facts(results, 8);
      for (const table of [tables.missed, tables.missing, tables.manure]) add(table);
      const how = await saveFile(`${fileName(farm.name, t('reports.title'), period)}.pdf`, sheet.finish(t('reports.made', { date: format.date(report.today) })), 'application/pdf');
      if (how === 'saved') toast.success(t('reports.savedFile'));
    } catch (e) {
      toast.error(errorText(t, e));
    }
    setBusy(false);
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="num font-semibold" data-testid="report-period">{format.date(report.from)} – {format.date(report.to)}</p>
        <Button onClick={() => void pdf()} busy={busy}><FileDown aria-hidden />{t('reports.pdf')}</Button>
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border bg-line sm:grid-cols-4" data-testid="report-figures">
        {facts.map(([label, value]) => (
          <div key={label} className="bg-card p-4"><dt className="text-sm text-soft">{label}</dt><dd className="num font-display text-xl font-bold">{value}</dd></div>
        ))}
      </dl>
      <Segmented label={t('reports.title')} value={tab} onChange={(v) => set({ tab: v === 'production' ? '' : v })} options={tabs.map((v) => ({ value: v, label: t(`reports.tabs.${v}`) }))} />
      {tab === 'production' && (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {charts.map((c) => <Card key={c.title}><TrendChart {...c} unit={'unit' in c ? c.unit : ''} data={[...c.data]} /></Card>)}
          </div>
          <ReportTable table={tables.production} period={period} action={
            <Select aria-label={t('reports.rows')} className="h-11 w-auto" value={split ? 'house' : ''} onChange={(e) => set({ by: e.target.value })}>
              <option value="">{t(stepOf(report.from, report.to) === 1 ? 'reports.eachDay' : 'reports.eachWeek')}</option><option value="house">{t('reports.eachHouse')}</option>
            </Select>} />
          <ReportTable table={tables.feed} period={period} />
          <ReportTable table={tables.eggsOut} period={period} />
        </>
      )}
      {tab === 'meat' && (
        <>
          {meatBatch && weightChart.length > 0 && (
            <Card><TrendChart title={t('reports.weightOf', { code: meatBatch.code })} kind="line" unit=" g" data={weightChart} show={(n: number) => format.number(n)} /></Card>
          )}
          <ReportTable table={tables.meat} period={period} />
          <p className="flex gap-2 text-sm text-soft"><FileText className="size-4 shrink-0" aria-hidden />{t('reports.meatText')}</p>
        </>
      )}
      {tab === 'batches' && (
        <>
          <ReportTable table={tables.batches} period={period} />
          <p className="flex gap-2 text-sm text-soft"><FileText className="size-4 shrink-0" aria-hidden />{t('reports.batchesText')}</p>
        </>
      )}
      {tab === 'health' && <><ReportTable table={tables.doses} period={period} /><ReportTable table={tables.treatments} period={period} /><ReportTable table={tables.isolation} period={period} /><ReportTable table={tables.weights} period={period} /></>}
      {tab === 'work' && (
        <>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-px overflow-hidden rounded-2xl border bg-line">
            {results.map(([label, value]) => <div key={label} className="bg-card p-3 sm:p-4"><dt className="text-sm text-soft">{label}</dt><dd className="num font-display text-xl font-bold">{value}</dd></div>)}
          </dl>
          <ReportTable table={tables.missed} period={period} /><ReportTable table={tables.missing} period={period} /><ReportTable table={tables.manure} period={period} />
        </>
      )}
    </>
  );
}

/** A week to fill in by hand, to keep beside the app in the first weeks. The columns match the report by house. */
function PaperSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const format = useFormat();
  const [first, setFirst] = useState(farm.today);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={onClose} title={t('reports.paper')} description={t('reports.paperText')}>
      <form className="grid gap-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const { Sheet } = await import('@/lib/pdf');
          const sheet = new Sheet(`${farm.name}: ${t('houses.one')} ____________________`, `${format.date(first)} – ${format.date(addDays(first, 6))}`, farm.name, true);
          const days = Array.from({ length: 7 }, (_, i) => `${format.weekday(addDays(first, i))} ${format.shortDate(addDays(first, i))}`);
          sheet.grid([t('common.date'), t('reports.died'), t('reports.culled'), t('reports.good'), t('eggs.broken'), t('eggs.dirty'), t('reports.feedKg'), t('reports.water'), `${t('daily.temp')} °C`, t('daily.remarks'), t('reports.sign')], days, [26, 16, 16, 24, 18, 18, 20, 20, 22, 0, 20]);
          sheet.text(t('reports.paperNote'));
          await saveFile(`${fileName(t('reports.paper'), first)}.pdf`, sheet.finish(''), 'application/pdf');
          onClose();
        } catch (err) {
          toast.error(errorText(t, err));
          setBusy(false);
        }
      }}>
        <Field label={t('reports.paperFrom')}>{(p) => <Input {...p} type="date" required value={first} onChange={(e) => setFirst(e.target.value)} />}</Field>
        <Button type="submit" size="lg" busy={busy}><FileDown aria-hidden />{t('reports.paperMake')}</Button>
      </form>
    </Dialog>
  );
}
