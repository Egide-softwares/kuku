import { useTranslation } from 'react-i18next';
import type { ReportTableData } from '@/components/report-table';
import { ageOf } from '@/domain/dates';
import { belowTarget } from '@/domain/health';
import { feedConversion, feedPerDozen, figures, mortality, perHenHoused, periods, type Cell, type Figures, type FarmReport, type Guide, type ReportRow } from '@/domain/reports';
import { brokenPercent } from '@/domain/eggs';
import { broilerFigures } from '@/domain/broilers';

const number = (label: string, digits = 0) => ({ label, kind: 'number' as const, digits });
const date = (label: string) => ({ label, kind: 'date' as const });

/** What the report shows, in tables. `rows` are already cut down to the chosen batch and house. */
export function useReportTables() {
  const { t } = useTranslation();
  return (report: FarmReport, rows: ReportRow[], guide: Guide, pick: { batch: string; house: string }, split: boolean) => {
    const house = (id: string | null) => report.houses.find((h) => h.id === id)?.name ?? '';
    const code = (id: string | null) => report.batches.find((b) => b.id === id)?.code ?? '';
    const mine = (r: { batch_id?: string | null; house_id?: string | null }) =>
      (!pick.batch || r.batch_id === pick.batch) && (!pick.house || !r.house_id || r.house_id === pick.house);

    const line = (f: Figures): Cell[] => [f.birds, f.died, f.culled, f.good, f.broken, f.dirty, f.laying, f.feedKg || null, f.feedG, f.waterL || null, f.missing];
    const columns = [number(t('reports.birds')), number(t('reports.died')), number(t('reports.culled')), number(t('reports.good')), number(t('eggs.broken')), number(t('eggs.dirty')),
      number(t('reports.layingPct'), 1), number(t('reports.feedKg')), number(t('reports.feedG')), number(t('reports.water')), number(t('reports.noRecord'))];
    const step = split ? 1 : undefined;
    const groups = periods(rows, report.from, report.to, step).filter((p) => p.rows.length);
    const production: ReportTableData = {
      key: 'production', title: t(split ? 'reports.byHouse' : 'reports.production'), none: t('reports.noData'), total: groups.length > 0,
      columns: split ? [date(t('common.date')), { label: t('houses.one') }, { label: t('batches.one') }, ...columns] : [date(t('common.date')), ...columns],
      rows: [
        ...(split ? groups.flatMap((g) => [...g.rows].sort((a, b) => house(a.house_id).localeCompare(house(b.house_id)))
          .map((r): Cell[] => [r.day, house(r.house_id), code(r.batch_id), ...line(figures([r], guide))])) : groups.map((g): Cell[] => [g.from, ...line(figures(g.rows, guide))])),
        ...(groups.length ? [[t('reports.all'), ...(split ? ['', ''] : []), ...line(figures(rows, guide))] as Cell[]] : []),
      ],
    };

    const batches: ReportTableData = {
      key: 'batches', title: t('reports.batches'), none: t('reports.noData'),
      columns: [{ label: t('batches.one') }, { label: t('batches.arrivalType') }, number(t('reports.ageWeeks')), number(t('batches.placed')), number(t('home.live')),
        number(t('reports.mortality'), 1), number(t('reports.mortality5'), 1), number(t('reports.perHen'), 1), number(t('reports.brokenPct'), 1),
        number(t('reports.perDozen'), 2), number(t('reports.conversion'), 2), number(t('reports.weight')), number(t('reports.belowTarget'))],
      rows: report.batches.filter((b) => b.placed > 0 && (!pick.batch || b.id === pick.batch) && (!pick.house || rows.some((r) => r.batch_id === b.id))).map((b) => [
        b.code, t(`batches.${b.arrival_type}`), ageOf(b.hatch_date, b.closed_date ?? report.to).weeks, b.placed, b.live,
        mortality(b.died, b.placed), b.birds_week5 === null ? null : mortality(b.died_week5 ?? 0, b.birds_week5), perHenHoused(b.eggs, b.hens_housed), brokenPercent(b.broken, b.eggs),
        feedPerDozen(b.lay_feed_kg, b.lay_eggs), feedConversion(b.lay_feed_kg, b.lay_eggs, b.egg_weight), b.weight?.grams ?? null,
        b.weight ? belowTarget(b.weight.grams, guide.targets.get(b.breed_id) ?? [], b.hatch_date, b.weight.date) : null,
      ]),
    };

    const feed: ReportTableData = {
      key: 'feed', title: t('reports.feedStock'), none: t('reports.noData'),
      columns: [{ label: t('nav.feed') }, number(t('reports.received')), number(t('reports.used')), number(t('reports.wasted')), number(t('reports.stockNow'))],
      rows: report.feed.map((f) => [f.name, f.received, f.used, f.wasted, f.stock]),
    };

    const doses: ReportTableData = {
      key: 'doses', title: t('reports.doses'), none: t('reports.noDoses'),
      columns: [date(t('common.date')), { label: t('batches.one') }, { label: t('houses.one') }, { label: t('health.medicine') }, { label: t('health.category') }, { label: t('health.lot') }, number(t('health.birdsTreated'))],
      rows: report.doses.filter(mine).map((d) => [d.date, code(d.batch_id), house(d.house_id), d.medicine, t(`health.categories.${d.category}`), d.lot, d.birds]),
    };
    const treatments: ReportTableData = {
      key: 'treatments', title: t('health.tabs.treatments'), none: t('reports.noTreatments'),
      columns: [date(t('health.first')), date(t('health.last')), { label: t('batches.one') }, { label: t('health.medicine') }, { label: t('reports.reason') }, date(t('reports.eggsHeld')), date(t('reports.meatHeld'))],
      rows: report.treatments.filter((x) => !pick.batch || x.batch_id === pick.batch).map((x) => [x.start, x.end, code(x.batch_id), x.medicine, x.reason, x.eggs_until, x.meat_until]),
    };
    const weights: ReportTableData = {
      key: 'weights', title: t('weights.title'), none: t('weights.none'),
      columns: [date(t('common.date')), { label: t('batches.one') }, { label: t('houses.one') }, number(t('weights.birds')), number(t('reports.weight')), number(t('reports.belowTarget'))],
      rows: report.weights.filter(mine).map((w) => {
        const b = guide.batches.get(w.batch_id!);
        return [w.date, code(w.batch_id!), house(w.house_id ?? null), w.birds, w.grams, b ? belowTarget(w.grams, guide.targets.get(b.breed_id) ?? [], b.hatch_date, w.date) : null];
      }),
    };

    const tasks = report.tasks.filter((x) => (!pick.batch || x.batch_id === pick.batch) && (!pick.house || x.house_id === pick.house));
    const missed: ReportTableData = {
      key: 'missed', title: t('reports.missed'), none: t('reports.noMissed'),
      columns: [date(t('tasks.due')), { label: t('tasks.one') }, { label: t('houses.one') }, { label: t('reports.result') }, { label: t('reports.reason') }],
      rows: tasks.filter((x) => x.result !== 'done').map((x) => [x.due, x.title, house(x.house_id), t(`reports.results.${x.result}`), x.reason]),
    };
    const missing: ReportTableData = {
      key: 'missing', title: t('reports.missing'), none: t('reports.noMissing'),
      columns: [date(t('common.date')), { label: t('houses.one') }, { label: t('batches.one') }],
      rows: rows.filter((r) => !r.checked && r.birds_start > 0 && r.day < guide.today).map((r) => [r.day, house(r.house_id), code(r.batch_id)]),
    };
    const manure: ReportTableData = {
      key: 'manure', title: t('care.tabs.manure'), none: t('reports.noManure'),
      columns: [date(t('common.date')), { label: t('houses.one') }, number(t('care.manure.quantity')), { label: t('care.manure.unit') }, { label: t('care.manure.destination') }],
      rows: report.manure.filter((m) => !pick.house || m.house_id === pick.house)
        .map((m) => [m.date, house(m.house_id), m.quantity, t(`care.manure.units.${m.unit}`), m.destination ? t(`care.manure.destinations.${m.destination}`) : m.storage || t('care.manure.stored')]),
    };
    // Broilers, each batch from its first day to the end of the period.
    const shown = report.batches.filter((b) => b.placed > 0 && (!pick.batch || b.id === pick.batch) && (!pick.house || rows.some((r) => r.batch_id === b.id)));
    const meatBatches = shown.filter((b) => b.purpose === 'meat');
    const meat: ReportTableData = {
      key: 'meat', title: t('reports.meat'), none: t('reports.noMeat'),
      columns: [{ label: t('batches.one') }, number(t('reports.ageWeeks')), number(t('home.live')), number(t('reports.weight')), number(t('reports.gain')),
        number(t('reports.soldBirds')), number(t('reports.soldKg'), 1), number(t('reports.kgEach'), 2), number(t('reports.feedKg')), number(t('reports.feedPerKg'), 2), date(t('reports.marketDay'))],
      rows: meatBatches.map((b) => {
        const f = meatOf(b, report.to);
        return [b.code, ageOf(b.hatch_date, b.closed_date ?? report.to).weeks, b.live, f.latest ? Math.round(f.latest.average_g) : null, f.gainPerDay === null ? null : Math.round(f.gainPerDay),
          b.sold, b.sold_kg || null, f.soldAvgKg, b.feed_kg || null, f.feedPerKg, b.closed_date || b.live <= 0 ? null : f.marketDay];
      }),
    };

    const eggsOut: ReportTableData = {
      key: 'eggs-out', title: t('reports.eggsOut'), none: t('reports.noEggsOut'),
      columns: [{ label: t('reports.where') }, number(t('reports.eggs'))],
      rows: [
        ...report.eggs_out.map((m): Cell[] => [m.type === 'out' && m.destination ? t(`record.destinations.${m.destination}`, { defaultValue: m.destination }) : t(`eggs.moves.${m.type}`), m.eggs]),
        [t('reports.inStoreNow'), report.egg_stock.available],
        ...(report.egg_stock.on_hold ? [[t('reports.onHoldNow'), report.egg_stock.on_hold] as Cell[]] : []),
      ],
    };

    const isolation: ReportTableData = {
      key: 'isolation', title: t('reports.isolation'), none: t('reports.noIsolation'),
      columns: [{ label: t('batches.one') }, number(t('reports.isolated')), number(t('reports.recovered')), number(t('reports.lostIsolated')), number(t('reports.stillIsolated'))],
      rows: shown.filter((b) => b.isolated > 0).map((b) => [b.code, b.isolated, b.recovered, b.lost_isolated, Math.max(0, b.isolated - b.recovered - b.lost_isolated)]),
    };
    return { production, batches, feed, doses, treatments, weights, missed, missing, manure, tasks, meat, eggsOut, isolation, meatBatches };
  };
}

/** The broiler figures of one batch, as far as the report goes. */
export function meatOf(b: FarmReport['batches'][number], to: string) {
  return broilerFigures({
    today: b.closed_date && b.closed_date < to ? b.closed_date : to, hatchDate: b.hatch_date, arrivalDate: b.arrival_date, arrivalWeightG: b.arrival_weight_g,
    placed: b.placed, live: b.live, weighIns: b.weigh_ins ?? [], soldBirds: b.sold, soldKg: b.sold_kg, feedKg: b.feed_kg, marketWeightG: b.market_weight_g,
  });
}
