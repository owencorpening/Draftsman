// Draftsman calls no model (SPEC.md, "Version 1 is done when", item 3): the
// build fails if a model SDK gets in, named in a package.json or pulled in by
// another package.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const MODEL_SDKS: RegExp[] = [
  /^@anthropic-ai\//,
  /^(@[^/]+\/)?anthropic(-|$)/,
  /^@?openai(\/|-|$)/,
  /^@azure\/(openai|ai-)/,
  /^@google\/(genai|generative-ai)/,
  /^@google-cloud\/(vertexai|aiplatform)$/,
  /^@mistralai\//,
  /^cohere-ai$/,
  /^@aws-sdk\/client-bedrock/,
  /^@huggingface\//,
  /^(groq-sdk|together-ai|replicate|ollama|node-llama-cpp)$/,
  /^@openrouter\//,
  /^ai$/,
  /^@ai-sdk\//,
  /^(@langchain\/.+|langchain|llamaindex|@llamaindex\/.+)$/,
];

const isModelSdk = (name: string): boolean => MODEL_SDKS.some((p) => p.test(name));

type Dependencies = Record<string, string>;
interface Manifest {
  dependencies?: Dependencies;
  devDependencies?: Dependencies;
  optionalDependencies?: Dependencies;
  peerDependencies?: Dependencies;
}
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

/** Every package a package.json names, under its real name when it's installed under an alias. */
function named(m: Manifest): string[] {
  return [m.dependencies, m.devDependencies, m.optionalDependencies, m.peerDependencies].flatMap((d) =>
    Object.entries(d ?? {}).flatMap(([name, spec]) => [name, /^npm:(@?[^@]+)/.exec(spec)?.[1] ?? name]),
  );
}

describe('no model SDK', () => {
  it.each(['package.json', 'extension/package.json'])('%s names none', (file) => {
    expect(named(read<Manifest>(file)).filter(isModelSdk)).toEqual([]);
  });

  it.each(['package-lock.json', 'extension/package-lock.json'])('%s installs none, through another package either', (file) => {
    const { packages } = read<{ packages: Record<string, { name?: string }> }>(file);
    const installed = Object.entries(packages).filter(([at]) => at !== '').map(([at, p]) => p.name ?? at.split('node_modules/').pop()!);
    expect(installed.length).toBeGreaterThan(0);
    expect(installed.filter(isModelSdk)).toEqual([]);
  });

  it('knows a model SDK by name, and leaves the MCP SDK and other packages alone', () => {
    const sdks = ['@anthropic-ai/sdk', 'openai', '@azure/openai', '@google/genai', '@google/generative-ai', '@google-cloud/vertexai', '@mistralai/mistralai', 'cohere-ai', '@aws-sdk/client-bedrock-runtime', 'groq-sdk', 'ollama', 'ai', '@ai-sdk/openai', 'langchain', '@langchain/core'];
    expect(sdks.filter((n) => !isModelSdk(n))).toEqual([]);
    expect(named({ devDependencies: { llm: 'npm:openai@6.0.0' } }).filter(isModelSdk)).toEqual(['openai']);
    expect(['@modelcontextprotocol/server', '@marp-team/marp-core', 'zod', 'puppeteer-core'].filter(isModelSdk)).toEqual([]);
  });
});
