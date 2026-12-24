// Checks that every tool Draftsman serves can be loaded by MCP clients other
// than Claude: Gemini CLI, Grok's CLI (`grok`), Codex CLI, OpenAI's models
// behind ChatGPT, GitHub Copilot in VS Code, and Cursor. None can run here, so this tests the tool list
// against what their own docs say they reject or rewrite. docs/clients.md
// has the rules and the links.

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

interface ListedTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

type Schema = Record<string, unknown>;

// Gemini's Schema object fields (Vertex AI reference), less `ref` and `defs`,
// which are Google's own names and not JSON Schema's. Grok enforces or
// accepts all of these. `$schema` is allowed at the root only: Gemini CLI
// removes it before sending.
const KEYWORDS = new Set([
  'type', 'format', 'title', 'description', 'nullable', 'default', 'example',
  'enum', 'items', 'minItems', 'maxItems',
  'properties', 'required', 'minProperties', 'maxProperties', 'additionalProperties', 'propertyOrdering',
  'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'anyOf',
]);

// Never allowed, even if KEYWORDS grows: Gemini's Schema has none of them,
// and OpenAI's strict subset has no allOf, not, if/then/else or dependent*.
const BANNED = ['$ref', '$defs', 'definitions', 'oneOf', 'allOf', 'not', 'if', 'then', 'else', 'patternProperties', 'const', 'prefixItems', 'dependentRequired', 'dependentSchemas'];

const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);

// Gemini: a function name starts with a letter or underscore, then letters,
// digits, underscores, dots, colons or dashes, 64 at most. We keep to the
// part every client takes (no dots or colons).
const TOOL_NAME = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;
// Gemini: a parameter name starts with a letter or underscore, then letters,
// digits or underscores, 64 at most.
const PARAM_NAME = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
// Gemini CLI calls the tool mcp_<server>_<tool> and cuts names past 63.
const GEMINI_FQN_MAX = 63;
// OpenAI's strict subset: at most 10 levels of nested objects.
const OPENAI_MAX_DEPTH = 10;

const isObject = (v: unknown): v is Schema => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every way one schema breaks the rules above, as "JSON path: problem". */
function schemaProblems(schema: unknown, at: string, root = false, depth = 0): string[] {
  if (!isObject(schema)) return [`${at}: is not a schema object`];
  const out: string[] = [];
  if (depth > OPENAI_MAX_DEPTH) return [`${at}: nested deeper than OpenAI's ${OPENAI_MAX_DEPTH} levels`];
  for (const key of Object.keys(schema)) {
    if (BANNED.includes(key)) out.push(`${at}.${key}: not supported by Gemini`);
    else if (key === '$schema' ? !root : !KEYWORDS.has(key)) out.push(`${at}.${key}: keyword not in Gemini's schema subset`);
  }
  const type = schema['type'];
  if (type === undefined) out.push(`${at}: has no type`);
  else if (typeof type !== 'string' || !TYPES.has(type)) out.push(`${at}.type: ${JSON.stringify(type)} is not one plain type`);

  if (schema['enum'] !== undefined) {
    const values = schema['enum'];
    if (type !== 'string' || !Array.isArray(values) || !values.every((v) => typeof v === 'string')) out.push(`${at}.enum: Gemini takes enum on strings only`);
  }
  if (type === 'array') {
    // Grok rejects `items` as an array (a tuple) with a 400.
    if (!isObject(schema['items'])) out.push(`${at}.items: an array needs one items schema`);
    else out.push(...schemaProblems(schema['items'], `${at}.items`, false, depth));
  }
  if (schema['properties'] !== undefined) {
    const props = schema['properties'];
    if (!isObject(props)) out.push(`${at}.properties: is not an object`);
    else {
      for (const [name, prop] of Object.entries(props)) {
        if (!PARAM_NAME.test(name)) out.push(`${at}.properties.${name}: name Gemini won't take`);
        out.push(...schemaProblems(prop, `${at}.properties.${name}`, false, depth + 1));
      }
      const required = schema['required'];
      if (required !== undefined && (!Array.isArray(required) || required.some((r) => typeof r !== 'string' || !(r in props)))) {
        out.push(`${at}.required: names a property that isn't there`);
      }
    }
  }
  if (Array.isArray(schema['anyOf'])) {
    // OpenAI: the root must be an object and not use anyOf.
    if (root) out.push(`${at}.anyOf: OpenAI won't take anyOf at the root`);
    schema['anyOf'].forEach((s, i) => out.push(...schemaProblems(s, `${at}.anyOf[${i}]`, false, depth)));
  }
  if (isObject(schema['additionalProperties'])) out.push(...schemaProblems(schema['additionalProperties'], `${at}.additionalProperties`, false, depth + 1));
  return out;
}

