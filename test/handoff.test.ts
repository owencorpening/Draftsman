// The handoff skill: from an export to a private draft on a Substack server the
// user has. The skill is text for an AI, so a literal reader follows it here:
// it takes the tools' names, their inputs and the calls from the skill itself,
// against a stand-in server. Nothing reaches Substack.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import type { ExportResult } from '../src/export.js';
import { createServer } from '../src/server.js';
import { workspace } from './helpers.js';
import { loadRecording } from './recordings.js';

const SKILL = readFileSync('skills/handoff/SKILL.md', 'utf8');
const BY_HAND = readFileSync('skills/handoff/by-hand.md', 'utf8');
const PNG = Buffer.from(loadRecording('pixabay', 'image-lighthouse-820431').response.bodyBase64!, 'base64');
const SHEET = 'https://docs.google.com/spreadsheets/d/abc/edit';
const WEB = 'https://images.example.org/boat.jpg';

const ARTICLE = [
  '---', 'status: ready', '---', '',
  '# Lights of the *coast*', '',
  '![The cover](images/cover.png)', '',
  'First words, with images/cover.png named in the text.', '',
  '<!-- a note to self -->', '',
  '![A tower](images/tower.png "At dusk")', '', '*Photo by Kim*', '',
  '<!-- paywall -->', '',
  `[![Table: costs](images/costs.png)](${SHEET})`, '', '*Figure 1. Costs.*', '',
  `![A boat](${WEB})`, '',
  '```html', '<!-- stays: it is code -->', '```', '',
  'The end.', '',
].join('\n');

// ---------------------------------------------------------------------------
// The skill, read literally

/** One "## " section of the skill. */
const section = (title: RegExp) => SKILL.split(/^## /m).find((s) => title.test(s.split('\n')[0]!))!;
/** The call a section gives as JSON, with its placeholders filled in. */
function call(title: RegExp, values: Record<string, string>): Record<string, string> {
  const template = JSON.parse(/```json\n([\s\S]*?)```/.exec(section(title))![1]!) as Record<string, string>;
  return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, v.replace(/<(\w+)>/g, (_, name: string) => {
    if (values[name] === undefined) throw new Error(`the skill's call has <${name}>, which nothing fills`);
    return values[name];
  })]));
}
/** The two tools the skill asks for, each with the inputs it must take. */
const NEEDED = [...section(/^2\. The server/).matchAll(/^\| `(\w+)` \| (.*?) \|/gm)].map((m) => ({ name: m[1]!, inputs: [...m[2]!.matchAll(/`(\w+)`/g)].map((i) => i[1]!) }));

interface Outcome {
  end: 'draft' | 'by hand' | 'not agreed' | 'upload failed' | 'draft refused';
  open: string[];
  asked?: string[];
  uploaded: Record<string, string>;
  failed?: string;
  notTried?: string[];
  said?: string;
}

const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0]?.text ?? '');

/** The skill's step 5. */
function prepare(markdown: string, uploaded: Record<string, string>): { title: string; body: string } {
  let title = '';
  let inCode = false;
  const lines = markdown.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n').flatMap((l) => {
    if (/^```/.test(l)) inCode = !inCode;
    if (inCode) return [l];
    if (!title && l.startsWith('# ')) {
      title = l.slice(2).replace(/[*_`]/g, '');
      return [];
    }
    return [l.replace(/<!--(?! paywall -->)[\s\S]*?-->/g, '')];
  });
  let body = lines.join('\n').trim() + '\n';
  for (const [file, url] of Object.entries(uploaded)) body = body.replaceAll(`](${file}`, `](${url}`);
  return { title, body };
}

