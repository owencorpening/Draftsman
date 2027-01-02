// What the three getting-started guides and docs/README.md say must be there:
// the files and headings they link to, the tools, commands, settings and names
// they quote, and the things their video scripts type.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_SUMMARY_HEADINGS } from '../src/carousel.js';
import { IMAGES_FOLDER } from '../src/google.js';
import { PICK_CALL_WAIT_MS } from '../src/server.js';

const read = (f: string) => readFileSync(path.resolve(f), 'utf8');
const GUIDES = ['vscode', 'word', 'google-docs'].map((g) => `docs/getting-started/${g}.md`);
const slug = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
const headings = (file: string) => [...read(file).matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1]!));

describe('the guides and the docs list', () => {
  it.each([...GUIDES, 'docs/README.md'])('%s links only to files and headings that are there', (file) => {
    const links = [...read(file).matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!).filter((l) => !/^(https?|draftsman):/.test(l));
    expect(links.length).toBeGreaterThan(3);
    for (const link of links) {
      const [to, anchor] = link.split('#') as [string, string?];
      const at = to ? path.join(path.dirname(file), to) : file;
      expect(existsSync(at), link).toBe(true);
      if (anchor) expect(headings(at), link).toContain(anchor);
    }
  });

  it.each(GUIDES)('%s names only tools and commands Draftsman has', (file) => {
    const text = read(file);
    const tools = new Set([...read('docs/tools.md').matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!));
    for (const [, name] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) expect(tools, name).toContain(name);
    const help = read('src/command-line.ts');
    for (const [, command] of text.matchAll(/npx draftsman ([a-z-]+(?: --[a-z]+)?)/g)) expect(help, command).toContain(`npx draftsman ${command}`);
  });

  it('give the names and settings the code uses', () => {
    const vscode = read('docs/getting-started/vscode.md');
    const docs = read('docs/getting-started/google-docs.md');
    const plugin = JSON.parse(read('.claude-plugin/plugin.json')) as { name: string };
    const market = JSON.parse(read('.claude-plugin/marketplace.json')) as { name: string };
    expect(vscode).toContain(`/plugin install ${plugin.name}@${market.name}\n`);
    const extension = JSON.parse(read('extension/package.json')) as { displayName: string; contributes: { keybindings: { key: string; mac: string }[] } };
    const keys = (k: string) => k.split('+').map((p) => p[0]!.toUpperCase() + p.slice(1)).join('+');
    const { key, mac } = extension.contributes.keybindings[0]!;
    for (const s of [extension.displayName, keys(key), keys(mac)]) expect(vscode).toContain(`**${s}**`);
    expect(vscode).toContain('security add-generic-password -s draftsman -a pixabay -w\n');
    expect(vscode).toContain('secret-tool store --label="Draftsman pixabay" service draftsman account pixabay\n');
    expect(docs).toContain(`"${IMAGES_FOLDER}" folder`);
    expect(docs).toContain(`about ${PICK_CALL_WAIT_MS / 1000} seconds`);
    for (const file of GUIDES.slice(1)) for (const h of DEFAULT_SUMMARY_HEADINGS) expect(read(file)).toContain(`"${h}"`);
  });

  // The request in the guides does not bring these up by itself (walked on
  // 2027-01-01), so each guide and its script has to ask, or say yes.
  it.each(GUIDES)('%s asks for pull quotes, in the steps and in the script', (file) => {
    const [steps, script] = read(file).split('\n## Video script\n') as [string, string];
    for (const part of [steps, script]) expect(part).toContain('**Suggest pull quotes.**');
  });

  it.each(GUIDES.slice(0, 2))('%s says the carousel’s slides are shown before they are built', (file) => {
    const [steps, script] = read(file).split('\n## Video script\n') as [string, string];
    expect(steps).toMatch(/\*\*Build a carousel from article\.\w+\.\*\* It shows you the slides first\. Say yes/);
    expect(script).toMatch(/\*\*Build a carousel from article\.\w+\.\*\* Say yes to the slides/);
  });

  it('agree on whether the Word panel is online', () => {
    const said = [/side panel in Word\].*not online yet/.test(read('docs/README.md')), /side panel in Word is built but not online yet/.test(read('docs/getting-started/word.md')), /Side panel in Word:\*\* not online yet/.test(read('docs/release-notes-1.0.md'))];
    expect(new Set(said).size, 'docs/README.md, the Word guide and the release notes').toBe(1);
  });
});
