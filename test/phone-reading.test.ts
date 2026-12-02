// Reading on the phone, the rules part (src/phone-reading.ts), on recorded text. The OCR itself runs only in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountAtEnd, chosenPass, moneyStyleOf, qtyNote, readLines, readsLikeSubtotal, SURE_LINE, type OcrLine } from '../src/phone-reading.ts';
import { judged, UNCLEAR_BELOW } from '../src/confidence.ts';
import { cleanReading, readingAddsUp } from '../src/shared/receipts.js';

const CATS = ['Groceries', 'Dining', 'Household', 'Health', 'Transport', 'Entertainment', 'Clothing', 'Kids', 'Pets', 'Gifts', 'Utilities', 'Other'];
const TODAY = '2026-12-01';
const L = (s: string, conf = 90): OcrLine[] => s.split('\n').map((text) => ({ text, conf }));

const US = L(`CORNER MARKET
123 Main St
Springfield, IL 62701
Tel (217) 555-0142
11/19/2026 10:31 AM
BANANAS
2.31 lb @ 0.59/lb 1.36 F
WHOLE MILK 1GAL 3.49 F
EGGS LARGE 3.98 F
PAPER TOWELS 6.99 T
COUPON -1.00
SUBTOTAL 14.82
TAX 0.58
TOTAL 15.40
VISA ************4242 15.40
CHANGE 0.00`);

test('a US receipt: store, date, items with prices, tax and the printed total', () => {
  const r = readLines(US, CATS, TODAY);
  assert.equal(r.store, 'Corner Market');
  assert.equal(r.date, '2026-11-19');
  assert.equal(r.total_cents, 1540);
  assert.equal(r.tax_cents, 58);
  assert.equal(r.tip_cents, null);
  assert.deepEqual(r.items.map((i) => [i.description, i.amount_cents, i.category_guess, i.unsure]), [
    ['BANANAS', 136, 'Groceries', false],
    ['WHOLE MILK 1GAL', 349, 'Groceries', false],
    ['EGGS LARGE', 398, 'Groceries', false],
    ['PAPER TOWELS', 599, 'Household', false], // the coupon under it is folded in (owner rule 2, 2026-12-02)
  ]);
  // Through the script's own cleaning, as reading.put does: it adds up, and no card number is anywhere.
  const clean = cleanReading(r, CATS, TODAY)!;
  assert.equal(readingAddsUp(clean), true);
  assert.ok(!JSON.stringify(clean).includes('4242'));
});

test('rupiah with thousands marks, and bare whole numbers', () => {
  const marked = readLines(L('KEDAI KOPI NUSANTARA\nJl. Sudirman No. 12\n1 NASI GORENG 25,000\n2 ES TEH 10,000\n1 MIE AYAM 20.000\nSUBTOTAL 55,000\nPB1 5,500\nTOTAL 60,500\nCASH 100,000\nCHANGE 39,500'), CATS, TODAY);
  assert.deepEqual([marked.store, marked.total_cents, marked.tax_cents], ['Kedai Kopi Nusantara', 6050000, 550000]);
  assert.deepEqual(marked.items.map((i) => [i.description, i.qty, i.amount_cents]), [['NASI GORENG', 1, 2500000], ['ES TEH', 2, 1000000], ['MIE AYAM', 1, 2000000]]);
  const bare = readLines(L('SOTO BETAWI\nSoto Daging 1 45000\nEs Jeruk 2 16000\nTotal 61000\nTunai 100000'), CATS, TODAY);
  assert.equal(bare.total_cents, 6100000);
  assert.deepEqual(bare.items.map((i) => [i.description, i.qty, i.amount_cents]), [['Soto Daging', 1, 4500000], ['Es Jeruk', 2, 1600000]]);
  assert.equal(moneyStyleOf(['Total 61000', 'Tunai 100000']), 'whole');
  assert.equal(moneyStyleOf(['MILK 3.49', 'TOTAL 1,234.56']), 'cents');
});

