// Reading a receipt on this phone, part 2: from the printed lines to a reading. No browser and no OCR here, so the rules
// can be tried on recorded text (test/phone-reading.test.ts). What comes out has the same shape as Claude's answer and
// goes through the same cleaning in the script (cleanReading): nothing here is trusted more than Claude is.
import { DEFAULT_CATEGORIES } from './shared/receipts.js';

/** One printed line as the OCR saw it. conf is 0 to 100; x is where the line starts, as a share of the photo's width
 *  (left 0, right 1), when the OCR said. */
export type OcrLine = { text: string; conf: number; x?: number };
export type RawItem = { description: string; qty: number | null; amount_cents: number; category_guess: string; unsure: boolean };
/** The shape the script's reader answers with (readerSchema_ in apps-script/Reader.js). */
export type RawReading = {
  store: string | null; date: string | null; tax_cents: number | null; tip_cents: number | null; total_cents: number | null; items: RawItem[];
  /** The date was put right from 0s read as 8 or 9: it is shown marked "check the date", never sent as read. */
  date_mended?: boolean;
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
  if (style !== 'cents') return text;
  const odd = /(\s{2,}-?\d+)[:°](\d{2}\s*(?:[A-Z]{1,2})?\s*)$/.exec(text);
  if (odd) return text.slice(0, odd.index) + odd[1] + '.' + odd[2];
  // "$20, 00" or "67 .89": a space read beside the point.
  const gap = /(\$\s?\d+|\s\d+)(?:[.,] | [.,])(\d{2}\s*(?:[A-Z]{1,2})?\s*)$/.exec(text);
  return gap ? text.slice(0, gap.index) + gap[1] + '.' + gap[2] : text;
}

