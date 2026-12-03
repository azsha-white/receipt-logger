// Which household script this page talks to. Nothing here is secret: the passcode guards the script.
//
// The owner's phone link is the page's address with #connect=<script address> (Receipt Logger > Phone link in the
// Sheet). The page keeps that address on this device, takes the hash out of the address bar and shows ?connect=<script
// address> instead, so a bookmark or a Home Screen icon carries it too: an iPhone Home Screen app has storage of its own
// and starts empty. Order: a #connect= link, then what this device kept, then ?connect=, then src/config.ts (developers).
// Anything that is not a script address is ignored.
import { isScriptUrl } from './shared/receipts.js';

export const CONNECT_KEY = 'receipt-logger.script';
const PREFIX = 'receipt-logger.';

export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export type Connection = {
  /** The script address, or '' when this page is not connected. */
  url: string;
  /** Where it came from. Only a 'config' one cannot be forgotten on this device. */
  from: 'link' | 'device' | 'address' | 'config' | 'none';
  /** The address to show instead of the current one (history.replaceState), or null to leave it. */
  address: string | null;
  /** A link moved this device to another household's script: what belonged to the old one must go. */
  switched: boolean;
};

function decoded(text: string): string {
  try { return decodeURIComponent(text).trim(); } catch { return ''; }
}

function read(store: Store | null): string {
  try { return store?.getItem(CONNECT_KEY) ?? ''; } catch { return ''; }
}

function keep(store: Store | null, url: string) {
  try { store?.setItem(CONNECT_KEY, url); } catch { /* storage is blocked: the address still carries it */ }
}

/**
 * Work out the script for this visit. `askSwitch` is called only when a link names a different script than the one this
 * device already uses; it says whether to switch.
 */
export function connect(href: string, store: Store | null, config: string, askSwitch: () => boolean): Connection {
  const at = new URL(href);
  const hashed = at.hash.startsWith('#connect=') ? decoded(at.hash.slice('#connect='.length)) : null;
  const inAddress = (at.searchParams.get('connect') ?? '').trim();
  const kept = read(store).trim();
  const stored = isScriptUrl(kept) ? kept : '';

  let url = '';
  let from: Connection['from'] = 'none';
  let switched = false;
  if (hashed !== null && isScriptUrl(hashed)) {
    if (stored && stored !== hashed && !askSwitch()) {
      url = stored;
      from = 'device';
    } else {
      switched = stored !== '' && stored !== hashed;
      url = hashed;
      from = 'link';
      keep(store, url);
    }
  } else if (stored) {
    url = stored;
    from = 'device';
  } else if (isScriptUrl(inAddress)) {
    url = inAddress;
    from = 'address';
    keep(store, url);
  } else if (isScriptUrl(config)) {
    url = config.trim();
    from = 'config';
  }

  const next = new URL(at.href);
  if (hashed !== null) next.hash = '';
  if (url && from !== 'config') next.searchParams.set('connect', url);
  else next.searchParams.delete('connect');
  let address = next.href;
  if (address.endsWith('#')) address = address.slice(0, -1);
  return { url, from, address: address === href ? null : address, switched };
}

/**
 * Forget what this device kept for its household: the session, typing and photos not yet sent, the view. With
 * `everything`, the script address too. `dropPhotos` deletes the waiting photos (IndexedDB in the browser).
 */
export function forgetHousehold(store: Store | null, everything: boolean, dropPhotos: () => void) {
  try {
    if (store) {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith(PREFIX) && (everything || k !== CONNECT_KEY)) keys.push(k);
      }
      keys.forEach((k) => store.removeItem(k));
    }
  } catch { /* storage is blocked: nothing was kept */ }
  try { dropPhotos(); } catch { /* no IndexedDB: nothing was kept */ }
}

/** The address of the bare page: no script address and no screen in it. */
export function bareAddress(href: string): string {
  const at = new URL(href);
  at.searchParams.delete('connect');
  at.hash = '';
  return at.href.replace(/#$/, '');
}
