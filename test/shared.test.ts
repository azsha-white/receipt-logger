import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as shared from '../src/shared/receipts.js';
import type { Item, ReceiptInput } from '../src/shared/receipts.js';

const { parseMoney, formatMoney, plainMoney, isDay, settle, addsUp, suggestedTotal, nextCategory, statusOf, missingParts, newUlid, isUlid } = shared;

test('the backend copy of the shared rules is up to date (npm run sync-shared)', async () => {
  const { sharedCopy } = (await import(new URL('../scripts/sync-shared.mjs', import.meta.url).href)) as { sharedCopy: () => string };
  const copy = readFileSync(new URL('../apps-script/Shared.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(copy, sharedCopy());
  assert.equal(/^(import|export)\b/m.test(copy), false, 'Apps Script has no modules');
});

test('typed amounts', () => {
  const cases: [string, number | null][] = [
    ['', null], ['  ', null], ['12', 1200], ['12.', 1200], ['12.5', 1250], ['$1,234.56', 123456], ['.5', 50], ['-3', -300], ['3.00-', -300], ['−2.50', -250],
    ['12,50', 1250], ['0', 0], ['-0', 0], ['12.345', null], ['abc', null], ['1.2.3', null], ['--1', null], ['-', null], ['.', null], ['99999.99', 9999999], ['100000', null], ['1e3', null],
  ];
  for (const [text, cents] of cases) assert.equal(parseMoney(text), cents, JSON.stringify(text));
  assert.equal(formatMoney(123456), '$1,234.56');
  assert.equal(formatMoney(-5), '-$0.05');
  assert.equal(plainMoney(-123456), '-1234.56');
  assert.equal(plainMoney(null), '');
});

test('days', () => {
  for (const ok of ['2026-12-01', '2028-02-29']) assert.equal(isDay(ok), true);
  for (const bad of ['', '2026-02-29', '2026-13-01', '26-01-01', '2026-1-1', null, '0000-01-01']) assert.equal(isDay(bad), false);
});

const it = (amount_cents: number | null, who: 'Both' | 'Sarah' | 'Michael' = 'Both', category = 'Groceries'): Item => ({ item_id: '', line: 0, description: 'x', qty: null, amount_cents, category, for: who, unsure: false });
const r = (over: Partial<ReceiptInput>): ReceiptInput => ({ receipt_id: newUlid(0, Math.random), date: '2026-12-01', store: '', total_cents: 1000, extra_cents: null, for: 'Split', paid_by: 'Sarah', split_how: 'even', michael_cents: null, source: 'typed', ...over });

test('L2 a typed split outside 0..total counts as the nearest end and says Check split, never half and half', () => {
  const saved = (over: Partial<ReceiptInput>) => ({ ...r(over), checked_at: 'x', reading: '', added_at: '', updated_at: '', revision: '', unreadable: false });
  const cases: [Partial<ReceiptInput>, number, string][] = [
    [{ split_how: 'amount', michael_cents: 6000 }, 1000, 'Check split'],
    [{ split_how: 'amount', michael_cents: -1 }, 0, 'Check split'],
    [{ split_how: 'amount', michael_cents: 1000 }, 1000, 'Done'],
    [{ split_how: 'amount', michael_cents: 0 }, 0, 'Done'],
    [{ split_how: 'amount', michael_cents: 400 }, 400, 'Done'],
    [{ total_cents: -1000, split_how: 'amount', michael_cents: -1500 }, -1000, 'Check split'], // a refund
    [{ total_cents: -1000, split_how: 'amount', michael_cents: 5 }, 0, 'Check split'],
    [{ split_how: 'even', michael_cents: 6000 }, 500, 'Done'], // only a typed amount counts
    [{ for: 'Sarah', split_how: 'amount', michael_cents: 6000 }, 0, 'Done'],
  ];
  for (const [over, michael, status] of cases) {
    const s = settle(r(over), [it(400)]);
    assert.equal(s.michael, michael, JSON.stringify(over));
    assert.equal(addsUp(r(over), s), true);
    assert.equal(shared.splitOff(r(over)), status === 'Check split');
    assert.equal(statusOf(saved(over), [it(400)]), status === 'Done' && (over.total_cents ?? 1000) !== 400 ? 'Check prices' : status, JSON.stringify(over));
  }
  assert.equal(statusOf(saved({ split_how: 'amount', michael_cents: 6000 }), [it(1000)]), 'Check split');
  assert.equal(statusOf(saved({ split_how: 'amount', michael_cents: 6000, paid_by: '' }), [it(1000)]), 'Needs finishing');
});

test('1.9 Use $X is items plus tax and tip; nothing offered without a price', () => {
  assert.equal(suggestedTotal([it(400), it(750)], 100), 1250);
  assert.equal(suggestedTotal([it(400), it(-150)], null), 250);
  assert.equal(suggestedTotal([it(null)], 100), null);
  assert.equal(suggestedTotal([], null), null);
});

test('a new row starts with Groceries, then the category of the row above', () => {
  assert.equal(nextCategory([]), 'Groceries');
  assert.equal(nextCategory([{ category: 'Pets' }]), 'Pets');
});

test('money rules: tax by running total, Not matched, even, amount and by item', () => {
  const even = settle(r({ total_cents: 1001, extra_cents: 1 }), [it(333), it(333), it(334)]);
  assert.deepEqual([even.michael, even.sarah, even.not_matched, even.owed], [501, 500, 0, 501]);
  assert.equal(settle(r({ total_cents: 1001, paid_by: 'Michael' }), []).owed, -500);
  const off = settle(r({ for: 'Michael' }), [it(900)]);
  assert.deepEqual([off.lines[1].category, off.lines[1].value, off.michael], ['Not matched', 100, 1000]);
  const byItem = settle(r({ split_how: 'by_item', total_cents: 1000 }), [it(301), it(200, 'Sarah'), it(400, 'Michael')]);
  assert.deepEqual([byItem.michael, byItem.sarah], [151 + 400 + 50, 150 + 200 + 49]);
  assert.equal(settle(r({ split_how: 'amount', michael_cents: 250 }), [it(1000)]).michael, 250);
  assert.equal(settle(r({ split_how: 'amount', michael_cents: 2500 }), [it(1000)]).michael, 1000, 'does not fit: counts as the total (Check split)');
  assert.equal(settle(r({ total_cents: 0 }), [it(500), it(-500)]).michael, 0);
});

test('money rules always add up: random receipts with minus lines, minus and zero totals', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  for (let n = 0; n < 10000; n++) {
    const items = Array.from({ length: int(0, 12) }, () => it(int(0, 9) ? int(-500, 5000) : null, (['Both', 'Sarah', 'Michael'] as const)[int(0, 2)]));
    const total = int(0, 5) ? int(-2000, 20000) : 0;
    const rec = r({
      total_cents: total, extra_cents: int(0, 2) ? int(-100, 900) : null,
      for: (['Michael', 'Sarah', 'Split'] as const)[int(0, 2)], split_how: (['even', 'amount', 'by_item'] as const)[int(0, 2)],
      paid_by: (['Michael', 'Sarah'] as const)[int(0, 1)], michael_cents: int(Math.min(0, total), Math.max(0, total)),
    });
    const s = settle(rec, items);
    assert.ok(addsUp(rec, s), JSON.stringify({ rec, items }));
    for (const l of s.lines) assert.ok(Object.is(l.michael, l.michael + 0) && Number.isInteger(l.michael) && Number.isInteger(l.sarah));
  }
});

test('1.10 status: what is missing, and that only finished receipts count', () => {
  const full = { ...r({ total_cents: 900 }), checked_at: 'x', reading: '', added_at: '', updated_at: '', revision: '', unreadable: false };
  assert.equal(statusOf(full, [it(900)]), 'Done');
  assert.equal(statusOf(full, [it(800)]), 'Check prices');
  assert.equal(statusOf({ ...full, total_cents: null }, []), 'Needs finishing');
  assert.equal(statusOf({ ...full, checked_at: '' }, []), 'Needs finishing');
  assert.deepEqual(missingParts({ ...full, total_cents: null, date: '', for: '', paid_by: '', checked_at: '', unreadable: true }), ['total', 'date', 'for', 'paid_by', 'checked', 'unreadable']);
});

test('ids', () => {
  const a = newUlid(Date.now(), Math.random);
  assert.ok(isUlid(a));
  assert.ok(newUlid(1, () => 0) < newUlid(2, () => 0));
  for (const bad of ['', 'x', a.toLowerCase(), a + '0', 5, null]) assert.equal(isUlid(bad), false);
});
