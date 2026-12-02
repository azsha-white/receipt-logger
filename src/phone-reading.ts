// Reading a receipt on this phone, part 2: from the printed lines to a reading. No browser and no OCR here, so the rules
// can be tried on recorded text (test/phone-reading.test.ts). What comes out has the same shape as Claude's answer and
// goes through the same cleaning in the script (cleanReading): nothing here is trusted more than Claude is.
import { DEFAULT_CATEGORIES } from './shared/receipts.js';

/** One printed line as the OCR saw it. conf is 0 to 100. */
export type OcrLine = { text: string; conf: number };
export type RawItem = { description: string; qty: number | null; amount_cents: number; category_guess: string; unsure: boolean };
/** The shape the script's reader answers with (readerSchema_ in apps-script/Reader.js). */
export type RawReading = {
  store: string | null; date: string | null; tax_cents: number | null; tip_cents: number | null; total_cents: number | null; items: RawItem[];
};

/** Below this the OCR itself was not sure of the line. */
export const SURE_LINE = 75;

// ---- amounts

/** How money is printed on this receipt: with cents (12.34), or in whole units with thousands marks (60.000). */
export type MoneyStyle = 'cents' | 'whole';

type Amount = { cents: number; sure: boolean; at: number; negative: boolean };

/** OCR mistakes that are common inside numbers. */
const DIGIT_LOOKALIKES: Record<string, string> = { O: '0', o: '0', D: '0', Q: '0', l: '1', I: '1', '|': '1', S: '5', s: '5', B: '8', Z: '2', z: '2' };
const LOOK = '0-9OoDQlI|SsBZz';
/** The last thing on a line, when it can be a price: "4.99", "4.99 F", "-1.00", "1.00-", "Rp 25.000", "25,000", "$12.34". */
const PRICE_AT_END = new RegExp(
  '(?:^|(?<=[\\s$:(]|[Rr][Pp]\\.?|IDR))(-?)([' + LOOK + ']{1,3}(?:[.,][' + LOOK + ']{3})+(?:[.,][' + LOOK + ']{2})?|[' + LOOK + ']+(?:[.,][' + LOOK + ']{1,2})?)(-?)\\)?\\s*(?:[A-Z]{1,2}|\\*{1,2}|#)?\\s*$',
);

/** A price in its column (after a wide gap) whose point was read as a colon or a degree sign: "TOTAL      27:31",
 *  "Total   12°96", put right. A time ("10:31") has no such gap. */
function pointMisread(text: string, style: MoneyStyle): string {
  const odd = style === 'cents' ? /(\s{2,}-?\d+)[:°](\d{2}\s*(?:[A-Z]{1,2})?\s*)$/.exec(text) : null;
  return odd ? text.slice(0, odd.index) + odd[1] + '.' + odd[2] : text;
}

/** The amount printed at the end of a line, if there is one. A put-right point makes it unsure. */
export function amountAtEnd(text: string, style: MoneyStyle): Amount | null {
  const putRight = pointMisread(text, style);
  if (putRight !== text) {
    const a = amountAtEnd(putRight, style);
    return a && { ...a, sure: false };
  }
  const m = PRICE_AT_END.exec(text);
  if (!m || !/\d/.test(m[2]!)) return null;
  const raw = m[2]!;
  const fixed = raw.replace(/[OoDQlI|SsBZz]/g, (c) => DIGIT_LOOKALIKES[c] ?? c);
  const sure = fixed === raw;
  const negative = !!(m[1] || m[3]) || /\(\s*$/.test(text.slice(0, m.index + m[0].indexOf(raw)));
  const at = m.index + m[0].indexOf(raw) - (m[1] ? 1 : 0);
  let cents: number;
  if (/^\d{1,3}(?:[.,]\d{3})*[.,]\d{2}$/.test(fixed) || /^\d+[.,]\d{2}$/.test(fixed)) {
    cents = Number(fixed.replace(/[.,]/g, '')); // 12.34, 1,234.56, 1.234,56
  } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(fixed)) {
    cents = Number(fixed.replace(/[.,]/g, '')) * 100; // 60.000 or 1,250: whole units with thousands marks
  } else if (/^\d+$/.test(fixed)) {
    // A bare number is a price only where money is printed in whole units, and only from 100 up: "25000".
    if (style !== 'whole' || fixed.length < 3 || fixed.length > 9) return null;
    cents = Number(fixed) * 100;
  } else if (/^\d+[.,]\d$/.test(fixed)) {
    return { cents: Math.round(Number(fixed.replace(',', '.')) * 100), sure: false, at, negative };
  } else {
    return null;
  }
  return Number.isSafeInteger(cents) ? { cents, sure, at, negative } : null;
}

