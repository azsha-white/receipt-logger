// "npm run dev": the real apps-script files over in-memory Google services, behind one address. Never part of the build.
// Everything is forgotten when the dev server stops.
import type { Plugin } from 'vite';
import type { IncomingMessage } from 'node:http';
import { GOOD_READING, makeGoogle, MISMATCH_READING, PARTLY_READING, readerSays, type ReadReply } from './fake-google.ts';

/** For the local fake only. The real passcode is set by the owner in the Sheet and is nowhere in this repository. */
export const DEV_PASSCODE = 'paper lantern fake otter';
const DELAY_MS = 150;
/** How long a reading takes. Other requests go through meanwhile, as on the real script. */
const READ_MS = 1500;

/** "?fake=..." on the page's address picks what the reader answers. */
const READERS: Record<string, () => ReadReply> = {
  ok: () => readerSays(GOOD_READING),
  mismatch: () => readerSays(MISMATCH_READING),
  partly: () => readerSays(PARTLY_READING),
  failed: () => ({ code: 500, json: { type: 'error' } }),
  // A wrong or revoked key, or the spending limit reached: the script says READER_UNAVAILABLE and the phone reads it.
  refused: () => ({ code: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }),
  timeout: () => { throw new Error('Address unavailable: timed out'); },
};

function start() {
  const google = makeGoogle();
  google.gas.setup();
  google.gas.setPasscode_(DEV_PASSCODE);
  google.gas.setReaderKey_('not-a-real-key-local-fake');
  return google;
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

export function fakeBackend(): Plugin {
  return {
    name: 'receipt-logger-fake-backend',
    apply: 'serve',
    configureServer(server) {
      let google = start();
      server.config.logger.info(`Fake backend. Passcode: ${DEV_PASSCODE}`);
      server.middlewares.use(`${server.config.base}__fake`, async (req, res) => {
        const body = await bodyOf(req);
        res.setHeader('Content-Type', 'application/json');
        const path = (req.url ?? '/').replace(/\?.*$/, '');
        if (path === '/reset') {
          google = start();
          res.end('{}');
        } else if (path === '/passcode') {
          res.end(JSON.stringify({ problem: google.gas.setPasscode_(body) }));
        } else if (path === '/seed') {
          // Many receipts at once for trying the page with a big household: a JSON list of receipt.save payloads.
          const session = google.call('', 'sign_in', { passcode: DEV_PASSCODE, nonce: 'ab'.repeat(32) }).data.session;
          const saves = JSON.parse(body) as Record<string, unknown>[];
          const failed = saves.map((s) => google.call(session, 'receipt.save', s)).filter((r) => !r.ok).length;
          google.call(session, 'sign_out');
          res.end(JSON.stringify({ saved: saves.length - failed, failed }));
        } else if (path === '/state') {
          res.end(JSON.stringify({
            sheets: Object.fromEntries(google.sheets.map((s) => [s.name, s.grid])),
            drive: google.files.map(({ id, name, mimeType, bytes, trashed }) => ({ id, name, mimeType, size: bytes.length, trashed })),
            log: google.log,
          }));
        } else {
          const mode = new URL(req.url ?? '/', 'http://fake').searchParams.get('fake') ?? 'ok';
          const isRead = /"action":"read"/.test(body);
          // "?fake=nokey" is a household with no reader key: the list says so, and the page reads photos itself.
          google.gas.setReaderKey_(mode === 'nokey' ? '' : 'not-a-real-key-local-fake');
          if (isRead) google.reader.reply = READERS[mode] ?? READERS.ok!;
          await new Promise((done) => setTimeout(done, isRead && mode !== 'nokey' ? READ_MS : DELAY_MS));
          res.end(req.method === 'POST' ? google.postText(body) : google.gas.doGet().text);
        }
      });
    },
  };
}
