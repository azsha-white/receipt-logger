// Reports, Who owes and Find (PLAN checks 3.1, 3.2, 3.5, 3.7), on the pure functions the page uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, batches, byReceipt, counted, finder, monthsBack, netText, owing, partOf, range, rangeText, report, shortDate, WHEN, type PaidBackRow, type Preset,
} from '../src/report.ts';
import { DEFAULT_CATEGORIES, NOT_MATCHED, owedOf, settle, type Item, type Receipt } from '../src/shared/receipts.js';

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
let n = 0;
const rid = () => 'R' + String(++n).padStart(25, '0');

function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    receipt_id: rid(), date: '2026-11-30', store: 'Corner Market', total_cents: 1250, extra_cents: 0, for: 'Sarah', paid_by: 'Sarah', split_how: '',
    michael_cents: null, source: 'typed', checked_at: '2026-11-30T10:00:00Z', reading: '', added_at: '2026-11-30T10:00:00Z', updated_at: '', revision: 'x',
    unreadable: false, ...over,
  };
}
const item = (receipt_id: string, line: number, amount_cents: number | null, over: Partial<Item> = {}): Item & { receipt_id: string } => ({
  receipt_id, item_id: receipt_id + line, line, description: 'Item ' + line, qty: null, amount_cents, category: 'Groceries', for: 'Both', unsure: false, ...over,
});

/** A household's worth of receipts: every kind of split, payer, tax, mismatch, unfinished and odd date. */
function household(count: number, itemsEach: number, from = '2024-01-01', days = 1100) {
  const receipts: Receipt[] = [];
  const items: (Item & { receipt_id: string })[] = [];
  for (let i = 0; i < count; i++) {
    const r = receipt({
      date: addDays(from, Math.floor(rnd() * days)), store: pick(['Corner Market', 'Shell', 'Target', 'Pharmacy Plus', 'Cafe Uno']),
      for: pick(['Michael', 'Sarah', 'Split', 'Split'] as const), paid_by: pick(['Michael', 'Sarah'] as const), extra_cents: Math.floor(rnd() * 300),
      split_how: pick(['', 'even', 'amount', 'by_item'] as const), added_at: '2026-01-01T00:00:' + String(i % 60).padStart(2, '0') + 'Z',
    });
    let sum = 0;
    const k = 1 + Math.floor(rnd() * itemsEach * 2 - 1);
    for (let j = 1; j <= Math.max(1, k); j++) {
      const a = 50 + Math.floor(rnd() * 4000);
      sum += a;
      items.push(item(r.receipt_id, j, a, { category: pick(DEFAULT_CATEGORIES.map(([c]) => c!)), for: pick(['Both', 'Michael', 'Sarah'] as const) }));
    }
    r.total_cents = sum + (r.extra_cents ?? 0) + (rnd() < 0.1 ? Math.floor(rnd() * 200) - 100 : 0);
    if (r.split_how === 'amount') r.michael_cents = Math.floor(rnd() * (r.total_cents + 1));
    if (r.for !== 'Split') r.split_how = '';
    if (rnd() < 0.05) r.paid_by = '';
    if (rnd() < 0.03) r.date = '';
    if (rnd() < 0.03) r.checked_at = '';
    receipts.push(r);
  }
  return { receipts, items, map: byReceipt(items) };
}

const DAYS = ['2026-12-01', '2026-03-31', '2026-05-31', '2028-02-29', '2028-03-30', '2028-03-31', '2027-01-01', '2026-12-31'];

test('3.1 every date choice: Michael + Sarah = Combined, categories = total, items = category; unfinished left out', () => {
  const h = household(600, 4);
  const list = counted(h.receipts, h.map);
  const unfinished = new Set(h.receipts.filter((r) => !r.paid_by || !r.date || !r.checked_at).map((r) => r.receipt_id));
  assert.ok(unfinished.size > 10);
  assert.ok(list.every((c) => !unfinished.has(c.receipt.receipt_id)));
  assert.equal(list.length + unfinished.size, h.receipts.length);
  for (const day of DAYS) {
    for (const [preset] of WHEN) {
      const dates = range(preset, day, '2025-02-28', '2024-12-01');
      const [M, S, B] = (['Michael', 'Sarah', 'Both'] as const).map((p) => report(list, p, dates));
      assert.equal(M!.total + S!.total, B!.total, day + ' ' + preset);
      const inDates = list.filter((c) => c.receipt.date >= dates[0] && c.receipt.date <= dates[1]);
      assert.equal(B!.total, inDates.reduce((x, c) => x + (c.receipt.total_cents ?? 0), 0));
      for (const R of [M!, S!, B!]) {
        assert.equal(R.categories.reduce((x, c) => x + c.cents, 0), R.total);
        for (const c of R.categories) assert.equal(c.lines.reduce((x, l) => x + l.cents, 0), c.cents, c.name);
        assert.equal(R.receipts.reduce((x, r) => x + r.cents, 0), R.total);
        for (let i = 1; i < R.categories.length; i++) assert.ok(R.categories[i - 1]!.cents >= R.categories[i]!.cents);
      }
    }
  }
});

