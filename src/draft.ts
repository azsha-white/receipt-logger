// What is being typed on a receipt form, before Save. Pure: no page, no storage.
import {
  applyLearned, difference, learnedItems, learnKey, storeKey, FIRST_CATEGORY, formatMoney, missingParts, nextCategory, parseMoney, plainMoney, settle, suggestedFix, suggestedTotal,
  type Item, type LearnedRule, type Payer, type Receipt, type ReceiptInput, type Whose,
} from './shared/receipts.js';
import type { SavedItem } from './client.ts';

export type DraftItem = Omit<Item, 'line' | 'amount_cents'> & { amount: string; /** Deleted; Undo brings it back until Save. */ gone: boolean };
export type Draft = {
  receipt_id: string;
  store: string;
  date: string;
  total: string;
  extra: string;
  items: DraftItem[];
  /** Whose it is, the split and who paid: picked, not typed. */
  rest: Pick<ReceiptInput, 'for' | 'paid_by' | 'split_how' | 'michael_cents' | 'source'>;
  /** A person picked who paid, so nothing fills it in any more. */
  payer_set?: boolean;
  /** The reading this typing already has in it. */
  read_at?: string;
  /** The saved version this typing started from. */
  based_on: string;
  /**
   * Boxes filled in from an earlier fix at this store (the Learned tab), each with what was read there, so the form
   * can mark them and put the reading back. A box typed in loses its mark.
   */
  learned?: { store?: string; items?: Record<string, { name?: string; category?: string }>; /** The store the item fills are of. */ at?: string };
  /** Versions this form has sent, so a lost answer is not taken for the other person's change. */
  sent: string[];
  /** A date this device read from 0s printed faintly (read as 8 or 9) and put right: shown marked until typed over. */
  date_check?: string;
  /** The total as read from the photo, while that reading is not saved yet: only that total can be called misread. */
  total_read?: string;
};

export const blankItem = (rows: { category: string }[]): DraftItem =>
  ({ item_id: '', description: '', qty: null, amount: '', category: nextCategory(rows), for: 'Both', unsure: false, gone: false });

export function newDraft(receiptId: string, source: 'photo' | 'typed', date: string): Draft {
  return {
    receipt_id: receiptId, store: '', date, total: '', extra: '', items: [blankItem([])],
    rest: { for: '', paid_by: '', split_how: '', michael_cents: null, source }, payer_set: false, based_on: '', sent: [],
  };
}

/** How the reading went, whichever reader it was: 'ok', 'partly', 'failed', 'off' or ''. */
export const readStatus = (r: Receipt) => r.reading.replace(/^phone-/, '');
/** Which reader filled this receipt in: '' while none did. */
export const readBy = (r: Receipt): 'phone' | 'claude' | '' =>
  readStatus(r) !== 'ok' && readStatus(r) !== 'partly' ? '' : r.reading.startsWith('phone-') ? 'phone' : 'claude';

/** Which reading filled this receipt in: '' while there is none. */
export const readingOf = (r: Receipt) => (readBy(r) ? r.updated_at : '');

