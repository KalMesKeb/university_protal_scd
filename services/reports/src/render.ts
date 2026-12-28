import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

export interface Report {
  title: string; subtitle: string;
  columns: { key: string; label: string; width: number }[]; // width in PDF points; the sum should be <= 515
  rows: Record<string, string | number>[];
  summary: string[];
}

export async function toXlsx(report: Report): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Report');
  sheet.columns = report.columns.map((c) => ({ key: c.key, width: Math.round(c.width / 6) }));
  sheet.addRow([report.title]).font = { bold: true, size: 14 };
  sheet.addRow([report.subtitle]);
  sheet.addRow([]);
  sheet.addRow(report.columns.map((c) => c.label)).font = { bold: true };
  // Values are written as plain strings or numbers, never as formula objects.
  for (const row of report.rows) sheet.addRow(row);
  sheet.addRow([]);
  for (const line of report.summary) sheet.addRow([line]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

export function toPdf(report: Report): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: report.title } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.font('Helvetica-Bold').fontSize(16).text(report.title);
  doc.font('Helvetica').fontSize(10).text(report.subtitle).moveDown();

  const line = (cells: string[], font: string) => {
    doc.font(font).fontSize(9);
    const height = Math.max(...cells.map((t, i) => doc.heightOfString(t, { width: report.columns[i].width - 6 }))) + 6;
    if (doc.y + height > doc.page.height - 50) doc.addPage();
    const y = doc.y;
    let x = 40;
    cells.forEach((text, i) => { doc.text(text, x, y, { width: report.columns[i].width - 6 }); x += report.columns[i].width; });
    doc.moveTo(40, y + height - 3).lineTo(x, y + height - 3).lineWidth(0.5).strokeColor('#999999').stroke();
    doc.x = 40;
    doc.y = y + height;
  };
  line(report.columns.map((c) => c.label), 'Helvetica-Bold');
  for (const row of report.rows) line(report.columns.map((c) => String(row[c.key] ?? '')), 'Helvetica');
  doc.moveDown();
  doc.font('Helvetica-Bold').fontSize(10);
  for (const text of report.summary) doc.text(text, 40);
  doc.end();
  return done;
}
