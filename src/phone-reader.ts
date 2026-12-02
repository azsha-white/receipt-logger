// Reading a receipt on this phone, part 1: from the photos to printed lines, with Tesseract (Apache-2.0) in a worker.
// Its files are part of this site (vite.config.ts, ocr/): nothing is sent anywhere and no other address is asked.
// They are fetched the first time a photo is read on a phone and then kept: the English data in the browser's own
// storage, the rest in its cache. Part 2, the rules, is phone-reading.ts.
import type { Worker as Tesseract } from 'tesseract.js';
import { amountAtEnd, moneyStyleOf, type OcrLine } from './phone-reading.ts';

declare const __OCR__: { worker: string; core: string; coreSimd: string; lang: string };

/** Let go of Tesseract's memory a minute after the last reading. */
const IDLE_MS = 60_000;
let tesseract: Promise<Tesseract> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
/** Two ways of finding the lines: one column (best on a photo of a crumpled receipt), and one block of text (keeps a
 *  price far to the right on the line of its name, which the first can lose). Measured on the test photos (reader2 drive). */
let modes: string[] = [];

/** WebAssembly SIMD, tested as wasm-feature-detect does (the same bytes). */
const hasSimd = () => {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch {
    return false;
  }
};

function started(): Promise<Tesseract> {
  clearTimeout(idle);
  if (tesseract) return tesseract;
  const made = (async () => {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    const here = new URL(import.meta.env.BASE_URL, location.href).href;
    const w = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: here + __OCR__.worker,
      corePath: here + (hasSimd() ? __OCR__.coreSimd : __OCR__.core),
      langPath: here + __OCR__.lang,
      workerBlobURL: false,
      gzip: true,
      cacheMethod: 'write',
      cachePath: 'receipt-logger-ocr',
    });
    await w.setParameters({ preserve_interword_spaces: '1' });
    modes = [PSM.SINGLE_COLUMN, PSM.SINGLE_BLOCK];
    return w;
  })();
  tesseract = made;
  made.catch(() => { if (tesseract === made) tesseract = null; });
  return made;
}

function stopSoon() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    const was = tesseract;
    tesseract = null;
    void was?.then((w) => w.terminate()).catch(() => undefined);
  }, IDLE_MS);
}

/** Upright, grey, and big enough: Tesseract reads letters best at about 30 px high. Null when the browser cannot open it (HEIC). */
async function prepared(photo: Blob): Promise<HTMLCanvasElement | null> {
  const picture = await createImageBitmap(photo, { imageOrientation: 'from-image' }).catch(() => null);
  if (!picture) return null;
  const longest = Math.max(picture.width, picture.height);
  const k = longest < 2000 ? 2000 / longest : longest > 2600 ? 2600 / longest : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * k));
  canvas.height = Math.max(1, Math.round(picture.height * k));
  const pen = canvas.getContext('2d');
  if (!pen) return null;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.filter = 'grayscale(1)';
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas;
}

/** How much of a reading carries prices: each line with an amount at its end, weighted by how sure the OCR was. */
function priced(lines: OcrLine[]): number {
  const style = moneyStyleOf(lines.map((l) => l.text));
  return lines.reduce((n, l) => n + (amountAtEnd(l.text, style) ? l.conf / 100 : 0), 0);
}

/** The printed lines of the photos, in order, with how sure the OCR was of each. Each photo is read both ways and
 *  the way that found more prices is kept (about half a second more a photo on a laptop). */
export async function readPhotos(photos: Blob[]): Promise<{ lines: OcrLine[]; read: number }> {
  const w = await started();
  const lines: OcrLine[] = [];
  let read = 0;
  try {
    for (const photo of photos) {
      const canvas = await prepared(photo);
      if (!canvas) continue;
      let best: OcrLine[] | null = null;
      for (const mode of modes) {
        await w.setParameters({ tessedit_pageseg_mode: mode as never });
        const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
        const found: OcrLine[] = [];
        for (const block of data.blocks ?? []) {
          for (const para of block.paragraphs) for (const line of para.lines) found.push({ text: line.text.trim(), conf: line.confidence });
        }
        if (!best || priced(found) > priced(best)) best = found;
      }
      read++;
      lines.push(...(best ?? []));
      canvas.width = canvas.height = 0;
    }
  } finally {
    stopSoon();
  }
  return { lines, read };
}