test('what the OCR was unsure of is doubtful; saving is the person\'s call', () => {
  const lines = [...L('CORNER MARKET\nMILK 3.4O\nBREAD 2.99'), { text: 'CHEESE 5.49', conf: SURE_LINE - 1 }, ...L('TOTAL 11.88')];
  const r = readLines(lines, CATS, TODAY);
  assert.deepEqual(r.items.map((i) => [i.description, i.amount_cents, i.unsure]), [['MILK', 340, true], ['BREAD', 299, false], ['CHEESE', 549, true]]);
  assert.equal(amountAtEnd('MILK 3.4O', 'cents')?.sure, false);
  assert.equal(amountAtEnd('BREAD 2.9', 'cents')?.sure, false);
  assert.equal(amountAtEnd('Aisle 7', 'cents'), null);
});

test('the printed total is taken as printed, never worked out', () => {
  const r = readLines(L('SHOP\nA 1.00\nB 2.00\nTOTAL 5.00'), CATS, TODAY);
  assert.equal(r.total_cents, 500);
  assert.equal(readingAddsUp(cleanReading(r, CATS, TODAY)!), false);
  assert.equal(readLines(L('SHOP\nA 1.00\nB 2.00'), CATS, TODAY).total_cents, null);
  // Grand total beats total; a total on the next line is found.
  assert.equal(readLines(L('SHOP\nA 1.00\nTOTAL 1.00\nTIP 0.20\nGRAND TOTAL 1.20'), CATS, TODAY).total_cents, 120);
  assert.equal(readLines(L('SHOP\nA 1.00\nTOTAL\n1.00'), CATS, TODAY).total_cents, 100);
});

test('dates in the ways receipts print them; none from the future', () => {
  const dateOf = (t: string) => readLines(L('SHOP\n' + t + '\nA 1.00\nTOTAL 1.00'), CATS, TODAY).date;
  assert.equal(dateOf('2026-11-19 10:31'), '2026-11-19');
  assert.equal(dateOf('19 Nov 2026'), '2026-11-19');
  assert.equal(dateOf('Nov 19, 2026'), '2026-11-19');
  assert.equal(dateOf('19/11/2026'), '2026-11-19');
  assert.equal(dateOf('11/19/26'), '2026-11-19');
  assert.equal(dateOf('19 Nopember 2026'), '2026-11-19');
  assert.equal(dateOf('12/25/2026'), null);
  assert.equal(dateOf('no date here'), null);
});

test('US dates: restaurant tills (May05\'25, a 0 read as @), 05/02/26, Apr 17, 2025, 07-22-25', () => {
  const dateOf = (t: string) => readLines(L('SHOP\n' + t + '\nA 1.00\nTOTAL 1.00'), CATS, TODAY).date;
  assert.equal(dateOf("Server: Tyler         May05'25 12:37PM"), '2025-05-05');
  assert.equal(dateOf('Server: Tyler May@5"\'25 12:37PM'), '2025-05-05');
  assert.equal(dateOf("Nov@3'26 7:28PM"), '2026-11-03');
  assert.equal(dateOf("Jul11'25 5:22PM"), '2025-07-11');
  assert.equal(dateOf('05/02/26 3:45pm'), '2026-05-02');
  assert.equal(dateOf('Order Placed: Apr 17, 2025'), '2025-04-17');
  assert.equal(dateOf('Jul 4th 2026'), '2026-07-04');
  assert.equal(dateOf('07-22-25 11:49:27'), '2025-07-22');
  assert.equal(dateOf("Dec31'26"), null);
});

