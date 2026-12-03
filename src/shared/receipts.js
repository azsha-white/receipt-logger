// @ts-check
// Pure rules shared by the page and the Apps Script backend: money, status, dates, cleaning of typed values.
// Plain JavaScript, no imports, no browser or Google services. The backend runs a generated copy of this file:
// after editing, run "npm run sync-shared" (a test fails while the two differ).

/**
 * @typedef {'' | 'Michael' | 'Sarah' | 'Split'} Whose
 * @typedef {'' | 'Michael' | 'Sarah'} Payer
 * @typedef {'' | 'even' | 'amount' | 'by_item'} SplitHow
 * @typedef {{ receipt_id: string, date: string, store: string, total_cents: number | null, extra_cents: number | null,
 *   for: Whose, paid_by: Payer, split_how: SplitHow, michael_cents: number | null, source: 'photo' | 'typed' }} ReceiptInput
 * @typedef {ReceiptInput & { checked_at: string, reading: string, added_at: string, updated_at: string, revision: string,
 *   unreadable: boolean }} Receipt
 * @typedef {{ item_id: string, line: number, description: string, qty: number | null, amount_cents: number | null,
 *   category: string, for: 'Both' | 'Sarah' | 'Michael', unsure: boolean }} Item
 * @typedef {{ photo_id: string, receipt_id: string, order: number, mime: string, saved: boolean }} PhotoEntry
 */

/** Default categories: [name, keywords]. The household can edit the Sheet's Categories tab. */
export const DEFAULT_CATEGORIES = [
  ['Groceries', 'supermarket, grocery, produce, dairy, meat, bakery'],
  ['Dining', 'restaurant, cafe, coffee, takeout, delivery, bar'],
  ['Household', 'cleaning, paper towels, detergent, hardware, kitchen'],
  ['Health', 'pharmacy, prescription, vitamins, doctor, dental'],
  ['Transport', 'gas, fuel, parking, toll, transit, rideshare'],
  ['Entertainment', 'movies, games, streaming, books, events'],
  ['Clothing', 'apparel, shoes, clothes'],
  ['Kids', 'school, toys, diapers, childcare'],
  ['Pets', 'pet food, vet, litter'],
  ['Gifts', 'gift, gift card, flowers'],
  ['Utilities', 'electric, water, internet, phone'],
  ['Other', ''],
];

/** The category of the line that holds a difference between the printed total and the items. Reserved. */
export const NOT_MATCHED = 'Not matched';
export const FIRST_CATEGORY = 'Groceries';

/** No amount over 99,999.99. */
export const MAX_CENTS = 9999999;
export const MAX_ITEMS = 500;
/** Largest photo the app will store, in bytes. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

// ---- ids

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * ULID: 10 characters of millisecond time, then 16 random ones.
 * @param {number} nowMs
 * @param {() => number} randomFn returns [0, 1)
 */
export function newUlid(nowMs, randomFn) {
  let t = Math.floor(nowMs);
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ULID_ALPHABET.charAt(t % 32) + time;
    t = Math.floor(t / 32);
  }
  let rand = '';
  for (let j = 0; j < 16; j++) rand += ULID_ALPHABET.charAt(Math.floor(randomFn() * 32));
  return time + rand;
}

/** @param {unknown} v */
export function isUlid(v) {
  return typeof v === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(v);
}

// ---- money, in whole cents

/**
 * Read a typed amount: "12.5", "$1,234.56", "-3.00", "3.00-". Null when it is empty or not an amount.
 * @param {unknown} text
 * @returns {number | null}
 */
export function parseMoney(text) {
  let s = String(text === null || text === undefined ? '' : text).replace(/[\s$]/g, '').replace(/−/g, '-');
  if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.'); // a phone keypad with a decimal comma
  s = s.replace(/,(?=\d{3}(\D|$))/g, '');
  const m = /^(-?)(\d{0,5})(?:\.(\d{0,2}))?(-?)$/.exec(s);
  if (!m || (!m[2] && !m[3]) || (m[1] && m[4])) return null;
  const cents = Number(m[2] || 0) * 100 + Number((m[3] || '').padEnd(2, '0'));
  return (m[1] || m[4]) && cents ? -cents : cents;
}