/** Follows the skill from step 1 to 7. `yes` is the user's answer in step 3. */
async function follow(draftsman: Client, servers: Client[], yes = true): Promise<Outcome> {
  // 1
  const made = await draftsman.callTool({ name: 'export_article', arguments: { path: 'post.md' } });
  expect(made.isError, JSON.stringify(made.content)).toBeFalsy();
  const x = made.structuredContent as unknown as ExportResult;
  const open = [...x.warnings, ...x.findings.map((f) => f.message), ...x.images.filter((i) => i.status !== 'copied').map((i) => `image ${i.number}: ${i.status}`)];
  // 2: both tools, by name and input, on one server, which is for Substack
  let server: Client | undefined;
  for (const s of servers) {
    const { tools } = await s.listTools();
    const fits = NEEDED.every((n) => tools.some((t) => t.name === n.name && /substack/i.test(t.description ?? '') && n.inputs.every((i) => i in (t.inputSchema.properties ?? {}))));
    if (fits) server = s;
  }
  if (!server) return { end: 'by hand', open, uploaded: {} };
  // 3
  const files = x.images.filter((i) => i.status === 'copied').map((i) => i.file!);
  if (!yes) return { end: 'not agreed', open, asked: files, uploaded: {} };
  // 4
  const uploaded: Record<string, string> = {};
  for (const [at, file] of files.entries()) {
    const r = await server.callTool({ name: NEEDED[0]!.name, arguments: call(/^4\. Upload/, { folder: x.folder, file }) });
    let url: unknown;
    try {
      url = (JSON.parse(textOf(r)) as { image_url?: unknown }).image_url;
    } catch {
      url = undefined;
    }
    if (r.isError || typeof url !== 'string' || !url.startsWith('https://')) return { end: 'upload failed', open, asked: files, uploaded, failed: file, notTried: files.slice(at + 1), said: textOf(r) };
    uploaded[file] = url;
  }
  // 5
  const { title, body } = prepare(await readFile(x.markdown, 'utf8'), uploaded);
  const images = addresses(body).images;
  expect(images).toHaveLength(x.images.length);
  expect(images.filter((u) => !u.startsWith('https://'))).toEqual([]);
  // 6
  const r = await server.callTool({ name: NEEDED[1]!.name, arguments: call(/^6\. Make/, { title, body }) });
  return { end: r.isError ? 'draft refused' : 'draft', open, asked: files, uploaded, said: textOf(r) };
}

// ---------------------------------------------------------------------------
// The stand-in

function addresses(markdown: string): { images: string[]; links: string[]; html: string[] } {
  const inline = new MarkdownIt({ html: true }).parse(markdown, {}).flatMap((t) => [t, ...(t.children ?? [])]);
  return {
    images: inline.filter((t) => t.type === 'image').map((t) => t.attrGet('src')!),
    links: inline.filter((t) => t.type === 'link_open').map((t) => t.attrGet('href')!),
    html: inline.filter((t) => t.type.startsWith('html_')).map((t) => t.content.trim()),
  };
}

