// The image generator, against made-up answers in the shape OpenAI documents.
// Nothing here reaches a real service, and no key is real.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { listTools } from '../scripts/tools-page.js';
import { Config } from '../src/config.js';
import { NetworkError, type Http, type HttpRequest } from '../src/http.js';
import { buildPrompt, generatorJsonSchema, ImageGenerator, parseGenerator, type GeneratorDefinition } from '../src/image-generator.js';
import { loadStyle } from '../src/styles.js';
import { fakeKeys } from './helpers.js';

const FILE = 'generators/openai.json';
const KEY = ['made', 'up', 'key', '0123456789'].join('-');
const PASSAGE = 'The **harbour** was [empty](https://example.com) by nine.';

const openai = parseGenerator(FILE, readFileSync(FILE, 'utf8'));
const small: GeneratorDefinition = { ...openai, sizes: { wide: { width: 300, height: 200, usd: 0.034 }, odd: { width: 64, height: 64 } } };

/** The first and last bytes of a PNG, which is all that is read of it. */
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(45);
  b.write('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 0, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b.write('IEND', 37, 'latin1');
  return b;
}

const answer = (status: number, body: unknown, headers = {}) => ({ status, contentType: 'application/json', body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), headers });
const picture = (b: Buffer = png(300, 200)) => answer(200, { created: 1766620800, model: 'gpt-image-2.6-flare-2026-12-01', output_format: 'png', data: [{ b64_json: b.toString('base64') }] });
const error = (status: number, e: object, headers = {}) => answer(status, { error: { message: 'Words of theirs.', param: null, ...e } }, headers);

let base: string;
let n = 0;
beforeAll(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'draftsman-gen-'));
});
afterAll(() => rm(base, { recursive: true, force: true }));

