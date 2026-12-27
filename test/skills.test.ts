import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

import { createServer } from '../src/server.js';

const SKILLS = path.resolve('skills');

/** The frontmatter fields and body of a SKILL.md: simple "key: value" lines between --- fences. */
function parse(file: string): { meta: Record<string, string>; body: string } {
  const text = readFileSync(file, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file} has no frontmatter`);
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const kv = /^([a-z-]+):\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`${file}: frontmatter line "${line}" isn't key: value`);
    meta[kv[1]!] = kv[2]!.trim();
  }
  return { meta, body: m[2]! };
}

const skills = readdirSync(SKILLS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => ({ dir: d.name, ...parse(path.join(SKILLS, d.name, 'SKILL.md')) }));

/** Tools of the Substack server a user may have, which only the handoff skill may name. */
const SUBSTACK_TOOLS = ['upload_image', 'create_draft'];

async function serverTools(): Promise<string[]> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  // As an app that shows MCP Apps, so show_image_grid is listed too.
  const client = new Client({ name: 'test', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools.map((t) => t.name);
}

describe('skills', () => {
  it('ship one per job built so far', () => {
    expect(skills.map((s) => s.dir).sort()).toEqual(['batch', 'carousel', 'cover', 'handoff', 'images', 'lists', 'pull-quotes', 'review', 'tables']);
  });

  for (const s of skills) {
    it(`${s.dir}: valid Agent Skills frontmatter`, () => {
      expect(s.meta['name']).toBe(s.dir);
      expect(s.meta['name']).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(s.meta['name']!.length).toBeLessThanOrEqual(64);
      expect(s.meta['description']!.length).toBeGreaterThan(20);
      expect(s.meta['description']!.length).toBeLessThanOrEqual(1024);
      expect(Object.keys(s.meta).every((k) => ['name', 'description', 'argument-hint', 'user-invocable', 'disable-model-invocation', 'license', 'metadata'].includes(k))).toBe(true);
    });

    it(`${s.dir}: says to wait for the user before acting`, () => {
      expect(s.body).toMatch(/wait for the user|user agrees|let them change|wait for the user to confirm/i);
    });
  }

  it('name only tools the server has, except the handoff to a Substack server, and every tool is in some skill', async () => {
    const tools = await serverTools();
    const named = new Set<string>();
    for (const s of skills) {
      for (const m of s.body.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) {
        if (s.dir === 'handoff' && [...SUBSTACK_TOOLS, 'image_path', 'image_url', 'allow_unsupported'].includes(m[1]!)) continue;
        expect(tools, `${s.dir} names ${m[1]}`).toContain(m[1]);
        named.add(m[1]!);
      }
    }
    expect([...tools].filter((t) => !named.has(t))).toEqual([]);
  });

  it('keep the license check and the user’s criteria in charge', () => {
    const by = Object.fromEntries(skills.map((s) => [s.dir, s.body]));
    expect(by['images']).toMatch(/Never offer or place an image that hasn't passed/);
    expect(by['pull-quotes']).toMatch(/Call `get_criteria`/);
    expect(by['pull-quotes']).toMatch(/Never place a pull quote the user hasn't picked/);
  });

  it('keep batches to a dry run first, a summary last, and auto-accept as the config says', () => {
    const by = Object.fromEntries(skills.map((s) => [s.dir, s.body]));
    expect(by['batch']).toMatch(/1\. Call `plan_batch`/);
    expect(by['batch']).toMatch(/wait for the user to say go\. Change nothing before they do/);
    expect(by['batch']).toMatch(/call `summarize_batch`/);
    expect(by['batch']).toMatch(/`autoAccept: true` never turns it on/);
    expect(by['batch']).toMatch(/only the config turns it on/);
    for (const job of ['images', 'tables', 'pull-quotes', 'lists']) expect(by[job], job).toMatch(/## In a batch .*auto-accept/);
    expect(by['images']).toMatch(/from those that passed `check_license`/);
    expect(by['tables']).toMatch(/if `tables` is off, show the captions and wait as usual/);
  });

  it('leave photos and tables alone on a broad request, and remind the user of them once', () => {
    const by = Object.fromEntries(skills.map((s) => [s.dir, s.body]));
    for (const job of ['images', 'tables']) {
      const rule = by[job]!.split('\n## Only when asked\n')[1]!.split('\n## ')[0]!;
      expect(rule, job).toMatch(/only when the user asks/);
      expect(rule, job).toMatch(/in Markdown, Word and Google Docs alike/);
      expect(rule, job).toMatch(/"make this publish-ready" or "finish this article" isn't asking/);
      expect(rule, job).toContain(`The one exception is a batch with \`${job}\` on auto-accept`);
      expect(rule, job).toMatch(/reminder line in the review skill, under "A broad request"/);
    }
    expect(by['images']).toMatch(/Never pick for them/);
    expect(by['tables']).toMatch(/they see the captions before anything is rendered, however broad the first request was/);

    const broad = by['review']!.split('\n## A broad request\n')[1]!.split('\n## ')[0]!;
    for (const said of ['not for photos or tables', 'in Markdown, Word and Google Docs alike', 'one short line', 'add photos', 'turn the tables into figures', '.draftsman/config.json', '"autoAccept": { "images": true }', 'It works only in a batch', "don't change the config yourself"]) {
      expect(broad.toLowerCase()).toContain(said.toLowerCase());
    }
  });

  it('keep the review to findings and offers: it asks before any fix and judges lists by the criteria', () => {
    const review = skills.find((s) => s.dir === 'review')!.body;
    expect(review).toMatch(/1\. Call `review_article`/);
    expect(review).toMatch(/Never edit on your own/);
    expect(review).toMatch(/wait for the user to agree before running anything/);
    expect(review).toMatch(/Call `get_criteria` with job `lists`, then `find_lists`/);
  });
});
