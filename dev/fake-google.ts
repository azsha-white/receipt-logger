// In-memory stand-ins for the Google services the backend uses, and a loader that runs the real apps-script/*.js files
// over them. Used by the tests and by "npm run dev" (dev/fake-backend.ts). Never part of the built page.
// It checks our own code, not Google's behaviour: what only the real services can prove is listed in docs/SETUP.md.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import vm from 'node:vm';

export type Cell = string | number | boolean | Date | { formula: string };

/** What a real Sheet does with a typed value: a leading apostrophe means text, "=" a formula, and so on. */
function asTyped(v: unknown, makeDate: (y: number, m: number, d: number) => Date): Cell {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') return v as Cell;
  if (v.startsWith("'")) return v.slice(1);
  if (/^[=+]./.test(v) || /^-[^\d.]/.test(v)) return { formula: v };
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v);
  if (day) return makeDate(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  return v;
}

type Hooks = { onWrite?: () => void };

/** "YYYY-MM-DD" of an instant on the calendar of a time zone. */
export function dayIn(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
/** The instant that is midnight starting this day in a time zone. */
function midnightIn(tz: string, y: number, m: number, d: number): number {
  const wall = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  };
  let t = Date.UTC(y, m, d);
  for (let i = 0; i < 3; i++) t = Date.UTC(y, m, d) - (wall(t) - t);
  return t;
}

export function fakeSheet(name: string, log: string[], hooks: Hooks, makeDate = (y: number, m: number, d: number) => new Date(y, m, d),
  dayShown = (d: Date) => dayIn(d, Intl.DateTimeFormat().resolvedOptions().timeZone)) {
  const grid: Cell[][] = [];
  let maxRows = 1000;
  const filled = (v: Cell | undefined) => v !== '' && v !== undefined;
  const lastRow = () => {
    for (let r = grid.length - 1; r >= 0; r--) if ((grid[r] ?? []).some(filled)) return r + 1;
    return 0;
  };
  const lastCol = () => Math.max(0, ...grid.map((row) => (row ?? []).reduce<number>((n, v, i) => (filled(v) ? i + 1 : n), 0)));
  const range = (r: number, c: number, nr: number, nc: number) => {
    if (r < 1 || c < 1 || nr < 1 || nc < 1 || r + nr - 1 > maxRows) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    const self = {
      getValues: () => {
        log.push('sheet.read ' + name);
        return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
          const v = grid[r - 1 + i]?.[c - 1 + j] ?? '';
          return typeof v === 'object' && 'formula' in v ? '#FORMULA ' + v.formula : v;
        }));
      },
      /** As the cell shows it: a date cell (formatted yyyy-mm-dd) shows its own day, whatever the time zones. */
      getDisplayValues: () => {
        log.push('sheet.read ' + name);
        return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
          const v = grid[r - 1 + i]?.[c - 1 + j] ?? '';
          return v instanceof Date ? dayShown(v) : typeof v === 'object' ? '#FORMULA' : typeof v === 'boolean' ? String(v).toUpperCase() : String(v);
        }));
      },
      setValues: (vals: unknown[][]) => {
        if (vals.length !== nr || vals.some((row) => row.length !== nc)) throw new Error('The number of rows or columns in the data does not match the range.');
        log.push('sheet.write ' + name);
        hooks.onWrite?.();
        vals.forEach((row, i) => row.forEach((v, j) => {
          const line = (grid[r - 1 + i] ??= []);
          while (line.length < c - 1 + j) line.push('');
          line[c - 1 + j] = asTyped(v, makeDate);
        }));
        return self;
      },
      setFontWeight: () => self, setBackground: () => self, setNumberFormat: () => self,
    };
    return self;
  };
  return {
    name, grid,
    getName: () => name,
    getLastRow: lastRow,
    getLastColumn: lastCol,
    getMaxRows: () => maxRows,
    setMaxRows: (n: number) => { maxRows = n; },
    getRange: range,
    setFrozenRows: () => undefined,
    clear: () => { grid.length = 0; },
    insertRowsAfter: (_after: number, n: number) => { maxRows += n; },
    deleteRows: (first: number, n: number) => {
      if (n >= maxRows - 1) throw new Error('It is not possible to delete all non-frozen rows.');
      log.push('sheet.delete ' + name);
      grid.splice(first - 1, n);
      maxRows -= n;
    },
  };
}

