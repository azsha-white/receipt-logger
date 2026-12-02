// Reports, Who owes and Find, worked out from the list alone. Pure: no page, no storage, so it can be tested.
import { NOT_MATCHED, owedOf, settle, statusOf, type Item, type Receipt } from './shared/receipts.js';

export type Person = 'Michael' | 'Sarah' | 'Both';
export type Preset = 'w1' | 'w2' | 'm1' | 'm2' | 'm3' | 'm12' | 'y' | 'pick';
export const WHEN: [Preset, string][] = [
  ['w1', 'Last week'], ['w2', 'Last 2 weeks'], ['m1', 'Last month'], ['m2', 'Last 2 months'], ['m3', 'Last 3 months'],
  ['m12', 'Last 12 months'], ['y', 'Last year'], ['pick', 'Pick your own dates'],
];
export const isPreset = (v: string): v is Preset => WHEN.some(([k]) => k === v);

// ---- dates, as YYYY-MM-DD text: no clocks or time zones

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ms = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const addDays = (d: string, n: number) => new Date(ms(d) + n * 864e5).toISOString().slice(0, 10);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The day after the same day n months before (the month's last day when it is shorter): "last month" on Mar 31 starts Mar 1. */
export function monthsBack(today: string, n: number): string {
  let y = +today.slice(0, 4);
  let m = +today.slice(5, 7) - n;
  while (m < 1) { m += 12; y--; }
  const d = Math.min(+today.slice(8, 10), lastDay(y, m));
  return addDays(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, 1);
}

/** First and last day of a date choice, both counted. "Last N" ends today; "Last year" is last January to December. */
export function range(preset: Preset, today: string, from = '', to = ''): [string, string] {
  if (preset === 'pick') {
    const a = from || today;
    const b = to || today;
    return a <= b ? [a, b] : [b, a];
  }
  if (preset === 'y') {
    const y = +today.slice(0, 4) - 1;
    return [`${y}-01-01`, `${y}-12-31`];
  }
  const n = +preset.slice(1);
  return [preset[0] === 'w' ? addDays(today, 1 - 7 * n) : monthsBack(today, n), today];
}

/** "Nov 3" this year, "Nov 3, 2025" another year. */
export const shortDate = (d: string, today: string) =>
  MONTHS[+d.slice(5, 7) - 1]!.slice(0, 3) + ' ' + +d.slice(8, 10) + (d.slice(0, 4) === today.slice(0, 4) ? '' : ', ' + d.slice(0, 4));
/** "Nov 3, 2026". */
export const mediumDate = (d: string) => MONTHS[+d.slice(5, 7) - 1]!.slice(0, 3) + ' ' + +d.slice(8, 10) + ', ' + d.slice(0, 4);
/** "November 3, 2026". */
export const longDate = (d: string) => MONTHS[+d.slice(5, 7) - 1]! + ' ' + +d.slice(8, 10) + ', ' + d.slice(0, 4);
export const rangeText = ([a, b]: [string, string]) => mediumDate(a) + ' to ' + mediumDate(b);

// ---- what counts

export type Counted = { receipt: Receipt; items: Item[]; s: ReturnType<typeof settle> };
/** Items of every receipt, gathered once: looking them up one receipt at a time is slow with thousands. */
export function byReceipt<T extends { receipt_id: string }>(items: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of items) {
    const list = out.get(it.receipt_id);
    if (list) list.push(it);
    else out.set(it.receipt_id, [it]);
  }
  for (const list of out.values()) list.sort((a, b) => ((a as { line?: number }).line ?? 0) - ((b as { line?: number }).line ?? 0));
  return out;
}

/** Finished receipts with their split worked out, newest first. A receipt that needs finishing counts nowhere. */
export function counted(receipts: Receipt[], items: Map<string, Item[]>): Counted[] {
  const out: Counted[] = [];
  for (const receipt of receipts) {
    const its = items.get(receipt.receipt_id) ?? [];
    if (statusOf(receipt, its) === 'Needs finishing') continue;
    out.push({ receipt, items: its, s: settle(receipt, its) });
  }
  return out.sort((a, b) => (a.receipt.date < b.receipt.date ? 1 : a.receipt.date > b.receipt.date ? -1 : a.receipt.added_at < b.receipt.added_at ? 1 : -1));
}

export const partOf = (c: Counted, p: Person) => (p === 'Michael' ? c.s.michael : p === 'Sarah' ? c.s.sarah : c.receipt.total_cents ?? 0);
const lineOf = (l: Counted['s']['lines'][number], p: Person) => (p === 'Michael' ? l.michael : p === 'Sarah' ? l.sarah : l.value);

