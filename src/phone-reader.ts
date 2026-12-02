// Reading a receipt on this phone, part 1: from the photos to printed lines, with Tesseract (Apache-2.0) in a worker.
// Its files are part of this site (vite.config.ts, ocr/): nothing is sent anywhere and no other address is asked.
// They are fetched the first time a photo is read on a phone and then kept: the English data in the browser's own
// storage, the rest in its cache. Part 2, the rules, is phone-reading.ts.
import type { Worker as Tesseract } from 'tesseract.js';
import { chosenPass, type Judged, type OcrLine, type Pass } from './phone-reading.ts';

declare const __OCR__: { worker: string; core: string; coreSimd: string; lang: string };

/** Let go of Tesseract's memory a minute after the last reading. */
const IDLE_MS = 60_000;
let tesseract: Promise<Tesseract> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
/** Two ways of finding the lines: one column (best on a photo of a crumpled receipt), and one block of text (keeps a
 *  price far to the right on the line of its name, which the first can lose). */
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

/**
 * Upright, grey, about 1300 px across the receipt (or 2000 px along it), with the paper stretched to white and the ink
 * to black. flatten: also divide each pixel by the paper's own brightness, for shadows and curled paper. Null when the
 * browser cannot open it (HEIC). Measured on 100 web photos of receipts (reader-test/lab, batch 1).
 */
async function prepared(photo: Blob, flatten: boolean): Promise<HTMLCanvasElement | null> {
  const picture = await createImageBitmap(photo, { imageOrientation: 'from-image' }).catch(() => null);
  if (!picture) return null;
  const { width: w, height: h } = picture;
  const longest = Math.max(w, h);
  let k = Math.max(1300 / Math.min(w, h), 2000 / longest);
  k = Math.max(Math.min(k, 4200 / longest, Math.sqrt(8e6 / (w * h))), Math.min(1, 2600 / longest));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) return null;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.filter = 'grayscale(1)';
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  pen.filter = 'none';
  picture.close();
  const img = pen.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const n = canvas.width * canvas.height;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = d[i * 4]!;
  if (flatten) {
    // The paper's brightness: a small copy, each spot the lightest of its neighbours (so ink does not count), blurred
    // back up to full size.
    const f = Math.max(8, Math.round(Math.min(canvas.width, canvas.height) / 40));
    const s = document.createElement('canvas');
    s.width = Math.max(1, Math.round(canvas.width / f));
    s.height = Math.max(1, Math.round(canvas.height / f));
    const sp = s.getContext('2d', { willReadFrequently: true })!;
    sp.imageSmoothingQuality = 'high';
    sp.drawImage(canvas, 0, 0, s.width, s.height);
    const sd = sp.getImageData(0, 0, s.width, s.height);
    const src = Uint8ClampedArray.from(sd.data);
    for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) {
      let m = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const yy = Math.min(s.height - 1, Math.max(0, y + dy));
        const xx = Math.min(s.width - 1, Math.max(0, x + dx));
        m = Math.max(m, src[(yy * s.width + xx) * 4]!);
      }
      const o = (y * s.width + x) * 4;
      sd.data[o] = sd.data[o + 1] = sd.data[o + 2] = m;
    }
    sp.putImageData(sd, 0, 0);
    const b = document.createElement('canvas');
    b.width = canvas.width;
    b.height = canvas.height;
    const bp = b.getContext('2d', { willReadFrequently: true })!;
    bp.imageSmoothingQuality = 'high';
    bp.filter = 'blur(' + Math.round(f / 2) + 'px)';
    bp.drawImage(s, 0, 0, canvas.width, canvas.height);
    const bg = bp.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < n; i++) g[i] = Math.min(255, (255 * g[i]!) / Math.max(24, bg[i * 4]!));
    s.width = s.height = b.width = b.height = 0;
  }
  // Stretch: the darkest half percent goes black, the brightest 30% (the paper) white.
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[Math.round(g[i]!)]!++;
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]!; if (acc >= n * 0.005) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]!; if (acc >= n * 0.3) { hi = v; break; } }
  if (hi - lo < 16) { lo = 0; hi = 255; }
  for (let i = 0; i < n; i++) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = Math.max(0, Math.min(255, ((g[i]! - lo) * 255) / (hi - lo)));
  pen.putImageData(img, 0, 0);
  return canvas;
}

