// Image generation (SPEC.md, Version 2): makes a picture for a passage when
// stock photos fail, through one generator described by a file, on the user's
// own key. For now that is any service with an OpenAI-style image endpoint.
//
// Behind the door until version 2 (Decision 8): nothing the server loads
// imports this file. The design is in docs/image-generator.md.
//
// Every picture costs the user money, so it takes two steps: plan() shows the
// prompt and the price and sends nothing, and generate() takes only a plan that
// was shown, once. It never tries again by itself.

import { createHash, randomUUID } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { access, mkdir, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { NetworkError, type Http, type HttpResponse } from './http.js';
import { escapeMarkdown, pixelsOf } from './imagelib/index.js';
import { howToAddKey, scrubKeys, type KeyLookup } from './keys.js';
import { stripInline } from './quotes.js';
import { slug } from './table-figures.js';
import { VERSION } from './version.js';

/** The message is for the user. It says whether they may have been charged. */
export class ImageGeneratorError extends Error {}

/** What Draftsman fills in itself, so a description file can't. */
const OWN_PARAMS = ['model', 'prompt', 'size', 'n', 'stream', 'partial_images'];

function safeAddress(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const u = new URL(address);
  const thisComputer = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  return (u.protocol === 'https:' || (u.protocol === 'http:' && thisComputer)) && !u.username && !u.password;
}

export const GeneratorDefinition = z.strictObject({
  $schema: z.string().optional(),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and dashes')
    .describe('Also the keychain account the key is stored under'),
  name: z.string().min(1).max(60).regex(/^[^\r\n]*$/, 'must be one line').describe('The service’s name, as the credit gives it'),
  kind: z.literal('openai-images').describe('An endpoint that takes and answers what OpenAI’s images/generations does'),
  docs: z.strictObject({
    read: z.iso.date().describe('When the documentation was read, YYYY-MM-DD'),
    links: z.array(z.strictObject({ url: z.url(), about: z.string().min(1) })).min(1),
    notes: z.array(z.string().min(1)).default([]),
  }),
  address: z.string().refine(safeAddress, { message: 'must be an https address with no sign-in in it (http only for this computer)' }),
  model: z.string().min(1).max(100).regex(/^\S+$/, 'must have no spaces'),
  auth: z.strictObject({
    type: z.literal('bearer'),
    env: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]*$/)
      .describe('The environment variable that holds the user’s key. Never the key itself'),
    getKeyUrl: z.url(),
  }),
  params: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .default({})
    .refine((p) => !Object.keys(p).some((k) => OWN_PARAMS.includes(k)), { message: `can’t set ${OWN_PARAMS.join(', ')}; Draftsman does` })
    .describe('Sent with every request as they are, such as quality'),
  sizes: z
    .record(
      z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and dashes'),
      z.strictObject({
        width: z.int().min(64).max(8192),
        height: z.int().min(64).max(8192),
        usd: z.number().positive().optional().describe('The estimated price of one picture of this size, in US dollars, with these params. Leave it out if the service doesn’t say'),
      }),
    )
    .refine((s) => Object.keys(s).length > 0, { message: 'needs at least one size' }),
  priceNote: z.string().min(1).optional().describe('What the prices leave out, shown after the price'),
  maxPrompt: z.int().min(100).default(4000).describe('Longest prompt accepted, in characters'),
  timeoutSeconds: z.int().min(5).max(600).default(180),
});
export type GeneratorDefinition = z.infer<typeof GeneratorDefinition>;

export function generatorJsonSchema(): Record<string, unknown> {
  return { ...z.toJSONSchema(GeneratorDefinition, { io: 'input', target: 'draft-2020-12' }), title: 'Draftsman image generator' };
}

/** Checks one description file. The messages name the fields and never quote their values. */
export function parseGenerator(file: string, text: string): GeneratorDefinition {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // The parser's own message quotes the file, and someone may have put a key in it.
    throw new ImageGeneratorError(`${file} is not valid JSON.`);
  }
  const parsed = GeneratorDefinition.safeParse(json);
  if (parsed.success) return parsed.data;
  const lines = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(top level)'}: ${i.message}`);
  throw new ImageGeneratorError(`${file} is not a valid image generator:\n${lines.join('\n')}`);
}

/** The prompt for a passage, in the words of the style file's promptStyle. */
export function buildPrompt(passage: string, promptStyle?: string): string {
  const text = stripInline(passage);
  if (!text) throw new ImageGeneratorError('There is no text in that passage to make a picture from.');
  const style = promptStyle?.trim();
  return `A picture to illustrate this passage of an article:\n\n${text}${style ? `\n\nStyle: ${style}` : ''}`;
}