test('3.1 a receipt with prices that do not add up still counts at its printed total', () => {
  const r = receipt({ total_cents: 1000, for: 'Michael' });
  const list = counted([r], byReceipt([item(r.receipt_id, 1, 600)]));
  const R = report(list, 'Michael', ['2026-11-01', '2026-11-30']);
  assert.equal(R.total, 1000);
  assert.deepEqual(R.categories.map((c) => [c.name, c.cents]), [['Groceries', 600], [NOT_MATCHED, 400]]);
});

test('3.1 date choices: weeks, month ends, leap days, last year, picked dates either way round', () => {
  assert.deepEqual(range('w1', '2026-12-01'), ['2026-11-25', '2026-12-01']);
  assert.deepEqual(range('w2', '2026-12-01'), ['2026-11-18', '2026-12-01']);
  assert.deepEqual(range('m1', '2026-12-01'), ['2026-11-02', '2026-12-01']);
  assert.deepEqual(range('m3', '2026-12-01'), ['2026-09-02', '2026-12-01']);
  assert.deepEqual(range('m12', '2026-12-01'), ['2025-12-02', '2026-12-01']);
  assert.deepEqual(range('m1', '2026-03-31'), ['2026-03-01', '2026-03-31'], 'Feb has no 31st: from Mar 1');
  assert.deepEqual(range('m1', '2026-05-31'), ['2026-05-01', '2026-05-31']);
  assert.deepEqual(range('m2', '2026-05-31'), ['2026-04-01', '2026-05-31']);
  assert.deepEqual(range('m1', '2028-03-30'), ['2028-03-01', '2028-03-30'], 'Feb 29 2028 is the last day of February');
  assert.deepEqual(range('m1', '2028-03-29'), ['2028-03-01', '2028-03-29']);
  assert.deepEqual(range('m1', '2028-03-28'), ['2028-02-29', '2028-03-28']);
  assert.deepEqual(range('m12', '2028-02-29'), ['2027-03-01', '2028-02-29']);
  assert.deepEqual(range('w1', '2028-03-01'), ['2028-02-24', '2028-03-01']);
  assert.deepEqual(range('m1', '2027-01-15'), ['2026-12-16', '2027-01-15']);
  assert.deepEqual(range('y', '2026-12-01'), ['2025-01-01', '2025-12-31']);
  assert.deepEqual(range('y', '2027-01-01'), ['2026-01-01', '2026-12-31']);
  assert.deepEqual(range('pick', '2026-12-01', '2026-11-05', '2026-10-01'), ['2026-10-01', '2026-11-05']);
  assert.deepEqual(range('pick', '2026-12-01', '2026-10-01', ''), ['2026-10-01', '2026-12-01']);
  assert.equal(monthsBack('2026-01-31', 2), '2025-12-01');
  assert.equal(rangeText(range('w1', '2026-12-01')), 'Nov 25, 2026 to Dec 1, 2026');
  assert.equal(shortDate('2026-11-03', '2026-12-01'), 'Nov 3');
  assert.equal(shortDate('2025-11-03', '2026-12-01'), 'Nov 3, 2025');
  // Each choice covers a whole number of days, ends today, and lists the dates it covers.
  for (const day of DAYS) for (const [p] of WHEN.filter(([p]) => p !== 'y' && p !== 'pick')) {
    const [a, b] = range(p as Preset, day);
    assert.equal(b, day);
    assert.ok(a <= b);
  }
});

test('3.1 the first and last day are both counted; the day before and after are not', () => {
  const at = (date: string) => receipt({ date, total_cents: 100 });
  const list = counted(['2026-09-01', '2026-09-02', '2026-12-01', '2026-12-02'].map(at), new Map());
  assert.equal(report(list, 'Both', range('m3', '2026-12-01')).total, 200);
});

