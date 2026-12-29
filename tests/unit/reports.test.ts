import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { createReports } from '../../services/reports/src/app.ts';
import { definitions } from '../../services/reports/src/definitions.ts';
import { toPdf, toXlsx } from '../../services/reports/src/render.ts';
import { serve, verify } from '../helpers.ts';

const asked: string[] = [];
let api: Awaited<ReturnType<typeof serve>>;
before(async () => {
  api = await serve(createReports({
    dbPath: ':memory:', verify, definitions,
    sources: { async get(_s, path) { asked.push(path); return { gpa: 3.5, grades: [{ studentName: '=HYPERLINK("x")', courseCode: 'X1', courseTitle: 'X', term: 'T', credits: 3, letter: null }] }; } },
  }).app);
});
after(() => api.close());

test('filters are forwarded and unknown parameters are not', async () => {
  await api.call('/reports/grade-report?term=T&evil=1', { as: 'hana' });
  assert.equal(asked.at(-1), '/grades?term=T');
});
test('ungraded rows read as Pending', async () => {
  assert.equal((await api.call('/reports/grade-report', { as: 'hana' })).body.rows[0].grade, 'Pending');
});
test('an unknown format is rejected', async () => {
  assert.equal((await api.call('/reports/grade-report?format=csv', { as: 'hana' })).status, 400);
});
test('Excel keeps formula-like text as text; long PDF reports paginate', async () => {
  const report = { title: 'T', subtitle: 's', columns: [{ key: 'a', label: 'A', width: 100 }], rows: Array.from({ length: 120 }, () => ({ a: '=1+1' })), summary: [] };
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await toXlsx(report)) as any);
  assert.equal(book.worksheets[0].getCell('A5').value, '=1+1');
  const pdf = (await toPdf(report)).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'));
  assert.ok((pdf.match(/\/Type \/Page\b/g) ?? []).length > 1);
});