test('a numeric date whose 0s were read as 8 or 9 is put right, only when no line has a date as printed', () => {
  const dateOf = (t: string) => readLines(L('SHOP\n' + t + '\nA 1.00\nTOTAL 1.00'), CATS, TODAY).date;
  assert.equal(dateOf('84/20/2826 12:18 STORE 6844 REG 1 TRAN'), '2026-04-20');
  assert.equal(dateOf('87/81/26          08:05:04'), '2026-07-01');
  assert.equal(dateOf('C1 05/86/26 3:57pm 189 14 131 845'), '2026-05-06');
  assert.equal(dateOf('91/18/2826 18:11 582 7 255 52\n1/10/2026 18:11 582 7 255 52'), '2026-01-10');
  assert.equal(dateOf('12/89/2075 08:17 pm'), null);
  assert.equal(dateOf('2 @ 12.99/11.28'), null);
  assert.equal(dateOf('Reg 12 05 18 Trans 4471'), null);
});

test('chains known by their own words when the name is only a logo; no cue, no chain', () => {
  const storeOf = (t: string) => readLines(L(t + '\nA 1.00\nTOTAL 1.00'), CATS, TODAY).store;
  assert.equal(storeOf('THE\nHOME\nDEPOT\nMore saving. More doing.\n729 E 14TH AVE, MESA, AZ 85201'), 'The Home Depot');
  assert.equal(storeOf('Save money. Live better.\n( 859 ) 653 - 0630\nManager DEVON DAVIS'), 'Walmart');
  assert.equal(storeOf('Omaha West - 402-489-9854\nEXPECT MORE. PAY LESS.\nHEALTH AND BEAUTY'), 'Target');
  assert.equal(storeOf('WHOLESALE\nRaleigh #754\nTOTAL 1.00\nWhse:240 Trm:12 Trn:130 OP:577'), 'Costco');
  assert.equal(storeOf('KROGER (937) 688-3141\n3759 N MAIN ST\nDAYTON, OH 45402'), 'Kroger');
  assert.equal(storeOf('ALDI 380\n9296 Mill Creek Rd\nKnoxville, TN'), 'Aldi');
  assert.equal(storeOf('[aLor)\nTOTAL 1.00\nThank you for shopping at ALDI\nwww.aldi.us'), 'Aldi');
  assert.equal(storeOf('STORE #14652\n1384 HWY 60 W\nThank you for shopping Dollar General!'), 'Dollar General');
  assert.equal(storeOf('DENVER,\nSALES#: 537340\nMYLOWES REWARDS 5% OFF 8.19-'), "Lowe's");
  // the name as read stays when it already is the chain
  assert.equal(storeOf('CVS pharmacy\nSTORE 23088\ncvs pharmacy - ExtraCare'), 'CVS pharmacy');
  // gift cards and store brands sold elsewhere are not a cue
  assert.equal(storeOf('FRESH MART\nKROGER 2% MILK 3.49\nAMAZON.COM GIFT CARD 25.00\nHOME DEPOT GIFT CARD 25.00'), 'Fresh Mart');
  assert.equal(storeOf('CORNER MARKET\n123 Main St'), 'Corner Market');
  assert.equal(storeOf('123 Main St\nSpringfield, IL 62701'), null);
});

test('categories come only from the household\'s own names, else Other', () => {
  const r = readLines(L('SHOP\nPAPER TOWELS 6.99\nBANANAS 1.36\nWIDGET 2.00\nTOTAL 10.35'), ['Groceries', 'Other'], TODAY);
  assert.deepEqual(r.items.map((i) => i.category_guess), ['Other', 'Groceries', 'Other']);
});

test('nothing on the photo: no store, no total, no items', () => {
  const r = readLines(L('~~ .. ~\n|||'), CATS, TODAY);
  assert.deepEqual([r.store, r.date, r.total_cents, r.items.length], [null, null, null, 0]);
  assert.equal(cleanReading(r, CATS, TODAY), null);
});