export interface PlanRequest {
  /** The article's text around the spot. */
  passage: string;
  promptStyle?: string;
  /** The user's own wording, sent as it is in place of the built prompt. */
  prompt?: string;
  /** A size's name; the description file's first when left out. */
  size?: string;
}

/** What the user sees before anything is spent. */
export interface GenerationPlan {
  id: string;
  generator: string;
  model: string;
  /** The host the prompt goes to. */
  sentTo: string;
  size: { name: string; width: number; height: number };
  prompt: string;
  /** Such as "about $0.03, …", or "unknown". */
  price: string;
}

export interface GeneratedImage {
  image: string;
  provenance: string;
  width: number;
  height: number;
  alt: string;
  credit: string;
}

export interface ImageGeneratorOptions {
  generator: GeneratorDefinition;
  http: Http;
  keys: KeyLookup;
  now?: () => Date;
}

const NOTHING_SAVED = 'Nothing was saved.';
const MAYBE_CHARGED = 'You may still have been charged, so check your usage there before trying again.';
const NOT_AGAIN = 'Draftsman doesn’t try again by itself.';

export class ImageGenerator {
  private readonly plans = new Map<string, GenerationPlan>();

  constructor(private readonly o: ImageGeneratorOptions) {}

  /** Builds the prompt and looks up the price. Sends nothing, and needs no key. */
  plan(r: PlanRequest): GenerationPlan {
    const g = this.o.generator;
    const name = r.size ?? Object.keys(g.sizes)[0]!;
    const size = Object.hasOwn(g.sizes, name) ? g.sizes[name]! : undefined;
    if (!size) throw new ImageGeneratorError(`${g.name} has no size called "${name}" here. Its sizes are ${Object.keys(g.sizes).join(', ')}.`);
    const prompt = r.prompt?.trim() || buildPrompt(r.passage, r.promptStyle);
    if (prompt.length > g.maxPrompt) throw new ImageGeneratorError(`The prompt is ${prompt.length} characters long, and ${g.name} is set to take ${g.maxPrompt}. Use a shorter passage.`);
    const plan: GenerationPlan = {
      id: randomUUID(),
      generator: g.name,
      model: g.model,
      sentTo: new URL(g.address).host,
      size: { name, width: size.width, height: size.height },
      prompt,
      price: size.usd === undefined ? 'unknown' : `about ${dollars(size.usd)}${g.priceNote ? `, ${g.priceNote}` : ''}`,
    };
    this.plans.set(plan.id, plan);
    return structuredClone(plan);
  }

  /**
   * Makes the picture of a plan the user has seen and agreed to, and saves it
   * with its record in `folder`. A plan works once: another try is another
   * picture to pay for, so it needs another yes.
   */
  async generate(planId: string, to: { folder: string; alt: string }): Promise<GeneratedImage> {
    const g = this.o.generator;
    const plan = this.plans.get(planId);
    if (!plan) throw new ImageGeneratorError('That plan isn’t known or was already used. Make a new one and show its prompt and price first. Nothing was sent.');
    const alt = to.alt.trim();
    if (!alt || /[\r\n]/.test(alt)) throw new ImageGeneratorError('The alt text must be one line of text. Nothing was sent.');

    // Everything that can be checked for free comes before the request.
    const found = await this.o.keys({ id: g.id, env: g.auth.env });
    if (!found) throw new ImageGeneratorError(`${howToAddKey({ id: g.id, name: g.name, env: g.auth.env, getKeyUrl: g.auth.getKeyUrl })} Nothing was sent.`);
    const { key } = found;
    if (!/^[\x21-\x7e]+$/.test(key)) throw new ImageGeneratorError(`The key in ${g.auth.env} has a space or another character no key has. Copy it again. Nothing was sent.`);
    await checkFolder(to.folder);
    // Two calls at once can't both spend it.
    if (!this.plans.delete(planId)) throw new ImageGeneratorError('That plan was already used. Nothing was sent.');

    const at = this.o.now?.() ?? new Date();
    const answer = this.read(await this.ask(plan, key), key);
    const picture = this.check(answer.b64, plan);
    const credit = `AI-generated image, made with ${escapeMarkdown(g.name)} (${escapeMarkdown(g.model)})`;
    const record = {
      draftsman: VERSION,
      kind: 'generated',
      aiGenerated: true,
      image: { file: '', sha256: createHash('sha256').update(picture.bytes).digest('hex'), bytes: picture.bytes.length, contentType: picture.type, width: plan.size.width, height: plan.size.height, alt },
      generator: { id: g.id, name: g.name, address: g.address, model: g.model, answeredAs: answer.model ?? null, params: g.params },
      prompt: plan.prompt,
      generatedAt: at.toISOString(),
      estimatedPrice: plan.price,
      credit,
    };
    const saved = await save(to.folder, `${slug(alt)}-${g.id}`, picture, (file) => scrubKeys(JSON.stringify({ ...record, image: { ...record.image, file } }, null, 2), [key]) + '\n');
    return { ...saved, width: plan.size.width, height: plan.size.height, alt, credit };
  }

