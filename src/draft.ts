// What is being typed on a receipt form, before Save. Pure: no page, no storage.
import {
  FIRST_CATEGORY, formatMoney, missingParts, nextCategory, parseMoney, plainMoney, suggestedTotal,
  type Item, type Receipt, type ReceiptInput,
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
  /** What the form does not show, passed on untouched. */
  rest: Pick<ReceiptInput, 'for' | 'paid_by' | 'split_how' | 'michael_cents' | 'source'>;
  /** The saved version this typing started from. */
  based_on: string;
  /** Versions this form has sent, so a lost answer is not taken for the other person's change. */
  sent: string[];
};

export const blankItem = (rows: { category: string }[]): DraftItem =>
  ({ item_id: '', description: '', qty: null, amount: '', category: nextCategory(rows), for: 'Both', unsure: false, gone: false });

export function newDraft(receiptId: string, source: 'photo' | 'typed', date: string): Draft {
  return {
    receipt_id: receiptId, store: '', date, total: '', extra: '', items: [blankItem([])],
    rest: { for: '', paid_by: '', split_how: '', michael_cents: null, source }, based_on: '', sent: [],
  };
}

export function draftOf(r: Receipt, items: SavedItem[]): Draft {
  return {
    receipt_id: r.receipt_id, store: r.store, date: r.date, total: plainMoney(r.total_cents), extra: plainMoney(r.extra_cents),
    items: items.length
      ? items.map((i) => ({ item_id: i.item_id, description: i.description, qty: i.qty, amount: plainMoney(i.amount_cents), category: i.category || FIRST_CATEGORY, for: i.for, unsure: i.unsure, gone: false }))
      : [blankItem([])],
    rest: { for: r.for, paid_by: r.paid_by, split_how: r.split_how, michael_cents: r.michael_cents, source: r.source },
    based_on: r.revision, sent: [],
  };
}

const kept = (d: Draft) => d.items.filter((i) => !i.gone);
const asItem = (i: DraftItem, at: number): Item =>
  ({ item_id: i.item_id, line: at + 1, description: i.description.trim(), qty: i.qty, amount_cents: parseMoney(i.amount), category: i.category, for: i.for, unsure: i.unsure });

/** Nothing typed yet. The date does not count: a new form fills it in. */
export const isBlank = (d: Draft) =>
  ![d.store, d.total, d.extra].some((t) => t.trim()) && kept(d).every((i) => !i.description.trim() && !i.amount.trim());

/** The same typing, whatever was sent before. */
export const sameTyping = (a: Draft, b: Draft) => {
  const bare = (d: Draft) => JSON.stringify({ ...d, based_on: '', sent: [], items: kept(d) });
  return bare(a) === bare(b);
};

export const toSave = (d: Draft): { receipt: ReceiptInput; items: Item[] } => ({
  receipt: { receipt_id: d.receipt_id, date: d.date, store: d.store.trim(), total_cents: parseMoney(d.total), extra_cents: parseMoney(d.extra), ...d.rest },
  items: kept(d).filter((i) => i.description.trim() || i.amount.trim()).map(asItem),
});

export const isBadAmount = (text: string) => text.trim() !== '' && parseMoney(text) === null;
/** Amounts that cannot be saved because they are not money. */
export const badAmounts = (d: Draft) => [d.total, d.extra, ...kept(d).map((i) => i.amount)].filter(isBadAmount).length;

/** What "Use $X" fills in: only while the total is empty and an item has a price. */
export function offeredTotal(d: Draft): string | null {
  if (d.total.trim()) return null;
  const cents = suggestedTotal(kept(d).map(asItem), parseMoney(d.extra));
  return cents === null ? null : plainMoney(cents);
}
export const asDollars = (plain: string) => formatMoney(parseMoney(plain) ?? 0);

const WORDS = { total: 'the total', date: 'the date', checked: 'a look by one of you', unreadable: 'an amount that was changed in the Sheet' } as const;
/** What the form can still fill in. Whose it is and who paid arrive with the next slice of the form. */
export function stillMissing(r: Receipt): string[] {
  return missingParts(r).flatMap((m) => (m === 'for' || m === 'paid_by' ? [] : [WORDS[m]]));
}