/** The day a receipt was added, on this device's calendar. '' when that is not known. */
export function dayAdded(r: Receipt): string {
  const t = new Date(r.added_at);
  if (Number.isNaN(t.getTime())) return '';
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
/**
 * Read, not saved yet, and the reader found no date (some receipts print none). The form then starts from the day it
 * was added (receipts are logged quickly) and marks it to be checked. Never a date guessed from other numbers.
 */
export const noDateRead = (r: Receipt) => !r.checked_at && !!readBy(r) && !r.date && !!dayAdded(r);

/**
 * A date put right from a faint print (0 read as 8 or 9) is never sent as read: the Sheet gets no date, so every other
 * device starts from the day added, marked. The phone that read it keeps the date it put right, for that same
 * reading only, and the form starts from it marked "check the date".
 */
export type MendedDate = { date: string; at: string };
export function withMendedDate(d: Draft, r: Receipt, mended: MendedDate | undefined): Draft {
  if (!mended || mended.at !== readingOf(r) || !noDateRead(r) || d.date !== dayAdded(r)) return d;
  d.date = mended.date;
  d.date_check = mended.date;
  return d;
}

export function draftOf(r: Receipt, items: SavedItem[]): Draft {
  return {
    receipt_id: r.receipt_id, store: r.store, date: r.date || (noDateRead(r) ? dayAdded(r) : ''), total: plainMoney(r.total_cents), extra: plainMoney(r.extra_cents),
    items: items.length
      ? items.map((i) => ({ item_id: i.item_id, description: i.description, qty: i.qty, amount: plainMoney(i.amount_cents), category: i.category || FIRST_CATEGORY, for: i.for, unsure: i.unsure, gone: false }))
      : [blankItem([])],
    rest: { for: r.for, paid_by: r.paid_by, split_how: r.split_how, michael_cents: r.michael_cents, source: r.source },
    payer_set: r.paid_by !== '', read_at: readingOf(r), based_on: r.revision, sent: [],
    ...(!r.checked_at && readingOf(r) && r.total_cents !== null ? { total_read: plainMoney(r.total_cents) } : {}),
  };
}

export const kept = (d: Draft) => d.items.filter((i) => !i.gone);
const asItem = (i: DraftItem, at: number): Item =>
  ({ item_id: i.item_id, line: at + 1, description: i.description.trim(), qty: i.qty, amount_cents: parseMoney(i.amount), category: i.category, for: i.for, unsure: i.unsure });

const noItems = (d: Draft) => d.items.every((i) => !i.gone && !i.description.trim() && !i.amount.trim());

/** Nothing typed or picked yet. The date does not count: a new form fills it in. */
export const isBlank = (d: Draft) =>
  !d.rest.for && !d.payer_set && ![d.store, d.total, d.extra].some((t) => t.trim()) && kept(d).every((i) => !i.description.trim() && !i.amount.trim());

/** The same typing, whatever was sent before. */
export const sameTyping = (a: Draft, b: Draft) => {
  const bare = (d: Draft) => JSON.stringify({ ...d, based_on: '', sent: [], read_at: undefined, payer_set: undefined, learned: undefined, date_check: undefined, total_read: undefined, items: kept(d) });
  return bare(a) === bare(b);
};

export const toSave = (d: Draft): { receipt: ReceiptInput; items: Item[] } => ({
  receipt: { receipt_id: d.receipt_id, date: d.date, store: d.store.trim(), total_cents: parseMoney(d.total), extra_cents: parseMoney(d.extra), ...d.rest,
    ...(d.rest.for === 'Split' ? {} : { split_how: '' as const, michael_cents: null }) },
  items: kept(d).filter((i) => i.description.trim() || i.amount.trim()).map(asItem),
});

export const isBadAmount = (text: string) => text.trim() !== '' && parseMoney(text) === null;
/** Why a typed amount cannot be kept, or '' when it can (blank is fine). Bug hunt L-A: said next to the box. */
export function amountProblem(text: string): string {
  if (!isBadAmount(text)) return '';
  const m = /^-?(\d*)(?:\.(\d*))?-?$/.exec(text.replace(/[\s$,]/g, '').replace(/−/g, '-'));
  if (m && m[1]!.length > 5) return 'Too large: $99,999.99 at most.';
  if (m && (m[2] ?? '').length > 2) return 'Use 2 decimals at most, like 10.05.';
  return 'Not an amount. Type it like 12.50.';
}
/** Amounts that cannot be saved because they are not money. */
export const badAmounts = (d: Draft) => [d.total, d.extra, ...kept(d).map((i) => i.amount)].filter(isBadAmount).length;

/**
 * True when the Sheet already has this typing, saved by this form (bug hunt L-C: a reload just after Save, before its
 * answer came, kept the draft). Anything typed after, or a version from elsewhere, keeps it.
 */
export function savedAlready(d: Draft, r: Receipt, items: readonly Item[]): boolean {
  if (!r.checked_at || !d.sent.includes(r.revision)) return false;
  const body = toSave(d);
  const keys = ['date', 'store', 'total_cents', 'extra_cents', 'for', 'paid_by', 'split_how', 'michael_cents'] as const;
  const line = (i: Item) => JSON.stringify([i.description, i.amount_cents, i.qty, i.category, i.for]);
  return keys.every((k) => body.receipt[k] === r[k]) && body.items.map(line).join('\n') === items.map(line).join('\n');
}

/** What "Use $X" fills in: only while the total is empty and an item has a price. */
export function offeredTotal(d: Draft): string | null {
  if (d.total.trim()) return null;
  const cents = suggestedTotal(kept(d).map(asItem), parseMoney(d.extra));
  return cents === null ? null : plainMoney(cents);
}
/**
 * A total read far too big: ten times or more what the items, tax and tip come to, with their digits in it in order
 * (37.70 read as 37170.00). Then what they come to is offered as the total, and no item is offered a fix.
 * Only while the total box still holds what was read from the photo: never a total a person typed (gate R1).
 */
export function misreadTotal(d: Draft): string | null {
  const T = parseMoney(d.total);
  if (T === null || d.total_read === undefined || T !== parseMoney(d.total_read)) return null;
  const sum = suggestedTotal(kept(d).map(asItem), parseMoney(d.extra));
  if (T === null || sum === null || sum <= 0 || T < sum * 10) return null;
  const digits = (c: number) => String(c);
  let at = 0;
  for (const ch of digits(T)) if (ch === digits(sum)[at]) at++;
  return at === digits(sum).length ? plainMoney(sum) : null;
}
export const asDollars = (plain: string) => formatMoney(parseMoney(plain) ?? 0);

// ---- what a photo was read as, arriving while someone may be typing

/**
 * Put a reading into typing that is under way. Only what the person has not touched is filled in: boxes that are empty or
 * still hold what was there before.
 */
export function fillFromReading(d: Draft, old: Draft, read: Draft): void {
  for (const key of ['store', 'date', 'total', 'extra'] as const) if (!d[key].trim() || d[key] === old[key]) d[key] = read[key];
  d.date_check = read.date_check && d.date === read.date_check ? read.date_check : undefined;
  if (noItems(d) || JSON.stringify(kept(d)) === JSON.stringify(old.items)) d.items = read.items;
  d.read_at = read.read_at ?? '';
  d.total_read = read.total_read;
  // The learned marks go with the boxes that took the reading.
  const marks: NonNullable<Draft['learned']> = {};
  if (read.learned?.store !== undefined && d.store === read.store) marks.store = read.learned.store;
  if (read.learned?.items && d.items === read.items) { marks.items = read.learned.items; marks.at = read.learned.at; }
  d.learned = marks.store !== undefined || marks.items ? marks : undefined;
}

// ---- what earlier fixes fill in (learn from corrections)

/**
 * The form of a receipt as it opens: draftOf, and while it is a reading nobody saved yet, the store, item names and
 * categories that were fixed before at this store, each marked with what was read. Never amounts, dates, whose it is,
 * who paid or the split.
 */
export function readDraft(r: Receipt, items: SavedItem[], rules: LearnedRule[], categories?: string[]): Draft {
  const d = draftOf(r, items);
  if (r.checked_at || !readBy(r) || !rules.length) return d;
  const fill = applyLearned(r.store, items, rules, categories);
  const marks: NonNullable<Draft['learned']> = {};
  if (fill.store) { d.store = fill.store.use; marks.store = fill.store.read; }
  for (const it of d.items) {
    const f = fill.items[it.item_id];
    if (!f) continue;
    const m: { name?: string; category?: string } = {};
    if (f.name) { it.description = f.name.use; m.name = f.name.read; }
    if (f.category) { it.category = f.category.use; m.category = f.category.read; }
    (marks.items ??= {})[it.item_id] = m;
  }
  if (marks.items) marks.at = fill.store?.use ?? r.store;
  if (marks.store !== undefined || marks.items) d.learned = marks;
  return d;
}

/**
 * The store box now says another store than the one the item fills came from (gate L17): those names and categories
 * go back to what was read, and the rules of the store now in the box fill in, only into items nobody typed in.
 * read: the items as read, or null when the receipt is no unsaved reading. True when an item changed.
 */
export function storeChanged(d: Draft, read: SavedItem[] | null, rules: LearnedRule[], categories?: string[]): boolean {
  let changed = false;
  const marks = d.learned?.items;
  if (marks && storeKey(d.store) !== storeKey(d.learned?.at ?? '')) {
    for (const it of d.items) {
      const m = marks[it.item_id];
      if (!m) continue;
      if (m.name !== undefined) it.description = m.name;
      if (m.category !== undefined) it.category = m.category;
    }
    delete d.learned!.items;
    delete d.learned!.at;
    if (d.learned!.store === undefined) delete d.learned;
    changed = true;
  }
  if (d.learned?.items || !read || !rules.length || !learnKey(d.store)) return changed;
  const asRead = new Map(read.map((i) => [i.item_id, i]));
  const untouched = d.items.filter((it) => !it.gone && asRead.get(it.item_id)?.description === it.description && asRead.get(it.item_id)?.category === it.category);
  const fill = learnedItems(d.store, untouched, rules, categories);
  const items: NonNullable<NonNullable<Draft['learned']>['items']> = {};
  for (const it of untouched) {
    const f = fill[it.item_id];
    if (!f) continue;
    const m: { name?: string; category?: string } = {};
    if (f.name) { it.description = f.name.use; m.name = f.name.read; }
    if (f.category) { it.category = f.category.use; m.category = f.category.read; }
    items[it.item_id] = m;
  }
  if (!Object.keys(items).length) return changed;
  d.learned = { ...d.learned, items, at: d.store };
  return true;
}

export type LearnedBox = 'store' | 'name' | 'category';
/** What was read in a box that was filled in from an earlier fix, or undefined when it is not marked. */
export function readBefore(d: Draft, box: LearnedBox, it?: DraftItem): string | undefined {
  if (box === 'store') return d.learned?.store;
  return it ? d.learned?.items?.[it.item_id]?.[box] : undefined;
}
/** The box was typed in: it is no longer a learned fill. */
export function dropMark(d: Draft, box: LearnedBox, it?: DraftItem): void {
  if (!d.learned) return;
  if (box === 'store') delete d.learned.store;
  else if (it && d.learned.items?.[it.item_id]) {
    delete d.learned.items[it.item_id]![box];
    if (!Object.keys(d.learned.items[it.item_id]!).length) delete d.learned.items[it.item_id];
    if (!Object.keys(d.learned.items).length) { delete d.learned.items; delete d.learned.at; }
  }
  if (d.learned.store === undefined && !d.learned.items) delete d.learned;
}
/** "Use what was read": the reading goes back in the box and its mark goes. Saved like that, the rule is forgotten. */
export function useRead(d: Draft, box: LearnedBox, it?: DraftItem): void {
  const was = readBefore(d, box, it);
  if (was === undefined) return;
  if (box === 'store') d.store = was;
  else if (it && box === 'name') it.description = was;
  else if (it) it.category = was;
  dropMark(d, box, it);
}
/** How many boxes are filled in from earlier fixes. */
export function learnedCount(d: Draft): number {
  const items = d.learned?.items ?? {};
  const live = new Set(kept(d).map((i) => i.item_id));
  return (d.learned?.store !== undefined ? 1 : 0) +
    Object.entries(items).reduce((n, [id, m]) => n + (live.has(id) ? Object.keys(m).length : 0), 0);
}

// ---- whose it is, the split, who paid

/** The split of what is typed so far. Nothing is settled until there is a total. */
export function moneyOf(d: Draft) {
  const { receipt, items } = toSave(d);
  return { receipt, items, diff: difference(receipt, items), settled: receipt.total_cents === null ? null : settle(receipt, items) };
}

export const hasItems = (d: Draft) => kept(d).some((i) => i.description.trim() || i.amount.trim());

/** The line a misreading is most likely in, when there is exactly one. */
export function doubtfulItem(d: Draft): DraftItem | null {
  if (misreadTotal(d) !== null) return null;
  const rows = kept(d);
  const fix = suggestedFix(rows.map(asItem), moneyOf(d).diff);
  return fix ? rows[fix.index]! : null;
}
/** The price that would make everything add up, as typed text. Null when it adds up already. */
export function fixFor(d: Draft, it: DraftItem): string | null {
  const { diff } = moneyOf(d);
  const cents = diff ? (parseMoney(it.amount) ?? 0) + diff : null;
  return cents === null || parseMoney(plainMoney(cents)) !== cents ? null : plainMoney(cents);
}

/** Who paid starts as the person whose receipt it is, until someone picks. A split starts with nobody: nothing is assumed. */
export function pickWhose(d: Draft, whose: Exclude<Whose, ''>): void {
  d.rest.for = whose;
  if (whose === 'Split' && !d.rest.split_how) d.rest.split_how = 'even';
  if (!d.payer_set) d.rest.paid_by = whose === 'Split' ? '' : whose;
}
/** Save waits for Who paid, and for nothing else. */
export const needsPayer = (d: Draft) => !d.rest.paid_by;

export function pickPayer(d: Draft, who: Payer): void {
  d.rest.paid_by = who;
  d.payer_set = true;
}
export function backToEven(d: Draft): void {
  Object.assign(d.rest, { split_how: 'even', michael_cents: null });
  d.items.forEach((i) => { i.for = 'Both'; });
}
/** One person's part, typed. False when it cannot be: then it is half and half again. */
/**
 * One part of a split typed in. False when it is not an amount (half and half again) or is outside 0..total:
 * then it is kept as typed, counts as the nearest end, and the receipt says Check split, as the script does.
 */
export function typePart(d: Draft, who: Exclude<Payer, ''>, text: string): boolean {
  const T = parseMoney(d.total);
  const v = parseMoney(text);
  d.items.forEach((i) => { i.for = 'Both'; });
  if (T === null || v === null) {
    Object.assign(d.rest, { split_how: 'even', michael_cents: null });
    return false;
  }
  Object.assign(d.rest, { split_how: 'amount', michael_cents: who === 'Michael' ? v : T - v });
  return !partTooBig(d);
}
export function giveItem(d: Draft, it: DraftItem, who: DraftItem['for']): void {
  it.for = who;
  const any = kept(d).some((i) => i.for !== 'Both');
  Object.assign(d.rest, { split_how: any ? 'by_item' : 'even', michael_cents: null });
}
/** True when the amount typed earlier no longer fits the total, so the split is half and half. */
export function partTooBig(d: Draft): boolean {
  const T = parseMoney(d.total);
  const m = d.rest.michael_cents;
  return d.rest.for === 'Split' && d.rest.split_how === 'amount' && T !== null && m !== null && (m < Math.min(0, T) || m > Math.max(0, T));
}

const WORDS = { total: 'the total', date: 'the date', for: 'whose it is', paid_by: 'who paid', checked: 'a look by one of you', unreadable: 'an amount that was changed in the Sheet' } as const;
/** What still has to be filled in, in words. */
export function stillMissing(r: Receipt): string[] {
  return missingParts(r).map((m) => WORDS[m]);
}