// Lines as Tesseract gave them in the browser drive (.forge/builder/one-page-reader2/ocr-recorded.json), misreads and all.
const RECORDED: Record<string, OcrLine[]> = {"us-3":[{"text":"WALGREENS","conf":96},{"text":"Store #04417","conf":94},{"text":"500 W Madison St","conf":94},{"text":"Chicago, IL 60661","conf":96},{"text":"Nov 15, 2026   3:05 BM!","conf":68},{"text":"ADVIL 50CT              9.99","conf":93},{"text":"TOOTHPASTE MINT          4.49","conf":95},{"text":"VITAMIN D3               899","conf":70},{"text":"BANDAGE ASST             3:29","conf":90},{"text":"SUBTOTAL               26076","conf":67},{"text":"TAX 6.25%               0:55","conf":80},{"text":"TOTAL                  27:31","conf":82},{"text":"DEBIT                  ZENS","conf":64},{"text":"REWARDS POINTS EARNED     24]","conf":83}],"us-4":[{"text":"SHELL","conf":95},{"text":"2200 Route 9","conf":95},{"text":"Albany NY 12205","conf":95},{"text":"2026-11-28 08:14","conf":93},{"text":"PUMP # 06","conf":93},{"text":"UNLEADED","conf":96},{"text":"12.304 GAL @ 3.459/GAL","conf":92},{"text":"FUEL TOTAL           42.56","conf":95},{"text":"CAR WASH                  2856","conf":73},{"text":"TOTAL                  45.12","conf":96},{"text":"CREDIT                 45.12","conf":94},{"text":"AUTH 004417","conf":96}],"us-6":[{"text":"LITTLE BEAN CAFE","conf":96},{"text":"Order #217","conf":96},{"text":"30 Nov 2026 9:02","conf":96},{"text":"Latte                     47295","conf":68},{"text":"Blueberry Muffin         BNE","conf":74},{"text":"Americano                3.50","conf":94},{"text":"Subtotal                12.20","conf":93},{"text":"Tax                       0.76","conf":96},{"text":"Total                   12°96","conf":90},{"text":"Visa                     12.96","conf":94}],"cord-02":[{"text":"roT AL   91000","conf":85},{"text":"CASH   91000","conf":90}]};

test('recorded OCR: a point read as a colon or a degree sign, the last of two totals, a misread TOTAL', () => {
  const r3 = readLines(RECORDED['us-3']!, CATS, TODAY);
  assert.equal(r3.total_cents, 2731);
  assert.equal(r3.store, 'Walgreens');
  assert.equal(r3.date, '2026-11-15');
  assert.equal(readLines(RECORDED['us-4']!, CATS, TODAY).total_cents, 4512); // FUEL TOTAL 42.56, then TOTAL 45.12
  assert.equal(readLines(RECORDED['us-6']!, CATS, TODAY).total_cents, 1296); // Total 12°96
  assert.equal(readLines(RECORDED['cord-02']!, CATS, TODAY).total_cents, 9100000); // roT AL 91000
  assert.equal(amountAtEnd('11/19/2026 10:31', 'cents'), null); // a time is not a price
  assert.equal(amountAtEnd('TOTAL                  27:31', 'cents')?.sure, false);
});

// ---- owner rules, 2026-12-02 (tuned on batch 1 of the web photos, reader-test/lab)
const X = (text: string, x: number, conf = 92): OcrLine => ({ text, conf, x });

test('rule 2: discount, savings and weight lines indented under an item belong to it', () => {
  const r = readLines([
    X('FRESH MART', 0.3), X('05/14/2026 10:02', 0.3),
    X('FF ANIMAL 3.50', 0.05),
    X('BANANAS 2.00', 0.05), X('50% OFF -1.00', 0.15),
    X('YOGURT 2.50', 0.05), X('2 FOR 2 SAVINGS -0.50', 0.15), X('1 @ 0.99 /lb', 0.15),
    X('SUBTOTAL 6.00', 0.05), X('TAX 0.50', 0.05), X('BALANCE DUE 6.50', 0.05), X('VISA 6.50', 0.05),
  ], CATS, TODAY);
  assert.deepEqual(r.items.map((i) => [i.description, i.amount_cents]), [['FF ANIMAL', 350], ['BANANAS', 100], ['YOGURT', 200]]);
  assert.equal(r.total_cents, 650); // BALANCE DUE is the total, not a payment line
});