/** @param {number} cents */
export function formatMoney(cents) {
  const a = Math.abs(cents);
  return (cents < 0 ? '-' : '') + '$' + String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+$)/g, ',') + '.' + String(a % 100).padStart(2, '0');
}

/** For an input box: no dollar sign or commas. @param {number | null} cents */
export function plainMoney(cents) {
  return cents === null ? '' : formatMoney(cents).replace(/[$,]/g, '');
}

/** @param {unknown} v */
function centsOrNull(v) {
  return typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= MAX_CENTS ? v : null;
}

/** @param {{ amount_cents: number | null }[]} items */
export function itemsSum(items) {
  return items.reduce((n, i) => n + (i.amount_cents || 0), 0);
}

/**
 * What "Use $X" offers for an empty total: items plus tax and tip. Null when no item has a price.
 * @param {{ amount_cents: number | null }[]} items
 * @param {number | null} extraCents
 */
export function suggestedTotal(items, extraCents) {
  if (!items.some((i) => i.amount_cents !== null)) return null;
  return centsOrNull(itemsSum(items) + (extraCents || 0));
}

// ---- dates

/** @param {unknown} v "YYYY-MM-DD", a real calendar day */
export function isDay(v) {
  const m = typeof v === 'string' ? /^(\d{4})-(\d\d)-(\d\d)$/.exec(v) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v && Number(m[1]) >= 1900;
}

// ---- cleaning what a person typed (never a reason to refuse a save)

/** One line of plain text. @param {unknown} v @param {number} max */
export function cleanText(v, max) {
  return String(v === null || v === undefined ? '' : v).replace(/[\s\u0000-\u001f]+/g, ' ').trim().slice(0, max);
}

/**
 * @template {string} T
 * @param {unknown} v
 * @param {readonly T[]} allowed
 * @param {T} otherwise
 * @returns {T}
 */
function oneOf(v, allowed, otherwise) {
  const hit = allowed.find((a) => a === v);
  return hit === undefined ? otherwise : hit;
}

/** @param {any} r @returns {ReceiptInput} */
export function cleanReceipt(r) {
  return {
    receipt_id: String(r.receipt_id),
    date: isDay(r.date) ? r.date : '',
    store: cleanText(r.store, 120),
    total_cents: centsOrNull(r.total_cents),
    extra_cents: centsOrNull(r.extra_cents),
    for: oneOf(r.for, /** @type {const} */ (['', 'Michael', 'Sarah', 'Split']), ''),
    paid_by: oneOf(r.paid_by, /** @type {const} */ (['', 'Michael', 'Sarah']), ''),
    split_how: oneOf(r.split_how, /** @type {const} */ (['', 'even', 'amount', 'by_item']), ''),
    michael_cents: centsOrNull(r.michael_cents),
    source: oneOf(r.source, /** @type {const} */ (['typed', 'photo']), 'typed'),
  };
}

/**
 * Item rows in order; rows with neither a name nor a price are dropped.
 * @param {any[]} list
 * @returns {Item[]}
 */
export function cleanItems(list) {
  /** @type {Item[]} */
  const out = [];
  list.forEach((i) => {
    const description = cleanText(i && i.description, 200);
    const amount = centsOrNull(i && i.amount_cents);
    if (!description && amount === null) return;
    const category = cleanText(i.category, 40);
    out.push({
      item_id: isUlid(i.item_id) ? i.item_id : '',
      line: out.length + 1,
      description,
      qty: typeof i.qty === 'number' && isFinite(i.qty) ? i.qty : null,
      amount_cents: amount,
      category: !category || category === NOT_MATCHED ? 'Other' : category,
      for: oneOf(i.for, /** @type {const} */ (['Both', 'Sarah', 'Michael']), 'Both'),
      unsure: i.unsure === true,
    });
  });
  return out;
}

/** The category a new row starts with: Groceries, then whatever the row above has. @param {{ category: string }[]} rows */
export function nextCategory(rows) {
  const last = rows[rows.length - 1];
  return last && last.category ? last.category : FIRST_CATEGORY;
}

// ---- status

