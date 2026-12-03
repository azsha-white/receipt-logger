// Photos that are not in the household's Drive yet. Each is put in this browser's own storage first, sent, and dropped only
// after the script confirms it. Whatever fails is tried again.

export type Waiting = {
  photo_id: string;
  receipt_id: string;
  order: number;
  type: string;
  /** The file as it was picked. An ArrayBuffer, because some phones cannot store Blobs. */
  bytes: ArrayBuffer;
  /** How often it was sent. Above zero, the script may already know this photo. */
  tries: number;
};

export type QueueStore = {
  all(): Promise<Waiting[]>;
  put(w: Waiting): Promise<void>;
  remove(photoId: string): Promise<void>;
};

type Options = {
  store: QueueStore;
  /** Resolves when the script has answered: true = saved, false = the photo was deleted meanwhile. */
  send: (w: Waiting) => Promise<boolean>;
  /** A failure that only a person can end (signed out): stop until kick(). */
  isFinal: (err: unknown) => boolean;
  /** A failure before anything went out that no retry can change (too big): not counted as a try, and not tried again
   * until the page is opened again. The other photos go on. */
  cannotSend?: (err: unknown) => boolean;
  onSent: (w: Waiting, saved: boolean) => void;
  onChange: () => void;
  /** Runs fn later; the tests pass their own. */
  later?: (fn: () => void, ms: number) => void;
};

const FIRST_RETRY_MS = 3000;
const LAST_RETRY_MS = 60000;

export function createQueue(opts: Options) {
  const later = opts.later ?? ((fn, ms) => { setTimeout(fn, ms); });
  let waiting: Waiting[] = [];
  const failed = new Map<string, unknown>();
  const stuck = new Map<string, unknown>();
  const held = new Set<string>();
  let sending: { w: Waiting; done: Promise<void> } | null = null;
  let running = false;
  let retryMs = FIRST_RETRY_MS;
  let retryPlanned = false;

  async function drop(photoId: string) {
    waiting = waiting.filter((w) => w.photo_id !== photoId);
    failed.delete(photoId);
    stuck.delete(photoId);
    await opts.store.remove(photoId).catch(() => {});
  }

  async function sendOne(w: Waiting): Promise<boolean> {
    try {
      w.tries++;
      await opts.store.put(w).catch(() => {});
      const saved = await opts.send(w);
      await drop(w.photo_id);
      retryMs = FIRST_RETRY_MS;
      opts.onSent(w, saved);
      return true;
    } catch (err) {
      if (opts.cannotSend?.(err)) {
        w.tries--; // it never left this phone
        await opts.store.put(w).catch(() => {});
        stuck.set(w.photo_id, err);
        return true;
      }
      failed.set(w.photo_id, err);
      return !opts.isFinal(err);
    }
  }

  async function run() {
    if (running) return;
    running = true;
    let goOn = true;
    while (goOn) {
      const w = waiting.find((x) => !held.has(x.receipt_id) && !failed.has(x.photo_id) && !stuck.has(x.photo_id));
      if (!w) break;
      const one = sendOne(w);
      sending = { w, done: one.then(() => {}) };
      opts.onChange();
      goOn = await one;
      sending = null;
      opts.onChange();
    }
    running = false;
    if (goOn && failed.size && !retryPlanned) {
      retryPlanned = true;
      later(() => { retryPlanned = false; kick(); }, retryMs);
      retryMs = Math.min(LAST_RETRY_MS, retryMs * 2);
    }
  }

  /** Try everything again now. */
  function kick() {
    failed.clear();
    void run();
  }

  return {
    async start() {
      const stored = await opts.store.all().catch(() => [] as Waiting[]);
      waiting = [...stored.filter((s) => !waiting.some((w) => w.photo_id === s.photo_id)), ...waiting];
      opts.onChange();
    },
    kick,
    /** Keeps the photo in this browser, then starts sending. */
    async add(w: Waiting) {
      waiting.push(w);
      await opts.store.put(w).catch(() => {}); // no storage (private window): it is still sent from memory
      opts.onChange();
      void run();
    },
    list: () => waiting as readonly Waiting[],
    errorOf: (photoId: string) => failed.get(photoId) ?? stuck.get(photoId),
    /** Stop sending the photos of a receipt, and wait for the one on its way. */
    async hold(receiptId: string) {
      held.add(receiptId);
      if (sending && sending.w.receipt_id === receiptId) await sending.done;
    },
    release(receiptId: string) {
      held.delete(receiptId);
      void run();
    },
    async remove(photoId: string) {
      await drop(photoId);
      opts.onChange();
    },
  };
}

/** The real store: IndexedDB in this browser. */
export function browserStore(): QueueStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => (opening ??= new Promise<IDBDatabase>((done, fail) => {
    const req = indexedDB.open('receipt-logger', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('photos', { keyPath: 'photo_id' }); };
    req.onsuccess = () => {
      // "Use another Sheet" deletes this database: let go of it, and open it afresh if it is needed again.
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      done(req.result);
    };
    req.onerror = () => fail(req.error);
  }));
  const run = async <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const tx = (await open()).transaction('photos', mode);
    const req = work(tx.objectStore('photos'));
    return new Promise((done, fail) => {
      tx.oncomplete = () => done(req.result);
      tx.onabort = tx.onerror = () => fail(tx.error);
    });
  };
  return {
    all: () => run('readonly', (s) => s.getAll() as IDBRequest<Waiting[]>),
    put: async (w) => { await run('readwrite', (s) => s.put(w)); },
    remove: async (id) => { await run('readwrite', (s) => s.delete(id)); },
  };
}