test('gate L11: a count or weight line under an item is information, never added to its price', () => {
  const r = readLines([
    X('TRADER JOES', 0.3), X('11/28/2026 17:40', 0.3),
    X('BANANA 0.76', 0.05), X('4 @ 0.19', 0.15),
    X('APPLES 3.74', 0.05), X('1.25 lb @ 2.99/lb 3.74', 0.15),
    X('BREAD 3.00', 0.05), X('2 x 1.50', 0.15), X('COUPON -0.50', 0.15),
    X('MILK 3.49', 0.05), X('4 @ 0.19', 0.05),
    X('SUBTOTAL 10.49', 0.05), X('TOTAL 10.49', 0.05),
  ], CATS, TODAY);
  assert.deepEqual(r.items.map((i) => [i.description, i.amount_cents]), [['BANANA', 76], ['APPLES', 374], ['BREAD', 250], ['MILK', 349]]);
  assert.equal(r.total_cents, 1049);
  for (const t of ['4 @ 0.19', '2 x 1.99  3.98', '1.25 lb @ 2.99/lb', '2.31 lb @ 0.59/lb   1.36']) assert.equal(qtyNote(t), true, t);
  for (const t of ['2 x Coke 3.00', '2% MILK 3.49', 'BANANA 0.76', '50% OFF -1.00']) assert.equal(qtyNote(t), false, t);
});

test('items round (batch 1 + 3): borders around a line, a subtotal read as an item, @-price modifiers, TAX1', () => {
  // A table border after the price or before the name is not part of either.
  assert.equal(amountAtEnd('| Coffee                           2.69 |', 'cents')?.cents, 269);
  const yolk = readLines([X('YOLK', 0.3), X('I Cakes/Egg & Meat 9.99 |', 0.05), X('| Coffee 2.69 |', 0.05), X('SUBTOTAL: 12.68', 0.05), X('Sales Tax: 1.33', 0.05), X('TOTAL: 14.01', 0.05)], CATS, TODAY);
  assert.deepEqual(yolk.items.map((i) => [i.description, i.amount_cents]), [['I Cakes/Egg & Meat', 999], ['Coffee', 269]]);
  const mc = readLines(L('MCDONALDS\n1 HASH BROWN 1.49\n! 1 LRG DIET Coke 1.89\nSUB TOTAL 3.38\nTOTAL 3.38'), CATS, TODAY);
  assert.deepEqual(mc.items.map((i) => [i.description, i.qty]), [['HASH BROWN', 1], ['LRG DIET Coke', 1]]);
  // No subtotal line was read and the last "item" is the sum of the others: it was the subtotal.
  const lego = readLines(L('LEGO STORE\nSHIPWRECK HIDEOUT 29.99\nBRICK BOX 10.00\nSUBTO 1g 39.99\nSales Tax 3.30\nTOTAL 43.29'), CATS, TODAY);
  assert.deepEqual(lego.items.map((i) => i.amount_cents), [2999, 1000]);
  // Gate L15: never dropped for its price alone. Every item stays, exactly as printed.
  const lattes = readLines(L('CORNER CAFE\nLATTE 4.50\nLATTE 4.50\nTOTAL 9.00'), CATS, TODAY);
  assert.deepEqual(lattes.items.map((i) => [i.description, i.amount_cents]), [['LATTE', 450], ['LATTE', 450]]);
  const bb = readLines(L('FARM STAND\nBREAD 3.00\nBUTTER 3.00\nTOTAL 6.00'), CATS, TODAY);
  assert.deepEqual(bb.items.map((i) => i.description), ['BREAD', 'BUTTER']);
  const tea = readLines(L('CAFE\nTEA 1.00\nSCONE 1.00\nSANDWICH 2.00\nTOTAL 4.00'), CATS, TODAY);
  assert.deepEqual(tea.items.map((i) => i.description), ['TEA', 'SCONE', 'SANDWICH']);
  for (const n of ['SUBTO 1g', 'Subtctal', 'T0TAL', 'SUBTTL']) assert.equal(readsLikeSubtotal(n), true, n);
  for (const n of ['LATTE', 'BUTTER', 'COTTON', 'SANDWICH', 'SUB SANDWICH', 'TOTE BAG']) assert.equal(readsLikeSubtotal(n), false, n);
  // ...and with a subtotal line read, an item that happens to equal the others stays.
  const three = readLines(L('CAFE\nTEA 1.00\nSCONE 1.00\nSANDWICH 2.00\nSUBTOTAL 4.00\nTOTAL 4.00'), CATS, TODAY);
  assert.equal(three.items.length, 3);
  // "BEEF @ 1.49" indented under the pizza is already in its price.
  const pp = readLines([X('PETER PIPER PIZZA', 0.3), X('1 LG THN PIZZA @ 8.80 10.29', 0.05), X('BEEF @ 1.49', 0.15), X('1 GARDEN SALAD @ 3.39 3.39', 0.05), X('Tax 1.17', 0.05), X('Amount Due 14.85', 0.05)], CATS, TODAY);
  assert.deepEqual(pp.items.map((i) => i.amount_cents), [1029, 339]);
  // TAX1 and TAX3 are tax, not things bought.
  const gas = readLines(L('SPEEDWAY\nPOP 1.39\nGROCERY 4.29\nTAX1 0.10\nTAX3 0.46\nTOTAL 6.24'), CATS, TODAY);
  assert.deepEqual(gas.items.map((i) => i.description), ['POP', 'GROCERY']);
  assert.equal(gas.tax_cents, 56);
});