export type CategoryLine = { receipt: Receipt; name: string; cents: number };
export type Report = { total: number; receipts: { c: Counted; cents: number }[]; categories: { name: string; cents: number; lines: CategoryLine[] }[] };

/** One person's (or both together) spending between two days: one total, then categories, then the items in each. */
export function report(list: Counted[], p: Person, [a, b]: [string, string]): Report {
  const cats = new Map<string, { name: string; cents: number; lines: CategoryLine[] }>();
  const receipts: Report['receipts'] = [];
  let total = 0;
  for (const c of list) {
    const d = c.receipt.date;
    if (d < a || d > b) continue;
    const cents = partOf(c, p);
    if (cents) receipts.push({ c, cents });
    total += cents;
    for (const l of c.s.lines) {
      const v = lineOf(l, p);
      if (!v) continue;
      let cat = cats.get(l.category);
      if (!cat) cats.set(l.category, cat = { name: l.category, cents: 0, lines: [] });
      cat.cents += v;
      cat.lines.push({ receipt: c.receipt, name: l.item ? l.item.description || 'Item' : NOT_MATCHED, cents: v });
    }
  }
  const categories = [...cats.values()].filter((c) => c.cents !== 0 || c.lines.length).sort((x, y) => y.cents - x.cents || (x.name < y.name ? -1 : 1));
  return { total, receipts, categories };
}

// ---- who owes whom (DATA.md rules 7 and 8)

export type PaidBackRow = { batch_id: string; receipt_id: string; amount_cents: number; date: string };
export type Open = { receipt: Receipt; owed: number; paid: number; open: number };
export type Owing = { open: Open[]; michaelOwes: number; sarahOwes: number; net: number };

/** Every receipt not paid back yet, whatever the dates. net is plus when Michael owes Sarah. */
export function owing(receipts: Receipt[], items: Map<string, Item[]>, paidBack: PaidBackRow[]): Owing {
  const paid = new Map<string, number>();
  for (const p of paidBack) paid.set(p.receipt_id, (paid.get(p.receipt_id) ?? 0) + p.amount_cents);
  const open: Open[] = [];
  for (const receipt of receipts) {
    const owed = owedOf(receipt, items.get(receipt.receipt_id) ?? []);
    const back = paid.get(receipt.receipt_id) ?? 0;
    if (owed - back !== 0 && statusOf(receipt, items.get(receipt.receipt_id) ?? []) !== 'Needs finishing') open.push({ receipt, owed, paid: back, open: owed - back });
  }
  open.sort((a, b) => (a.receipt.date < b.receipt.date ? 1 : a.receipt.date > b.receipt.date ? -1 : 0));
  const michaelOwes = open.reduce((n, o) => n + Math.max(0, o.open), 0);
  const sarahOwes = open.reduce((n, o) => n + Math.max(0, -o.open), 0);
  return { open, michaelOwes, sarahOwes, net: michaelOwes - sarahOwes };
}

export const netText = (net: number) => (net > 0 ? 'Michael owes Sarah' : net < 0 ? 'Sarah owes Michael' : 'You are even');

export type Batch = { batch_id: string; date: string; net: number };
/** Each "Mark as paid back", oldest first. Rows of a deleted receipt went with it. */
export function batches(paidBack: PaidBackRow[]): Batch[] {
  const by = new Map<string, Batch>();
  for (const p of paidBack) {
    const b = by.get(p.batch_id) ?? { batch_id: p.batch_id, date: p.date, net: 0 };
    b.net += p.amount_cents;
    by.set(p.batch_id, b);
  }
  return [...by.values()].sort((a, b) => (a.batch_id < b.batch_id ? -1 : 1));
}

// ---- find a place or a date

/** Everything a receipt can be found by: the store, and its date written the ways people write dates. */
export function hay(r: Receipt): string {
  const parts = [r.store];
  if (r.date) {
    const [y, m, d] = r.date.split('-').map(Number) as [number, number, number];
    for (const name of [MONTHS[m - 1]!, MONTHS[m - 1]!.slice(0, 3)]) parts.push(`${name} ${d} ${y}`, `${name} ${y}`);
    parts.push(r.date, `${m}/${d}/${y}`, `${m}/${d}/${String(y).slice(2)}`, `${m}/${y}`);
  }
  return parts.join(' | ').toLowerCase();
}

/** A matcher for what was typed: from the start of a word, and "3" does not find "30". */
export function finder(typed: string): (r: Receipt) => boolean {
  const q = typed.toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q) return () => true;
  const re = new RegExp('(^|[^a-z0-9])' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (/\d$/.test(q) ? '(?!\\d)' : ''));
  return (r) => re.test(hay(r));
}