/** Answers like substack-mcp 1.7.0, by its tool definitions and authoring guide, and keeps every call. */
async function substack(o: { failAt?: number; without?: string; rename?: Record<string, string>; pathInput?: string; about?: string; answer?: string } = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const server = new McpServer({ name: 'stand-in', version: '0' });
  const text = (value: object, isError = false) => ({ isError, content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
  const add = (name: string, description: string, inputSchema: z.ZodObject, answer: (args: Record<string, unknown>) => ReturnType<typeof text>) => {
    if (o.without === name) return;
    server.registerTool(o.rename?.[name] ?? name, { description, inputSchema }, (args) => {
      calls.push({ tool: name, args: args as Record<string, unknown> });
      return answer(args as Record<string, unknown>);
    });
  };
  const about = o.about ?? 'Substack';
  add('upload_image', `Upload an image to ${about}'s CDN.`, z.object({ [o.pathInput ?? 'image_path']: z.string().optional() }), (args) => {
    const n = calls.filter((c) => c.tool === 'upload_image').length;
    const file = String(args['image_path']);
    if (n === o.failAt || !path.isAbsolute(file) || !existsSync(file)) return text({ code: 'upload_failed', message: 'It did not work.' }, true);
    return text(o.answer ? { image_url: o.answer } : { image_url: `https://cdn.example.org/${n}.png` });
  });
  add('create_draft', `Create a new draft post, converted to ${about}'s format. Does NOT publish.`, z.object({ title: z.string(), body: z.string().optional(), subtitle: z.string().optional() }), (args) => {
    const a = addresses(String(args['body']));
    const bad = [...a.images.filter((u) => !u.startsWith('https://')), ...a.links.filter((u) => !/^(https?:|mailto:)/.test(u)), ...a.html.filter((h) => h !== '<!-- paywall -->')];
    return bad.length ? text({ code: 'unsupported_markdown', unsupported_nodes: bad }, true) : text({ id: 42, title: args['title'] });
  });
  add('create_note', 'Publishes a Substack note immediately.', z.object({ body: z.string() }), () => text({ published: true }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  return { client, calls };
}

async function setup(article = ARTICLE) {
  const ws = await workspace({ article });
  await mkdir(path.join(ws.dir, 'images'));
  for (const name of ['cover', 'tower', 'costs']) await writeFile(path.join(ws.dir, 'images', `${name}.png`), PNG);
  const asked: string[] = [];
  const http = async (url: string) => {
    asked.push(url);
    throw new Error('no network here');
  };
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, env: {}, builtinGoogleClient: null, http }).connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  return { ws, client, asked };
}

// ---------------------------------------------------------------------------

describe('the handoff skill, followed to the letter', () => {
  it('asks for two tools, with their inputs', () => {
    expect(NEEDED).toEqual([{ name: 'upload_image', inputs: ['image_path'] }, { name: 'create_draft', inputs: ['title', 'body'] }]);
  });

  it('uploads each image once, swaps in the addresses and makes one draft', async () => {
    const [d, s] = [await setup(), await substack()];
    const r = await follow(d.client, [s.client]);
    expect(r.end, r.said).toBe('draft');
    expect(s.calls.map((c) => c.tool)).toEqual(['upload_image', 'upload_image', 'upload_image', 'create_draft']);
    // Windows takes "/" and "\\" in one path, as the skill's call gives it.
    expect(s.calls.slice(0, 3).map((c) => Object.entries(c.args).map(([k, v]) => [k, path.normalize(String(v))]))).toEqual(['01-cover', '02-tower', '03-costs'].map((n) => [['image_path', path.join(d.ws.dir, 'post-export', 'images', `${n}.png`)]]));
    // The article word for word, but for its settings, title, private note and image addresses.
    expect(s.calls[3]!.args).toEqual({
      title: 'Lights of the coast',
      body: ARTICLE.slice(ARTICLE.indexOf('![The cover]'))
        .replace('](images/cover.png', '](https://cdn.example.org/1.png')
        .replace('](images/tower.png', '](https://cdn.example.org/2.png')
        .replace('](images/costs.png', '](https://cdn.example.org/3.png')
        .replace('<!-- a note to self -->', ''),
    });
    expect(r.said).toContain('42');
    // What is open is known before anything is uploaded: no image here has a record, and one has a credit.
    expect(r.open.filter((w) => /^LICENSE UNKNOWN/.test(w))).toHaveLength(3);
    expect(r.open).toContain('image 4: on the web');
    expect(await readFile(d.ws.article, 'utf8')).toBe(ARTICLE);
    expect(d.asked).toEqual([]);
  });

  it('stops at an upload that fails halfway: no draft, and it says what is up already', async () => {
    const [d, s] = [await setup(), await substack({ failAt: 2 })];
    const r = await follow(d.client, [s.client]);
    expect(r).toMatchObject({ end: 'upload failed', uploaded: { 'images/01-cover.png': 'https://cdn.example.org/1.png' }, failed: 'images/02-tower.png', notTried: ['images/03-costs.png'] });
    expect(r.said).toContain('It did not work.');
    expect(s.calls.map((c) => c.tool)).toEqual(['upload_image', 'upload_image']);
  });

  it('takes an answer without a web address for a failure', async () => {
    const s = await substack({ answer: 'file:///tmp/1.png' });
    expect((await follow((await setup()).client, [s.client])).end).toBe('upload failed');
    expect(s.calls).toHaveLength(1);
  });

  it('uploads nothing before the yes', async () => {
    const s = await substack();
    const r = await follow((await setup()).client, [s.client], false);
    expect(r).toMatchObject({ end: 'not agreed', asked: ['images/01-cover.png', 'images/02-tower.png', 'images/03-costs.png'] });
    expect(s.calls).toEqual([]);
  });

  it('goes by hand with no server, or one that lacks a tool, names it otherwise, takes other inputs or is for something else', async () => {
    const d = await setup();
    expect((await follow(d.client, [])).end).toBe('by hand');
    for (const o of [{ without: 'upload_image' }, { without: 'create_draft' }, { rename: { create_draft: 'new_draft' } }, { pathInput: 'file' }, { about: 'a mail service' }]) {
      const s = await substack(o);
      expect((await follow(d.client, [s.client])).end, JSON.stringify(o)).toBe('by hand');
      expect(s.calls).toEqual([]);
    }
    // One tool each on two servers, such as a mail server's create_draft, doesn't add up to one that fits.
    const halves = [await substack({ without: 'upload_image' }), await substack({ without: 'create_draft' })];
    expect((await follow(d.client, halves.map((s) => s.client))).end).toBe('by hand');
  });

  it('shows what the server refuses instead of asking again', async () => {
    const s = await substack();
    const r = await follow((await setup(ARTICLE.replace('The end.', 'See [my notes](notes.md).'))).client, [s.client]);
    expect(r.end).toBe('draft refused');
    expect(r.said).toContain('notes.md');
    expect(r.open.some((w) => /notes\.md on your computer/.test(w))).toBe(true);
    expect(s.calls.filter((c) => c.tool === 'create_draft')).toHaveLength(1);
  });
});

describe('what the skill says', () => {
  it('goes through its steps in order: list, check the server, ask, upload, swap, draft, report', () => {
    expect([...SKILL.matchAll(/^## (\d)\. (.*)$/gm)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['1 The export', '2 The server', '3 Ask once', '4 Upload the images', '5 Put the addresses in', '6 Make the draft', '7 Say where it is']);
  });

  it('never publishes, and says so', () => {
    expect(SKILL).toMatch(/You never publish, schedule or send anything/);
    expect(SKILL).toMatch(/Use no other tool of that server/);
    expect(SKILL).toMatch(/Upload nothing before the yes/);
    expect(SKILL).toMatch(/nothing was published/);
    expect(/^description: (.*)$/m.exec(SKILL)![1]).toMatch(/It never publishes/);
  });

  it('has the steps by hand for all three sites, and marks what nobody has tried', () => {
    for (const site of ['Substack', 'WordPress', 'Medium']) expect(BY_HAND).toMatch(new RegExp(`^## ${site}$`, 'm'));
    expect(BY_HAND).toMatch(/^\*\*Not tried:\*\*/m);
    const rows = BY_HAND.split('\n').filter((l) => /^\| (Pictures in|Headings|Alt text|A picture's|A link on)/.test(l));
    expect(rows).toHaveLength(5);
    for (const row of rows) for (const cell of row.split('|').slice(2, 5)) expect(cell, row).toMatch(/not tried/i);
  });
});

describe('Draftsman itself', () => {
  it('holds no Substack address and no Substack login', async () => {
    const files = ['src', 'sources', 'criteria', 'styles', 'extension', 'mcpb', '.claude-plugin'].flatMap((dir) =>
      readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(ts|js|mjs|json|md|html)$/.test(e.name) && !/node_modules|[\\/]dist/.test(e.parentPath)).map((e) => path.join(e.parentPath, e.name)));
    expect(files).toContain(path.join('src', 'export.ts'));
    const LOGIN = /substack(cdn)?\.com|connect\.sid|substack\.sid|SUBSTACK_[A-Z]/i;
    expect('https://x.substack.com/api').toMatch(LOGIN);
    expect([...files, 'mcp.json', '.mcp.json', 'plugin.json'].filter((f) => existsSync(f) && LOGIN.test(readFileSync(f, 'utf8')))).toEqual([]);
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<string, object | undefined>;
    expect(Object.keys({ ...pkg['dependencies'], ...pkg['optionalDependencies'] }).filter((n) => /substack/i.test(n))).toEqual([]);
  });

  it('offers no tool that publishes, uploads or makes a draft', async () => {
    const { tools } = await (await setup()).client.listTools();
    expect(tools.map((t) => t.name).filter((n) => /publish|upload|draft|post/i.test(n))).toEqual([]);
  });

  it('leaves nothing beside the article but the export', async () => {
    const [d, s] = [await setup(), await substack()];
    await follow(d.client, [s.client]);
    expect((await readdir(d.ws.dir)).filter((n) => n !== '.cache').sort()).toEqual(['images', 'post-export', 'post.md']);
  });
});