test('gate L16: only table-border marks are taken off the front of a name, never a printed word', () => {
  const r = readLines(L('PANTRY\nI CANT BELIEVE 3.99\n| BUTTER 2.00\n[ MILK 1.50\nTOTAL 7.49'), CATS, TODAY);
  assert.deepEqual(r.items.map((i) => i.description), ['I CANT BELIEVE', 'BUTTER', 'MILK']);
});

test('rule 3: item names exactly as printed, only the price taken off', () => {
  const r = readLines(L('KWIK STOP\nFF ANIMAL 3.50\nGV 2% MLK GAL 2.98\nTOTAL 6.48'), CATS, TODAY);
  assert.deepEqual(r.items.map((i) => i.description), ['FF ANIMAL', 'GV 2% MLK GAL']);
});

test('the total: AMT DUE, and the one that is the subtotal plus tax', () => {
  const due = readLines([X('CORNER CAFE', 0.3), X('LATTE 4.50', 0.05), X('MUFFIN 3.00', 0.05), X('Subtotal 7.50', 0.05), X('Tax 0.60', 0.05), X('AMT DUE 8.10', 0.05), X('Cash 10.00', 0.05), X('Change 1.90', 0.05)], CATS, TODAY);
  assert.equal(due.total_cents, 810);
  const two = readLines([X('CORNER CAFE', 0.3), X('LATTE 4.50', 0.05), X('Subtotal 4.50', 0.05), X('Tax 0.36', 0.05), X('Total 4.50', 0.05), X('Total 4.86', 0.05)], CATS, TODAY);
  assert.equal(two.total_cents, 486);
});

test('specks after a price leave the price, marked unsure; a unit price is not a price', () => {
  assert.deepEqual(amountAtEnd('91.45     HAAG Sms', 'cents'), { ...amountAtEnd('91.45', 'cents')!, sure: false });
  assert.equal(amountAtEnd('1 @ 0.99 /lb', 'cents'), null);
});