/**
 * What still has to be filled in before a receipt counts anywhere. Empty when finished.
 * @param {{ total_cents: number | null, date: string, for: string, paid_by: string, checked_at: string, unreadable?: boolean }} r
 * @returns {('total' | 'date' | 'for' | 'paid_by' | 'checked' | 'unreadable')[]}
 */
export function missingParts(r) {
  /** @type {('total' | 'date' | 'for' | 'paid_by' | 'checked' | 'unreadable')[]} */
  const out = [];
  if (r.total_cents === null) out.push('total');
  if (!r.date) out.push('date');
  if (!r.for) out.push('for');
  if (!r.paid_by) out.push('paid_by');
  if (!r.checked_at) out.push('checked');
  if (r.unreadable) out.push('unreadable');
  return out;
}

/**
 * @param {Receipt} r
 * @param {Item[]} items
 * @returns {'Needs finishing' | 'Check split' | 'Check prices' | 'Done'}
 */
export function statusOf(r, items) {
  if (missingParts(r).length) return 'Needs finishing';
  if (splitOff(r)) return 'Check split';
  return settle(r, items).not_matched === 0 ? 'Done' : 'Check prices';
}

/**
 * A typed amount for Michael below 0 or above the total. It counts as the nearest of the two (settle) and the
 * receipt says Check split until it is fixed; the typed amount itself is kept as it was typed.
 * @param {ReceiptInput} r
 */
export function splitOff(r) {
  if (r.for !== 'Split' || r.split_how !== 'amount' || r.michael_cents === null) return false;
  const T = r.total_cents || 0;
  return r.michael_cents < Math.min(0, T) || r.michael_cents > Math.max(0, T);
}

// ---- the money rules (DATA.md section 3). Only meaningful when a receipt has a total.

/**
 * Splits a receipt into lines that add to its printed total, with each person's share of every line.
 * @param {ReceiptInput} r
 * @param {Item[]} items
 */
export function settle(r, items) {
  const T = r.total_cents || 0;
  const X = r.extra_cents || 0;
  const B = itemsSum(items);
  let c = 0;
  let prev = 0;
  const lines = items.map((i) => {
    c += i.amount_cents || 0;
    const upTo = B > 0 ? Math.floor((c * X) / B) : 0; // rule 1: tax and tip by running total
    const value = (i.amount_cents || 0) + upTo - prev;
    prev = upTo;
    return { item: /** @type {Item | null} */ (i), category: i.category, value, michael: 0, sarah: 0 };
  });
  const D = T - lines.reduce((n, l) => n + l.value, 0); // rule 2
  if (D !== 0) lines.push({ item: null, category: NOT_MATCHED, value: D, michael: 0, sarah: 0 });

  if (r.for === 'Michael') {
    lines.forEach((l) => { l.michael = l.value; });
  } else if (r.for === 'Split' && r.split_how === 'by_item') {
    lines.forEach((l) => {
      const who = l.item ? l.item.for : 'Both';
      l.michael = who === 'Michael' ? l.value : who === 'Sarah' ? 0 : Math.ceil(l.value / 2);
    });
  } else if (r.for === 'Split') {
    // A typed amount outside 0..total counts as the nearest end, and statusOf says Check split.
    const M = r.split_how === 'amount' && r.michael_cents !== null
      ? Math.min(Math.max(0, T), Math.max(Math.min(0, T), r.michael_cents)) : Math.ceil(T / 2);
    let run = 0;
    let before = 0;
    lines.forEach((l) => {
      run += l.value;
      const upTo = T === 0 ? 0 : Math.floor((run * M) / T);
      l.michael = upTo - before;
      before = upTo;
    });
  }
  lines.forEach((l) => { l.michael += 0; l.sarah = l.value - l.michael; });
  const michael = lines.reduce((n, l) => n + l.michael, 0);
  const sarah = T - michael;
  return {
    lines,
    not_matched: D,
    michael,
    sarah,
    /** Plus: Michael owes Sarah. */
    owed: r.paid_by === 'Sarah' ? michael : r.paid_by === 'Michael' ? -sarah : 0,
  };
}

