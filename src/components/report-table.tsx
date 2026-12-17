import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParts } from '@/components/list-filters';
import { Button, Card } from '@/components/ui';
import { toCsv, type Cell } from '@/domain/reports';
import { useFormat } from '@/lib/format';
import { fileName, saveFile } from '@/lib/save-file';
import { cn } from '@/lib/utils';

// One description of a table, for the screen, the CSV file and the PDF.
export interface Column { label: string; kind?: 'text' | 'date' | 'number'; digits?: number }
export interface ReportTableData { key: string; title: string; columns: Column[]; rows: Cell[][]; none: string; /** The last row sums up the others. */ total?: boolean }

export function useShow() {
  const format = useFormat();
  return (cell: Cell, column: Column): string => {
    if (cell === null || cell === undefined || cell === '') return '–';
    if (column.kind === 'date' && /^\d{4}-\d\d-\d\d$/.test(String(cell))) return format.shortDate(String(cell));
    if (typeof cell === 'number') return format.fixed(cell, column.digits ?? 0);
    return String(cell);
  };
}

export const tableCsv = (table: ReportTableData) => toCsv(table.columns.map((c) => c.label), table.total ? table.rows.slice(0, -1) : table.rows);
export const rightColumns = (table: ReportTableData) => table.columns.flatMap((c, i) => (c.kind === 'number' ? [i] : []));

export function ReportTable({ table, period, action }: { table: ReportTableData; period: string; action?: React.ReactNode }) {
  const { t } = useTranslation();
  const show = useShow();
  // The files hold every row. On the screen they come in parts, with the sum always in sight.
  const total = table.total ? table.rows.at(-1) : undefined;
  const [shown, more] = useParts(total ? table.rows.slice(0, -1) : table.rows, 50);
  const rows = total ? [...shown, total] : shown;
  return (
    <Card className="grid min-w-0 grid-cols-1 gap-3" data-testid={`table-${table.key}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{table.title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {action}
          {table.rows.length > 0 && (
            <Button variant="outline" size="sm" className="h-11" aria-label={`${t('reports.csv')}: ${table.title}`}
              onClick={() => void saveFile(`${fileName(table.title, period)}.csv`, tableCsv(table), 'text/csv')}><Download aria-hidden />CSV</Button>
          )}
        </div>
      </div>
      {!table.rows.length ? <p className="text-soft">{table.none}</p> : (
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:thin] sm:-mx-5 sm:px-5" tabIndex={0} role="region" aria-label={table.title}>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>{table.columns.map((c, i) => <th key={i} scope="col" className={cn('border-b px-2 py-2 text-left align-bottom font-semibold text-soft first:pl-0 last:pr-0', c.kind === 'number' && 'text-right')}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r} className={cn('border-b last:border-b-0', total && r === rows.length - 1 && 'font-bold')}>
                  {row.map((cell, i) => {
                    const column = table.columns[i]!;
                    return <td key={i} className={cn('px-2 py-2.5 align-top first:pl-0 last:pr-0', !column.kind && 'min-w-28', column.kind === 'number' && 'num text-right whitespace-nowrap', (column.kind === 'date' || i === 0) && 'whitespace-nowrap')}>{show(cell, column)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {more}
        </div>
      )}
    </Card>
  );
}