/** Cents or whole units, by what most amounts on the receipt look like. */
export function moneyStyleOf(lines: readonly string[]): MoneyStyle {
  let cents = 0;
  let whole = 0;
  let bare = 0;
  for (const t of lines) {
    cents += [...t.matchAll(/(?<![\d.,])\d+(?:,\d{3})*[.,]\d{2}(?![\d.,])/g)].length;
    whole += [...t.matchAll(/(?<![\d.,])\d{1,3}(?:[.,]\d{3})+(?![\d.,])/g)].length;
    bare += [...t.matchAll(/(?<![\d.,:/-])\d{4,7}(?![\d.,:/-])/g)].length;
  }
  return whole > cents || (cents === 0 && bare >= 2) ? 'whole' : 'cents';
}

// ---- kinds of lines

const norm = (t: string) => t.toLowerCase().replace(/[0o](?=tal)/g, 'o').replace(/\s+/g, ' ').trim();
/** Lines that are not things bought: how it was paid, change, savings, counts. */
const PAYMENT = /\b(cash|tunai|change|kembali(?:an)?|card|visa|master ?card|mastercard|amex|discover|debit|credit|tender(?:ed)?|paid|payment|bayar|pembayaran|e-?money|gopay|ovo|qris|auth(?:orization)?|approval|appr|ref(?:erence)?|acct|account|balance|points?|rewards?|you saved|saving|change due|rounding|pembulatan|items? sold|total items?|total qty|qty total|item count|no\. of items|jumlah item|kartu|debet|kredit)\b/;
const SUBTOTAL = /\b(sub ?-?\s?total|subtotal|sub ttl|net total|subttl|sub jumlah)\b/;
const TAX = /\b(tax|vat|gst|hst|pst|ppn|pb1|pb 1|pajak)\b/;
const TIP = /\b(tip|gratuity|service(?: charge| chg| fee)?|svc(?: chg)?|serv\.? ?chg|srv chg)\b/;
const CONTACT = /\b(tel|telp|phone|ph|fax|hp|wa|npwp|no\.? ?telp|call)\b/;
/** Header lines that can end in a number: the cashier, the table, the bill number. */
const HEADER = /\b(kasir|cashier|table|meja|order|struk|receipt|invoice|trans(?:action)?|pax|guest|npwp|bill no|no\. ?bill|server|op|reg|lane|store)\b|#\s*\d/;
const DISCOUNT = /\b(discount|disc|coupon|promo|diskon|potongan|voucher|markdown|instant savings)\b/;
const TOTALS: [RegExp, number][] = [
  [/\bgrand ?total\b/, 5],
  [/\b(total due|amount due|balance due|total amount|total bayar|total belanja|total harga|total sale|sale total|total purchase)\b/, 4],
  [/\b(total|ttl|tota1|tot al|rot ?al)\b/, 3],
  [/\b(amount|jumlah)\b/, 1],
];
const NOT_TOTAL = /\b(sub ?-?\s?total|subtotal|total (?:items?|qty|quantity|discount|savings?|tax|disc)|items? total|total item|tax total)\b/;

function totalRank(t: string): number {
  if (NOT_TOTAL.test(t) || PAYMENT.test(t.replace(/\b(total|amount) due\b/, ''))) return 0;
  for (const [re, rank] of TOTALS) if (re.test(t)) return rank;
  return 0;
}

// ---- store and date