/**
 * What a receipt adds to Who owes before any paying back (rule 7). Plus: Michael owes Sarah.
 * A receipt that needs finishing, which includes one with nobody picked as Who paid, adds nothing.
 * @param {Receipt} r
 * @param {Item[]} items
 */
export function owedOf(r, items) {
  return statusOf(r, items) === 'Needs finishing' ? 0 : settle(r, items).owed;
}

/** True when a settled receipt adds up (rule 6). It can only be false through a bug. @param {ReceiptInput} r @param {ReturnType<typeof settle>} s */
export function addsUp(r, s) {
  const total = r.total_cents || 0;
  return s.lines.reduce((n, l) => n + l.value, 0) === total &&
    s.lines.every((l) => l.michael + l.sarah === l.value) &&
    s.lines.reduce((n, l) => n + l.sarah, 0) === s.sarah &&
    s.michael + s.sarah === total;
}

// ---- reading a photo. The model's answer is never trusted: everything is cleaned and checked here.

/**
 * @typedef {{ description: string, qty: number | null, amount_cents: number | null, category: string, unsure: boolean }} ReadItem
 * @typedef {{ store: string, date: string, total_cents: number | null, extra_cents: number | null, items: ReadItem[] }} Reading
 */

/** The most photos one reading sends. The rest stay as photos of the receipt. */
export const MAX_READ_PHOTOS = 20;
export const READ_DUPLICATE_DAYS = 30;

/** Long runs of digits (card numbers) never reach the Sheet. @param {unknown} v @param {number} max */
function printedText(v, max) {
  return typeof v === 'string' ? cleanText(v.replace(/\d(?:[ -]?\d){11,18}/g, '[number removed]'), max) : '';
}

/**
 * What the model answered, cleaned. Null when there is nothing in it to use.
 * @param {any} raw
 * @param {readonly string[]} categories the household's active categories
 * @param {string} today "YYYY-MM-DD"; a receipt from after tomorrow is a misreading
 * @returns {Reading | null}
 */
export function cleanReading(raw, categories, today) {
  if (!raw || typeof raw !== 'object') return null;
  const latest = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const tax = centsOrNull(raw.tax_cents);
  const tip = centsOrNull(raw.tip_cents);
  /** @type {ReadItem[]} */
  const items = [];
  (Array.isArray(raw.items) ? raw.items : []).slice(0, MAX_ITEMS).forEach((/** @type {any} */ i) => {
    if (!i || typeof i !== 'object') return;
    const description = printedText(i.description, 200);
    const amount = centsOrNull(i.amount_cents);
    if (!description && amount === null) return;
    const guess = cleanText(i.category_guess, 40).toLowerCase();
    const category = categories.find((c) => c.toLowerCase() === guess);
    items.push({
      description,
      qty: typeof i.qty === 'number' && isFinite(i.qty) && i.qty > 0 && i.qty <= 9999 ? i.qty : null,
      amount_cents: amount,
      category: category === undefined || category === NOT_MATCHED ? 'Other' : category,
      unsure: i.unsure === true || amount === null,
    });
  });
  const reading = {
    store: printedText(raw.store, 120),
    date: isDay(raw.date) && raw.date >= '2000-01-01' && raw.date <= latest ? raw.date : '',
    total_cents: centsOrNull(raw.total_cents),
    extra_cents: tax === null && tip === null ? null : centsOrNull((tax || 0) + (tip || 0)),
    items,
  };
  const nothing = !reading.store && !reading.date && reading.total_cents === null && !items.length;
  return nothing ? null : reading;
}

/**
 * Printed total minus items, tax and tip. Null without a total.
 * @param {{ total_cents: number | null, extra_cents: number | null }} r
 * @param {{ amount_cents: number | null }[]} items
 */
export function difference(r, items) {
  return r.total_cents === null ? null : r.total_cents - itemsSum(items) - (r.extra_cents || 0);
}

/** Total and date are there, and the prices add up exactly. @param {Reading} x */
export function readingAddsUp(x) {
  return x.date !== '' && difference(x, x.items) === 0;
}

