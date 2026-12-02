// The one way the page talks to the script: call(action, payload). Screens never use fetch.
// Holds the session token of this device and forgets it as soon as the script says SIGN_IN.
import { APPS_SCRIPT_URL } from './config.ts';
import { isScriptUrl, post, type ApiError } from './api.ts';
import type { Item, LearnedRule, PhotoEntry, Receipt, ReceiptInput } from './shared/receipts.js';
import type { PaidBackRow } from './report.ts';
import type { RawReading } from './phone-reading.ts';

const SESSION_KEY = 'receipt-logger.session';
// In "npm run dev" the script is the real code over fakes (dev/fake-backend.ts). The build drops that branch.
// The page's own "?fake=mismatch" and so on picks what the fake reader answers.
const URL_ = import.meta.env.DEV ? `${import.meta.env.BASE_URL}__fake${location.search}` : APPS_SCRIPT_URL;

export const isSetUp = import.meta.env.DEV || isScriptUrl(APPS_SCRIPT_URL);

export type SavedItem = Item & { receipt_id: string };
export type ListData = { receipts: Receipt[]; items: SavedItem[]; photos: PhotoEntry[]; paid_back: PaidBackRow[]; categories: string[]; sheet_url: string;
  /** Which reader runs: Claude in the script when the owner set a key, else this phone. Never the key itself. */
  reader?: 'claude' | 'phone';
  /** Fixes learned from earlier Saves (the Learned tab), oldest first. Missing from a script older than this page. */
  learned?: LearnedRule[] };
type Actions = {
  'sign_in': [{ passcode: string; nonce: string }, { session: string }];
  'list': [Record<string, never>, ListData];
  'photo.add': [{ receipt_id: string; photo_id: string; order: number; mime: string; base64: string }, { saved: boolean }];
  'photo.get': [{ photo_id: string }, { mime: string; base64: string }];
  'photo.delete': [{ photo_id: string }, { receipt_deleted: boolean }];
  'receipt.save': [{ receipt: ReceiptInput; items: Item[]; based_on: string; revision: string }, { receipt: Receipt; items: SavedItem[]; learned?: LearnedRule[] }];
  'receipt.delete': [{ receipt_id: string }, { deleted: boolean }];
  'read': [{ receipt_id: string }, { receipt: Receipt; items: SavedItem[]; written: boolean; photos_sent: number; photos_left: number }];
  'reading.put': [{ receipt_id: string; revision: string; reading: RawReading | null; photos_read: number }, { receipt: Receipt; items: SavedItem[]; written: boolean; photos_sent: number; photos_left: number }];
  'paid_back.add': [{ batch_id: string; rows: { receipt_id: string; still_owed: number }[] }, { added: number }];
  'paid_back.undo': [{ batch_id: string }, { removed: number }];
};

/** A call that did not work. `message` is plain words that can be shown. */
export class CallError extends Error {
  code: string;
  seconds: number;
  constructor(e: ApiError) {
    super(e.message);
    this.code = e.code;
    this.seconds = e.seconds ?? 0;
  }
}

let session = '';
try { session = localStorage.getItem(SESSION_KEY) ?? ''; } catch { /* storage is blocked: this visit only */ }
let onSignedOut = () => {};

function remember(token: string) {
  session = token;
  try {
    if (token) localStorage.setItem(SESSION_KEY, token);
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* this visit only */ }
}

export const isSignedIn = () => session !== '';
/** Called when the script no longer knows this device. */
export function whenSignedOut(fn: () => void) { onSignedOut = fn; }

export async function call<K extends keyof Actions>(action: K, payload: Actions[K][0]): Promise<Actions[K][1]> {
  const used = session;
  const result = await post<Actions[K][1]>(URL_, used, action, payload);
  if (result.ok) return result.data;
  if (result.error.code === 'SIGN_IN' && action !== 'sign_in' && session === used) {
    remember('');
    onSignedOut();
  }
  throw new CallError(result.error);
}

export async function signIn(passcode: string): Promise<void> {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');
  remember((await call('sign_in', { passcode, nonce })).session);
}
