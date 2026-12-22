import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { parseDate, parseRow, parseText, total } from '../apps/credit-card/parse.ts';
import { parseWorkbook } from '../apps/credit-card/workbook.ts';

test('dates: day first, month names, impossible dates rejected', () => {
  assert.equal(parseDate('05/03/2026'), '2026-03-05');
  assert.equal(parseDate('5-Mar-26'), '2026-03-05');
  assert.equal(parseDate('2026-03-05'), '2026-03-05');
  assert.equal(parseDate('31/02/2026'), null);
  assert.equal(parseDate('12345'), null);
});

test('rows are read whatever the column order', () => {
  const a = parseRow(['01/02/2026', 'ACME CAFE, KOCHI', 'RESTAURANTS', 1250.5, 'Dr'])!;
  assert.deepEqual([a.merchant, a.location, a.category, a.amount, a.kind], ['ACME CAFE', 'KOCHI', 'Dining', 1250.5, 'debit']);
  const b = parseRow(['01/02/2026', 'BPPY CC PAYMENT X1', '012345678901', '1,23,456.00', 'Credit'])!;
  assert.deepEqual([b.amount, b.kind, b.reference], [123456, 'payment', '012345678901']);
  const c = parseRow(['01/02/2026', 'FUEL SURCHARGE WAIVER', '-', -20, 'Credit'])!;
  assert.deepEqual([c.amount, c.kind], [20, 'credit']);
  assert.equal(parseRow(['01/02/2026', 'Thing', '₹ 1,234.50 Cr'])!.kind, 'credit');
  assert.equal(parseRow(['Date', 'Merchant', 'Amount']), null);
});

test('purchase moved to EMI is left out with the credit that cancels it', () => {
  const { rows, skipped } = parseText('Date\tDetails\tAmount\tType\n01/04/2026\tPHONE SHOP\t7,500.00\tDebit\n02/04/2026\tTRANSACTION CONVERSION INTO EMI\t7500\tCredit\n03/04/2026\tTEA\t10\tDebit');
  assert.equal(skipped.length, 1);
  assert.equal(total(rows), 10);
  assert.deepEqual(rows.map((r) => r.counted), [false, false, true]);
});

test('an ordinary refund stays counted', () => {
  const { rows } = parseText('01/04/2026,SHOP,500.00,Dr\n02/04/2026,SHOP,500.00,Cr\n03/04/2026,"SHOP, TWO",70.00,Dr');
  assert.equal(total(rows), 70);
  assert.ok(rows.every((r) => r.counted));
});

test('workbook: months, years, formula totals and payments', async () => {
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('Credit Card');
  const d = (x: string) => new Date(`${x}T00:00:00Z`);
  s.getRow(1).values = [, , , , 'Date', 'Merchant', 'Amount', 'Type', 'Total', , 'Date', 'Description', 'Amount', 'Type', 'Total'] as ExcelJS.CellValue[];
  s.getCell('D2').value = 'Alpha'; s.getCell('J2').value = 'Beta - 1234';
  s.getCell('D4').value = 'January';
  s.getRow(5).values = [, , , 'gift', d('2025-12-20'), 'BOOK SHOP', 100, 'Dr', , , d('2026-01-03'), 'CITY FUELS', 500, 'Debit'] as ExcelJS.CellValue[];
  s.getRow(6).values = [, , , , d('2025-12-21'), 'TV SHOP', 900, 'Dr'] as ExcelJS.CellValue[];
  s.getCell('H6').value = { formula: 'SUM(F5)', result: 100 };
  s.getCell('D8').value = 'February';
  s.getRow(9).values = [, , , , d('2026-01-25'), 'BBPS PAYMENT RECEIVED', 100, 'Cr'] as ExcelJS.CellValue[];
  const out = await parseWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.deepEqual(out.map((x) => [x.card, x.last4, x.period, x.computed, x.paid_on]), [
    ['Alpha', null, '2026-01-01', 100, '2026-01-25'], ['Beta', '1234', '2026-01-01', 500, null], ['Alpha', null, '2026-02-01', 0, null]]);
  assert.equal(out[0].rows[0].note, 'gift');
  assert.equal(out[0].rows[1].counted, false);
});