const ADDRESS = /\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|hwy|highway|suite|ste|jl|jln|jalan|kav|blok|kel|kec|kota|ruko|no\.? ?\d+|[a-z]{2} \d{5}|\d{5}(?:-\d{4})?|p\.?o\.? box)\b/;
const NOT_STORE = /\b(welcome|thank|receipt|invoice|tax invoice|faktur|npwp|table|meja|order|pesanan|cashier|kasir|server|guest|pax|tel|telp|phone|fax|www|http|\.com|@|date|time|tanggal|jam|copy|reprint|bill|check|chk|trans(?:action)?|reg(?:ister)?|lane|store #|store no|open|closed|hours)\b/;

function storeOf(lines: OcrLine[], firstMoneyLine: number): string | null {
  const top = lines.slice(0, Math.max(1, Math.min(6, firstMoneyLine < 0 ? 6 : firstMoneyLine)));
  for (const line of top) {
    const t = line.text.replace(/[^\p{L}\p{N}&'.\- ]/gu, ' ').replace(/\s+/g, ' ').trim();
    const letters = (t.match(/\p{L}/gu) ?? []).length;
    if (letters < 3 || letters / Math.max(1, t.replace(/ /g, '').length) < 0.6) continue;
    const n = norm(t);
    if (NOT_STORE.test(n) || ADDRESS.test(n) || dateIn(t, '9999-12-31')) continue;
    if (line.conf < 50) return null;
    const name = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.)]+$/gu, '');
    // ALL CAPS on paper reads better as Title Case on screen.
    return name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s\-&'.])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()).replace(/'S\b/g, "'s") : name;
  }
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, agus: 8, sep: 9, sept: 9, oct: 10, okt: 10, nov: 11, nop: 11, dec: 12, des: 12, peb: 2,
};
const pad = (n: number) => String(n).padStart(2, '0');
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
function day(y: number, m: number, d: number, latest: string): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000) return null;
  const s = y + '-' + pad(m) + '-' + pad(d);
  const back = new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
  return back === s && s <= latest ? s : null;
}

/**
 * The first date in a line. Month first when it could be either (US receipts), unless that day has not come yet.
 * @param latest the last day a receipt can have: tomorrow
 */
export function dateIn(text: string, latest: string): string | null {
  const t = text.replace(/(?<=\d)[Oo](?=\d)|(?<=\d)[Oo]\b|\b[Oo](?=\d)/g, '0');
  let m = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(t);
  if (m) return day(Number(m[1]), Number(m[2]), Number(m[3]), latest);
  m = /\b(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{4}|\d{2})(?!\d)/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = year(m[3]!);
    if (a > 12) return day(y, b, a, latest);
    return day(y, a, b, latest) ?? day(y, b, a, latest);
  }
  const words = Object.keys(MONTHS).join('|');
  m = new RegExp('\\b(\\d{1,2})[\\s.-]*(' + words + ')[a-z]*\\.?[\\s,.-]*(\\d{4}|\\d{2})(?!\\d)', 'i').exec(t);
  if (m) return day(year(m[3]!), MONTHS[m[2]!.toLowerCase()]!, Number(m[1]), latest);
  m = new RegExp('\\b(' + words + ')[a-z]*\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?[\\s,.-]*(\\d{4}|\\d{2})(?!\\d)', 'i').exec(t);
  if (m) return day(year(m[3]!), MONTHS[m[1]!.toLowerCase()]!, Number(m[2]), latest);
  return null;
}

// ---- categories

/** A few words more than the Sheet's keywords, for item lines as they are printed. */
const MORE_WORDS: Record<string, string> = {
  Groceries: 'milk, eggs, egg, bread, butter, cheese, yogurt, banana, bananas, apple, apples, orange, lettuce, tomato, tomatoes, onion, potato, potatoes, chicken, beef, pork, fish, rice, pasta, cereal, flour, sugar, juice, fruit, veg, vegetables, organic, avocado, berries, strawberries, grapes, carrots, deli, frozen, snack, chips, cookies, oat, oats, beans, soup, sauce',
  Dining: 'burger, fries, pizza, sandwich, latte, espresso, cappuccino, americano, mocha, tea, soda, combo, meal, entree, appetizer, dessert, taco, burrito, sushi, noodle, noodles, ramen, nasi, mie, ayam, goreng, kopi, teh, es',
  Household: 'towels, tissue, toilet paper, soap, dish, laundry, trash bags, bags, bleach, sponge, batteries, bulb, light bulb, foil, wrap, napkins',
  Health: 'rx, medicine, tylenol, advil, ibuprofen, bandage, band-aid, vitamin, toothpaste, shampoo, lotion, sunscreen',
  Transport: 'unleaded, diesel, regular, premium, gallons, gal, car wash, uber, lyft, bus, train, metro',
  Entertainment: 'ticket, tickets, movie, cinema, netflix, spotify, game, book, magazine',
  Clothing: 'shirt, t-shirt, pants, jeans, dress, socks, jacket, hat, sweater, shorts',
  Kids: 'diaper, wipes, crayons, lego, baby, formula',
  Pets: 'dog, cat, kibble, treats, chew, leash',
  Gifts: 'card, wrapping, bouquet, balloon',
  Utilities: 'bill, electricity, gas bill, wifi, broadband',
};

