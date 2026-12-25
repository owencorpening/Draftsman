// Writes docs/tools.md, the reference page for every tool, from the tool
// definitions in src/server.ts and the entries in scripts/tools-page.ts. A
// test fails if the committed page is out of date.
//
//   npm run tools-page

import { writeFile } from 'node:fs/promises';

import { listTools, problems, TOOLS_PAGE, toolsPage } from './tools-page.js';

const tools = await listTools(true);
const wrong = problems(tools);
if (wrong.length) {
  console.error(`docs/tools.md wasn't written:\n${wrong.map((w) => `- ${w}`).join('\n')}`);
  process.exit(1);
}
await writeFile(TOOLS_PAGE, toolsPage(tools, (await listTools(false)).map((t) => t.name)));
console.log(`wrote docs/tools.md: ${tools.length} tools`);
