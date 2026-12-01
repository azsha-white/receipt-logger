// npm run sync-shared
// Writes apps-script/Shared.js, the backend's copy of src/shared/receipts.js (Apps Script has no modules).
import { readFileSync, writeFileSync } from 'node:fs';

const HEADER = '// GENERATED from src/shared/receipts.js by "npm run sync-shared". Do not edit.\n\n';

export function sharedCopy() {
  const source = readFileSync(new URL('../src/shared/receipts.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  return HEADER + source.replace(/^\/\/ @ts-check\n/, '').replace(/^export /gm, '');
}

if (import.meta.main) {
  writeFileSync(new URL('../apps-script/Shared.js', import.meta.url), sharedCopy());
  console.log('Wrote apps-script/Shared.js');
}