const wordsOf = (list: string) => list.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
const KEYWORDS: [string, string[]][] = DEFAULT_CATEGORIES.map(([name, words]) => [name, [...wordsOf(words), ...wordsOf(MORE_WORDS[name] ?? '')]]);

/** One of the household's categories by keyword, else Other. */
export function categoryFor(text: string, categories: readonly string[]): string {
  const t = ' ' + text.toLowerCase().replace(/[^\p{L}\p{N}\- ]/gu, ' ').replace(/\s+/g, ' ') + ' ';
  for (const [name, words] of KEYWORDS) {
    if (!categories.includes(name)) continue;
    if (words.some((w) => t.includes(' ' + w + ' '))) return name;
  }
  return 'Other';
}

// ---- items

/** A count printed at the start, "2 x" or "2 @": the rest is the name. */
function splitQty(text: string): { qty: number | null; name: string } {
  const m = /^\s*(\d{1,2})\s*(?:[xX@]|pcs?|ea)?\s+(?=\S*\p{L})/u.exec(text) ?? /^\s*(\d{1,2})[xX]\s*(?=\p{L})/u.exec(text);
  if (m) return { qty: Number(m[1]), name: text.slice(m[0].length) };
  return { qty: null, name: text };
}

/** The name of an item line, without the count and unit-price columns printed after it. */
function nameAndQty(text: string, qty: number | null): { name: string; qty: number | null } {
  let name = text;
  let q = qty;
  for (let n = 0; n < 3; n++) {
    const m = /\s+(?:[xX@]\s*)?(\d+(?:[.,]\d+)*)\s*(?:[xX@]|pcs?|ea)?\s*$/.exec(name);
    if (!m) break;
    if (q === null && /^\d{1,2}$/.test(m[1]!)) q = Number(m[1]);
    name = name.slice(0, m.index);
  }
  name = name.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})%]+$/gu, '').replace(/\s{2,}/g, ' ').trim();
  return { name, qty: q };
}

/**
 * From the printed lines (all photos, top to bottom) to a reading. Store, date and total are left empty unless found;
 * an item line is marked unsure when the OCR was unsure of it or its price had to be guessed at.
 * @param today "YYYY-MM-DD"
 */