// ---- the reader. Answers are made up here; nothing is ever sent anywhere.

export type ReadRequest = {
  model: string; max_tokens: number; output_config: Record<string, unknown>;
  messages: { role: string; content: { type: string; text?: string; source?: { type: string; media_type: string; data: string } }[] }[];
};
export type ReadReply = { code: number; json: unknown };

/** The answer Claude would give, around what it read. */
export function readerSays(reading: unknown, stop_reason = 'end_turn'): ReadReply {
  return { code: 200, json: { type: 'message', stop_reason, content: [{ type: 'thinking', thinking: '', signature: 'fake' }, { type: 'text', text: JSON.stringify(reading) }] } };
}

const line = (description: string, amount_cents: number, category_guess = 'Groceries', unsure = false) => ({ description, qty: null, amount_cents, category_guess, unsure });

const READ_ITEMS = [
  line('Organic milk', 549), line('Eggs, large', 429), line('Sourdough bread', 599), line('Chicken thighs', 1184),
  line('Baby spinach', 349), line('Bananas', 187), line('Vitamin D', 1099, 'Health'), line('Dish soap', 425, 'Household'),
  line('Store coupon', -200),
];
/** 46.21 of items, 2.65 tax, 48.86 in all. */
export const GOOD_READING = { store: 'Corner Market', date: '2026-11-19', tax_cents: 265, tip_cents: null, total_cents: 4886, items: READ_ITEMS };
/** One price misread: 18.84 instead of 11.84. */
export const MISMATCH_READING = { ...GOOD_READING, items: READ_ITEMS.map((i) => (i.description === 'Chicken thighs' ? { ...i, amount_cents: 1884, unsure: true } : i)) };
/** No date, and no total. */
export const PARTLY_READING = { ...GOOD_READING, date: null, total_cents: null };

export type FakeFile = { id: string; name: string; mimeType: string; parents: string[]; bytes: number[]; trashed: boolean };

