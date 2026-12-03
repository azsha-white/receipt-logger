// npm run template
// Maintainer only: makes, or brings up to date, the template Sheet that owners copy (docs/OWNER-SETUP.md step 1).
//
// The first run creates a Google Sheet named "Receipt Logger" with its own script in the maintainer's Google account
// (signed in with "npm run gas:login") and writes .clasp.template.json (its ids; kept out of git). Every run pushes
// apps-script/ into that script and prints the copy link to put in the owner guide.
//
// A copy of the Sheet takes the script as it is at that moment, so run this after every change to apps-script/.
// Copies made earlier keep their old script.
//
// Never run Set up, Set passcode or Set reader key in the template itself: a copy would carry the tabs and the Drive
// folder of the template. (Set up clears a passcode or key that came with a copy, but not tabs.)
import { existsSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const srcDir = path.join(root, 'apps-script');
const manifestPath = path.join(srcDir, 'appsscript.json');
const projectFile = path.join(root, '.clasp.template.json');
const claspBin = path.join(root, 'node_modules', '@google', 'clasp', 'build', 'src', 'index.js');

function clasp(args) {
  const r = spawnSync(process.execPath, [claspBin, '--project', projectFile, ...args], { cwd: root, stdio: 'inherit' });
  return r.status ?? 1;
}
function fail(message) {
  console.error('\n' + message);
  process.exit(1);
}

const project = () => JSON.parse(readFileSync(projectFile, 'utf8'));

if (!existsSync(projectFile) || !project().scriptId) {
  // clasp needs the project file to exist, and fills it in.
  writeFileSync(projectFile, JSON.stringify({ rootDir: 'apps-script' }, null, 2));
  const ours = new Set(readdirSync(srcDir));
  const manifest = readFileSync(manifestPath, 'utf8');
  const status = clasp(['create-script', '--type', 'sheets', '--title', 'Receipt Logger', '--rootDir', 'apps-script']);
  // clasp downloads the new project's starter files over ours: put ours back.
  writeFileSync(manifestPath, manifest);
  for (const name of readdirSync(srcDir)) {
    if (ours.has(name)) continue;
    const file = path.join(srcDir, name);
    if (/function myFunction\(\)\s*\{\s*\}/.test(readFileSync(file, 'utf8'))) rmSync(file);
  }
  if (status !== 0 || !project().scriptId) {
    rmSync(projectFile, { force: true });
    fail('Making the template failed (see above). Did you run "npm run gas:login" and turn on the Apps Script API?');
  }
  console.log('\nMade the template Sheet "Receipt Logger" in your Google Drive.');
}

const sync = spawnSync(process.execPath, [path.join(root, 'scripts', 'sync-shared.mjs')], { cwd: root, stdio: 'inherit' });
if (sync.status !== 0) fail('sync-shared failed.');
if (clasp(['push', '--force']) !== 0) fail('Pushing to the template failed (see above).');

const sheetId = project().parentId;
console.log('\nThe template has the script as it is now.');
if (sheetId) {
  console.log('If you have not yet: open the Sheet, Share > General access > Anyone with the link, Viewer.');
  console.log(`  https://docs.google.com/spreadsheets/d/${sheetId}/edit`);
  console.log('The copy link for docs/OWNER-SETUP.md (in place of <TEMPLATE_LINK>; not committed to this public repo):');
  console.log(`  https://docs.google.com/spreadsheets/d/${sheetId}/copy`);
} else {
  console.log('.clasp.template.json names no Sheet (parentId): open the script, then its Sheet, to find the copy link.');
}