export function readLines(input: readonly OcrLine[], categories: readonly string[], today: string): RawReading {
  const style = moneyStyleOf(input.map((l) => l.text));
  // The wide gaps matter only to put a misread point right; after that one space is enough.
  const lines = input
    .map((l) => ({ text: pointMisread(l.text, style).replace(/\s+/g, ' ').trim(), conf: l.conf, odd: pointMisread(l.text, style) !== l.text }))
    .filter((l) => l.text);
  const latest = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const amounts = lines.map((l) => {
    const a = amountAtEnd(l.text, style);
    return a && l.odd ? { ...a, sure: false } : a;
  });
  const kinds = lines.map((l) => norm(l.text));

  // The total: the strongest "total" word that has an amount on its line, or alone on the next line; the last of
  // equals ("FUEL TOTAL" then "TOTAL").
  let total: Amount | null = null;
  let totalAt = -1;
  let best = 0;
  kinds.forEach((t, i) => {
    const rank = totalRank(t);
    if (!rank || rank < best) return;
    const a = amounts[i] ?? (i + 1 < lines.length && /^[^\p{L}]*$/u.test(lines[i + 1]!.text) ? amounts[i + 1] : null);
    if (!a || a.negative) return;
    best = rank;
    total = a;
    totalAt = i;
  });
  const firstEnd = kinds.findIndex((t, i) => (SUBTOTAL.test(t) || totalRank(t) >= 3 || (TAX.test(t) && amounts[i])) && i > 0);
  const itemsEnd = firstEnd < 0 ? (totalAt < 0 ? lines.length : totalAt) : firstEnd;

  // Tax and tip: after the items, before the payment lines.
  let tax: number | null = null;
  let tip: number | null = null;
  kinds.forEach((t, i) => {
    const a = amounts[i];
    if (i < itemsEnd || !a || a.negative || PAYMENT.test(t) || totalRank(t) >= 3 || SUBTOTAL.test(t)) return;
    if (TAX.test(t) && !/\b(incl|included|termasuk|npwp|id)\b/.test(t)) tax = (tax ?? 0) + a.cents;
    else if (TIP.test(t)) tip = (tip ?? 0) + a.cents;
  });

  // Items: lines with a price before the subtotal or total.
  const items: RawItem[] = [];
  let firstMoney = -1;
  let pending: OcrLine | null = null; // a name whose price is on the next line
  for (let i = 0; i < itemsEnd; i++) {
    const line = lines[i]!;
    const t = kinds[i]!;
    const a = amounts[i];
    const letters = (line.text.match(/\p{L}/gu) ?? []).length;
    const other = PAYMENT.test(t) || SUBTOTAL.test(t) || totalRank(t) >= 3 || TAX.test(t) || TIP.test(t) || CONTACT.test(t) ||
      HEADER.test(t) || !!dateIn(line.text, '9999-12-31');
    if (!a) {
      pending = letters >= 2 && !other && !NOT_STORE.test(t) && !ADDRESS.test(t) ? line : null;
      continue;
    }
    if (other) { pending = null; continue; }
    const start = splitQty(line.text.slice(0, a.at).replace(/(?:[Rr][Pp]\.?|IDR|\$)\s*$/, ''));
    let { name, qty } = nameAndQty(start.name, start.qty);
    let conf = line.conf;
    const weighed = /^\s*\d+(?:[.,]\d+)?\s*(?:lb|lbs|kg|g|oz)\b|@|\/\s*(?:lb|kg)\b/i.test(name);
    if (((name.match(/\p{L}/gu) ?? []).length < 2 || weighed) && pending) {
      // "BANANAS" then "2.31 lb @ 0.59/lb   1.36"
      const above = splitQty(pending.text);
      name = nameAndQty(above.name, above.qty).name;
      qty = qty ?? above.qty;
      conf = Math.min(conf, pending.conf);
      const q = /^\s*(\d+(?:[.,]\d+)?)\s*(?:[xX@]|lb|kg|pcs?|ea)/.exec(line.text.slice(0, a.at));
      if (q) qty = Number(q[1]!.replace(',', '.'));
    }
    pending = null;
    if ((name.match(/\p{L}/gu) ?? []).length < 2) continue;
    if (firstMoney < 0) firstMoney = i;
    const negative = a.negative || DISCOUNT.test(t);
    items.push({
      description: name,
      qty: qty !== null && qty > 0 ? qty : null,
      amount_cents: negative ? -a.cents : a.cents,
      category_guess: negative ? 'Other' : categoryFor(name, categories),
      unsure: !a.sure || conf < SURE_LINE,
    });
  }

  // A discount has the category of the line above it.
  items.forEach((it, n) => { if (it.amount_cents < 0 && n > 0) it.category_guess = items[n - 1]!.category_guess; });

  const firstPrice = amounts.findIndex(Boolean);
  let date: string | null = null;
  for (const l of lines) if ((date = dateIn(l.text, latest))) break;
  const totalAmount = total as Amount | null;
  return {
    store: storeOf(lines, firstMoney >= 0 ? firstMoney : firstPrice),
    date,
    tax_cents: tax,
    tip_cents: tip,
    total_cents: totalAmount ? totalAmount.cents : null,
    items,
  };
}
