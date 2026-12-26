// A real table figure drawn with the browser this machine came with. Draftsman
// is started as an app starts it, over stdio with the few environment
// variables apps pass on, and has to find the browser itself.
//
// Only when asked (CI does, on Windows and macOS), since it depends on the machine:
//
//   DRAFTSMAN_TEST_INSTALLED_BROWSER=1 npx vitest run test/installed-browser.test.ts

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { browserCandidates, findBrowser, renderHtml } from '../src/render/index.js';
import { tsx } from './commands.js';
import { workspace } from './helpers.js';
import { TEST_BROWSER_CACHE } from './test-browser.js';

/** How many different colors a picture has: an empty one has 1. */
const colors = (png: Buffer) => new Set(new Uint32Array(new Uint8Array(PNG.sync.read(png).data).buffer)).size;

describe.runIf(process.env['DRAFTSMAN_TEST_INSTALLED_BROWSER'])('with the installed browser', () => {
  // The variables an app passes on. DRAFTSMAN_BROWSER isn't one of them.
  const env = getDefaultEnvironment();

  it('draws a table for an app', async () => {
    const browser = findBrowser({ env });
    console.log(`Found: ${browser}`);
    expect(browser.startsWith(TEST_BROWSER_CACHE)).toBe(false);
    const ws = await workspace({ article: '# Lights\n\n| Light | Height |\n| --- | --- |\n| Skerryvore | 48 m |\n' });
    const [command, args] = tsx(path.resolve('src/server.ts'));
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(new StdioClientTransport({ command, args, cwd: ws.dir, env }));
    try {
      const r = await client.callTool({ name: 'render_table', arguments: { path: 'post.md', line: 3, caption: 'Lights' } });
      expect(r.isError ?? false, JSON.stringify(r.content)).toBe(false);
    } finally {
      await client.close();
    }
    const png = await readFile(path.join(ws.dir, 'images', 'lights-table.png'));
    expect(PNG.sync.read(png).width).toBeGreaterThan(200);
    expect(colors(png)).toBeGreaterThan(10);
    expect(await readFile(ws.article, 'utf8')).toContain('(images/lights-table.png)');
  }, 120_000);

  it('draws with every browser found here, so Edge too where there is one', async () => {
    for (const executablePath of browserCandidates(process.platform, env).filter((p) => existsSync(p))) {
      const png = await renderHtml('<body style="display:inline-block"><h1>Skerryvore</h1></body>', { executablePath });
      expect(colors(png), executablePath).toBeGreaterThan(10);
      console.log(`Drew with: ${executablePath}`);
    }
  }, 180_000);
});