  private async ask(plan: GenerationPlan, key: string): Promise<HttpResponse> {
    const g = this.o.generator;
    try {
      return await this.o.http(g.address, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...g.params, model: g.model, prompt: plan.prompt, n: 1, size: `${plan.size.width}x${plan.size.height}` }),
        timeoutMs: g.timeoutSeconds * 1000,
      });
    } catch (e) {
      const kind = e instanceof NetworkError ? e.kind : 'other';
      if (kind === 'dns') throw new ImageGeneratorError(`${plan.sentTo} can’t be found. Check your connection. Nothing was sent or saved.`);
      if (kind === 'timeout') throw new ImageGeneratorError(`${g.name} didn’t answer within ${g.timeoutSeconds} seconds. ${NOTHING_SAVED} ${MAYBE_CHARGED}`);
      throw new ImageGeneratorError(`The connection to ${g.name} failed (${clean((e as Error).message, key)}). ${NOTHING_SAVED} ${MAYBE_CHARGED}`);
    }
  }

  /** The picture in the answer, still as text, or what went wrong in words for the user. */
  private read(res: HttpResponse, key: string): { b64: string; model?: string } {
    const { name } = this.o.generator;
    let json: { data?: unknown; model?: unknown; error?: unknown } = {};
    try {
      const parsed: unknown = JSON.parse(res.body.toString('utf8'));
      if (parsed && typeof parsed === 'object') json = parsed;
    } catch {
      // Not JSON: handled below by the status, or as an answer with no picture.
    }
    if (res.status < 200 || res.status > 299) throw this.refusal(res, json.error, key);

    const first = Array.isArray(json.data) ? (json.data[0] as { b64_json?: unknown; url?: unknown } | undefined) : undefined;
    if (typeof first?.b64_json === 'string' && first.b64_json) {
      const model = typeof json.model === 'string' ? clean(json.model, key) : undefined;
      return { b64: first.b64_json, ...(model ? { model } : {}) };
    }
    if (typeof first?.url === 'string') {
      throw new ImageGeneratorError(`${name} sent a link instead of the picture itself. If it takes response_format, set that to "b64_json" under params in its description file. ${NOTHING_SAVED} ${MAYBE_CHARGED}`);
    }
    throw new ImageGeneratorError(`${name} answered, but with no picture. ${NOTHING_SAVED} ${MAYBE_CHARGED}`);
  }

  private refusal(res: HttpResponse, error: unknown, key: string): ImageGeneratorError {
    const g = this.o.generator;
    const e = (error && typeof error === 'object' ? error : {}) as { code?: unknown; type?: unknown; message?: unknown };
    const code = typeof e.code === 'string' ? e.code : '';
    const type = typeof e.type === 'string' ? e.type : '';
    const said = typeof e.message === 'string' && e.message.trim() ? ` It said: "${clean(e.message, key)}"` : '';
    const make = (text: string) => new ImageGeneratorError(`${text} ${NOTHING_SAVED}`);

    if (/^(moderation_blocked|content_policy_violation|content_filter)$/.test(code)) {
      return make(`${g.name} refused this prompt under its content rules. Change the wording, then look at the new prompt and price.${said}`);
    }
    // The service's own words are left out here: they can repeat part of the key.
    if (res.status === 401) return make(`${g.name} didn’t accept the key in ${g.auth.env} (or the keychain). Check it at ${g.auth.getKeyUrl}.`);
    if (res.status === 402 || type === 'insufficient_quota' || /^(insufficient_quota|credit_balance_exhausted|billing_hard_limit_reached)$|(spend|usage)_limit_exceeded$/.test(code)) {
      return make(`Your ${g.name} credit or spending limit is used up. Trying again won’t help until you raise it or add credit in your account there.${said}`);
    }
    if (res.status === 429) {
      const wait = Number(res.headers?.['retry-after']);
      return make(`${g.name} is getting too many requests from your account. Wait ${wait > 0 ? `${Math.ceil(wait)} seconds` : 'a minute'} and try again. ${NOT_AGAIN}`);
    }
    if (res.status === 403) return make(`${g.name} doesn’t allow this account or place to use ${g.model}.${said}`);
    if (res.status === 404) return make(`${g.name} doesn’t know the model ${g.model} or the address in its description file.${said}`);
    if (res.status >= 500) return make(`${g.name} has a problem of its own (${res.status}). Try later. ${NOT_AGAIN}`);
    return make(`${g.name} didn’t take the request (${res.status}).${said}`);
  }

  private check(b64: string, plan: GenerationPlan): Picture {
    const { name } = this.o.generator;
    const bytes = /^[A-Za-z0-9+/\s]+={0,2}\s*$/.test(b64) ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
    const type = pictureType(bytes);
    const pixels = type && pixelsOf(bytes);
    if (!type || !pixels) throw new ImageGeneratorError(`What ${name} sent isn’t a whole PNG, JPEG or WebP picture. ${NOTHING_SAVED} ${MAYBE_CHARGED}`);
    const { width, height } = plan.size;
    if (pixels.width !== width || pixels.height !== height) {
      throw new ImageGeneratorError(`${name} sent a picture of ${pixels.width} by ${pixels.height} pixels, not the ${width} by ${height} you asked for. ${NOTHING_SAVED} ${MAYBE_CHARGED}`);
    }
    return { bytes, ...type };
  }
}