/** Specks after a price that the OCR read as letters: "91.45     HAAG Sms", "82.95 Ei". The price stays; it is unsure. */
function specksAfter(text: string): string {
  const m = /\d[.,]\d{2}(\s+[^\d\s][^\d]{0,11})$/.exec(text);
  // A unit after the number ("0.99 /lb", "2.50 ea") makes it a unit price, not the price of the line.
  return m && !/^\s*(?:[A-Z]{1,2}|\*{1,2}|#)\s*$/.test(m[1]!) && !/^\s*(?:\/|per\s+)?\s*(?:lbs?|kg|g|oz|ea|each|pc|pk)\.?\s*$/i.test(m[1]!)
    ? text.slice(0, text.length - m[1]!.length) : text;
}

/** The amount printed at the end of a line, if there is one. A put-right point makes it unsure. */
export function amountAtEnd(text: string, style: MoneyStyle): Amount | null {
  const putRight = pointMisread(text, style);
  if (putRight !== text) {
    const a = amountAtEnd(putRight, style);
    return a && { ...a, sure: false };
  }
  const m = PRICE_AT_END.exec(text);
  if (!m) {
    const trimmed = specksAfter(text);
    if (trimmed === text) return null;
    const a = amountAtEnd(trimmed, style);
    return a && { ...a, sure: false };
  }
  if (!/\d/.test(m[2]!)) {
    // "2.69 |": a table border or a speck read after the price, not part of it.
    const cut = text.replace(/\s+[|\]§¦!]+\s*$/, '');
    return cut === text ? null : amountAtEnd(cut, style);
  }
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
const TAX = /\b(tax\d?|vat|gst|hst|pst|ppn|pb1|pb 1|pajak)\b/;
const TIP = /\b(tip|gratuity|service(?: charge| chg| fee)?|svc(?: chg)?|serv\.? ?chg|srv chg)\b/;
const CONTACT = /\b(tel|telp|phone|ph|fax|hp|wa|npwp|no\.? ?telp|call)\b/;
/** Header lines that can end in a number: the cashier, the table, the bill number. */
const HEADER = /\b(kasir|cashier|table|meja|order|struk|receipt|invoice|trans(?:action)?|pax|guest|npwp|bill no|no\. ?bill|server|op|reg|lane|store)\b|#\s*\d/;
const DISCOUNT = /\b(discount|disc|coupon|promo|diskon|potongan|voucher|markdown|instant savings)\b/;
const TOTALS: [RegExp, number][] = [
  [/\bgrand ?total\b/, 5],
  [/\b(total due|amount due|amt due|balance due|bal due|amount to pay|total amount|total charges?|total bayar|total belanja|total harga|total sale|sale total|total purchase)\b/, 4],
  [/\b(total|totl|ttl|tota1|tot al|rot ?al)\b|^tl\b/, 3],
  [/\bdue\b/, 2],
  [/\b(amount|jumlah)\b/, 1],
];
const NOT_TOTAL = /\b(sub ?-?\s?total|subtotal|total (?:items?|qty|quantity|discount|savings?|tax|disc)|items? total|total item|tax total)\b/;

function totalRank(t: string): number {
  if (NOT_TOTAL.test(t) || /\bsav(?:e|ed|ings?)\b|pre ?-?tax/.test(t) || PAYMENT.test(t.replace(/\b(total|amount|amt|balance|bal) due\b/, ''))) return 0;
  for (const [re, rank] of TOTALS) if (re.test(t)) return rank;
  return 0;
}

// ---- store and date

const ADDRESS = /\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|hwy|highway|suite|ste|jl|jln|jalan|kav|blok|kel|kec|kota|ruko|no\.? ?\d+|[a-z]{2} \d{5}|\d{5}(?:-\d{4})?|p\.?o\.? box)\b/;
const NOT_STORE = /\b(welcome|thank|call again|come again|feedback|survey|expect more|receipt|invoice|tax invoice|faktur|npwp|table|meja|order|pesanan|cashier|kasir|server|guests?|customer|pax|tel|telp|phone|fax|www|http|\.com|@|date|time|tanggal|jam|copy|reprint|bill|check|chk|trans(?:action)?|reg(?:ister)?|lane|store #|store no|open|closed|hours)\b/;

const clean = (s: string) => s.replace(/[^\p{L}\p{N}&'.\- ]/gu, ' ').replace(/\s+/g, ' ').trim();
const lettersIn = (s: string) => (s.match(/\p{L}/gu) ?? []).length;
const nameLike = (t: string) => lettersIn(t) >= 3 && lettersIn(t) / Math.max(1, t.replace(/ /g, '').length) >= 0.6 && /\p{L}{3}/u.test(t);

/** The store: the first line near the top that looks like a name. Specks the OCR read beside it, after a wide gap,
 *  are left out ("i iE     Heart of Portugal Restaurant     HERE"). */
function storeOf(lines: { text: string; conf: number; raw?: string }[], firstMoneyLine: number): string | null {
  const top = lines.slice(0, Math.max(1, Math.min(8, firstMoneyLine < 0 ? 8 : firstMoneyLine)));
  for (const line of top) {
    if (line.conf < 45) continue;
    const whole = clean((line.raw ?? line.text).replace(/^\W*welcome to\b/i, ''));
    const n = norm(whole);
    if (!nameLike(whole) || NOT_STORE.test(n) || ADDRESS.test(n) || dateIn(whole, '9999-12-31')) continue;
    const parts = (line.raw ?? line.text).replace(/^\W*welcome to\b/i, '').split(/\s{2,}/).map(clean).filter(nameLike);
    const t = parts.reduce((a, b) => (lettersIn(b) > lettersIn(a) ? b : a), parts[0] ?? '');
    if (!t) continue;
    const name = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.)]+$/gu, '');
    // ALL CAPS on paper reads better as Title Case on screen.
    return name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s\-&'.])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()).replace(/'S\b/g, "'s") : name;
  }
  return null;
}

/** Chains that often print their name only in a logo, known by other words on the receipt: a slogan, their own web
 *  address, their rewards card or a thank-you line anywhere; or, in the top lines, the name with a phone or store number.
 *  Only such a cue names the store: with none, the store is read as before. */