function setup(reply: Awaited<ReturnType<Http>> | Error = picture(), o: { generator?: GeneratorDefinition; key?: string } = {}) {
  const sent: { url: string; request: HttpRequest }[] = [];
  const http: Http = async (url, request) => {
    sent.push({ url, request });
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const key = o.key ?? KEY;
  const generator = new ImageGenerator({ generator: o.generator ?? small, http, keys: fakeKeys({ DRAFTSMAN_OPENAI_KEY: key }), now: () => new Date('2026-12-25T12:00:00Z') });
  // Two folders deep, so leaving nothing behind includes the folders.
  const root = path.join(base, `w${++n}`);
  return { generator, sent, root, folder: path.join(root, 'images') };
}

describe('the description file', () => {
  it('for OpenAI is valid, and its schema is up to date (if not: npm run schema)', () => {
    expect(openai).toMatchObject({ id: 'openai', model: 'gpt-image-2.6-flare', params: { quality: 'medium' } });
    expect(JSON.parse(readFileSync('generators/generator.schema.json', 'utf8'))).toEqual(JSON.parse(JSON.stringify(generatorJsonSchema())));
  });

  it('can’t send the key in the open, hold it, or set what Draftsman fills in', () => {
    const problem = (change: object) => {
      try {
        parseGenerator('x.json', JSON.stringify({ ...openai, ...change }));
        return undefined;
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(problem({})).toBeUndefined();
    expect(problem({ address: 'http://localhost:8080/v1/images/generations' })).toBeUndefined();
    for (const address of ['http://api.example.com/v1', 'https://kim:hunter2@example.com/v1', 'file:///etc/passwd', 'nonsense']) expect(problem({ address }), address).toMatch(/address: must be an https address/);
    for (const p of ['model', 'prompt', 'size', 'n', 'stream']) expect(problem({ params: { [p]: 'x' } }), p).toMatch(/Draftsman does/);
    expect(problem({ sizes: {} })).toMatch(/at least one size/);
    expect(problem({ auth: { ...openai.auth, env: KEY } })).toMatch(/auth\.env/);
    expect(problem({ auth: { ...openai.auth, env: KEY } })).not.toContain(KEY);
    expect(() => parseGenerator('x.json', `{"key": ${KEY}`)).toThrow(/^x\.json is not valid JSON\.$/);
  });
});

describe('the plan, before anything is spent', () => {
  it('shows the prompt in the style’s words, where it goes and the price, and sends nothing', () => {
    const { generator, sent } = setup();
    const style = loadStyle('sample-brand', '.').style;
    const plan = generator.plan({ passage: PASSAGE, promptStyle: style.promptStyle });
    expect(plan).toMatchObject({
      generator: 'OpenAI',
      model: 'gpt-image-2.6-flare',
      sentTo: 'api.openai.com',
      size: { name: 'wide', width: 300, height: 200 },
      prompt: `A picture to illustrate this passage of an article:\n\nThe harbour was empty by nine.\n\nStyle: ${style.promptStyle}`,
      price: 'about $0.034, plus a little for the length of the prompt',
    });
    expect(sent).toEqual([]);
  });

  it('calls a price it wasn’t given unknown', () => {
    expect(setup().generator.plan({ passage: PASSAGE, size: 'odd' }).price).toBe('unknown');
  });

  it('takes the user’s own wording as it is', () => {
    expect(setup().generator.plan({ passage: PASSAGE, prompt: ' A red *boat* ' }).prompt).toBe('A red *boat*');
  });

  it('refuses an empty passage, a prompt that is too long and a size it doesn’t have', () => {
    const { generator } = setup();
    expect(() => buildPrompt('![only a picture](a.png)')).toThrow(/no text in that passage/);
    expect(() => generator.plan({ passage: 'word '.repeat(1000) })).toThrow(/characters long.*set to take 4000/);
    for (const size of ['huge', 'constructor']) expect(() => generator.plan({ passage: PASSAGE, size })).toThrow(/no size called.*wide, odd/);
  });
});

describe('making the picture', () => {
  it('sends what the plan showed, and saves the picture with its record', async () => {
    const { generator, sent, folder } = setup();
    const plan = generator.plan({ passage: PASSAGE });
    const r = await generator.generate(plan.id, { folder, alt: 'An empty harbour' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://api.openai.com/v1/images/generations');
    expect(sent[0]!.request).toMatchObject({ method: 'POST', timeoutMs: 180_000, headers: { Authorization: `Bearer ${KEY}` } });
    expect(JSON.parse(sent[0]!.request.body!)).toEqual({ model: 'gpt-image-2.6-flare', prompt: plan.prompt, n: 1, size: '300x200', quality: 'medium', output_format: 'png' });

    expect(path.basename(r.image)).toBe('an-empty-harbour-openai.png');
    expect(await readFile(r.image)).toEqual(png(300, 200));
    const record = JSON.parse(await readFile(r.provenance, 'utf8'));
    expect(record).toMatchObject({
      kind: 'generated',
      aiGenerated: true,
      image: { file: 'an-empty-harbour-openai.png', sha256: createHash('sha256').update(png(300, 200)).digest('hex'), width: 300, height: 200, alt: 'An empty harbour' },
      generator: { id: 'openai', model: 'gpt-image-2.6-flare', answeredAs: 'gpt-image-2.6-flare-2026-12-01' },
      prompt: plan.prompt,
      generatedAt: '2026-12-25T12:00:00.000Z',
      estimatedPrice: plan.price,
    });
  });

  it('credits it as AI-generated, with no photographer and no license', async () => {
    const { generator, folder } = setup();
    const r = await generator.generate(generator.plan({ passage: PASSAGE }).id, { folder, alt: 'A harbour' });
    expect(r.credit).toBe('AI-generated image, made with OpenAI (gpt-image-2.6-flare)');
    const record = JSON.parse(await readFile(r.provenance, 'utf8'));
    expect(record.credit).toBe(r.credit);
    for (const field of ['license', 'creator', 'original', 'source']) expect(record).not.toHaveProperty(field);
    expect(JSON.stringify(record)).not.toMatch(/photo by|licen[sc]e|photographer/i);
  });

  it('never overwrites a file, whatever kind of picture has the name', async () => {
    const { generator, folder } = setup();
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'a-openai.jpg'), 'mine');
    const make = () => generator.generate(generator.plan({ passage: PASSAGE }).id, { folder, alt: 'A' });
    const names = [await make(), await make()].map((r) => path.basename(r.image));
    expect(names).toEqual(['a-openai-2.png', 'a-openai-3.png']);
    expect(await readFile(path.join(folder, 'a-openai.jpg'), 'utf8')).toBe('mine');
  });

  it('takes JPEG and WebP too, by their bytes', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 200, 1, 44, 1, 1, 0x11, 0, 0xff, 0xd9]);
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'latin1');
    webp.writeUInt32LE(22, 4);
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(299, 24, 3);
    webp.writeUIntLE(199, 27, 3);
    for (const [bytes, ext] of [[jpeg, 'jpg'], [webp, 'webp']] as const) {
      const { generator, folder } = setup(picture(bytes));
      expect(path.extname((await generator.generate(generator.plan({ passage: PASSAGE }).id, { folder, alt: 'A' })).image)).toBe(`.${ext}`);
    }
  });
});

