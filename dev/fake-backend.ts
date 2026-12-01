// "npm run dev": the real apps-script files over in-memory Google services, behind one address. Never part of the build.
// Everything is forgotten when the dev server stops.
import type { Plugin } from 'vite';
import type { IncomingMessage } from 'node:http';
import { makeGoogle } from './fake-google.ts';

/** For the local fake only. The real passcode is set by the owner in the Sheet and is nowhere in this repository. */
export const DEV_PASSCODE = 'paper lantern fake otter';
const DELAY_MS = 150;

function start() {
  const google = makeGoogle();
  google.gas.setup();
  google.gas.setPasscode_(DEV_PASSCODE);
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
        } else if (path === '/state') {
          res.end(JSON.stringify({
            sheets: Object.fromEntries(google.sheets.map((s) => [s.name, s.grid])),
            drive: google.files.map(({ id, name, mimeType, bytes, trashed }) => ({ id, name, mimeType, size: bytes.length, trashed })),
            log: google.log,
          }));
        } else {
          await new Promise((done) => setTimeout(done, DELAY_MS));
          res.end(req.method === 'POST' ? google.postText(body) : google.gas.doGet().text);
        }
      });
    },
  };
}