/** The better of two readings: more of store, date and total, then the smaller difference. @param {Reading | null} a @param {Reading | null} b */
export function betterReading(a, b) {
  if (!a || !b) return a || b;
  const parts = (/** @type {Reading} */ x) => (x.store ? 1 : 0) + (x.date ? 1 : 0) + (x.total_cents === null ? 0 : 1);
  if (parts(a) !== parts(b)) return parts(a) > parts(b) ? a : b;
  const off = (/** @type {Reading} */ x) => {
    const d = difference(x, x.items);
    return d === null ? Infinity : Math.abs(d);
  };
  return off(a) < off(b) ? a : b;
}

/**
 * The one line to point at when the prices do not add up: the only one the reading was unsure of. Null when there is
 * none or more than one, or no fix would be a possible price.
 * @param {{ amount_cents: number | null, unsure: boolean }[]} items
 * @param {number | null} diff from difference()
 * @returns {{ index: number, cents: number } | null}
 */
export function suggestedFix(items, diff) {
  if (!diff) return null;
  const unsure = items.map((i, n) => (i.unsure ? n : -1)).filter((n) => n >= 0);
  if (unsure.length !== 1) return null;
  const cents = centsOrNull((items[unsure[0]].amount_cents || 0) + diff);
  return cents === null ? null : { index: unsure[0], cents };
}

// ---- helping a person fill in the form

/**
 * A receipt that looks like this one again: same store, date and total, and added in the last 30 days.
 * @template {{ receipt_id: string, store: string, date: string, total_cents: number | null, added_at: string }} T
 * @param {{ receipt_id: string, store: string, date: string, total_cents: number | null }} r
 * @param {T[]} receipts
 * @param {number} nowMs
 * @returns {T | null}
 */
