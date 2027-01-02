import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { describe, expect, it } from 'vitest';

import { nodeProblem, OLDEST_NODE } from '../src/node-version.js';
import { npm } from './commands.js';

const json = (f: string) => JSON.parse(readFileSync(path.resolve(f), 'utf8')) as Record<string, unknown>;
const pkg = json('package.json') as { name: string; version: string; bin: Record<string, string> };

/** What `npm pack` would put in the package (it builds first, through prepack). */
function packedFiles(): string[] {
  const out = execFileSync(...npm('pack', '--dry-run', '--json', '--silent'), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return (JSON.parse(out) as { files: { path: string }[] }[])[0]!.files.map((f) => f.path).sort();
}

describe('npm package', () => {
  it('holds the server, sources, styles, criteria and skills, and nothing from tests or source maps', { timeout: 120_000 }, () => {
    const files = packedFiles();
    for (const f of ['dist/start.js', 'dist/node-version.js', 'dist/server.js', 'sources/pixabay.json', 'styles/default.json', 'styles/fonts/DejaVuSans.ttf', 'criteria/pullquotes.md', 'criteria/lists.md', 'skills/lists/SKILL.md', 'skills/carousel/SKILL.md', 'skills/images/SKILL.md', 'skills/pull-quotes/SKILL.md', 'skills/tables/SKILL.md', 'skills/handoff/SKILL.md', 'skills/handoff/by-hand.md', 'package.json', 'README.md']) {
      expect(files).toContain(f);
    }
    expect(files.filter((f) => /^(test|src|scripts|\.cache|\.github)\/|fixtures|recordings|\.map$/.test(f))).toEqual([]);
    expect(pkg.bin).toEqual({ draftsman: 'dist/start.js' });
    // The fonts are the only files here by someone else; npm fetches each dependency, with its licence, from its own project.
    expect(files).toEqual(expect.arrayContaining(['LICENSE', 'styles/fonts/DejaVu-LICENSE.txt']));
    expect(files.filter((f) => f.includes('node_modules/'))).toEqual([]);
  });

  // The release workflow writes google-client.json before packing and sets
  // DRAFTSMAN_TEST_RELEASE=1, so a release can't ship without it. Elsewhere
  // (a source checkout, CI) there is none, and the package goes without.
  it('carries the built-in Google client when, and only when, it was written', { timeout: 120_000 }, () => {
    const files = packedFiles();
    const written = existsSync('google-client.json');
    if (process.env['DRAFTSMAN_TEST_RELEASE'] === '1') expect(written, 'the release must write google-client.json before the tests').toBe(true);
    expect(files.includes('google-client.json')).toBe(written);
    expect((json('package.json') as { files: string[] }).files).toContain('google-client.json');
  });

  // Installs the packed tarball into an empty folder from the npm registry, so
  // it needs the network. CI runs it (DRAFTSMAN_TEST_PACK=1).
  it.runIf(process.env['DRAFTSMAN_TEST_PACK'] === '1')('installs from its tarball and serves its tools over stdio', { timeout: 300_000 }, async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-pack-'));
    const tgz = execFileSync(...npm('pack', '--silent', '--pack-destination', dir), { encoding: 'utf8' }).trim().split('\n').pop()!;
    execFileSync(...npm('init', '-y'), { cwd: dir, stdio: 'ignore' });
    execFileSync(...npm('install', '--no-audit', '--no-fund', path.join(dir, tgz)), { cwd: dir, stdio: 'ignore' });
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: path.join(dir, 'node_modules/.bin/draftsman'), args: [], cwd: dir, stderr: 'pipe' }));
    const { tools } = await client.listTools();
    const server = client.getServerVersion();
    await client.close();
    expect(server).toMatchObject({ name: 'draftsman', version: pkg.version });
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['find_slots', 'render_table', 'render_pullquote', 'get_criteria']));
  });
});