interface Picture {
  bytes: Buffer;
  type: string;
  ext: string;
}

/** What kind of picture the bytes are, judged by the bytes alone, and only if they have both a start and an end. */
function pictureType(b: Buffer): { type: string; ext: string } | undefined {
  const at = (start: number, end: number) => b.toString('latin1', start, end);
  if (at(0, 8) === '\x89PNG\r\n\x1a\n' && at(b.length - 8, b.length - 4) === 'IEND') return { type: 'image/png', ext: 'png' };
  if (at(0, 3) === '\xff\xd8\xff' && at(b.length - 2, b.length) === '\xff\xd9') return { type: 'image/jpeg', ext: 'jpg' };
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP' && b.length >= b.readUInt32LE(4) + 8) return { type: 'image/webp', ext: 'webp' };
  return undefined;
}

/** Text from elsewhere, for a message: no key, one line, not too long. */
function clean(text: string, key: string): string {
  // The key goes before the cut, which could otherwise leave part of it.
  const out = scrubKeys(text, [key]).replace(/\s+/g, ' ').trim();
  return out.length > 300 ? `${out.slice(0, 300)}…` : out;
}

/** Two digits that count: $0.034, $0.21, $1.50. */
function dollars(usd: number): string {
  return `$${usd >= 0.1 ? usd.toFixed(2) : usd.toFixed(Math.min(6, 1 - Math.floor(Math.log10(usd))))}`;
}

/** Finds out before anything is spent that the picture couldn't be saved. */
async function checkFolder(folder: string): Promise<void> {
  let there = path.resolve(folder);
  while (!existsSync(there) && path.dirname(there) !== there) there = path.dirname(there);
  const ok = (await stat(there).catch(() => undefined))?.isDirectory() && (await access(there, constants.W_OK).then(() => true, () => false));
  if (!ok) throw new ImageGeneratorError(`Pictures can’t be saved in ${folder}: ${there} isn’t a folder you can write to. Nothing was sent.`);
}

/** Writes the picture and its record under a name nothing has yet. If either fails, neither stays. */
async function save(folder: string, stem: string, p: Picture, record: (file: string) => string): Promise<{ image: string; provenance: string }> {
  const dir = path.resolve(folder);
  let made: string | undefined;
  const written: string[] = [];
  const write = async (file: string, content: string | Buffer) => {
    try {
      await writeFile(file, content, { flag: 'wx' });
    } catch (e) {
      // A full disk can leave part of a file; one that was there before isn't ours.
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') await rm(file, { force: true }).catch(() => undefined);
      throw e;
    }
    written.push(file);
  };
  try {
    made = await mkdir(dir, { recursive: true });
    for (let n = 1; ; n++) {
      const base = path.join(dir, n === 1 ? stem : `${stem}-${n}`);
      const image = `${base}.${p.ext}`;
      const provenance = `${base}.provenance.json`;
      if (existsSync(provenance) || ['png', 'jpg', 'webp'].some((ext) => existsSync(`${base}.${ext}`))) continue;
      await write(image, p.bytes);
      await write(provenance, record(path.basename(image)));
      return { image, provenance };
    }
  } catch (e) {
    for (const f of written) await rm(f, { force: true }).catch(() => undefined);
    // Folders made for it, from the inside out; rmdir leaves any that isn't empty.
    if (made) for (let d = dir; d.length >= made.length; d = path.dirname(d)) await rmdir(d).catch(() => undefined);
    throw new ImageGeneratorError(`The picture was made but couldn’t be saved in ${folder} (${(e as NodeJS.ErrnoException).code ?? 'unknown error'}). ${NOTHING_SAVED} You were probably charged for it.`);
  }
}