export function findDuplicate(r, receipts, nowMs) {
  const name = (/** @type {string} */ s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (!name(r.store) || !r.date || r.total_cents === null) return null;
  return receipts.find((x) => x.receipt_id !== r.receipt_id && x.date === r.date && x.total_cents === r.total_cents &&
    name(x.store) === name(r.store) && !(Date.parse(x.added_at) < nowMs - READ_DUPLICATE_DAYS * 86400000)) || null;
}

/**
 * Category totals of a settled receipt, largest first, Not matched last. They add to the printed total.
 * @param {ReturnType<typeof settle>} s
 * @returns {{ category: string, cents: number }[]}
 */
export function categoryTotals(s) {
  /** @type {Map<string, number>} */
  const sums = new Map();
  s.lines.forEach((l) => sums.set(l.category, (sums.get(l.category) || 0) + l.value));
  return [...sums].map(([category, cents]) => ({ category, cents }))
    .sort((a, b) => (a.category === NOT_MATCHED ? 1 : 0) - (b.category === NOT_MATCHED ? 1 : 0) || b.cents - a.cents);
}


// ---- learning from corrections: what a person fixed in a reading fills in the next reading of that store

/** Text longer than this is never learned. */
export const LEARN_TEXT_MAX = 80;
/** Rules kept at most; over that the oldest go. */
export const MAX_LEARNED = 1000;

/**
 * @typedef {'store' | 'item' | 'category'} LearnKind
 * @typedef {{ kind: LearnKind, store: string, read: string, use: string }} LearnedRule
 * @typedef {{ op: 'add' | 'kept' | 'changed' | 'delete', kind: LearnKind, store: string, read: string, use: string }} LearnOp
 * @typedef {{ item_id: string, description: string, category: string }} LearnItem
 * @typedef {{ store?: { read: string, use: string }, items: Record<string, { name?: { read: string, use: string },
 *   category?: { read: string, use: string } }> }} LearnedFill
 */

/** Words a branch number follows: "STORE 1234", "NO 12". */
const BRANCH_WORD = /^(store|str|no|nbr|num|number|branch|unit|loc|location)$/;
/**
 * The form of a store or item name that rules are matched on: lower case, letters and digits only. A branch number
 * goes: "#123", a number after STORE or NO, and a long number (4 digits or more). A number that is part of the name
 * stays: "99 Ranch Market", "7-Eleven", "76"; and "STORE 24" alone stays "store 24", apart from "STORE 7".
 * "WM SUPERCENTER #1234" and "wm supercenter" match. @param {unknown} text
 */
export function learnKey(text) {
  const words = String(text === null || text === undefined ? '' : text).toLowerCase()
    .replace(/#\s*\d+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(Boolean);
  const number = (/** @type {string} */ w) => /^\d+$/.test(w);
  /** @type {boolean[]} */
  const drop = words.map(() => false);
  words.forEach((w, i) => {
    if (!number(w)) return;
    if (i > 0 && BRANCH_WORD.test(words[i - 1] ?? '')) drop[i] = drop[i - 1] = true;
    else if (w.length >= 4) drop[i] = true;
  });
  const kept = words.filter((_, i) => !drop[i]);
  // Nothing of a name is left but numbers and "store": the number is the name.
  return (kept.some((w) => !number(w) && !BRANCH_WORD.test(w)) ? kept : words).join(' ');
}

/**
 * learnKey for a store: a short number at the end goes too, so "Pebble Mart 12" and "Pebble Mart 98" are one store
 * (a reader that drops the "#" of "#12", practice run M1). Only numbers left, or "STORE 24": as learnKey keeps it.
 * @param {unknown} text
 */
export function storeKey(text) {
  const words = learnKey(text).split(' ').filter(Boolean);
  let end = words.length;
  while (end > 0 && /^\d{1,3}$/.test(words[end - 1] ?? '')) end--;
  const kept = words.slice(0, end);
  return (kept.some((w) => !/^\d+$/.test(w) && !BRANCH_WORD.test(w)) ? kept : words).join(' ');
}

/** @param {LearnKind} kind @param {string} store @param {string} read */
export const learnRuleKey = (kind, store, read) =>
  kind + '|' + (kind === 'store' ? '' : storeKey(store)) + '|' + (kind === 'store' ? storeKey(read) : learnKey(read));

/** Rules by key. The later of two rules with the same key wins (the list is oldest first). @param {LearnedRule[]} rules */
function ruleIndex(rules) {
  /** @type {Map<string, string>} */
  const out = new Map();
  (rules || []).forEach((r) => { if (r && r.use) out.set(learnRuleKey(r.kind, r.store, r.read), r.use); });
  return out;
}

/**
 * What the rules fill into a reading before anyone types. Only names and categories: never amounts, dates, whose it is,
 * who paid or the split. Item rules are of the store the receipt ends up with (learned, or as read); a store nobody
 * fixed before and that was read differently fills nothing.
 * @param {string} store as read
 * @param {LearnItem[]} items as read
 * @param {LearnedRule[]} rules
 * @param {string[]} [categories] the categories in use; a learned one that is not among them is not filled in
 * @returns {LearnedFill}
 */
export function applyLearned(store, items, rules, categories) {
  const idx = ruleIndex(rules);
  /** @type {LearnedFill} */
  const out = { items: {} };
  if (!idx.size) return out;
  const s = learnKey(store) ? idx.get(learnRuleKey('store', '', store)) : undefined;
  if (s !== undefined && s !== store) out.store = { read: store, use: s };
  out.items = itemFills(idx, s !== undefined ? s : store, items, categories);
  return out;
}

/**
 * The item names and categories the rules of one store fill in, for a store the person typed: the store's own rules
 * only, no store rule. @param {string} store @param {LearnItem[]} items @param {LearnedRule[]} rules
 * @param {string[]} [categories] @returns {LearnedFill['items']}
 */
export const learnedItems = (store, items, rules, categories) => itemFills(ruleIndex(rules), store, items, categories);

/** @param {Map<string, string>} idx @param {string} at @param {LearnItem[]} items @param {string[]} [categories] */
function itemFills(idx, at, items, categories) {
  /** @type {LearnedFill['items']} */
  const out = {};
  if (!idx.size || !learnKey(at)) return out;
  items.forEach((it) => {
    if (!it.item_id) return;
    /** @type {LearnedFill['items'][string]} */
    const fill = {};
    let name = it.description;
    const n = learnKey(name) ? idx.get(learnRuleKey('item', at, name)) : undefined;
    if (n !== undefined && n !== name) { fill.name = { read: name, use: n }; name = n; }
    const c = learnKey(name) ? idx.get(learnRuleKey('category', at, name)) : undefined;
    if (c !== undefined && c !== it.category && c !== NOT_MATCHED && (!categories || categories.includes(c))) fill.category = { read: it.category, use: c };
    if (fill.name || fill.category) out[it.item_id] = fill;
  });
  return out;
}

/**
 * What the first Save of a read receipt teaches, comparing what was read with what was saved. Items are matched by
 * item_id; an added or deleted item teaches nothing, nor does an empty value or one over LEARN_TEXT_MAX characters.
 * Kept as filled: kept. Fixed again: the rule takes the new value. Put back to what was read: the rule goes.
 * Saved under another store than the one the page filled the items from, a name or category that is just that store's
 * fill teaches nothing: the person did not make that fix (a form open before the store was changed, gate L17).
 * Amounts, dates, whose it is, who paid and the split are never looked at.
 * @param {{ store: string, items: LearnItem[] }} read
 * @param {{ store: string, items: LearnItem[] }} saved
 * @param {LearnedRule[]} rules
 * @returns {LearnOp[]}
 */
export function learnedChanges(read, saved, rules) {
  /** @type {LearnOp[]} */
  const ops = [];
  const idx = ruleIndex(rules);
  const ok = (/** @type {string} */ t) => !!t && t.length <= LEARN_TEXT_MAX && !!learnKey(t);
  /** @param {LearnKind} kind @param {string} store @param {string} key @param {string} was @param {string} now */
  const teach = (kind, store, key, was, now) => {
    if (!ok(key) || !ok(now) || (kind === 'category' && (now === NOT_MATCHED || was === NOT_MATCHED))) return;
    if (kind !== 'store' && !ok(store)) return;
    const k = learnRuleKey(kind, store, key);
    const rule = idx.get(k);
    const row = { kind, store: kind === 'store' ? '' : store, read: key, use: now };
    if (now === was) {
      if (rule !== undefined && rule !== now) { ops.push({ op: 'delete', ...row }); idx.delete(k); }
      return;
    }
    ops.push({ op: rule === undefined ? 'add' : rule === now ? 'kept' : 'changed', ...row });
    idx.set(k, now);
  };
  const store = saved.store.trim();
  // The store the page took item fills from: the learned one, or as read.
  const fromStore = learnKey(read.store) ? idx.get(learnRuleKey('store', '', read.store.trim())) ?? read.store.trim() : read.store.trim();
  const elsewhere = storeKey(fromStore) !== storeKey(store) ? new Map(idx) : null;
  const filledThere = (/** @type {LearnKind} */ kind, /** @type {string} */ key, /** @type {string} */ now) =>
    !!elsewhere && !!learnKey(key) && elsewhere.get(learnRuleKey(kind, fromStore, key)) === now;
  teach('store', '', read.store.trim(), read.store.trim(), store);
  /** @type {Map<string, LearnItem>} */
  const wasById = new Map();
  read.items.forEach((it) => { if (it.item_id) wasById.set(it.item_id, it); });
  saved.items.forEach((it) => {
    const was = it.item_id ? wasById.get(it.item_id) : undefined;
    if (!was) return;
    const name = it.description.trim();
    if (!filledThere('item', was.description.trim(), name)) teach('item', store, was.description.trim(), was.description.trim(), name);
    if (!filledThere('category', name, it.category)) teach('category', store, name, was.category, it.category);
  });
  return ops;
}

// ---- connecting a phone to the household's script

/** The household page. Every phone link points here. */
export const PAGE_URL = 'https://azsha-white.github.io/receipt-logger/';

/**
 * True for a deployed Apps Script web app address and nothing else: https://script.google.com/macros/s/<id>/exec,
 * or the same under /a/macros/<domain>/ for a Google Workspace account.
 * @param {unknown} url
 */
export function isScriptUrl(url) {
  return typeof url === 'string' && /^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/.test(url.trim());
}

/**
 * The link the owner sends to each phone: it opens the page and connects it to this script.
 * @param {string} scriptUrl a web app address that passed isScriptUrl
 */
export function phoneLink(scriptUrl) {
  return PAGE_URL + '#connect=' + scriptUrl.trim();
}