/** Every way one listed tool would trip Gemini CLI or Grok, prefixed with its name. */
function toolProblems(tool: ListedTool, server: string): string[] {
  const out: string[] = [];
  // OpenAI takes a-z, A-Z, 0-9, _ and -, up to 64: TOOL_NAME is within that too.
  if (!TOOL_NAME.test(tool.name)) out.push('name: has characters or a length Gemini or OpenAI won\'t take');
  // Grok calls it <server>__<tool> and skips any name with a second "__" or a "___".
  if (tool.name.includes('__') || tool.name.startsWith('_')) out.push('name: Grok skips tools whose name has "__" or starts with "_"');
  if (`mcp_${server}_${tool.name}`.length > GEMINI_FQN_MAX) out.push(`name: Gemini CLI cuts mcp_${server}_${tool.name} to ${GEMINI_FQN_MAX} characters`);
  if (!tool.description?.trim()) out.push('description: is empty');
  if (tool.inputSchema['type'] !== 'object') out.push('inputSchema.type: the root must be "object" (Grok rejects anything else with a 400)');
  out.push(...schemaProblems(tool.inputSchema, 'inputSchema', true));
  return out.map((p) => `${tool.name} ${p}`);
}

const mcpJson = JSON.parse(readFileSync(path.resolve('mcp.json'), 'utf8')) as { mcpServers: Record<string, { command: string; args: string[] }> };
const [serverName, serverEntry] = Object.entries(mcpJson.mcpServers)[0]!;