test('no date printed: no date, never one made from other numbers', () => {
  const r = readLines(L('KWIK STOP\nReg 12 05 18 Trans 4471\nCOFFEE 1.99\nTotal 1.99'), CATS, TODAY);
  assert.equal(r.date, null);
  assert.equal(r.total_cents, 199);
});

test('rule 1: no total, or an unsure one, is too unclear to keep; a clear receipt is kept', () => {
  assert.equal(UNCLEAR_BELOW, 50);
  assert.equal(judged(US, CATS, TODAY).unclear, false);
  const smudge = judged([X('~~ ::', 0.3, 30), X('l1 .. ~', 0.1, 30)], CATS, TODAY);
  assert.equal(smudge.unclear, true);
  assert.equal(smudge.reading.total_cents, null);
  const faint = judged(L('CORNER MARKET\nEGGS 3.98\nT0TAL 3.98', 35), CATS, TODAY);
  assert.equal(faint.unclear, faint.reading.total_cents === null || faint.c.total < 50);
});

test('the pass kept: a total two passes read alike wins over a surer store or date, which stay from the surest pass', () => {
  const judge = (l: OcrLine[]) => judged(l, CATS, TODAY);
  const pass = (s: string, conf = 90) => { const lines = L(s, conf); return { lines, ...judge(lines) }; };
  // nothing adds up on any pass (items 7.00, subtotal 8.10, tax 0.11): the vote decides
  const top = 'COSTCO\nWHOLESALE\nMILK 3.00\nBREAD 4.00';
  const sure = pass(top + '\nSUBTOTAL 8.10\nTAX 0.11\nTOTAL 88.11\n1/10/2026 18:11', 95);
  const a = pass(top + '\nSUBTOTAL 8.10\nTAX 0.11\nTOTAL 8.11\n91/18/2826 18:11', 60);
  const b = pass('C0STC0\nMILK 3.00\nTOTAL 8.11', 50);
  assert.ok(sure.overall > a.overall && sure.overall > b.overall);
  const kept = chosenPass([sure, a, b], judge);
  assert.equal(kept.reading.total_cents, 811);
  const r = readLines(kept.lines, CATS, TODAY);
  assert.deepEqual([r.store, r.date, r.total_cents], ['Costco', '2026-01-10', 811]);
  // no total read alike twice (or two totals as often): the surest pass, as before
  assert.equal(chosenPass([sure, a], judge), sure);
  assert.equal(chosenPass([sure, a, b, pass(top + '\nTOTAL 88.11', 40)], judge), sure);
  // the surest pass agrees: it is kept as it is
  assert.equal(chosenPass([sure, pass(top + '\nTOTAL 88.11', 40), a], judge), sure);
});

test('gate L21: a pass whose items and tax add up to its own total wins over a vote', () => {
  const judge = (l: OcrLine[]) => judged(l, CATS, TODAY);
  const pass = (s: string, conf = 90) => { const lines = L(s, conf); return { lines, ...judge(lines) }; };
  const top = 'CORNER MARKET\n1/10/2026\nMILK 3.00\nBREAD 5.00\nSUBTOTAL 8.00\nTAX 0.11';
  const clear = pass(top + '\nTOTAL 8.11', 95);
  assert.ok(clear.addsUp && !clear.unclear);
  // two weaker passes drop the same digit of the total only: the clear pass stays as it is
  const weak = pass(top + '\nTOTAL 3.11', 50);
  assert.equal(chosenPass([clear, weak, pass(top + '\nTOTAL 3.11', 45)], judge), clear);
  // the surest pass does not add up, another does: that one, not the vote
  const off = pass('CORNER MARKET\n1/10/2026\nMILK 3.00\nBREAD 5.00\nTOTAL 88.11', 98);
  const adds = pass(top + '\nTOTAL 8.11', 40);
  assert.ok(off.overall > adds.overall && !off.addsUp);
  assert.equal(chosenPass([off, weak, pass(top + '\nTOTAL 3.11', 45), adds], judge), adds);
});