const CHAINS: [name: string, anywhere: RegExp | null, top?: RegExp][] = [
  ['Walmart', /save money\W+live better|\bwalmart\.com\b/],
  ['Target', /expect more\W+pay less|\btarget\.com\b|\binform ?target\b|\btarget circle\b/],
  ['Costco', /\bcostco\b|\bwhse\W*\d+\W*trm\b/],
  ['Kroger', /\bshopping (?:at )?kroger\b|\bkroger (?:plus|savings)\b|\bkroger\.com\b/, /^\W*kroger\W*(?:\(\d{3,4}\)|#\s?\d|\d{3}\W\d{3}\W\d{4})/],
  ['Aldi', /\baldi\W{0,2}[uy]s\b|\bshopping (?:at )?aldi\b/, /^\W*aldi (?:#\s?)?\d+\W*$/],
  ['CVS', /\bcvs\W?pharmacy\b|\bextra ?care\b|\bextra ?bucks\b|\bcvs\.com\b/],
  ['Walgreens', /\bshopping at walgreens\b|\bmy ?walgreens\b|\bwalgreens\.com\b/],
  ['The Home Depot', /more saving\W+more doing|\bhomedepot\.com\b/],
  ["Lowe's", /\bmy ?lowe'?s\b|\blowes\.com\b/],
  ['Dollar General', /\bshopping dollar general\b|\bdg\.com\b/],
  ['Amazon', /\bamazon\.com,? inc\b|\bamazon\.com order\b/],
  ['Taco Bell', null, /\btaco bell (?:restaurant )?#\s?\d+/],
  ["Applebee's", null, /^\W*applebee'?s\W*$/],
];
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** The store line read, unless a chain's cue names another store: then the chain. */
const storeOrChain = (read: string | null, chain: string | null) =>
  chain && !squash(read ?? '').includes(squash(chain).replace(/^the/, '')) ? chain : read;

/** The chain a receipt's own words name, if any. */
export function chainOf(texts: readonly string[]): string | null {
  const t = texts.map((s) => s.toLowerCase().replace(/\s+/g, ' ').trim());
  // Only the header (the top lines) and the footer (after the first total line) speak for the store; an item, card or
  // gift-card line names what was bought or paid with ("DOVE EXTRA CARE 6.99", "COSTCO ANYWHERE VISA").
  const totalAt = t.findIndex((s) => /\b(?:sub ?-?total|total|balance due|amount due|amt due)\b/.test(s));
  const footer = totalAt >= 0 ? totalAt + 1 : Math.max(8, t.length - 8);
  const own = (s: string, i: number) =>
    (i < 8 || i >= footer) && !/\b(?:gift ?cards?|cards?|visa|master ?card|amex|discover|debit|credit)\b/.test(s) && !/(?<![-\d.,])\$?\d+[.,]\d{2}\s*[a-z*]{0,2}$/.test(s);
  const found = new Set<string>();
  for (const [name, anywhere, top] of CHAINS) if (t.some((s, i) => own(s, i) && (!!anywhere?.test(s) || (i < 8 && !!top?.test(s))))) found.add(name);
  // Two chains cued (a Walgreens receipt selling an "Extra Care" product): no chain.
  return found.size === 1 ? [...found][0]! : null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, agus: 8, sep: 9, sept: 9, oct: 10, okt: 10, nov: 11, nop: 11, dec: 12, des: 12, peb: 2,
};
/** Month names as printed, whole: "Sept", "December", "Agustus"; never "MAYO" or "DECAF". */
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'januari', 'februari', 'pebruari', 'maret', 'mei', 'juni', 'juli', 'agustus', 'agt', 'oktober', 'nopember', 'desember'];
const monthOf = (word: string): number | undefined => {
  const w = word.toLowerCase();
  const key = Object.keys(MONTHS).filter((k) => w.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return key && (w === key || MONTH_NAMES.some((n) => n.startsWith(w))) ? MONTHS[key] : undefined;
};
/**
 * Whether a date found in a line is one: not a number after a transaction, reference, approval or item code
 * ("TRN 98-12-25", "AUTH 98/11/25", "#12-05-18"), and not on an item line that ends in its price.
 */
function dateLike(t: string, m: RegExpExecArray): boolean {
  const before = t.slice(0, m.index);
  if (/(?:\b(?:trn|tran|trans|txn|ref|auth|appr|approval|sku|upc|id|seq|inv|invoice|order|ord|acct|code|no)\b|#)\W{0,3}$/i.test(before)) return false;
  const after = t.slice(m.index + m[0].length);
  return !/^\s*(?!(?:[01]?\d|2[0-3])[:.][0-5]\d\b)(?:\S.*\s)?\$?\d+[.,]\d{2}-?\s*[A-Z*]{0,2}\s*$/.test(after);
}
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
 * @param mend also read a numeric date whose 0s were read as 8 or 9 (only when no line has a date as printed)
 */
export function dateIn(text: string, latest: string, mend = false): string | null {
  let t = text.replace(/(?<=\d)[Oo](?=\d)|(?<=\d)[Oo]\b|\b[Oo](?=\d)/g, '0');
  let m = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(t);
  if (m) return dateLike(t, m) ? day(Number(m[1]), Number(m[2]), Number(m[3]), latest) : null;
  m = /\b(\d{1,2})\s?([-/.])\s?(\d{1,2})\s?([-/.])\s?(\d{4}|\d{2})(?!\d)/.exec(t);
  if (m && !dateLike(t, m)) return null;
  if (m) {
    const read = (a: number, b: number, y: number) => (a > 12 ? day(y, b, a, latest) : day(y, a, b, latest) ?? day(y, b, a, latest));
    const found = read(Number(m[1]), Number(m[3]), year(m[5]!));
    if (found || !mend || m[2] !== m[4] || m[2] === '.') return found;
    // Receipt printers' 0 is often read as 8 or 9 ("84/20/2826", "86/22/26"): a date that cannot be is tried again
    // with those put back to 0 (the year's 28 to 20).
    const zero = (s: string) => (s.length === 2 && /^[89]/.test(s) ? '0' + s[1] : s);
    return read(Number(zero(m[1]!)), Number(zero(m[3]!)), year(m[5]!.length === 4 ? m[5]!.replace(/^2[89]/, '20') : m[5]!));
  }
  const words = Object.keys(MONTHS).join('|');
  // "APRO4 16": a 0 read as O right after the month word.
  t = t.replace(new RegExp('(?<=\\b(?:' + words + ')[a-z]*)[Oo](?=\\d)', 'gi'), '0');
  m = new RegExp('\\b(\\d{1,2})[\\s.-]*((?:' + words + ')[a-z]*)\\.?[\\s,.-]*(\\d{4}|\\d{2})(?!\\d)', 'i').exec(t);
  if (m && monthOf(m[2]!) && dateLike(t, m)) return day(year(m[3]!), monthOf(m[2]!)!, Number(m[1]), latest);
  // "Apr 17, 2025", "May 5th 2025" and the restaurant tills' "May05'25" (its 0 sometimes read as @, taken only before
  // the till's quote: "MAYO @2.25" is a price).
  m = new RegExp('\\b((?:' + words + ')[a-z]*)\\.?\\s*([@\\d]?\\d)(?:st|nd|rd|th)?([\\s,.\'’"`-]*)(\\d{4}|\\d{2})(?!\\d)', 'i').exec(t);
  if (m && monthOf(m[1]!) && dateLike(t, m) && (!m[2]!.includes('@') || /['’"`]/.test(m[3]!))) {
    return day(year(m[4]!), monthOf(m[1]!)!, Number(m[2]!.replace('@', '0')), latest);
  }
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

/** A name the OCR made of SUBTOTAL or TOTAL: "SUBTO 1g", "Subtctal", "T0TAL". LATTE, BUTTER and SUB SANDWICH are not. */
const near = (a: string, b: string) => {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]!; d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length]!;
};
export function readsLikeSubtotal(name: string): boolean {
  const w = (name.toUpperCase().replace(/0/g, 'O').match(/[A-Z]+/g) ?? []).join('').slice(0, 8);
  return w.length >= 4 && ['SUBTOTAL', 'SUBTOT', 'SUBTTL', 'TOTAL'].some((t) => near(w, t) <= Math.floor(t.length / 3));
}

/** A count or weight line with no name of its own: "4 @ 0.19", "2 x 1.99  3.98", "1.25 lb @ 2.99/lb". */
const UNITS = /\b(?:lbs?|kg|g|oz|ea|each|pcs?)\b|[xX](?=\s*\d)/gi;
export const qtyNote = (text: string) =>
  /^\s*\d+(?:[.,]\d+)?\s*(?:lbs?|kg|g|oz|ea|pcs?)?\s*(?:@|[xX](?=\s*\d))/i.test(text) && (text.replace(UNITS, '').match(/\p{L}/gu) ?? []).length < 2;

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

/** Where a line starts, when that can be trusted: not when it starts with a speck the OCR read as a letter or two
 *  ("i    1 Ton Katsu", "Pl 1 House Recipe"), which moves the start of the line left. */
function startOf(l: OcrLine): number | undefined {
  if (typeof l.x !== 'number') return undefined;
  const t = l.text.trim();
  return /^[^\p{L}\p{N}$]|^\S{1,2}\s{2,}|^\p{L}{1,2}\s+\d/u.test(t) ? undefined : l.x;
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
    .map((l) => ({ text: pointMisread(l.text, style).replace(/\s+/g, ' ').trim(), raw: l.text, conf: l.conf, x: startOf(l), odd: pointMisread(l.text, style) !== l.text }))
    .filter((l) => l.text);
  const latest = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const amounts = lines.map((l) => {
    const a = amountAtEnd(l.text, style);
    return a && l.odd ? { ...a, sure: false } : a;
  });
  const kinds = lines.map((l) => norm(l.text));

  // The total: the strongest "total" word that has an amount on its line, or alone on the next line; the last of
  // equals ("FUEL TOTAL" then "TOTAL").
  // When the subtotal plus tax (and tip) makes one of the totals exactly, that one is it.
  let total: Amount | null = null;
  let totalAt = -1;
  let best = 0;
  const amountOn = (i: number) => amounts[i] ?? (i + 1 < lines.length && /^[^\p{L}]*$/u.test(lines[i + 1]!.text) ? amounts[i + 1] : null);
  const subAt = kinds.findIndex((t, i) => SUBTOTAL.test(t) && amountOn(i));
  let sums: number[] = [];
  if (subAt >= 0) {
    let extra = 0;
    let tipped = 0;
    for (let i = subAt + 1; i < kinds.length; i++) {
      const a = amounts[i];
      if (!a || PAYMENT.test(kinds[i]!) || totalRank(kinds[i]!)) continue;
      if (TAX.test(kinds[i]!)) extra += a.negative ? -a.cents : a.cents;
      else if (TIP.test(kinds[i]!)) tipped += a.cents;
    }
    const sub = amountOn(subAt)!.cents;
    sums = extra ? [sub + extra, sub + extra + tipped] : [];
  }
  let addsUp = false;
  kinds.forEach((t, i) => {
    const rank = totalRank(t);
    if (!rank) return;
    const a = amountOn(i);
    if (!a || a.negative) return;
    const adds = sums.some((n) => Math.abs(n - a.cents) <= 1);
    if (addsUp && !adds) return;
    if (!adds && rank < best) return;
    addsUp ||= adds;
    best = rank;
    total = a;
    totalAt = i;
  });
  if (!total && sums.length) {
    // No total word read, but the subtotal plus tax is printed again below (the card or cash line): that is the total.
    const i = amounts.findIndex((a, n) => n > subAt && a && !a.negative && sums.some((s) => Math.abs(s - a.cents) <= 1));
    if (i >= 0) { total = { ...amounts[i]!, sure: false }; totalAt = i; }
  }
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

  // Where item lines start: the leftmost of the lines the OCR was sure of, so a speck read before one line does not
  // make the others look indented.
  const priceLines = lines.slice(0, itemsEnd).filter((l, i) => amounts[i] && typeof l.x === 'number');
  const sureStarts = priceLines.filter((l) => l.conf >= 80).map((l) => l.x!);
  const left = sureStarts.length ? Math.min(...sureStarts) : priceLines.length ? Math.min(...priceLines.map((l) => l.x!)) : null;
  const INDENT = 0.02;
  const indented = (l: { x?: number }) =>
    left !== null && typeof l.x === 'number' && typeof last?.x === 'number' && l.x > left + INDENT && l.x > last.x + INDENT;

  // Items: lines with a price before the subtotal or total. A line printed under an item and belonging to it (a
  // discount, a coupon, savings, an indented add-on or count) is folded into that item: one item, its price after it.
  const items: RawItem[] = [];
  let firstMoney = -1;
  let pending: OcrLine | null = null; // a name whose price is on the next line
  let last: { item: RawItem; x: number | undefined } | null = null; // the item just above, while nothing else came between
  for (let i = 0; i < itemsEnd; i++) {
    const line = lines[i]!;
    const t = kinds[i]!;
    const a = amounts[i];
    const letters = (line.text.match(/\p{L}/gu) ?? []).length;
    const other = PAYMENT.test(t) || SUBTOTAL.test(t) || totalRank(t) >= 3 || TAX.test(t) || TIP.test(t) || CONTACT.test(t) ||
      HEADER.test(t) || !!dateIn(line.text, '9999-12-31');
    // "4 @ 0.19" or "1.25 lb @ 2.99/lb" under an item: how many and at what price, never more to pay (gate L11).
    if (last && !pending && (qtyNote(line.text) || (indented(line) && a && /@\s*\$?\s*[\d.,]+\s*$/.test(line.text)))) continue;
    if (!a) {
      pending = letters >= 2 && !other && !NOT_STORE.test(t) && !ADDRESS.test(t) ? line : null;
      // A note under an item ("No Cheese", "2 @ 1.99") keeps the item above open for a discount below it.
      if (!pending || !indented(line)) last = null;
      continue;
    }
    // "2% MILK" is an item: a percent only counts with "off" ("50% OFF") or a minus.
    const minus = a.negative || DISCOUNT.test(t) || /\b(sav(?:e|ed|ing|ings)|off)\b|\d\s?%\s?off\b/.test(t);
    if (last && !pending && (minus && (!other || /\bsav/.test(t)) || (!other && indented(line)))) {
      // "BBQ chips 6.00" then "  Discount: BBQ chips -6.00", or "Tonkotsu 9.50" then "   Egg 1.30".
      last.item.amount_cents += minus ? -a.cents : a.cents;
      last.item.unsure ||= !a.sure || line.conf < SURE_LINE;
      continue;
    }
    if (other) { pending = null; last = null; continue; }
    // A table border read before the name ("| Coffee", "! 1 LRG DIET Coke") is not part of it. Letters always stay: a
    // leading "I" may be printed ("I CANT BELIEVE"), so names stay exactly as printed (gate L16).
    const start = splitQty(line.text.slice(0, a.at).replace(/(?:[Rr][Pp]\.?|IDR|\$)\s*$/, '').replace(/^\s*(?:[|!¦\[\]{}«»]+\s*)+/u, ''));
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
    if ((name.match(/\p{L}/gu) ?? []).length < 2) { last = null; continue; }
    if (firstMoney < 0) firstMoney = i;
    // A discount with no item above it (the first line) stays a line of its own, with a minus.
    const negative = a.negative || DISCOUNT.test(t);
    const item: RawItem = {
      description: name,
      qty: qty !== null && qty > 0 ? qty : null,
      amount_cents: negative ? -a.cents : a.cents,
      category_guess: negative ? 'Other' : categoryFor(name, categories),
      unsure: !a.sure || conf < SURE_LINE,
    };
    items.push(item);
    last = { item, x: line.x };
  }

  // The subtotal read as an item ("SUBTO 1g 39.99"): its name reads like SUBTOTAL or TOTAL, no subtotal line was read
  // and it is the sum of the items above. Never dropped for its price alone: two LATTE 4.50 are two items (gate L15).
  const lastItem = items.at(-1);
  if (lastItem && items.length >= 2 && subAt < 0) {
    const above = items.slice(0, -1).reduce((n, it) => n + it.amount_cents, 0);
    if (above === lastItem.amount_cents && readsLikeSubtotal(lastItem.description)) items.pop();
  }
  const firstPrice = amounts.findIndex(Boolean);
  let date: string | null = null;
  for (const l of lines) if ((date = dateIn(l.text, latest))) break;
  let mended = false;
  if (!date) for (const l of lines) if ((date = dateIn(l.text, latest, true))) { mended = true; break; }
  const totalAmount = total as Amount | null;
  return {
    store: storeOrChain(storeOf(lines, firstMoney >= 0 ? firstMoney : firstPrice), chainOf(lines.map((l) => l.text))),
    date,
    tax_cents: tax,
    tip_cents: tip,
    total_cents: totalAmount ? totalAmount.cents : null,
    items,
    ...(mended && date ? { date_mended: true } : {}),
  };
}

// ---- choosing among the OCR passes of one photo

/**
 * What the rules made of one OCR pass: how sure they are overall, whether the total is too unsure to keep, whether the
 * items (or the subtotal) and tax add up to the total, and the total.
 */
export type Judged = { overall: number; unclear: boolean; addsUp: boolean; reading: { total_cents: number | null } };
export type Pass<L extends OcrLine = OcrLine> = Judged & { lines: L[] };

const TOTAL_BLOCK = /sub|total|tota|ttl|tax|due|bal/i;

/** Where the subtotal-to-total block is: from the first subtotal, tax or total line to the line that ends in the total. */
function totalBlock(lines: readonly OcrLine[], total: number | null): [start: number, end: number] | null {
  const start = lines.findIndex((l) => TOTAL_BLOCK.test(l.text));
  if (start < 0 || total === null) return null;
  const style = moneyStyleOf(lines.map((l) => l.text));
  const end = lines.findIndex((l, i) => i >= start && amountAtEnd(l.text, style)?.cents === total);
  return end < 0 ? null : [start, end];
}

/**
 * Which reading of one photo to keep. The total matters most, so a surer-looking store or date never wins over it.
 * With no agreed total the surest pass is kept, as it always was. When passes disagree with the surest, a pass whose
 * own items (or subtotal) and tax add up to its total is the best proof: the surest of those is kept. Only when no
 * pass adds up, a total that two or more passes read alike (and no other total as often) is kept. The
 * store, date and items then still come from the pass the rules are surest of overall, with the agreed pass's
 * subtotal-to-total block in place of its own, when that reading keeps the agreed total; otherwise the agreed pass is
 * kept whole. With nothing adding up and no agreed total, the surest pass.
 */
export function chosenPass<L extends OcrLine>(passes: readonly Pass<L>[], judge: (lines: L[]) => Judged): Pass<L> {
  const surest = (ps: readonly Pass<L>[]) => ps.reduce((b, p) => (p.overall > b.overall ? p : b));
  const best = surest(passes);
  const times = new Map<number, number>();
  for (const p of passes) if (p.reading.total_cents !== null) times.set(p.reading.total_cents, (times.get(p.reading.total_cents) ?? 0) + 1);
  const most = Math.max(0, ...times.values());
  const tops = [...times].filter(([, n]) => n === most);
  if (most < 2 || tops.length !== 1) return best;
  const total = tops[0]![0];
  const agreed = surest(passes.filter((p) => p.reading.total_cents === total));
  if (agreed === best) return best;
  const adding = passes.filter((p) => p.addsUp);
  if (adding.length) return adding.includes(best) ? best : surest(adding);
  const theirs = totalBlock(agreed.lines, total);
  const start = best.lines.findIndex((l) => TOTAL_BLOCK.test(l.text));
  if (!theirs || start < 0) return agreed;
  const ours = totalBlock(best.lines, best.reading.total_cents) ?? [start, start - 1];
  const lines = [...best.lines.slice(0, ours[0]), ...agreed.lines.slice(theirs[0], theirs[1] + 1), ...best.lines.slice(ours[1] + 1)];
  const j = judge(lines);
  return j.reading.total_cents === total ? { ...j, lines } : agreed;
}