describe('the portability checks themselves', () => {
  const tool = (inputSchema: Schema, name = 'find_slots'): ListedTool => ({ name, description: 'Finds slots.', inputSchema });

  it('pass a plain schema', () => {
    expect(toolProblems(tool({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: { path: { type: 'string', minLength: 1 }, tags: { type: 'array', items: { type: 'string' } } }, required: ['path'] }), serverName)).toEqual([]);
  });

  it('name the tool and the JSON path of each problem', () => {
    const bad = tool({
      type: 'object',
      $defs: {},
      properties: {
        when: { type: ['string', 'null'] },
        pick: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
        list: { type: 'array', items: [{ type: 'string' }] },
        nested: { type: 'object', properties: { deep: { description: 'no type' }, ref: { $ref: '#/$defs/x', type: 'string' } } },
        mode: { type: 'integer', enum: [1, 2] },
        'bad-name': { type: 'string' },
      },
    });
    expect(toolProblems(bad, serverName)).toEqual([
      'find_slots inputSchema.$defs: not supported by Gemini',
      'find_slots inputSchema.properties.when.type: ["string","null"] is not one plain type',
      'find_slots inputSchema.properties.pick.oneOf: not supported by Gemini',
      'find_slots inputSchema.properties.pick: has no type',
      'find_slots inputSchema.properties.list.items: an array needs one items schema',
      'find_slots inputSchema.properties.nested.properties.deep: has no type',
      'find_slots inputSchema.properties.nested.properties.ref.$ref: not supported by Gemini',
      'find_slots inputSchema.properties.mode.enum: Gemini takes enum on strings only',
      "find_slots inputSchema.properties.bad-name: name Gemini won't take",
    ]);
  });

  it('catch names Grok skips or Gemini CLI cuts, and a root that isn\'t an object', () => {
    expect(toolProblems({ name: 'find__slots', description: 'x', inputSchema: { type: 'object' } }, serverName)).toEqual(['find__slots name: Grok skips tools whose name has "__" or starts with "_"']);
    expect(toolProblems({ name: 'a'.repeat(60), description: 'x', inputSchema: { type: 'object' } }, serverName)[0]).toMatch(/Gemini CLI cuts/);
    expect(toolProblems({ name: 'x', description: ' ', inputSchema: { type: 'string' } }, serverName)).toEqual([
      'x description: is empty',
      'x inputSchema.type: the root must be "object" (Grok rejects anything else with a 400)',
    ]);
  });

  it('catch what OpenAI\'s subset refuses: anyOf at the root, dependent keywords, deep nesting', () => {
    expect(toolProblems(tool({ type: 'object', anyOf: [{ type: 'object' }], properties: { a: { type: 'string' } }, dependentRequired: { a: [] } }), serverName)).toEqual([
      'find_slots inputSchema.dependentRequired: not supported by Gemini',
      'find_slots inputSchema.anyOf: OpenAI won\'t take anyOf at the root',
    ]);
    let deep: Schema = { type: 'string' };
    for (let i = 0; i < 11; i++) deep = { type: 'object', properties: { next: deep } };
    expect(toolProblems(tool(deep), serverName).at(-1)).toMatch(/nested deeper than OpenAI's 10 levels$/);
  });
});

describe.each([
  ['an app without MCP Apps', {}],
  ['an app with MCP Apps', { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } }],
])('tools served over stdio to %s', (_app, capabilities) => {
  let client: Client;
  let tools: ListedTool[];

  beforeAll(async () => {
    client = new Client({ name: 'portability-test', version: '0.0.0' }, { capabilities });
    const tsx = path.resolve('node_modules/.bin/tsx');
    await client.connect(new StdioClientTransport({ command: tsx, args: [path.resolve('src/server.ts')], stderr: 'pipe' }));
    tools = (await client.listTools()).tools as ListedTool[];
  });
  afterAll(async () => {
    await client?.close();
  });

  it('are all portable to Gemini CLI, Grok, Codex and OpenAI models', () => {
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.flatMap((t) => toolProblems(t, serverName))).toEqual([]);
  });

  it('hold the image grid only when the app can show it', () => {
    expect(tools.some((t) => t.name === 'show_image_grid')).toBe('extensions' in capabilities);
  });

  it('number few enough for Copilot and Cursor', () => {
    // VS Code's Local harness refuses more than 128 tools in one request
    // (all servers together). Cursor's docs state no cap, but its forum
    // reported a 40-tool cap across servers; stay under it.
    expect(tools.length).toBeLessThanOrEqual(40);
  });

  it('come from a server whose name both CLIs take', () => {
    // Gemini CLI: no underscores in server names. Grok: a letter or underscore, then letters, digits, _ or -.
    expect(serverName).toMatch(/^[a-zA-Z][a-zA-Z0-9-]*$/);
  });
});

describe('README setup for Gemini CLI, Grok and Codex', () => {
  const readme = readFileSync(path.resolve('README.md'), 'utf8');
  // The README shows `npx -y draftsman`; mcp.json pins the version
  // (draftsman@x.y.z). Everything else must match exactly.
  const unpinned = (args: string[]) => args.map((a) => a.replace(/^draftsman@.+$/, 'draftsman'));
  const expected = { command: serverEntry.command, args: unpinned(serverEntry.args) };

  it('gives a Gemini CLI settings.json entry that starts the server the way mcp.json does', () => {
    const block = readme.match(/### Gemini CLI[\s\S]*?```json\n([\s\S]*?)```/)?.[1];
    expect(block, 'README needs a "### Gemini CLI" section with a json block').toBeDefined();
    const entry = (JSON.parse(block!) as { mcpServers: Record<string, { command: string; args: string[] }> }).mcpServers[serverName];
    expect(entry, `the block needs mcpServers.${serverName}`).toBeDefined();
    expect({ command: entry!.command, args: unpinned(entry!.args) }).toEqual(expected);
  });

  for (const cli of ['grok', 'codex']) {
    it(`gives a ${cli} mcp add line that starts the server the way mcp.json does`, () => {
      const line = readme.match(new RegExp(`^${cli} mcp add .*$`, 'm'))?.[0];
      expect(line, `README needs a "${cli} mcp add" line`).toBeDefined();
      const [, name, command] = line!.match(new RegExp(`^${cli} mcp add (\\S+) -- (.+)$`)) ?? [];
      expect(name).toBe(serverName);
      const [cmd, ...args] = command!.trim().split(/\s+/);
      expect({ command: cmd, args: unpinned(args) }).toEqual(expected);
    });
  }
});
