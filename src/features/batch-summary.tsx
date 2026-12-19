import { FileDown } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useShow } from '@/components/report-table';
import { Button } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { guideOf, useGuideTargets } from '@/data/reports';
import { useSession } from '@/data/session';
import { ageOf } from '@/domain/dates';
import { targetAt } from '@/domain/health';
import { feedPerDozen, figures, mortality, perHenHoused, weekOfLife, type BatchReport, type Cell, type ReportRow } from '@/domain/reports';
import { errorText, useFormat } from '@/lib/format';
import { meatOf } from './report-tables';
import { fileName, saveFile } from '@/lib/save-file';

/** The health of one batch on paper, for the vet. Needs internet: the phone does not hold everything. */
export function SummaryButton({ batchId }: { batchId: string }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { client } = useSession();
  const format = useFormat();
  const show = useShow();
  const targets = useGuideTargets();
  const [busy, setBusy] = useState(false);
  if (!farm.can('reports.view')) return null;

  async function make() {
    const [{ data, error }, { Sheet }] = await Promise.all([client.rpc('batch_report', { p_batch: batchId }), import('@/lib/pdf')]);
    if (error) throw error;
    const r = data as BatchReport;
    const b = r.batch;
    const guide = guideOf([b], targets, r.today);
    const guideRows = targets.get(b.breed_id) ?? [];
    const number = (n: number | null, digits = 0, unit = '') => (n === null ? '–' : `${format.fixed(n, digits)}${unit}`);
    const until = (d: string | null) => (d ? format.date(d) : '–');
    const sheet = new Sheet(t('summary.title', { code: b.code }), `${r.farm} · ${format.date(r.to)}`, r.farm);
    if (r.warning) sheet.text(r.warning, true);
    sheet.facts([
      [t('batches.breed'), b.breed ?? '–'], [t('batches.source'), b.source ?? '–'],
      [t('batches.hatched'), `${format.date(b.hatch_date)}${b.hatch_date_estimated ? ` (${t('summary.estimated')})` : ''}`], [t('batches.age'), t('batches.weeks', { count: ageOf(b.hatch_date, r.to).weeks })],
      [t('batches.arrived'), `${format.date(b.arrival_date)}`], [t('batches.placed'), number(b.placed)], [t('home.live'), number(b.live)],
      [t('reports.mortality'), number(mortality(b.died, b.placed), 1, '%')],
    ]);
    // What the batch gave, and what it took. A closed batch ends here.
    const meat = b.purpose === 'meat' ? meatOf(b, r.to) : null;
    sheet.heading(t('summary.results'));
    sheet.facts([
      [t('reports.feedKg'), number(b.feed_kg)],
      ...(meat ? [
        [t('reports.soldBirds'), number(b.sold)], [t('reports.soldKg'), number(b.sold_kg, 1)],
        [t('reports.weight'), meat.latest ? number(meat.latest.average_g) : '–'], [t('reports.feedPerKg'), number(meat.feedPerKg, 2)],
      ] as [string, string][] : [
        [t('reports.eggs'), number(b.eggs)], [t('reports.perHen'), number(perHenHoused(b.eggs, b.hens_housed), 1)],
        [t('reports.perDozen'), number(feedPerDozen(b.lay_feed_kg, b.lay_eggs), 2)],
      ] as [string, string][]),
      [t('reports.culled'), number(b.culled)], [t('reports.removed'), number(b.removed)],
      [t('reports.isolated'), number(b.isolated)], [t('reports.recovered'), number(b.recovered)], [t('reports.lostIsolated'), number(b.lost_isolated)],
    ]);
    const weeks = new Map<number, ReportRow[]>();
    for (const row of r.rows) {
      const week = weekOfLife(b.hatch_date, row.day);
      weeks.set(week, [...(weeks.get(week) ?? []), row]);
    }
    const byWeek = [...weeks].sort(([a], [z]) => a - z).map(([week, rows]) => ({ week, f: figures(rows, guide) }));
    const recent = byWeek.slice(-26);
    sheet.chart(t('summary.deathsChart'), recent.map(({ week, f }) => ({ label: String(week), value: f.died })), 'bar', (n) => format.number(n));
    sheet.chart(t('summary.layingChart'), recent.map(({ week, f }) => ({ label: String(week), value: f.laying, guide: f.layingGuide })), 'line', (n) => format.number(n), t('reports.guideLong'));
    const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

    sheet.table({
      title: t('summary.vaccines'), none: t('summary.noVaccines'), right: [4], head: [t('common.date'), t('reports.ageWeeks'), t('health.medicine'), t('health.lot'), t('health.birdsTreated')],
      rows: [
        ...r.prior.map((p): Cell[] => [p.date, ageOf(b.hatch_date, p.date).weeks, p.medicine, t('summary.supplier'), '']),
        ...r.doses.filter((d) => d.category === 'vaccine').map((d): Cell[] => [d.date, ageOf(b.hatch_date, d.date).weeks, d.medicine, d.lot ?? '–', number(d.birds)]),
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))).map(([day, ...rest]) => [format.date(String(day)), ...rest]),
    });
    sheet.table({
      title: t('summary.plan'), none: t('summary.noPlan'), head: [t('tasks.due'), t('summary.item'), t('summary.status'), t('reports.reason')],
      rows: r.plan.map((p) => [until(p.due), p.title, t(`batchPlan.statuses.${p.status}`), p.reason]),
    });
    sheet.table({
      title: t('summary.medicines'), none: t('reports.noTreatments'), head: [t('health.first'), t('health.last'), t('health.medicine'), t('health.dose'), t('reports.reason'), t('summary.vet'), t('reports.eggsHeld'), t('reports.meatHeld')],
      rows: r.treatments.map((x) => [until(x.start), until(x.end), x.medicine, x.dose, x.reason, x.vet, until(x.eggs_until), until(x.meat_until)]),
    });
    sheet.table({
      title: t('weights.title'), none: t('weights.none'), right: [1, 2, 3], head: [t('common.date'), t('weights.birds'), t('reports.weight'), t('summary.target')],
      rows: r.weights.map((w) => {
        const least = targetAt(guideRows, 'weight_g_min', ageOf(b.hatch_date, w.date).days);
        return [format.date(w.date), number(w.birds), number(w.grams), least === null ? '–' : number(least)];
      }),
    });
    sheet.table({
      title: t('summary.weeks'), right: numbers(0, 8), head: [t('summary.week'), t('reports.birds'), t('reports.died'), t('reports.culled'), t('reports.eggs'), t('reports.layingPct'), t('reports.feedG'), t('reports.water'), t('reports.noRecord')],
      rows: byWeek.map(({ week, f }) => [week, f.birds, f.died, f.culled, f.eggs, f.laying, f.feedG, f.waterL || null, f.missing].map((n, i) => show(n, { label: '', kind: 'number', digits: i === 5 ? 1 : 0 }))),
    });
    sheet.table({
      title: t('health.tabs.vet'), none: t('summary.noAdvice'), head: [t('common.date'), t('summary.vet'), t('summary.advice')],
      rows: r.advice.map((a) => [format.date(a.date), a.vet, a.advice]),
    });
    return saveFile(`${fileName(b.code, t('summary.file'), r.to)}.pdf`, sheet.finish(t('reports.made', { date: format.date(r.today) })), 'application/pdf');
  }

  return (
    <Button variant="outline" busy={busy} onClick={async () => {
      setBusy(true);
      try {
        if ((await make()) === 'saved') toast.success(t('reports.savedFile'));
      } catch (e) {
        toast.error(errorText(t, e));
      }
      setBusy(false);
    }}><FileDown aria-hidden />{t('summary.button')}</Button>
  );
}
