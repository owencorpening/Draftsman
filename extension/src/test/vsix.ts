// Checks a packaged .vsix before it goes to a store, where a version can't be
// replaced: what is in it, and that the README reads there as it does here.
//   npm run check-package   (after npm run package)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const file = process.argv[2] ?? 'draftsman-mark.vsix';
const unzip = (...args: string[]) => execFileSync('unzip', args, { maxBuffer: 10 * 1024 * 1024 });

const WANTED = [
  'extension.vsixmanifest',
  '[Content_Types].xml',
  'extension/LICENSE.txt',
  'extension/icon.png',
  'extension/out/extension.js',
  'extension/out/placeholder.js',
  'extension/package.json',
  'extension/readme.md',
];
assert.deepEqual(unzip('-Z1', file).toString().split('\n').filter(Boolean).sort(), [...WANTED].sort());

// vsce can rewrite addresses in the README: it once turned the example's "draftsman:pending" into a GitHub address.
const readme = unzip('-p', file, 'extension/readme.md').toString();
assert.equal(readme, readFileSync(path.resolve(__dirname, '../../README.md'), 'utf8'));
// A store has none of the repository's files, so every link and picture needs its whole address.
const example = '![drought map of Texas](draftsman:pending)';
assert.ok(readme.includes(example));
for (const [, target] of readme.replace(example, '').matchAll(/\]\(([^)\s]+)/g)) assert.match(target!, /^https:\/\//);

const manifest = unzip('-p', file, 'extension.vsixmanifest').toString();
for (const asset of ['Icons.Default', 'Content.License', 'Content.Details']) assert.ok(manifest.includes(`Microsoft.VisualStudio.Services.${asset}`), `no ${asset}`);
console.log(`${file}: ${WANTED.length} files, as expected`);