describe('the license in what people get', () => {
  it('is all rights reserved in every manifest', () => {
    for (const f of ['package.json', 'extension/package.json', 'plugin.json', '.claude-plugin/plugin.json', 'mcpb/manifest.json']) expect(json(f)['license'], f).toBe('UNLICENSED');
  });

  // With no LICENSE beside it, vsce packages the extension without one; with no
  // license field, ovsx offers to publish it under MIT.
  it('goes into the VS Code extension, which holds nobody else’s code', () => {
    const workflow = readFileSync('.github/workflows/release.yml', 'utf8');
    expect(workflow).toMatch(/cp \.\.\/LICENSE LICENSE\n\s+npm run package\n/);
    // Without the option, vsce turns the README's draftsman:pending into a GitHub address.
    expect((json('extension/package.json')['scripts'] as Record<string, string>)['package']).toMatch(/^vsce package --no-rewrite-relative-links /);
    expect(json('extension/package.json')['dependencies']).toBeUndefined();
  });

  it('is never called open source or MIT on the pages people read', () => {
    for (const f of ['README.md', 'extension/README.md', 'docs/README.md', 'mcpb/manifest.json', 'mcpb/server.json', 'plugin.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', 'src/imagelib/README.md']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/open[- ]source|\bMIT\b|free to (copy|use|modify|share)/i);
    }
  });
});

describe('the Node it needs', () => {
  it('is the same number everywhere it is stated', () => {
    expect((json('package.json')['engines'] as { node: string }).node).toBe(`>=${OLDEST_NODE}`);
    expect((json('mcpb/manifest.json') as { compatibility: { runtimes: { node: string } } }).compatibility.runtimes.node).toBe(`>=${OLDEST_NODE}.0`);
    expect(readFileSync('.github/workflows/ci.yml', 'utf8')).toContain(`node: ['${OLDEST_NODE}.0', '22', 'latest']`);
    for (const f of ['README.md', 'docs/works-with.md', 'docs/troubleshooting.md', 'docs/release-notes-1.0.md', ...['vscode', 'word', 'google-docs'].map((g) => `docs/getting-started/${g}.md`)]) {
      const said = [...readFileSync(f, 'utf8').matchAll(/(\d+\.\d+) or later/g)].map((m) => m[1]);
      expect(new Set(said), f).toEqual(new Set([OLDEST_NODE]));
    }
  });

  it('is asked for in one line on an older one, and not on that one or a newer one', () => {
    for (const v of ['18.20.8', '20.19.0', '22.11.0']) expect(nodeProblem(v)).toBe(`draftsman: needs Node ${OLDEST_NODE} or later, and this is Node ${v}. Install a newer one from https://nodejs.org`);
    for (const v of ['22.12.0', '22.24.0', '23.0.0', '24.14.0', '26.15.1', '27.0.0-alpha.0']) expect(nodeProblem(v)).toBeUndefined();
  });

  it('is checked before anything else loads', () => {
    const imports = (f: string) => [...readFileSync(f, 'utf8').matchAll(/^import .* from '(.+)';$/gm)].map((m) => m[1]);
    expect([imports('src/start.ts'), imports('src/node-version.ts')]).toEqual([['./node-version.js'], []]);
  });
});

describe('agent plugin', () => {
  const vscode = json('plugin.json');
  const claude = json('.claude-plugin/plugin.json');
  const market = json('.claude-plugin/marketplace.json') as { name: string; owner: { name: string }; plugins: { name: string; source: string; version: string }[] };

  it('has an Agent Plugins 1.0 manifest for VS Code and a Claude Code manifest, both named draftsman', () => {
    expect(vscode['$schema']).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(vscode['name']).toBe('draftsman');
    expect(claude['name']).toBe('draftsman');
    expect(typeof vscode['description']).toBe('string');
    expect(market).toMatchObject({ name: 'draftsman', plugins: [{ name: 'draftsman', source: './' }] });
    expect(market.owner.name).toBeTruthy();
  });

  it('starts the server with npx at the package’s own version, in both MCP configs', () => {
    for (const f of ['mcp.json', '.mcp.json']) {
      expect(json(f), f).toEqual({ mcpServers: { draftsman: { command: 'npx', args: ['-y', `draftsman@${pkg.version}`] } } });
    }
  });

  it('keeps every version number in step with package.json', () => {
    expect(vscode['version']).toBe(pkg.version);
    expect(claude['version']).toBe(pkg.version);
    expect(market.plugins[0]!.version).toBe(pkg.version);
    expect(pkg.name).toBe('draftsman');
  });
});
