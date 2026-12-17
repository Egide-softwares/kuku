// Makes the PDF files. Loaded only when somebody asks for one.
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import type { Point } from '@/components/trend-chart';
import { scale, type Cell } from '@/domain/reports';

const GREEN: [number, number, number] = [20, 61, 48];
const SOFT: [number, number, number] = [86, 101, 92];
const LINE: [number, number, number] = [219, 226, 216];
const MARGIN = 14;

export interface Table { title?: string; head: string[]; rows: Cell[][]; none?: string; /** Columns to set to the right: the numbers. */ right?: number[] }

/** The PDF's own fonts hold no thin spaces, minus signs or arrows. */
const clean = (text: string) => text.replace(/[\u00a0\u2009\u202f]/g, ' ').replace(/−/g, '-');

export class Sheet {
  private readonly doc: jsPDF;
  private readonly farm: string;
  private y = MARGIN;

  constructor(title: string, subtitle: string, farm: string, landscape = false) {
    this.farm = farm;
    this.doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: landscape ? 'landscape' : 'portrait', compress: true });
    this.doc.setProperties({ title: clean(title) });
    this.doc.setFillColor(...GREEN).rect(0, 0, this.width, 24, 'F');
    this.doc.setTextColor(255).setFont('helvetica', 'bold').setFontSize(16).text(clean(title), MARGIN, 11);
    this.doc.setFont('helvetica', 'normal').setFontSize(10).text(clean(subtitle), MARGIN, 18);
    this.y = 32;
  }

  private get width() { return this.doc.internal.pageSize.getWidth(); }
  private get height() { return this.doc.internal.pageSize.getHeight(); }
  private room(needed: number) {
    if (this.y + needed <= this.height - 16) return;
    this.doc.addPage();
    this.y = MARGIN + 2;
  }

  heading(text: string) {
    this.room(24);
    this.doc.setTextColor(...GREEN).setFont('helvetica', 'bold').setFontSize(12).text(clean(text), MARGIN, this.y + 4);
    this.y += 7;
  }

  text(text: string, strong = false) {
    this.doc.setTextColor(30).setFont('helvetica', strong ? 'bold' : 'normal').setFontSize(10);
    for (const line of this.doc.splitTextToSize(clean(text), this.width - 2 * MARGIN) as string[]) {
      this.room(5);
      this.doc.text(line, MARGIN, this.y + 3.5);
      this.y += 4.8;
    }
    this.y += 2;
  }

  /** Label and value, in columns. */
  facts(facts: [label: string, value: string][], columns = 4) {
    const w = (this.width - 2 * MARGIN) / columns;
    for (let i = 0; i < facts.length; i += columns) {
      this.room(13);
      facts.slice(i, i + columns).forEach(([label, value], c) => {
        this.doc.setTextColor(...SOFT).setFont('helvetica', 'normal').setFontSize(8).text(clean(label), MARGIN + c * w, this.y + 3);
        this.doc.setTextColor(20).setFont('helvetica', 'bold').setFontSize(11).text(clean(value), MARGIN + c * w, this.y + 8, { maxWidth: w - 3 });
      });
      this.y += 13;
    }
  }

  table({ title, head, rows, none, right = [] }: Table) {
    if (title) this.heading(title);
    if (!rows.length) return this.text(none ?? '-');
    autoTable(this.doc, {
      startY: this.y, margin: { left: MARGIN, right: MARGIN, bottom: 16, top: MARGIN },
      head: [head.map(clean)], body: rows.map((r) => r.map((c) => (c === null || c === undefined ? '' : clean(String(c))))),
      theme: 'plain', showHead: 'everyPage', rowPageBreak: 'avoid',
      styles: { fontSize: 8.5, cellPadding: { vertical: 1.3, horizontal: 1.5 }, lineColor: LINE, lineWidth: { bottom: 0.2 }, textColor: 30 },
      headStyles: { fontStyle: 'bold', textColor: SOFT, fontSize: 8 },
      columnStyles: Object.fromEntries(right.map((c) => [c, { halign: 'right' }])),
      didParseCell: (cell) => { if (cell.section === 'head' && right.includes(cell.column.index)) cell.cell.styles.halign = 'right'; },
    });
    this.y = (this.doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  }

  /** Lines or bars, with the breed guide dashed. */
  chart(title: string, data: Point[], kind: 'line' | 'bar', show: (n: number) => string, guide?: string) {
    const values = data.flatMap((d) => [d.value, d.guide]).filter((v): v is number => typeof v === 'number');
    if (!data.some((d) => d.value !== null)) return;
    this.room(58);
    this.doc.setTextColor(20).setFont('helvetica', 'bold').setFontSize(10).text(clean(title), MARGIN, this.y + 3);
    if (guide && data.some((d) => typeof d.guide === 'number')) this.doc.setTextColor(...SOFT).setFont('helvetica', 'normal').setFontSize(8).text(clean(guide), this.width - MARGIN, this.y + 3, { align: 'right' });
    const [top, h, left] = [this.y + 7, 38, MARGIN + 12];
    const w = this.width - MARGIN - left;
    const high = Math.max(...values, 0);
    const low = Math.min(...values);
    const ticks = scale(high || 1, kind === 'line' && low > high * 0.5 ? low - (high - low || high * 0.05) * 0.2 : 0, kind === 'bar');
    const [from, to] = [ticks[0]!, ticks.at(-1)!];
    const x = (i: number) => left + (w / data.length) * (i + 0.5);
    const y = (v: number) => top + (1 - (v - from) / (to - from)) * h;
    this.doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(...SOFT).setDrawColor(...LINE).setLineWidth(0.2);
    for (const tick of ticks) {
      this.doc.line(left, y(tick), left + w, y(tick));
      this.doc.text(clean(show(tick)), left - 2, y(tick) + 1, { align: 'right' });
    }
    const every = Math.ceil(data.length / 10);
    data.forEach((d, i) => { if (i % every === 0) this.doc.text(clean(d.label), x(i), top + h + 4, { align: 'center' }); });
    const trace = (of: (d: Point) => number | null | undefined) => {
      for (let i = 1; i < data.length; i++) {
        const [a, b] = [of(data[i - 1]!), of(data[i]!)];
        if (typeof a === 'number' && typeof b === 'number') this.doc.line(x(i - 1), y(a), x(i), y(b));
      }
    };
    this.doc.setDrawColor(...SOFT).setLineWidth(0.4).setLineDashPattern([1.5, 1.2], 0);
    trace((d) => d.guide);
    this.doc.setLineDashPattern([], 0).setDrawColor(28, 90, 67).setFillColor(28, 90, 67).setLineWidth(0.6);
    if (kind === 'line') {
      trace((d) => d.value);
      if (data.length <= 31) data.forEach((d, i) => { if (d.value !== null) this.doc.circle(x(i), y(d.value), 0.7, 'F'); });
    } else {
      const bar = Math.min(6, (w / data.length) * 0.75);
      data.forEach((d, i) => { if (d.value) this.doc.rect(x(i) - bar / 2, y(d.value), bar, y(from) - y(d.value), 'F'); });
    }
    this.y = top + h + 9;
  }

  /** Empty lines to write on. */
  grid(head: string[], first: string[], widths: number[]) {
    autoTable(this.doc, {
      startY: this.y, margin: { left: MARGIN, right: MARGIN }, head: [head.map(clean)], body: first.map((f) => [clean(f), ...head.slice(1).map(() => '')]), theme: 'grid',
      styles: { fontSize: 9, minCellHeight: 11, valign: 'middle', lineColor: [150, 160, 152], textColor: 30 }, headStyles: { fillColor: [235, 239, 232], textColor: 30, fontSize: 8.5 },
      columnStyles: Object.fromEntries(widths.map((cellWidth, i) => [i, { cellWidth: cellWidth || 'auto' }])),
    });
    this.y = (this.doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  }

  page(title: string) {
    this.doc.addPage();
    this.y = MARGIN;
    this.heading(title);
  }

  finish(made: string): ArrayBuffer {
    const pages = this.doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      this.doc.setPage(i).setFont('helvetica', 'normal').setFontSize(8).setTextColor(...SOFT);
      this.doc.text(clean([this.farm, made].filter(Boolean).join(' · ')), MARGIN, this.height - 7);
      this.doc.text(`${i} / ${pages}`, this.width - MARGIN, this.height - 7, { align: 'right' });
    }
    return this.doc.output('arraybuffer');
  }
}
