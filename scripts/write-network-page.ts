// Writes docs/network.md, every address Draftsman contacts, from the list in
// scripts/network-page.ts. A test fails if the committed page is out of date.
//
//   npm run network-page

import { writeFile } from 'node:fs/promises';

import { NETWORK_PAGE, networkPage } from './network-page.js';

await writeFile(NETWORK_PAGE, networkPage());
console.log('wrote docs/network.md');