describe('nothing is spent', () => {
  it('without a plan that was shown, or twice on one plan', async () => {
    const { generator, sent, folder } = setup();
    await expect(generator.generate('made-up', { folder, alt: 'A' })).rejects.toThrow(/show its prompt and price first/);
    expect(sent).toHaveLength(0);
    const { id } = generator.plan({ passage: PASSAGE });
    const both = await Promise.allSettled([generator.generate(id, { folder, alt: 'A' }), generator.generate(id, { folder, alt: 'A' })]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(generator.generate(id, { folder, alt: 'A' })).rejects.toThrow(/already used/);
    expect(sent).toHaveLength(1);
  });

  it('when a plan is changed after it was shown', async () => {
    const { generator, sent, folder } = setup();
    const plan = generator.plan({ passage: PASSAGE });
    const { prompt } = plan;
    plan.prompt = 'something else';
    await generator.generate(plan.id, { folder, alt: 'A' });
    expect(JSON.parse(sent[0]!.request.body!).prompt).toBe(prompt);
  });

  it('with no key, a broken key, no alt text or nowhere to save, and the plan still works after', async () => {
    const none = setup(picture(), { key: '' });
    await expect(none.generator.generate(none.generator.plan({ passage: PASSAGE }).id, { folder: none.folder, alt: 'A' })).rejects.toThrow(/OpenAI needs an API key.*DRAFTSMAN_OPENAI_KEY.*Nothing was sent/);
    const broken = setup(picture(), { key: 'made up\nkey' });
    const e = await broken.generator.generate(broken.generator.plan({ passage: PASSAGE }).id, { folder: broken.folder, alt: 'A' }).catch((x: Error) => x.message);
    expect(e).toMatch(/Copy it again/);
    expect(e).not.toMatch(/made up/);

    const { generator, sent, folder } = setup();
    const { id } = generator.plan({ passage: PASSAGE });
    const file = path.join(base, 'a-file');
    await writeFile(file, 'x');
    await expect(generator.generate(id, { folder: path.join(file, 'images'), alt: 'A' })).rejects.toThrow(/can’t be saved.*Nothing was sent/);
    await expect(generator.generate(id, { folder, alt: 'two\nlines' })).rejects.toThrow(/one line/);
    expect([...none.sent, ...broken.sent, ...sent]).toEqual([]);
    await generator.generate(id, { folder, alt: 'A' });
  });
});

describe('what goes wrong is said clearly and leaves nothing behind', () => {
  const cases: [string, Awaited<ReturnType<Http>> | Error, RegExp][] = [
    ['a refused prompt', error(400, { type: 'image_generation_user_error', code: 'moderation_blocked' }), /refused this prompt under its content rules.*Words of theirs/],
    ['a used-up limit', error(429, { type: 'insufficient_quota', code: 'project_spend_limit_exceeded' }), /spending limit is used up.*won’t help/],
    ['credit that ran out, by its code alone', error(429, { code: 'credit_balance_exhausted' }), /credit or spending limit is used up/],
    ['too many requests', error(429, { type: 'requests', code: 'rate_limit_exceeded' }, { 'retry-after': '20' }), /too many requests.*Wait 20 seconds/],
    ['a wrong key', error(401, { code: 'invalid_api_key', message: `Incorrect API key provided: ${KEY.slice(0, 8)}****` }), /didn’t accept the key in DRAFTSMAN_OPENAI_KEY/],
    ['an unknown model', error(404, { code: 'model_not_found' }), /doesn’t know the model gpt-image-2\.6-flare/],
    ['a service that is down', answer(503, '<html>Down</html>'), /problem of its own \(503\)/],
    ['any other refusal', error(400, { code: 'invalid_size', message: `No. Sent with Bearer ${KEY}` }), /didn’t take the request \(400\).*Sent with Bearer REDACTED/],
    ['a slow answer', new NetworkError('timed out', 'timeout'), /didn’t answer within 180 seconds.*may still have been charged/],
    ['no connection', new NetworkError('the host doesn’t resolve', 'dns'), /api\.openai\.com can’t be found.*Nothing was sent or saved/],
    ['a broken connection that repeats the key', new Error(`bad header "Bearer ${KEY}"`), /connection to OpenAI failed.*Bearer REDACTED.*may still have been charged/],
    ['an answer that isn’t JSON', answer(200, 'Hello'), /with no picture.*may still have been charged/],
    ['an answer with no picture', answer(200, { data: [] }), /with no picture/],
    ['a link instead of a picture', answer(200, { data: [{ url: 'https://example.com/a.png' }] }), /a link instead.*response_format/],
    ['text in place of a picture', picture(Buffer.from('<html>Sign in</html>')), /isn’t a whole PNG, JPEG or WebP picture/],
    ['text that isn’t base64', answer(200, { data: [{ b64_json: '<html>' }] }), /isn’t a whole PNG/],
    ['half a picture', picture(png(300, 200).subarray(0, 30)), /isn’t a whole PNG/],
    ['a picture of the wrong size', picture(png(1024, 1024)), /1024 by 1024 pixels, not the 300 by 200 you asked for.*may still have been charged/],
  ];
  it.each(cases)('%s', async (_, reply, message) => {
    const { generator, sent, folder, root } = setup(reply);
    const e = await generator.generate(generator.plan({ passage: PASSAGE }).id, { folder, alt: 'A harbour' }).then(
      () => undefined,
      (x: Error) => x,
    );
    expect(e?.message).toMatch(message);
    // No key, whole or in part, in the message or in what an app may log with it.
    expect(`${e?.message} ${e?.stack} ${JSON.stringify(e)} ${String(e?.cause)}`).not.toContain(KEY.slice(0, 8));
    // One request: a retry would be a second picture to pay for.
    expect(sent).toHaveLength(1);
    expect(existsSync(root)).toBe(false);
  });

  it('a folder that stops being writable: neither the picture nor its record stays', async () => {
    const root = path.join(base, 'gone');
    const folder = path.join(root, 'images');
    // The folder turns into a file while the service is drawing.
    const http: Http = async () => {
      await mkdir(root);
      await writeFile(folder, 'mine');
      return picture();
    };
    const generator = new ImageGenerator({ generator: small, http, keys: fakeKeys({ DRAFTSMAN_OPENAI_KEY: KEY }) });
    await expect(generator.generate(generator.plan({ passage: PASSAGE }).id, { folder, alt: 'A' })).rejects.toThrow(/couldn’t be saved.*probably charged/);
    expect(readdirSync(root)).toEqual(['images']);
    expect(readFileSync(folder, 'utf8')).toBe('mine');
  });
});

it('the key is in the request’s header and nowhere else', async () => {
  // Even when the service sends it back.
  const { generator, sent, folder } = setup(answer(200, { model: KEY, data: [{ b64_json: png(300, 200).toString('base64') }] }));
  const plan = generator.plan({ passage: PASSAGE, prompt: `Draw ${KEY}` });
  const r = await generator.generate(plan.id, { folder, alt: 'A' });
  expect(sent[0]!.url).not.toContain(KEY);
  expect(JSON.stringify(r)).not.toContain(KEY);
  for (const f of readdirSync(folder)) expect(readFileSync(path.join(folder, f), 'latin1')).not.toContain(KEY);
});

// Decision 8: version 2 opens this door, not 1.0.
describe('behind the door', () => {
  const MENTION = /image[-_ ]generat|generat\w* (an |the )?(image|picture)|generate_image|style_prompt|DRAFTSMAN_OPENAI|openai|AI-generated/i;

  function loaded(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen;
    seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)\.js['"]/g)) loaded(path.resolve(path.dirname(file), `${m[1]}.ts`), seen);
    return seen;
  }

  it('the server loads none of it', () => {
    const files = [...loaded(path.resolve('src/server.ts'))].map((f) => path.relative('src', f));
    expect(files).toContain('setup.ts');
    expect(files.length).toBeGreaterThan(40);
    expect(files).not.toContain('image-generator.ts');
  });

  it('the tools are the ones on the tools page, and none of them mentions it', async () => {
    const tools = await listTools(true);
    const page = readFileSync('docs/tools.md', 'utf8');
    expect(tools.map((t) => t.name).sort()).toEqual([...page.matchAll(/^### (\S+)$/gm)].map((m) => m[1]).sort());
    expect(JSON.stringify(tools)).not.toMatch(MENTION);
    expect(page).not.toMatch(MENTION);
  });

  it('the config has no setting for it, and the package doesn’t carry its description files', () => {
    for (const key of ['generator', 'generators', 'imageGenerator', 'imageGenerators', 'openai']) expect(Config.safeParse({ [key]: {} }).success, key).toBe(false);
    expect((JSON.parse(readFileSync('package.json', 'utf8')) as { files: string[] }).files).not.toContain('generators');
  });
});
