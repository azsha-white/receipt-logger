import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fakeBackend } from './dev/fake-backend.ts';

// GitHub Pages serves this repo at https://azsha-white.github.io/receipt-logger/
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const buildId = (process.env.GITHUB_SHA ?? 'local').slice(0, 7);
const builtAt = new Date().toISOString();

/**
 * Reading on the phone (src/phone-reader.ts) needs Tesseract's worker, its WebAssembly core and the English data. They are
 * part of this site under ocr/, never fetched from anywhere else. The folder names carry the versions, so an update
 * never mixes old and new files. Only one core is ever downloaded: SIMD where the phone has it, else the plain one.
 */
const require_ = createRequire(import.meta.url);
const versionOf = (name: string) => (JSON.parse(readFileSync(require_.resolve(name + '/package.json'), 'utf8')) as { version: string }).version;
const OCR_DIRS = { js: 'ocr/tesseract-' + versionOf('tesseract.js'), core: 'ocr/core-' + versionOf('tesseract.js-core'), lang: 'ocr/eng-4.0.0_best_int' };
const OCR_PATHS = {
  worker: OCR_DIRS.js + '/worker.min.js',
  core: OCR_DIRS.core + '/tesseract-core-lstm.wasm.js',
  coreSimd: OCR_DIRS.core + '/tesseract-core-simd-lstm.wasm.js',
  lang: OCR_DIRS.lang,
};
const OCR_FILES: Record<string, string> = {
  [OCR_PATHS.worker]: require_.resolve('tesseract.js/dist/worker.min.js'),
  [OCR_DIRS.js + '/worker.min.js.LICENSE.txt']: require_.resolve('tesseract.js/dist/worker.min.js.LICENSE.txt'),
  [OCR_DIRS.js + '/LICENSE.md']: require_.resolve('tesseract.js/LICENSE.md'),
  [OCR_PATHS.core]: require_.resolve('tesseract.js-core/tesseract-core-lstm.wasm.js'),
  [OCR_PATHS.coreSimd]: require_.resolve('tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
  [OCR_DIRS.core + '/LICENSE']: require_.resolve('tesseract.js-core/LICENSE'),
  // tessdata (Apache-2.0, github.com/tesseract-ocr/tessdata), as packaged by @tesseract.js-data/eng
  [OCR_PATHS.lang + '/eng.traineddata.gz']: require_.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
};
const typeOf = (path: string) => (path.endsWith('.js') ? 'text/javascript' : path.endsWith('.gz') ? 'application/gzip' : 'text/plain; charset=utf-8');

function ocrFiles(): Plugin {
  return {
    name: 'receipt-logger-ocr-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').replace(/\?.*$/, '').slice(server.config.base.length);
        const from = OCR_FILES[path];
        if (!from) return next();
        res.setHeader('Content-Type', typeOf(path));
        res.end(readFileSync(from));
      });
    },
    generateBundle() {
      for (const [fileName, from] of Object.entries(OCR_FILES)) this.emitFile({ type: 'asset', fileName, source: readFileSync(from) });
    },
  };
}

/** Writes dist/version.json, which the live page polls to discover a newer release (src/version.ts). */
function versionFile(): Plugin {
  return {
    name: 'receipt-logger-version-file',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: pkg.version, build: buildId, built_at: builtAt }, null, 2) + '\n',
      });
    },
  };
}

export default defineConfig({
  base: '/receipt-logger/',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_ID__: JSON.stringify(buildId),
    __OCR__: JSON.stringify(OCR_PATHS),
  },
  plugins: [versionFile(), ocrFiles(), fakeBackend()], // the fake backend runs under "npm run dev" only
});