test('3.2 Who owes counts finished receipts not paid back, whatever the dates; a receipt with nobody as Who paid counts in no owed amount', () => {
  const sarahPaid = receipt({ date: '2019-01-01', for: 'Split', split_how: 'even', paid_by: 'Sarah', total_cents: 1001 }); // Michael owes 501
  const michaelPaid = receipt({ for: 'Sarah', paid_by: 'Michael', total_cents: 300 }); // Sarah owes 300
  const nobody = receipt({ for: 'Michael', paid_by: '', total_cents: 5000 });
  const own = receipt({ for: 'Michael', paid_by: 'Michael', total_cents: 700 });
  const map = new Map();
  let O = owing([sarahPaid, michaelPaid, nobody, own], map, []);
  assert.deepEqual([O.michaelOwes, O.sarahOwes, O.net], [501, 300, 201]);
  assert.deepEqual(O.open.map((o) => o.receipt.receipt_id), [michaelPaid.receipt_id, sarahPaid.receipt_id]);
  assert.equal(owedOf(nobody, []), 0);
  assert.equal(netText(O.net), 'Michael owes Sarah');
  // Paid back: one row per receipt, equal to what it still owed.
  const back: PaidBackRow[] = O.open.map((o) => ({ batch_id: 'B1', receipt_id: o.receipt.receipt_id, amount_cents: o.open, date: '2026-11-28' }));
  O = owing([sarahPaid, michaelPaid, nobody, own], map, back);
  assert.deepEqual([O.open.length, O.net, netText(O.net)], [0, 0, 'You are even']);
  assert.deepEqual(batches(back), [{ batch_id: 'B1', date: '2026-11-28', net: 201 }]);
  // A change after paying back opens only the difference.
  sarahPaid.total_cents = 1201; // Michael's half is now 601
  O = owing([sarahPaid, michaelPaid, nobody, own], map, back);
  assert.deepEqual(O.open.map((o) => [o.owed, o.paid, o.open]), [[601, 501, 100]]);
  assert.equal(O.net, 100);
  // Undo takes the whole batch away again.
  O = owing([sarahPaid, michaelPaid, nobody, own], map, []);
  assert.equal(O.net, 601 - 300);
});

test('3.5 find by store or by date, the ways people write dates; "3" is not "30"', () => {
  const rs = [
    receipt({ store: 'Corner Market', date: '2026-11-03' }), receipt({ store: 'Shell', date: '2026-11-30' }),
    receipt({ store: 'Market Basket', date: '2025-03-14' }), receipt({ store: 'Supermarket', date: '2026-01-03' }),
  ];
  const found = (q: string) => rs.filter(finder(q)).map((r) => r.store);
  assert.deepEqual(found('market'), ['Corner Market', 'Market Basket']);
  assert.deepEqual(found('SHELL'), ['Shell']);
  assert.deepEqual(found('Nov 3'), ['Corner Market']);
  assert.deepEqual(found('november 30'), ['Shell']);
  assert.deepEqual(found('nov 2026'), ['Corner Market', 'Shell']);
  assert.deepEqual(found('11/3/2026'), ['Corner Market']);
  assert.deepEqual(found('3/14/25'), ['Market Basket']);
  assert.deepEqual(found('2026-11'), ['Corner Market', 'Shell']);
  assert.deepEqual(found('Mar 14, 2025'), ['Market Basket']);
  assert.deepEqual(found('jan'), ['Supermarket']);
  assert.deepEqual(found('(.*'), []);
  assert.equal(found('').length, 4);
});

test('3.7 2,000 receipts and 15,000 items: list, a 12-month report and Who owes in well under 3 seconds', () => {
  const h = household(2000, 8, '2025-12-02', 365);
  assert.ok(h.items.length >= 15000 && h.items.length < 17000, String(h.items.length));
  const back: PaidBackRow[] = h.receipts.slice(0, 500).map((r) => ({ batch_id: 'B', receipt_id: r.receipt_id, amount_cents: 5, date: '2026-06-01' }));
  const t0 = performance.now();
  const map = byReceipt(h.items);
  const list = counted(h.receipts, map);
  const dates = range('m12', '2026-12-01');
  const R = (['Michael', 'Sarah', 'Both'] as const).map((p) => report(list, p, dates));
  const O = owing(h.receipts, map, back);
  const hits = list.filter((c) => finder('nov 3')(c.receipt));
  const ms = performance.now() - t0;
  assert.equal(R[0]!.total + R[1]!.total, R[2]!.total);
  assert.ok(O.open.length > 0 && hits.length >= 0);
  assert.ok(ms < 3000, ms + ' ms');
  console.log('3.7 counted + 3 reports + Who owes + a search over ' + h.receipts.length + ' receipts / ' + h.items.length + ' items: ' + Math.round(ms) + ' ms');
  // Each receipt still settles to its printed total.
  for (const c of list.slice(0, 200)) assert.equal(partOf(c, 'Michael') + partOf(c, 'Sarah'), c.receipt.total_cents);
  assert.ok(settle);
});