test('gate L19: dates only from date lines, never an item line with its price or a code; a mended date is marked', () => {
  const dateOf = (t: string) => readLines(L('SHOP\n' + t + '\nA 1.00\nTOTAL 1.00'), CATS, TODAY).date;
  assert.equal(dateOf('MAYO @2.25\nMARINARA @1.26\nDECAF 12 24CT 9.99\n11/20/2026 10:12'), '2026-11-20');
  assert.equal(dateOf('MAYO @2.25'), null);
  assert.equal(dateOf('MARINARA @1.26'), null);
  assert.equal(dateOf('DECAF 12 24CT'), null);
  assert.equal(dateOf('TRN 98-12-25'), null);
  assert.equal(dateOf('AUTH 98/11/25'), null);
  assert.equal(dateOf('SKU 88-11-22-25'), null);
  assert.equal(dateOf('REF# 11/20/25'), null);
  assert.equal(dateOf('GIFT TAG 11-05-25 3.99'), null);
  // dates as printed still read, with a time or text after them
  assert.equal(dateOf('11/20/2026 10:12 PM REG 4'), '2026-11-20');
  assert.equal(dateOf("Nov@3'26 7:41PM"), '2026-11-03');
  assert.equal(dateOf('September 5, 2026'), '2026-09-05');
  assert.equal(dateOf('#4 APRO4 16 5:09PM'), '2016-04-04');
  assert.equal(readLines(L('SHOP\n84/20/2826 12:18\nTOTAL 1.00'), CATS, TODAY).date_mended, true);
  assert.equal(readLines(L('SHOP\n04/20/2026 12:18\nTOTAL 1.00'), CATS, TODAY).date_mended, undefined);
});

test('gate L20: chain cues only from the header and footer, never an item, card or gift-card line', () => {
  const storeOf = (t: string) => readLines(L(t), CATS, TODAY).store;
  assert.equal(storeOf('PUBLIX\nDOVE EXTRA CARE BODY WASH 6.99\nTOTAL 6.99'), 'Publix');
  assert.equal(storeOf('WALGREENS\nEXTRACARE HAND CREAM 4.99\nTOTAL 4.99\nwalgreens.com'), 'Walgreens');
  assert.equal(storeOf('SPROUTS\nAPPLES 2.00\nTOTAL 2.00\nCOSTCO ANYWHERE VISA'), 'Sprouts');
  assert.equal(storeOf('SAFEWAY\nWALMART.COM GIFT CARD 25.00\nTOTAL 25.00'), 'Safeway');
  assert.equal(storeOf('SPROUTS\nAPPLES 2.00\nTOTAL 2.00\nTARGET CIRCLE CARD'), 'Sprouts');
  // an item line deep in a long receipt is no cue either, even without a price on it
  assert.equal(storeOf('CORNER MARKET\n' + Array.from({ length: 10 }, (_, i) => 'ITEM ' + i + ' 1.00').join('\n') + '\nSHOPPING AT KROGER\n1.00\nTOTAL 11.00'), 'Corner Market');
  // the footer still speaks: a slogan or the chain's own address after the total
  assert.equal(storeOf('STORE 12\nAPPLES 2.00\nTOTAL 2.00\nThank you for shopping at Kroger'), 'Kroger');
});

test('a mended date is never impossible or after today: no date then (the form starts from the day added, marked)', () => {
  const dateOf = (t: string, today = TODAY) => readLines(L('SHOP\n' + t + '\nA 1.00\nTOTAL 1.00'), CATS, today).date;
  assert.equal(dateOf('84/20/2826 12:18'), '2026-04-20');
  assert.equal(dateOf('84/20/2826 12:18', '2026-04-18'), null);
  assert.equal(dateOf('89/31/26 12:18'), null);
  assert.equal(dateOf('82/38/2826 12:18'), null);
  assert.equal(dateOf('82/29/2825 12:18'), null);
  assert.equal(dateOf('09/89/2027 12:18'), null);
});
