// Builds the Claude Desktop package (.mcpb: a zip with a manifest.json) and the
// MCP registry entry that points to it, into mcpb-out/.
//
//   npm run mcpb
//
// The package holds the compiled server, the files it reads at run time and the
// production dependencies in package-lock.json, nothing else. Two builds of the
// same commit on the same computer give the same bytes.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';

import { createServer } from '../src/server.js';
import { LICENCE_FILE, licenceNotice, LICENCES, productionPackages } from './license-notice.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** What a dependency ships for people and compilers, not for running. */
const NOT_AT_RUN_TIME = /\.(map|md|markdown|ts|mts|cts|tsbuildinfo)$/i;

const readJson = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')) as Record<string, unknown>;
const slashed = (p: string) => p.split(path.sep).join('/');

function filesUnder(dir: string, skip: (relative: string) => boolean = () => false): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => slashed(path.relative(dir, path.join(f.parentPath, f.name))))
    .filter((f) => !skip(f));
}

/** The tools as any app sees them, for the manifest's list: name and title. */
async function toolList(): Promise<{ name: string; description: string }[]> {
  const cwd = mkdtempSync(path.join(tmpdir(), 'draftsman-tools-'));
  try {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer({ cwd, cacheDir: cwd, env: {} }).connect(b);
    const client = new Client({ name: 'build-mcpb', version: '0' });
    await client.connect(a);
    const { tools } = await client.listTools();
    await client.close();
    return tools.map((t) => ({ name: t.name, description: t.title ?? t.name }));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export interface BuiltMcpb {
  file: string;
  serverJson: string;
  bytes: number;
  unpackedBytes: number;
  sha256: string;
}

export async function buildMcpb(outDir = path.join(ROOT, 'mcpb-out')): Promise<BuiltMcpb> {
  const pkg = readJson('package.json') as { name: string; version: string; license: string; type: string; engines: object; dependencies: object };
  const files = new Map<string, Buffer | string>();
  const add = (from: string, to: string) => files.set(to, readFileSync(from));

  // Compiled into a folder of its own, so a stale file in dist/ can't get in.
  const compiled = mkdtempSync(path.join(tmpdir(), 'draftsman-mcpb-'));
  try {
    const tsc = path.join(ROOT, 'node_modules/typescript/bin/tsc');
    execFileSync(process.execPath, [tsc, '-p', path.join(ROOT, 'tsconfig.build.json'), '--outDir', compiled, '--declaration', 'false', '--sourceMap', 'false'], { stdio: 'inherit' });
    for (const f of filesUnder(compiled)) add(path.join(compiled, f), `dist/${f}`);
  } finally {
    rmSync(compiled, { recursive: true, force: true });
  }

  for (const dir of ['sources', 'styles', 'criteria']) for (const f of filesUnder(path.join(ROOT, dir))) add(path.join(ROOT, dir, f), `${dir}/${f}`);
  add(path.join(ROOT, 'LICENSE'), 'LICENSE');
  // Written by the release workflow only; see scripts/write-google-client.ts.
  if (existsSync(path.join(ROOT, 'google-client.json'))) add(path.join(ROOT, 'google-client.json'), 'google-client.json');

  const packages = productionPackages();
  for (const { dir } of packages) {
    const full = path.join(ROOT, dir);
    // Packages nested in this one are in the lockfile themselves.
    const skip = (f: string) => f.startsWith('node_modules/') || (NOT_AT_RUN_TIME.test(f) && !LICENCE_FILE.test(path.posix.basename(f)));
    for (const f of filesUnder(full, skip)) add(path.join(full, f), `${dir}/${f}`);
  }
  files.set(LICENCES, licenceNotice(packages, "Draftsman's package"));

  const { name, version, license, type, engines, dependencies } = pkg;
  files.set('package.json', JSON.stringify({ name, version, license, type, engines, dependencies }, null, 2) + '\n');
  files.set('manifest.json', JSON.stringify({ ...readJson('mcpb/manifest.json'), version, tools: await toolList() }, null, 2) + '\n');

  const zip = new JSZip();
  // A fixed date, so the same files make the same package.
  const date = new Date(Date.UTC(2026, 0, 1));
  for (const f of [...files.keys()].sort()) zip.file(f, files.get(f)!, { date, createFolders: false });
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const server = readJson('mcpb/server.json') as { packages: { registryType: string; identifier: string }[] };
  const entry = {
    ...server,
    version,
    packages: server.packages.map((p) => (p.registryType === 'mcpb' ? { ...p, identifier: p.identifier.replaceAll('{version}', version), fileSha256: sha256 } : { ...p, version })),
  };

  await mkdir(outDir, { recursive: true });
  const file = path.join(outDir, `draftsman-${version}.mcpb`);
  const serverJson = path.join(outDir, 'server.json');
  await writeFile(file, bytes);
  await writeFile(serverJson, JSON.stringify(entry, null, 2) + '\n');
  const unpackedBytes = [...files.values()].reduce((n, f) => n + Buffer.byteLength(f), 0);
  return { file, serverJson, bytes: bytes.length, unpackedBytes, sha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const built = await buildMcpb();
  const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
  console.log(`Package: ${built.file}`);
  console.log(`Size: ${mb(built.bytes)} (${mb(built.unpackedBytes)} installed)`);
  console.log(`SHA-256: ${built.sha256}`);
  console.log(`Registry entry: ${built.serverJson}`);
  if (!existsSync(path.join(ROOT, 'google-client.json'))) {
    console.log("Built without Draftsman's Google client, so Google sign-in won't work in it. The release workflow builds one with it.");
  }
}