/** A printed line and where it sits: y from the top of its photo, 0 to 1. */
type Placed = OcrLine & { y: number };
/** How sure a reading of these lines is, and whether its total is too unsure to keep. Given by the caller (the rules). */
export type Judge = (lines: OcrLine[]) => Judged;
/** Only what a total line can hold, for the second look at the bottom of a receipt. */
const TOTAL_CHARS = '0123456789.,$:-%/# ABCDEGHIKLMNOPRSTUVXYabcdeghiklmnoprstuvxy';

async function recognize(w: Tesseract, canvas: HTMLCanvasElement, mode: string, sauvola: boolean, only = ''): Promise<Placed[]> {
  // Sauvola thresholding, told the photo is 300 dpi: better on uneven light (Researcher, measured on batch 1).
  await w.setParameters({
    tessedit_pageseg_mode: mode as never, thresholding_method: (sauvola ? '2' : '0') as never,
    user_defined_dpi: sauvola ? '300' : '', tessedit_char_whitelist: only,
  } as never);
  const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
  const found: Placed[] = [];
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) found.push({ text: line.text.trim(), conf: line.confidence, x: line.bbox.x0 / canvas.width, y: line.bbox.y0 / canvas.height });
    }
  }
  return found;
}

function cut(c: HTMLCanvasElement, top: number): HTMLCanvasElement {
  const b = document.createElement('canvas');
  b.width = c.width;
  b.height = Math.max(1, c.height - top);
  b.getContext('2d')!.drawImage(c, 0, top, c.width, b.height, 0, 0, c.width, b.height);
  return b;
}

/**
 * The printed lines of the photos, in order, with how sure the OCR was of each and where each starts across the line.
 * Each photo is read as one column and as one block, with Sauvola thresholding, and the reading the rules are surer of
 * is kept. Only when its total is still unsure: read again with the paper flattened, then once more from the subtotal
 * down with only the characters a total line holds. Of all these passes, chosenPass keeps a total that two or more of
 * them read alike over a surer-looking store or date. On batch 1 this took about 3.4 s a photo on a laptop (median).
 */
export async function readPhotos(photos: Blob[], judge: Judge): Promise<{ lines: OcrLine[]; read: number }> {
  const w = await started();
  const lines: OcrLine[] = [];
  let read = 0;
  try {
    for (const photo of photos) {
      const canvas = await prepared(photo, false);
      if (!canvas) continue;
      const col = await recognize(w, canvas, modes[0]!, true);
      let best: Pass<Placed> = { lines: col, ...judge(col) };
      const passes = [best];
      const consider = (found: Placed[]) => {
        const j = { lines: found, ...judge(found) };
        passes.push(j);
        if (j.overall > best.overall) best = j;
      };
      consider(await recognize(w, canvas, modes[1]!, true));
      if (best.unclear) {
        const flat = await prepared(photo, true);
        if (flat) {
          for (const mode of modes) consider(await recognize(w, flat, mode, false));
          flat.width = flat.height = 0;
        }
      }
      const at = col.find((l) => /sub|total|tota|ttl|tax|due|bal/i.test(l.text));
      if (best.unclear && at) {
        const top = Math.max(0, Math.round((at.y - 0.01) * canvas.height));
        const part = cut(canvas, top);
        const low = (await recognize(w, part, modes[1]!, false, TOTAL_CHARS)).map((l) => ({ ...l, y: (top + l.y * part.height) / canvas.height }));
        part.width = part.height = 0;
        if (low.length) {
          const y0 = Math.min(...low.map((l) => l.y));
          consider([...best.lines.filter((l) => l.y < y0 - 0.005), ...low]);
        }
      }
      read++;
      lines.push(...chosenPass(passes, judge).lines.map(({ text, conf, x }) => ({ text, conf, x })));
      canvas.width = canvas.height = 0;
    }
  } finally {
    stopSoon();
  }
  return { lines, read };
}
