// How sure we are that a phone reading is right: 0 to 100 for the store, the date, the total, the items, and the whole
// receipt. Built only from what the phone already has after reading: the OCR lines with their confidence (Tesseract's
// line confidence, the mean of its words) and the reading made from them, plus checks:
//   - the items plus tax (and tip) add up to the total, or the subtotal plus tax does;
//   - the total is printed twice (a card or cash line), and no bigger amount sits on a non-payment line;
//   - the date is a real date, not in the future, recent;
//   - a store line was found near the top and looks like a name, not an address or a header.
// The weights were first guesses; checked against 100 web photos of receipts (reader-test/lab, batch 1, 2026-12-02),
// where the total's number separates right from wrong well enough to decide when to ask for another photo.
import { amountAtEnd, moneyStyleOf, dateIn, readLines, type OcrLine, type RawReading } from './phone-reading.ts';

/** addsUp: the items plus tax (and tip), or the subtotal plus tax, come to the total as printed. */
export type Confidence = { overall: number; store: number; date: number; total: number; items: number; why: string[]; addsUp: boolean };

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const PAYMENT_LINE = /\b(cash|tender|tendered|change|chng|visa|master ?card|amex|american express|discover|debit|credit|card|paid|payment|received|balance|gratuity|tip|\d\d ?%)/i;
const SUBTOTAL_LINE = /\bsub\s*-?\s*t\s*o?\s*t\s*a?\s*l|\bsubttl|\bsbtl|\bamount\s*:/i;
const DAY = 86_400_000;

export function confidenceOf(lines: readonly OcrLine[], r: RawReading, today: string): Confidence {
  const why: string[] = [];
  const texts = lines.map((l) => l.text.replace(/\s+/g, ' ').trim());
  const style = moneyStyleOf(texts);
  const amounts = texts.map((t) => amountAtEnd(t, style));

  // ---- store
  let store = 0;
  if (r.store) {
    const ns = norm(r.store);
    const at = ns ? texts.findIndex((t) => norm(t).includes(ns)) : -1;
    store = at >= 0 ? lines[at]!.conf : 50;
    if (at > 6) { store -= 25; why.push('store line low on the receipt'); }
    if ((r.store.match(/\p{L}/gu) ?? []).length < 4) { store -= 30; why.push('store name very short'); }
    if (/\d{3,}/.test(r.store)) { store -= 20; why.push('store name has a number'); }
    if (/\b(st|street|ave|avenue|rd|road|blvd|suite|tel|phone|fax|www|http|com|server|table|order|check|guest|cashier|receipt|welcome)\b/i.test(r.store)) { store -= 30; why.push('store looks like an address or a header'); }
    store -= 8 * (r.store.match(/[^\p{L}\p{N}\s&'.,\-#]/gu) ?? []).length;
  } else why.push('no store line found');

  // ---- date
  let date = 0;
  if (r.date) {
    const at = texts.findIndex((t) => dateIn(t, '9999-12-31') === r.date);
    date = at >= 0 ? lines[at]!.conf : 60;
    const d = Date.parse(r.date + 'T00:00:00Z');
    const t = Date.parse(today + 'T00:00:00Z');
    if (!Number.isFinite(d) || d > t + DAY) { date = 0; why.push('date not real or in the future'); }
    else if (t - d > 400 * DAY) { date -= 15; why.push('date more than a year old'); }
    const others = new Set(texts.map((x) => dateIn(x, today)).filter(Boolean));
    if (others.size > 1) { date -= 10; why.push('more than one date printed'); }
  } else why.push('no date found');

  // ---- total, and whether things add up
  let total = 0;
  const itemsSum = r.items.reduce((n, i) => n + i.amount_cents, 0);
  const extra = (r.tax_cents ?? 0) + (r.tip_cents ?? 0);
  const subAt = texts.findIndex((t, i) => SUBTOTAL_LINE.test(t) && amounts[i]);
  const sub = subAt >= 0 ? amounts[subAt]!.cents : null;
  const T = r.total_cents;
  const itemsAdd = T !== null && r.items.length > 0 && Math.abs(itemsSum + extra - T) <= 1;
  const subAdds = T !== null && sub !== null && extra > 0 && Math.abs(sub + extra - T) <= 1;
  if (T !== null) {
    const at = amounts.findIndex((a) => a?.cents === T);
    total = 0.6 * (at >= 0 ? lines[at]!.conf : 50);
    if (at >= 0 && !amounts[at]!.sure) total -= 10;
    if (itemsAdd) { total += 40; why.push('items + tax add up to the total'); }
    else if (subAdds) { total += 30; why.push('subtotal + tax add up to the total'); }
    else why.push('nothing adds up to the total');
    if (amounts.filter((a) => a?.cents === T).length >= 2) { total += 10; why.push('total printed twice'); }
    if (amounts.some((a, i) => a && !a.negative && a.cents > T && !PAYMENT_LINE.test(texts[i]!))) { total -= 15; why.push('a bigger amount on a non-payment line'); }
  } else why.push('no total found');

  // ---- items
  let items = 0;
  if (r.items.length) {
    items = 40 * (r.items.filter((i) => !i.unsure).length / r.items.length);
    if (itemsAdd) items += 60;
    else if (sub !== null && Math.abs(itemsSum - sub) <= 1) { items += 55; why.push('items add up to the subtotal'); }
    else if (T !== null && Math.abs(itemsSum + extra - T) <= 0.03 * T) { items += 20; why.push('items nearly add up'); }
    else why.push('items do not add up');
  } else why.push('no items found');

  const f = { store: clamp(store), date: clamp(date), total: clamp(total), items: clamp(items) };
  // The whole receipt is right only if every part is: a weighted geometric mean, so one empty field pulls it down hard.
  const w = { store: 1, date: 1, total: 2, items: 1 };
  const sw = w.store + w.date + w.total + w.items;
  const g = (Object.keys(w) as (keyof typeof w)[]).reduce((s, k) => s + w[k] * Math.log((f[k] + 1) / 101), 0) / sw;
  return { overall: clamp(Math.exp(g) * 101 - 1), ...f, why, addsUp: itemsAdd || subAdds };
}

/**
 * Below this, the total is too unsure: the phone reads the photo once more another way, and if it is still unsure the
 * page asks for another photo. On batch 1 at 50: 5 of 21 clear photos and 43 of 79 worn ones were asked again, and 50 of
 * the 52 totals that were kept were right.
 */
export const UNCLEAR_BELOW = 50;

/** The phone's reading of these lines, how sure it is, and whether it is too unsure to keep (no total, or a doubtful one). */
export function judged(lines: OcrLine[], categories: readonly string[], today: string) {
  const reading = readLines(lines, categories, today);
  const c = confidenceOf(lines, reading, today);
  return { reading, c, overall: c.overall, unclear: reading.total_cents === null || c.total < UNCLEAR_BELOW, addsUp: c.addsUp };
}