export function makeGoogle() {
  const log: string[] = [];
  const hooks: Hooks & { beforeCreate?: () => void; afterCreate?: () => void } = {};
  const clock = { offset: 0, frozen: null as number | null };
  const now = () => (clock.frozen ?? Date.now()) + clock.offset;
  class FakeDate extends Date {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [now()]) as [number]));
    }
    static now() { return now(); }
  }
  // The Sheet's time zone (File, Settings) and the script's (appsscript.json). Apps Script hands a date cell to the
  // script as midnight of its day in the script's time zone; the real ones may differ (practice run H1).
  const zones = { sheet: 'America/New_York', script: 'America/New_York' };
  const makeDate = (y: number, m: number, d: number) => new FakeDate(midnightIn(zones.script, y, m, d));
  const dayShown = (d: Date) => dayIn(d, zones.script);

  const sheets = [fakeSheet('Sheet1', log, hooks, makeDate, dayShown)];
  /** The spreadsheet's id. A test makes "a copy" by changing it: tabs and script properties stay, as they may in a copy. */
  const sheetFile = { id: 'FAKE-sheet-original' };
  const ss = {
    getId: () => sheetFile.id,
    getSheetByName: (n: string) => sheets.find((s) => s.name === n) ?? null,
    insertSheet: (n: string) => { const s = fakeSheet(n, log, hooks, makeDate, dayShown); sheets.push(s); return s; },
    getSheets: () => sheets,
    deleteSheet: (s: unknown) => { sheets.splice(sheets.indexOf(s as never), 1); },
    getSpreadsheetTimeZone: () => zones.sheet,
    getUrl: () => 'https://docs.google.com/spreadsheets/d/FAKE/edit',
  };

  const props = new Map<string, string>();
  const propReads: string[] = [];
  const cache = new Map<string, { v: string; until: number }>();
  const files: FakeFile[] = [];
  const lock = { held: false };
  const reader = {
    requests: [] as { headers: Record<string, string>; body: ReadRequest }[],
    reply: (_body: ReadRequest, _n: number): ReadReply => readerSays(GOOD_READING),
  };
  const ui = { prompts: [] as string[], alerts: [] as string[], answers: [] as (string | null)[], menu: [] as string[], dialogs: [] as { title: string; html: string }[] };
  /**
   * The web app. `deployedAt`: where it really answers, as Anyone. `url`: what ScriptApp.getService().getUrl() says, which
   * can be null, the test address (/dev), an id that is not the deployment, or something else. `requests`: every fetch of it.
   */
  const service = {
    deployedAt: '',
    url: null as string | null,
    getUrlThrows: false,
    requests: [] as { url: string; method: string; payload: string }[],
    answer: (url: string, method: string, payload: string): { code: number; text: string } => {
      if (service.deployedAt === '' || url !== service.deployedAt) return { code: 404, text: '<html>Sorry, unable to open the file at this time.</html>' };
      const app = ctx as unknown as { doGet: () => { text: string }; doPost: (e: unknown) => { text: string } };
      return { code: 200, text: method === 'post' ? app.doPost({ postData: { contents: payload } }).text : app.doGet().text };
    },
  };
  const signed = (b: Uint8Array) => Array.from(b, (n) => (n > 127 ? n - 256 : n));
  const raw = (bytes: number[]) => Buffer.from(bytes.map((n) => n & 255));

  const ctx = vm.createContext({
    Date: FakeDate,
    console: { log: () => undefined, error: (m: unknown) => { log.push('console.error ' + String(m)); } },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      flush: () => undefined,
      getUi: () => {
        const menu = { addItem: (name: string, fn: string) => { ui.menu.push(name + ' = ' + fn); return menu; }, addSeparator: () => menu, addToUi: () => undefined };
        return {
          Button: { OK: 'OK', CANCEL: 'CANCEL' }, ButtonSet: { OK_CANCEL: 'OK_CANCEL' },
          createMenu: () => menu,
          alert: (m: string) => { ui.alerts.push(m); },
          showModalDialog: (out: { html: string }, title: string) => { ui.dialogs.push({ title, html: out.html }); },
          prompt: (_title: string, text: string) => {
            ui.prompts.push(text);
            const a = ui.answers.shift() ?? null;
            return { getSelectedButton: () => (a === null ? 'CANCEL' : 'OK'), getResponseText: () => a ?? '' };
          },
        };
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => { propReads.push(k); return props.get(k) ?? null; },
        setProperty: (k: string, v: string) => {
          if (v.length > 9000) throw new Error('Argument too large: value');
          props.set(k, v);
        },
        getKeys: () => [...props.keys()],
        deleteProperty: (k: string) => { props.delete(k); },
        deleteAllProperties: () => { props.clear(); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => { const e = cache.get(k); return e && e.until > now() ? e.v : null; },
        put: (k: string, v: string, seconds: number) => { cache.set(k, { v, until: now() + seconds * 1000 }); },
        remove: (k: string) => { cache.delete(k); },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => { if (lock.held) return false; lock.held = true; return true; },
        releaseLock: () => { lock.held = false; },
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (_a: string, s: string) => signed(createHash('sha256').update(s, 'utf8').digest()),
      computeHmacSha256Signature: (v: number[], k: number[]) => signed(createHmac('sha256', raw(k)).update(raw(v)).digest()),
      getUuid: () => randomUUID(),
      newBlob: (d: string | number[]) => ({ getBytes: () => (typeof d === 'string' ? signed(Buffer.from(d, 'utf8')) : d) }),
      base64Decode: (s: string) => signed(Buffer.from(s, 'base64')),
      base64Encode: (b: number[]) => raw(b).toString('base64'),
      formatDate: (d: Date, tz: string, format: string) => {
        if (format !== 'yyyy-MM-dd') throw new Error('The fake formats yyyy-MM-dd only, not ' + format);
        return dayIn(d, tz);
      },
    },
    Session: { getScriptTimeZone: () => zones.script },
    Drive: {
      Files: {
        create: (meta: { name: string; mimeType: string; parents?: string[] }, blob: { getBytes: () => number[] } | null) => {
          if (lock.held) throw new Error('Drive called while the lock is held');
          log.push('drive.create');
          hooks.beforeCreate?.();
          const f = { id: 'file-' + (files.length + 1), name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], bytes: blob ? blob.getBytes() : [], trashed: false };
          files.push(f);
          hooks.afterCreate?.();
          return { id: f.id, webViewLink: 'https://drive.google.com/file/d/' + f.id };
        },
        list: ({ q }: { q: string }) => {
          if (lock.held) throw new Error('Drive called while the lock is held');
          log.push('drive.list');
          const name = /name = '([^']+)'/.exec(q)?.[1];
          return { files: files.filter((f) => f.name === name && !f.trashed).map((f) => ({ id: f.id, webViewLink: 'https://drive.google.com/file/d/' + f.id })) };
        },
        update: (change: { trashed?: boolean }, id: string) => {
          if (lock.held) throw new Error('Drive called while the lock is held');
          log.push('drive.update');
          const f = files.find((x) => x.id === id);
          if (!f) throw new Error('File not found: ' + id);
          if (change.trashed) f.trashed = true;
        },
      },
    },
    ScriptApp: {
      getOAuthToken: () => 'fake-oauth',
      getService: () => ({ getUrl: () => { if (service.getUrlThrows) throw new Error('You do not have permission to call ScriptApp.getService'); return service.url; } }),
    },
    HtmlService: {
      createHtmlOutput: (html: string) => { const out = { html, setWidth: () => out, setHeight: () => out }; return out; },
    },
    UrlFetchApp: {
      fetch: (url: string, options?: { headers?: Record<string, string>; payload?: string; method?: string }) => {
        if (lock.held) throw new Error('UrlFetchApp called while the lock is held');
        if (url === 'https://api.anthropic.com/v1/messages') {
          log.push('claude.request');
          const body = JSON.parse(options?.payload ?? '{}') as ReadRequest;
          reader.requests.push({ headers: options?.headers ?? {}, body });
          const answer = reader.reply(body, reader.requests.length); // may throw, like a timeout
          return { getResponseCode: () => answer.code, getContentText: () => JSON.stringify(answer.json) };
        }
        if (url.startsWith('https://script.google.com/')) {
          log.push('webapp.fetch');
          const method = (options?.method ?? 'get').toLowerCase();
          service.requests.push({ url, method, payload: options?.payload ?? '' });
          const a = service.answer(url, method, options?.payload ?? '');
          return { getResponseCode: () => a.code, getContentText: () => a.text };
        }
        log.push('drive.media');
        const f = files.find((x) => x.id === /files\/([^?]+)/.exec(url)?.[1]);
        return { getResponseCode: () => (f ? 200 : 404), getContent: () => f?.bytes ?? [] };
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({ text, setMimeType(mime: string) { return { text, mime }; } }),
    },
  });
  const dir = new URL('../apps-script/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js')).sort()) vm.runInContext(readFileSync(new URL(f, dir), 'utf8'), ctx, { filename: f });

  // The script's own functions, as the Sheet menu or the editor would run them.
  const gas = ctx as unknown as Record<string, (...args: any[]) => any>;
  const postText = (contents: string): string => gas.doPost({ postData: { contents, type: 'text/plain' } }).text;
  const call = (session: string, action: string, payload: Record<string, unknown> = {}) => JSON.parse(postText(JSON.stringify({ session, action, payload })));
  const tab = (n: string) => {
    const s = ss.getSheetByName(n);
    if (!s) throw new Error('No tab ' + n);
    return s;
  };
  return { gas, ctx, ss, sheetFile, sheets, tab, log, hooks, clock, now, props, propReads, cache, files, lock, reader, ui, service, zones, makeDate, postText, call };
}

export type FakeGoogle = ReturnType<typeof makeGoogle>;
