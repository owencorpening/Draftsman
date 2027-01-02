#!/usr/bin/env node
// Draftsman's MCP server, over stdio. It is deterministic and calls no model:
// the AI host does the talking and judging, and these tools do the file work.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CLIENT_CAPABILITIES_META_KEY, McpServer, type ServerContext } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod';

import { Articles } from './articles.js';
import { commandLine } from './command-line.js';
import { Batch } from './batch.js';
import { defaultCacheDir } from './cache.js';
import { Carousel } from './carousel.js';
import { Changes, type ChangeTool } from './changes.js';
import { CRITERIA_JOBS, CriteriaError, getCriteria } from './criteria.js';
import { findSlotsInFile, markSlotInFile } from './files.js';
import { liveHttp, type Http } from './http.js';
import { ImageError, ImageService } from './images.js';
import { googleDocsAdapter } from './gdoc-adapter.js';
import { builtinClient, cannotKeepSignIn, CLIENT_SECRET_KEY, clientIdProblem, clientSecret, Google, GoogleError, googleClient, keychainStore, NOT_SET_UP, runWithInput, signIn, type BuiltinClient, type PickedDoc } from './google.js';
import { keyCommand, readSecret } from './key-command.js';
import { keyLookup, scrubKeys, type KeyLookup } from './keys.js';
import { plainFileError } from './safe-write.js';
import { partFrom, shortExport, shortRenumbering } from './parts.js';
import { addWhere } from './where.js';
import { FormatError, quoteStyleOf, StaleViewError } from './formats/index.js';
import { findLists } from './lists.js';
import { Originals } from './originals.js';
import { Covers } from './cover.js';
import { Exporter } from './export.js';
import { PullQuotes } from './pullquotes.js';
import { readArticlePart, viewPicture } from './read-article.js';
import { FINDING_KINDS, Review } from './review.js';
import { PanelMailbox } from './panel-mailbox.js';
import { BrandCorrection, CORRECTION_SCOPES, MAILBOX_FINDING_KINDS } from './mailbox.js';
import { BRAND_PATH, BrandFile, unanswered, withAnswers, type BrandChange } from './brand.js';
import { PARAGRAPH_KINDS } from './document-checks.js';
import { readBrand, writeBrand } from './brand-store.js';
import { convertWebp, fingerprintImages, shrinkImages, type RenderOptions } from './render/index.js';
import { SlotError } from './slots.js';
import { listSetup } from './setup.js';
import { DefinitionError, IMAGE_TYPES, PRESETS_DIR, SHAPES } from './imagelib/index.js';
import { dropUnfilledSettings, FolderError, loadConfig, loadSources, setImageFolder, workingFolder } from './config.js';
import { loadStyle, STYLES_DIR } from './styles.js';
import { TableFiles, TABLE_FORMATS } from './table-files.js';
import { TableSources } from './table-source.js';
import { TableFigures, type Render } from './table-figures.js';
import { pictureToTable } from './table-pictures.js';
import { GRID_MAX, IMAGE_GRID_URI, ImageGrid, showsApps, THUMBNAILS_META, UI_MIME } from './ui/image-grid.js';
import { IMAGE_GRID_HTML } from './ui/image-grid-page.js';
import { registrationKeys, takesRegistration } from './registration.js';
import { VERSION } from './version.js';
import { windowsKeys } from './windows-keys.js';

export { VERSION } from './version.js';

const slotShape = z.object({
  line: z.number().describe('1-based line of the placeholder'),
  column: z.number().describe('1-based column where it starts'),
  description: z.string().describe('What the image should show (its alt text)'),
  markdown: z.string().describe('The placeholder exactly as written'),
  paragraph: z.string().describe('The block that holds the placeholder'),
  before: z.string().describe('The block before it, or empty'),
  after: z.string().describe('The block after it, or empty'),
  cut: z.string().optional().describe('Says that this one is too long to give whole'),
});

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type Result = { content: Content[]; structuredContent?: Record<string, unknown>; _meta?: Record<string, unknown>; isError?: boolean };

/**
 * Runs a tool body. Bad input from the AI (SlotError, ImageError, an article
 * it can't open or one that changed since it was read) becomes a tool error it
 * can read and fix. `scrub` removes any key from the result.
 */
async function runTool(body: () => Promise<Record<string, unknown>>, scrub: (s: string) => string = (s) => s): Promise<Result> {
  try {
    const out = JSON.parse(scrub(JSON.stringify(await body()))) as Record<string, unknown>;
    return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out };
  } catch (e) {
    const plain = plainFileError(e);
    if (plain) return { content: [{ type: 'text', text: scrub(plain) }], isError: true };
    if (e instanceof SlotError || e instanceof ImageError || e instanceof CriteriaError || e instanceof FormatError || e instanceof StaleViewError || e instanceof GoogleError) return { content: [{ type: 'text', text: scrub(e.message) }], isError: true };
    throw e;
  }
}

const HEX = z.string().regex(/^#[0-9a-fA-F]{6}$/, { error: 'a color like #1f2933' });
const SIDES = z.object({ before: z.number().min(0).optional(), after: z.number().min(0).optional() });
/**
 * A brand correction's change, as sync_panel takes it: flat, so every app's
 * model can read the schema. A color or font gives to (and from, for the one
 * it replaces); spacing gives spacingTo (and spacingFrom).
 */
const BrandChangeInput = z.object({
  set: z.enum(['color', 'font', 'spacing']),
  from: z.string().min(1).optional().describe('For color or font: the one it replaces. Left out, the value is new to the brand'),
  to: z.string().min(1).optional().describe('For color, like #1f2933, or font: the new value'),
  spacingFrom: SIDES.optional().describe('For spacing: what it was, in points'),
  spacingTo: SIDES.optional().describe('For spacing: what it should be, in points'),
});

/** The flat change as the mailbox has it, or why it can't be one. */
function brandChange(c: z.infer<typeof BrandChangeInput>): BrandChange {
  if (c.set === 'spacing') {
    if (!c.spacingTo || (c.spacingTo.before === undefined && c.spacingTo.after === undefined)) throw new FormatError('A spacing correction needs spacingTo, with before, after or both.');
    return { set: 'spacing', to: c.spacingTo, ...(c.spacingFrom ? { from: c.spacingFrom } : {}) };
  }
  if (!c.to) throw new FormatError(`A ${c.set} correction needs to.`);
  if (c.set === 'color' && (!/^#[0-9a-fA-F]{6}$/.test(c.to) || (c.from !== undefined && !/^#[0-9a-fA-F]{6}$/.test(c.from)))) throw new FormatError('A color is written like #1f2933.');
  return { set: c.set, to: c.to, ...(c.from ? { from: c.from } : {}) };
}

/** For the tools that list things: a long article's list comes in parts (src/parts.ts). */
const IN_PARTS = ' In a long article the list comes in parts: when nextLine is there, call again with startLine set to it, until it isn’t.';
const START_LINE = z.number().int().min(1).optional().describe('Only for the next part of a long answer: the nextLine the last one gave');
const partShape = { nextLine: z.number().optional(), more: z.string().optional().describe('Says that this isn’t everything, and how to get the rest') };
const cutShape = { cut: z.string().optional().describe('Says that this one is too long to give whole') };

/** What every tool's article path takes. */
const ARTICLE_PATH =
  'The article: a markdown (.md or .markdown) or Word (.docx) file, absolute or relative to the working folder, or a Google Doc link from pick_google_doc. ' +
  'Lines are lines of the article as markdown. A Google Doc has no line numbers and shows no markdown, so for a Doc each result with a line also ' +
  'gives where: the nearest heading and a few words of the text there. Tell a Docs user that, never a line number or a markdown mark like ##';

export interface ServerOptions {
  /** The working folder: articles and .draftsman/config.json are found from here. */
  cwd?: string;
  /** Network access; tests pass recorded responses. */
  http?: Http;
  keys?: KeyLookup;
  cacheDir?: string;
  presetsDir?: string;
  stylesDir?: string;
  env?: NodeJS.ProcessEnv;
  /** Rendering; tests pass a pinned browser through renderOptions. */
  render?: Render;
  /** Picture fingerprints for find_original; Chrome's by default. */
  fingerprint?: (images: Buffer[]) => Promise<(string | null)[]>;
  /** Makes image grid thumbnails and view_picture's pictures small; Chrome's by default. */
  shrink?: (images: Buffer[], width?: number, height?: number) => Promise<(Buffer | null)[]>;
  renderOptions?: RenderOptions;
  log?: (message: string) => void;
  now?: () => Date;
  /** The built-in Google client; by default read from google-client.json. Tests pass one, or null for none. */
  builtinGoogleClient?: BuiltinClient | null;
  /** How pick_google_doc opens the browser and keeps the refresh token; by default the system browser and the OS keychain. Tests play both. */
  googleSignIn?: {
    open?: (url: string) => void;
    store?: (refreshToken: string) => Promise<void>;
    /** How long one pick_google_doc call waits before answering "still waiting"; by default PICK_CALL_WAIT_MS. */
    callWaitMs?: number;
    /** How often a waiting call sends progress, when the AI app asked for it; by default PICK_PROGRESS_MS. */
    progressMs?: number;
  };
}

/**
 * One pick_google_doc call waits this long, then answers "still waiting" and the AI app calls again. AI apps
 * stop waiting for a tool after a time of their own, as short as a minute (the MCP SDKs' default); a Picker
 * pick takes longer than that, so each call ends well inside it and the pick carries on between calls.
 */
export const PICK_CALL_WAIT_MS = 45_000;
/** While a call waits, it sends progress this often, for AI apps that start their timeout again on progress. */
export const PICK_PROGRESS_MS = 10_000;

/**
 * Lists the named tools and resources only to AI apps that say they show MCP
 * Apps pages, so every other app gets the same lists as if they weren't there.
 * An app says so once at `initialize`, or from protocol 2026-07-28 in each
 * request, so it's decided per request. Call before registering any tool.
 */
function onlyForApps(mcp: McpServer, tools: string[], resources: string[]): void {
  type Handler = (request: unknown, ctx: ServerContext) => unknown;
  const { server } = mcp;
  const set = server.setRequestHandler.bind(server) as (method: string, ...rest: unknown[]) => void;
  const shown = (ctx: ServerContext) => showsApps((ctx.mcpReq.envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES_META_KEY] ?? server.getClientCapabilities());
  server.setRequestHandler = ((method: string, ...rest: unknown[]) => {
    if (method !== 'tools/list' && method !== 'resources/list') return set(method, ...rest);
    const handler = rest[0] as Handler;
    return set(method, async (request: unknown, ctx: ServerContext) => {
      const all = (await handler(request, ctx)) as { tools?: { name: string }[]; resources?: { uri: string }[] };
      if (shown(ctx)) return all;
      return all.tools ? { ...all, tools: all.tools.filter((t) => !tools.includes(t.name)) } : { ...all, resources: (all.resources ?? []).filter((r) => !resources.includes(r.uri)) };
    });
  }) as typeof server.setRequestHandler;
}

/**
 * Builds the server. Every source definition and style is checked here; a
 * bad one throws a DefinitionError naming the file, the field and the problem.
 */
export function createServer(options: ServerOptions = {}): McpServer {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const { sources, config } = loadSources(cwd, options.presetsDir);
  const style = loadStyle(config.style, cwd, options.stylesDir);
  const http = options.http ?? liveHttp;
  const keys = options.keys ?? keyLookup(env);
  const log = options.log ?? ((m: string) => console.error(`draftsman: ${m}`));
  const builtin = options.builtinGoogleClient === undefined ? builtinClient() : (options.builtinGoogleClient ?? undefined);
  const client = googleClient(env, config.google.clientId, builtin);
  const google = new Google({ http, keys, client, ...(options.now ? { now: () => options.now!().getTime() } : {}) });
  // Shared by every job, so the blocks a Word write takes out reach the undo
  // history. A Google Doc opens through this sign-in once the user has picked it.
  const quoteStyle = config.google.quoteStyle ? quoteStyleOf(config.google.quoteStyle) : undefined;
  const articles = new Articles(cwd, [googleDocsAdapter(google, cwd, quoteStyle ? { quoteStyles: [quoteStyle] } : {})]);
  const images = new ImageService({
    articles,
    sources,
    config,
    cwd,
    http,
    keys,
    cacheDir: options.cacheDir ?? defaultCacheDir(env),
    convert: (webp) => convertWebp(webp, options.renderOptions ?? {}),
    log,
    ...(options.now ? { now: options.now } : {}),
  });
  const originals = new Originals({
    images,
    sources,
    http,
    fingerprint: options.fingerprint ?? ((bytes) => fingerprintImages(bytes, options.renderOptions ?? {})),
    ...(options.now ? { now: options.now } : {}),
  });
  const shrink = options.shrink ?? ((bytes: Buffer[], width?: number, height?: number) => shrinkImages(bytes, options.renderOptions ?? {}, width, height));
  const imageGrid = new ImageGrid({
    images,
    http,
    shrink: (bytes) => shrink(bytes),
    log: (m) => log(images.scrub(m)),
  });
  const tables = new TableFigures({
    cwd,
    articles,
    imagesFolder: config.imagesFolder,
    style,
    google,
    ...(options.render ? { render: options.render } : {}),
    ...(options.renderOptions ? { renderOptions: options.renderOptions } : {}),
    log: (m) => log(scrubKeys(m, google.secrets)),
    ...(options.now ? { now: options.now } : {}),
  });
  const tableFiles = new TableFiles({ cwd, articles, imagesFolder: config.imagesFolder });
  const tableSources = new TableSources({ cwd, articles, imagesFolder: config.imagesFolder });
  const changes = new Changes({ cwd, articles, cacheDir: options.cacheDir ?? defaultCacheDir(env), ...(options.now ? { now: options.now } : {}) });
  const carousel = new Carousel({
    cwd,
    articles,
    imagesFolder: config.imagesFolder,
    style,
    theme: config.carousel.theme,
    summaryHeadings: config.carousel.summaryHeadings,
    ...(options.renderOptions ? { renderOptions: options.renderOptions } : {}),
  });
  const pullquotes = new PullQuotes({
    cwd,
    articles,
    imagesFolder: config.imagesFolder,
    style,
    ...(options.render ? { render: options.render } : {}),
    ...(options.renderOptions ? { renderOptions: options.renderOptions } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const covers = new Covers({
    cwd,
    articles,
    imagesFolder: config.imagesFolder,
    style,
    ...(options.render ? { render: options.render } : {}),
    ...(options.renderOptions ? { renderOptions: options.renderOptions } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const review = new Review({ cwd, articles, imagesFolder: config.imagesFolder, http });
  const panel = new PanelMailbox({ cwd, ...(options.now ? { now: options.now } : {}) });
  const exporter = new Exporter({
    cwd,
    articles,
    imagesFolder: config.imagesFolder,
    // Without link checks, so an export makes no network calls.
    review: (p) => review.review({ path: p, checkLinks: false }),
  });
  const batch = new Batch({
    cwd,
    cacheDir: options.cacheDir ?? defaultCacheDir(env),
    config,
    changes,
    articles,
    // A batch summary counts findings without link checks, so it makes no network calls.
    findings: async (p) => (await review.review({ path: p, checkLinks: false })).findings.length,
    ...(options.now ? { now: options.now } : {}),
  });

  /**
   * Runs a tool that edits an article and records the edit in the undo
   * history, so undo_change reverses it as one change.
   */
  // Every result naming a Google Doc says where each line it gives is, in words a Docs user can find.
  const run = (body: () => Promise<Record<string, unknown>>, scrub?: (s: string) => string) =>
    runTool(async () => {
      const out = await body();
      return addWhere(out, (p) => articles.docText(p), typeof out.path === 'string' ? out.path : '');
    }, scrub);

  const recorded =
    (tool: ChangeTool, p: string, body: () => Promise<Record<string, unknown>>) =>
    async (): Promise<Record<string, unknown>> => {
      // The key its undo history and notes go by: the file's absolute path, or a Google Doc's one link.
      let full: string;
      try {
        full = articles.path(p);
      } catch {
        return body(); // not an article: the job refuses it itself
      }
      // The article's markdown view before and after; for a markdown file that is the file's own text.
      const viewText = async () => (await articles.open(p).catch(() => undefined))?.text;
      // A file's change is written down before the file is replaced, so it can be undone even if Draftsman is stopped in between.
      if (!/^https?:/i.test(full)) {
        articles.takeNotes(full);
        const { done, undoable } = await changes.during(tool, body);
        articles.takeSaved(full);
        const notes = articles.takeNotes(full);
        return { ...done, ...(notes.length ? { notes } : {}), ...(undoable === undefined ? {} : { undoable }) };
      }
      const before = await viewText();
      articles.takeSaved(full);
      articles.takeNotes(full);
      const done = await body();
      // What the user must be told, such as alt text a Google Doc picture needs added by hand.
      const notes = articles.takeNotes(full);
      const out = notes.length ? { ...done, notes } : done;
      if (before === undefined) return out;
      const after = await viewText();
      const saved = articles.takeSaved(full);
      const undoable = after === undefined ? null : await changes.record(full, before, after, tool, saved);
      return undoable === null ? out : { ...out, undoable };
    };

  // No capabilities here: with tools given, the SDK sets its list handler before onlyForApps can wrap it. Registering a tool declares them.
  const server = new McpServer({ name: 'draftsman', version: VERSION });
  const scrub = (s: string) => images.scrub(scrubKeys(s, google.secrets));
  onlyForApps(server, ['show_image_grid'], [IMAGE_GRID_URI]);

  // The pick in progress, if any: it outlives the call that started it, so the next call picks it up.
  let picking: Promise<PickedDoc> | undefined;
  server.registerTool(
    'pick_google_doc',
    {
      title: 'Pick a Google Doc',
      description:
        'Open a Google Doc so the other tools can work on it. Opens Google’s sign-in and file picker in the user’s ' +
        'browser on this computer and returns the picked Doc’s link and title. ' +
        'Draftsman can only open a Doc the user picked this way: it asks Google only for files the user chooses. ' +
        'Tell the user a browser window is opening and to pick the Doc there, then click Google’s Insert button: Google ' +
        'names it and it can’t be changed, but it only lets Draftsman open that Doc; nothing is inserted anywhere. ' +
        'Each call waits under a minute. If it answers with status "waiting", the user hasn’t picked yet: call ' +
        'pick_google_doc again, which keeps waiting on the same browser window instead of opening another (up to 5 ' +
        'minutes in all). Pass the returned link as the path to the other tools. That link is the Doc’s first tab: when tabs is there, ' +
        'ask the user which tab the article is in, and pass that tab’s link. If no browser can open here, ask the ' +
        'user to run `npx draftsman google-sign-in --pick` in a terminal and paste the link it prints.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        status: z.enum(['picked', 'waiting']),
        documentId: z.string().optional(),
        link: z.string().optional(),
        title: z.string().optional(),
        tabs: z.array(z.object({ title: z.string(), link: z.string() })).optional().describe('Only for a Doc with more than one tab: each tab’s own link'),
        message: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (_args, ctx) =>
      run(async () => {
        if (!picking) {
          const store = options.googleSignIn?.store;
          // Set at once, before the check is done: a second call then waits for this sign-in too.
          const started = (async () => {
            const noKeeping = store ? undefined : await cannotKeepSignIn();
            if (noKeeping) throw new GoogleError(noKeeping);
            return google.pickDoc({
              store: store ?? keychainStore(runWithInput),
              ...(options.googleSignIn?.open ? { open: options.googleSignIn.open } : {}),
              say: (m) => log(scrubKeys(m, google.secrets)),
            });
          })();
          picking = started;
          // Settled with no call waiting on it: the next call reports it.
          started.catch(() => undefined);
        }
        const pick = picking;
        const token = ctx.mcpReq._meta?.progressToken;
        const startedAt = Date.now();
        let ticks = 0;
        const progress =
          token === undefined
            ? undefined
            : setInterval(() => {
                ticks += 1;
                void ctx.mcpReq
                  .notify({
                    method: 'notifications/progress',
                    params: { progressToken: token, progress: ticks, message: `Waiting for a Doc to be picked (${Math.round((Date.now() - startedAt) / 1000)} s)` },
                  })
                  .catch(() => undefined);
              }, options.googleSignIn?.progressMs ?? PICK_PROGRESS_MS);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const waited = new Promise<'waiting'>((resolve) => (timer = setTimeout(() => resolve('waiting'), options.googleSignIn?.callWaitMs ?? PICK_CALL_WAIT_MS)));
        try {
          const done = await Promise.race([pick, waited]);
          if (done === 'waiting') {
            return {
              status: 'waiting' as const,
              message: 'The browser window is still open and the user hasn’t picked a Doc yet. Call pick_google_doc again to keep waiting.',
            };
          }
          picking = undefined;
          return { status: 'picked' as const, ...done };
        } catch (e) {
          picking = undefined;
          throw e;
        } finally {
          clearTimeout(timer);
          if (progress) clearInterval(progress);
        }
      }, scrub),
  );

  server.registerTool(
    'read_article',
    {
      title: 'Read the article',
      description:
        'Return the article’s text as markdown, the way every other tool sees it. Use it whenever you need to read a Word file or a ' +
        'Google Doc, or need line numbers for another tool. Each line starts with its number and a colon, which aren’t part of the ' +
        'text: leave them out when you quote a line or give it to apply_change. A long article comes in parts: when nextLine is there, ' +
        'call again with startLine set to it, until it isn’t. pictures lists the pictures on these lines with their alt text; ' +
        'view_picture shows one. Line numbers move after each change to the article, so read it again before the next. Changes nothing.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        startLine: z.number().int().min(1).optional().describe('First line to return, 1-based'),
      }),
      outputSchema: z.object({
        path: z.string(),
        kind: z.enum(['markdown', 'docx', 'gdoc']),
        title: z.string().optional(),
        tab: z.string().optional().describe('The tab this is, in a Google Doc with more than one'),
        tabs: z.number().optional().describe('How many tabs that Doc has'),
        lines: z.number().describe('How many lines the whole article has'),
        startLine: z.number(),
        endLine: z.number(),
        where: z.string().optional(),
        text: z.string(),
        pictures: z.array(z.object({ line: z.number(), picture: z.number(), alt: z.string(), where: z.string().optional() })),
        nextLine: z.number().optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, startLine }) => run(async () => ({ ...(await readArticlePart(articles, path, startLine)) })),
  );

  server.registerTool(
    'view_picture',
    {
      title: 'Look at a picture in the article',
      description:
        'Show you one picture that is already in the article, made smaller if it is large, so you can write its alt text or judge ' +
        'whether it fits. Give the line read_article lists it on. If shown is false, or you can’t see a picture in the result, follow ' +
        'message: never describe a picture you haven’t seen. It opens pictures inside a Word file, files beside the article or in the ' +
        'working folder, and pictures in a Google Doc, which it asks Google for; it downloads nothing else. Changes nothing.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        line: z.number().int().min(1).describe('1-based line the picture is on'),
        picture: z.number().int().min(1).optional().describe('Which picture on that line, when it has more than one'),
      }),
      outputSchema: z.object({
        path: z.string(),
        line: z.number(),
        where: z.string().optional(),
        alt: z.string(),
        shown: z.boolean(),
        width: z.number().optional(),
        height: z.number().optional(),
        message: z.string(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      let image: { data: Buffer; mimeType: string } | undefined;
      const result = await run(async () => {
        const seen = await viewPicture({ articles, cwd, shrink }, args);
        image = seen.image;
        return { ...seen.info };
      });
      if (image) result.content.push({ type: 'image', data: image.data.toString('base64'), mimeType: image.mimeType });
      return result;
    },
  );

  server.registerTool(
    'find_slots',
    {
      title: 'Find image spots',
      description:
        'List the image placeholders in an article: markdown images whose link is draftsman:pending, ' +
        'like ![drought map of Texas](draftsman:pending). Each comes with its line, its description and the ' +
        'paragraph around it (plus the blocks before and after), so you can judge what image fits. ' +
        'Placeholders inside code are ignored. Takes a Google Doc by the link pick_google_doc returned.' +
        IN_PARTS,
      inputSchema: z.object({
        path: z
          .string()
          .describe(ARTICLE_PATH),
        startLine: START_LINE,
      }),
      outputSchema: z.object({ path: z.string(), slots: z.array(slotShape), ...partShape }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, startLine }) => run(async () => ({ ...partFrom(await findSlotsInFile(path, cwd, articles), { slots: 'image spots' }, startLine) })),
  );

  server.registerTool(
    'mark_slot',
    {
      title: 'Mark an image spot',
      description:
        'Insert one image placeholder, ![description](draftsman:pending), as its own block starting at the given line; ' +
        'the line that was there moves down, and blank lines are added only where needed. Use a blank line or the ' +
        'start or end of a block: the tool refuses a line that would split a paragraph or fall inside a code block.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        line: z.number().int().min(1).describe('1-based line where the placeholder goes; one past the last line appends'),
        description: z.string().min(1).describe('One line saying what the image should show; becomes its alt text'),
      }),
      outputSchema: z.object({ path: z.string(), slot: slotShape }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ path, line, description }) => run(() => markSlotInFile(path, line, description, cwd, articles)),
  );

  server.registerTool(
    'search_images',
    {
      title: 'Search for images',
      description:
        'Search the enabled image sources for candidates to fill an image spot. Each result has a ref (use it with ' +
        'check_license and place_image), its source, title, creator, page and thumbnail links, size, and the license as ' +
        'the source states it. The query can be the spot’s description as written: style and time-of-day words are left out, ' +
        'the subject is searched first, and shorter phrases are tried if too few results match; searched lists what each source ' +
        'was asked for and how many results matched; those come first. If few or none matched, say so and search again with ' +
        'other words for the subject (a more general or more common name), rather than offering results that don’t fit. ' +
        'Set shape, minWidth or minHeight when the spot needs them, and leave them out otherwise: for a cover, header or ' +
        'link-preview image use shape landscape and minWidth 1200; for a phone screen or a tall slide use portrait; for an avatar or ' +
        'a square tile use square. Results that don’t fit are left out, and leftOut says how many from each source and why, ' +
        'including those whose size isn’t known. If too few are left, tell the user that and offer to search again with a looser ' +
        'filter. Sizes are the original’s; the copy place_image saves can be smaller. ' +
        'Set type only when the user wants that kind of picture. A source that can’t search by it is still searched, and is ' +
        'listed under typeNotFiltered with its results marked typeUnknown: they may be of any type, so look at each or say so, ' +
        'and never present them as that type. ' +
        'When you show results to the user, always ' +
        'say which source each one is from. Sources ' +
        'that need a key and have none are listed under skipped, with how to add one. A source that failed or reached its daily ' +
        'limit is listed under errors, and the others’ results still count; pass its message on. If the local image folder is listed ' +
        'under skipped because none is set, ask the user where their image folder is (or whether they have one) and save the ' +
        'answer with set_image_folder.',
      inputSchema: z.object({
        query: z.string().min(1).describe('What the image should show, in a few words'),
        count: z.number().int().min(1).max(50).optional().describe('Results per source; default 10'),
        sources: z.array(z.string()).optional().describe('Only these source ids; default all enabled sources'),
        shape: z.enum(SHAPES).optional().describe('Only images wider than tall (landscape), taller than wide (portrait) or with sides within 5% of each other (square)'),
        type: z.enum(IMAGE_TYPES).optional().describe('Only photos, drawn or painted pictures (illustration) or vector graphics, from the sources that can search by it'),
        minWidth: z.number().int().min(1).optional().describe('Only images at least this many pixels wide'),
        minHeight: z.number().int().min(1).optional().describe('Only images at least this many pixels high'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ query, count, sources: only, shape, type, minWidth, minHeight }) =>
      run(async () => ({ ...(await images.search(query, count ?? 10, only, { shape, type, minWidth, minHeight })) }), scrub),
  );

  server.registerTool(
    'check_license',
    {
      title: 'Check an image’s license',
      description:
        'Check whether a search result may be used: it passes only when its license is known and clearly allows both ' +
        'commercial use and changes. Anything unknown or missing fails, as do files the source marks as restricted. A pass ' +
        'lists what the license still asks for (credit, share-alike, prohibited uses); tell the user. place_image only ' +
        'accepts images that passed here, except one marked unknown: true (a local folder image whose license is unknown), ' +
        'which it places only on the user’s yes for that image (see place_image).',
      inputSchema: z.object({ ref: z.string().min(1).describe('A ref from search_images, like "pixabay:123"') }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ ref }) => run(async () => ({ ...images.check(ref) }), scrub),
  );

  server.registerTool(
    'show_image_grid',
    {
      title: 'Show images to pick from',
      description:
        'Show the user candidates for one image spot as a grid of pictures they pick from, instead of listing them in the chat. ' +
        'Give it refs from search_images that passed check_license; any other is left out and listed under notShown with the ' +
        'reason. The pick arrives as the user’s next message, naming a ref: wait for it, then call place_image with that ref. ' +
        'Don’t use it in a batch with images on auto-accept.',
      inputSchema: z.object({
        refs: z.array(z.string().min(1)).min(1).max(GRID_MAX).describe('Refs from search_images that passed check_license, best first'),
        spot: z.string().max(300).optional().describe('What the image spot should show, as its description says'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri: IMAGE_GRID_URI, visibility: ['model'] } },
    },
    async ({ refs, spot }) => {
      const grid = imageGrid.grid(refs, spot);
      const result: Result = await run(async () => ({ ...grid }), scrub);
      return { ...result, _meta: { [THUMBNAILS_META]: await imageGrid.thumbnails(grid.shown.map((i) => i.ref)) } };
    },
  );
  // The page asks for nothing from the network: the empty lists say so to the app, and its own policy repeats it.
  const uiMeta = { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, prefersBorder: true } };
  server.registerResource('image-grid', IMAGE_GRID_URI, { title: 'Image grid', description: 'The page show_image_grid is shown in.', mimeType: UI_MIME, _meta: uiMeta }, () => ({
    contents: [{ uri: IMAGE_GRID_URI, mimeType: UI_MIME, text: IMAGE_GRID_HTML, _meta: uiMeta }],
  }));

  server.registerTool(
    'place_image',
    {
      title: 'Place an image',
      description:
        'Fill an image spot with an image that passed check_license: download it (or link it, if the source requires) ' +
        'into an images folder beside the article, replace the placeholder on the given line with the image and its alt ' +
        'text, add the credit in the source’s format below it, and save a provenance file beside the image. With a caption, ' +
        'the picture is a numbered figure like the table figures: “Figure N.” and the caption go between the image and the ' +
        'credit, every figure in the article is renumbered in order, and references such as “see Figure 2” are updated to ' +
        'still point at the same figure. Tell the user each reference under renumbered.updated, and any under ' +
        'renumbered.problems, which are left as written. Give a caption when the article’s other pictures are numbered; ' +
        'never for a cover or header image. Word files and Google Docs can’t hold a WebP, so one is converted to PNG or JPEG: ' +
        'image.convertedFrom is the original, kept beside it; tell the user anything in image.note. For a Google Doc ' +
        'the images folder is in .draftsman/gdocs/<document ID>/ in the working folder. Refuses any ' +
        'image that hasn’t passed check_license. If any step fails, the article is left unchanged. The edit is one change ' +
        'undo_change can reverse. An image whose license is unknown fails check_license; set allowUnknownLicense only after ' +
        'the user said yes to using that specific image with its license unknown, never on your own, never for several ' +
        'images at once, and never in a batch, whatever auto-accept says. Its provenance records that it was placed on the ' +
        'user’s say-so, and review_article lists it until it is placed again with a real license.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        line: z.number().int().min(1).describe('The line of the placeholder, from find_slots'),
        ref: z.string().min(1).describe('A ref from search_images that passed check_license'),
        alt: z.string().optional().describe('Alt text describing the image for readers who can’t see it; default is the placeholder’s description'),
        caption: z.string().optional().describe('What the picture shows, in one line, without “Figure N.”: makes it a numbered figure. Left out, the picture has no caption'),
        allowUnknownLicense: z
          .boolean()
          .optional()
          .describe('Only after the user said yes to this specific image with its license unknown. Never set it on your own or in a batch.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ path, line, ref, alt, caption, allowUnknownLicense }) =>
      run(
        recorded('place_image', path, async () => ({
          ...(await images.place({ path, line, ref, ...(alt ? { alt } : {}), ...(caption !== undefined ? { caption } : {}), ...(allowUnknownLicense ? { allowUnknownLicense } : {}) })),
        })),
        scrub,
      ),
  );

  server.registerTool(
    'find_original',
    {
      title: 'Find where an image came from',
      description:
        'For an image from the local folder whose license is unknown (check_license says unknown: true), such as one ' +
        'saved from a page that doesn’t state its credit: read the page it was saved from, search the image sources by ' +
        'that page’s title, and compare each result’s picture with the image itself. found lists results that are the ' +
        'same picture with a license that passes; leads lists links on the saved page that usually state a license, for ' +
        'the author to follow. Nothing is written. Show the author what was found; only if they confirm an original is the ' +
        'same picture, call again with accept set to its ref, which writes its license, creator and page into the image’s ' +
        'sidecar (<image>.json; an earlier one is kept inside it). Never accept on your own or in a batch.',
      inputSchema: z.object({
        ref: z.string().min(1).describe('The local image’s ref from search_images, like "local:harbor.jpg"'),
        accept: z
          .string()
          .min(1)
          .optional()
          .describe('A ref from this image’s found list, only after the author confirmed it is the same picture.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ ref, accept }) => run(async () => ({ ...(accept ? await originals.accept(ref, accept) : await originals.find(ref)) }), scrub),
  );

  server.registerTool(
    'set_image_folder',
    {
      title: 'Set the image folder',
      description:
        'Save where the user keeps their own images, so search_images looks there. Writes only the local folder source ' +
        'in .draftsman/config.json (its folder, turned on) and keeps the rest of the file as it is. Refuses a folder that ' +
        'doesn’t exist. Call it with the folder the user names; if they say they have no image folder, call it with ' +
        'none: true, which turns the local source off so they aren’t asked again. Each image in the folder needs a ' +
        '<image>.json sidecar giving its license (see the README).',
      inputSchema: z.object({
        folder: z.string().optional().describe('The folder, as the user gave it: absolute, ~/…, or relative to the working folder'),
        none: z.boolean().optional().describe('The user has no image folder: turn the local source off'),
      }),
      outputSchema: z.object({ file: z.string(), enabled: z.boolean(), folder: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ folder, none }) =>
      run(async () => {
        try {
          return { ...(await setImageFolder(cwd, sources, { ...(folder !== undefined ? { folder } : {}), ...(none ? { none } : {}) }, 'local', config)) };
        } catch (e) {
          if (e instanceof FolderError) throw new ImageError(e.message);
          throw e;
        }
      }),
  );

  const tableShape = z.object({
    startLine: z.number(),
    endLine: z.number(),
    header: z.array(z.string()),
    align: z.array(z.enum(['left', 'center', 'right']).nullable()),
    rows: z.array(z.array(z.string())),
    markdown: z.string(),
    before: z.string(),
    ...cutShape,
  });

  server.registerTool(
    'find_tables',
    {
      title: 'Find tables',
      description:
        'List the markdown tables in an article: their lines, header, column alignment, rows, and the paragraph before ' +
        'each, so you can write a caption. Tables inside code are ignored. pictures lists apart the ' +
        'pictures with no record of where they came from: any of them may be a table pasted in as a picture. It can’t know, ' +
        'so look at each with view_picture (its line and picture) before you say it is a table; picture_to_table puts one you typed from it in its place.' +
        IN_PARTS,
      inputSchema: z.object({ path: z.string().describe(ARTICLE_PATH), startLine: START_LINE }),
      outputSchema: z.object({
        path: z.string(),
        tables: z.array(tableShape),
        pictures: z.array(
          z.object({
            line: z.number(),
            picture: z.number().describe('Which picture on that line, for view_picture'),
            markdown: z.string().describe('The picture exactly as written'),
            alt: z.string(),
            file: z.string().describe('The image file’s full path, its web address, or its name inside the Word file (docx:…) or Google Doc (gdoc:…)'),
            exists: z.boolean().describe('False when the image file is missing, or missing from the Word file, or when Google gives no copy of it, as for a drawing in a Doc'),
            caption: z.object({ line: z.number(), text: z.string() }).optional(),
            before: z.string(),
            ...cutShape,
          }),
        ),
        picturesNote: z.string().optional(),
        ...partShape,
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, startLine }) => run(async () => ({ ...partFrom(await tables.find(path), { tables: 'tables', pictures: 'pictures' }, startLine) }), scrub),
  );

  server.registerTool(
    'picture_to_table',
    {
      title: 'Put a typed table in place of a picture',
      description:
        'Replace a picture of a table with a table you typed from it as markdown, which becomes a real table in a Word file or a Google Doc, as one change undo_change can reverse. Look at the ' +
        'picture yourself, type every cell as it stands there, show the user the table beside the picture, and call this only ' +
        'after they say yes. Never guess a cell: write [?] in one you can’t read; the result lists them under unread. If you ' +
        'can’t see pictures, ask the user for the numbers. A row with more or fewer cells than the header is refused. The ' +
        'picture’s file is kept; a Google Doc’s own picture leaves the Doc, and undo has a copy of it. After this, render_table makes the table a figure.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        line: z.number().int().min(1).describe('The picture’s line, from find_tables'),
        picture: z.string().min(1).describe('The picture exactly as written there: its markdown from find_tables'),
        table: z.string().min(1).describe('The whole markdown table: header row, | --- | row, then the rows'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    (args) =>
      run(recorded('picture_to_table', args.path, async () => ({ ...(await pictureToTable(articles, args)) })), scrub),
  );

  server.registerTool(
    'render_table',
    {
      title: 'Turn a table into a figure',
      description:
        'Turn one markdown table into a styled image with a numbered caption ("Figure N. …"), in place of the table. ' +
        'When the user is signed in to Google, the data goes into a new Google Sheet that anyone with the link can view, ' +
        'and the image links to it, so the table shows on platforms that can’t render tables and readers can still use ' +
        'the numbers. Without Google the image goes in unlinked and the result says why. Figure numbers in the whole ' +
        'article are updated. Write a short caption saying what the table shows. source puts "Source: …" under the caption: ' +
        'ask the user where the numbers come from, or use a source the article itself names for them. Never make one up or ' +
        'guess, and name the user’s own data as the source only if they say so. The edit is one change undo_change can ' +
        'reverse, but undo can’t delete the sheet.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        line: z.number().int().min(1).describe('Any line of the table, e.g. its startLine from find_tables'),
        caption: z.string().min(1).describe('What the table shows, one line, without "Figure N."'),
        alt: z.string().optional().describe('Alt text; by default it names the table’s columns and row count'),
        source: z.string().optional().describe('Whose data it is, one line, without "Source:". Only what the user said or the article names'),
        sourceLink: z.string().optional().describe('The source’s web address, if the user or the article gives one. Needs source'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ path, line, caption, alt, source, sourceLink }) =>
      run(
        recorded('render_table', path, async () => ({
          ...(await tables.render({ path, line, caption, ...(alt ? { alt } : {}), ...(source ? { source } : {}), ...(sourceLink ? { sourceLink } : {}) })),
        })),
        scrub,
      ),
  );

  server.registerTool(
    'set_table_source',
    {
      title: 'Say whose data a table figure shows',
      description:
        'Put "Source: …" under the caption of a table figure that is already in the article, in the look of a photo credit, ' +
        'or replace the one there. The image isn’t drawn again. Use only a source the user gives or the article itself ' +
        'names for these numbers: never make one up or guess, and name the user’s own data as the source only if they say ' +
        'so. If the user says the table needs no source, pass none: true instead: the article stays as it is, and ' +
        'review_article stops suggesting one. A source line is one change undo_change can reverse.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        line: z.number().int().min(1).describe('The line of the table figure’s image or caption'),
        source: z.string().optional().describe('Whose data it is, one line, without "Source:"'),
        sourceLink: z.string().optional().describe('The source’s web address, if there is one. Needs source'),
        none: z.boolean().optional().describe('The user says this table needs no source. Leave source out'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ path, line, source, sourceLink, none }) =>
      run(
        recorded('set_table_source', path, async () => ({
          ...(await tableSources.set({ path, line, ...(source ? { source } : {}), ...(sourceLink ? { sourceLink } : {}), ...(none ? { none } : {}) })),
        })),
        scrub,
      ),
  );

  server.registerTool(
    'save_table',
    {
      title: 'Save a table as CSV or Excel',
      description:
        'Save the data of one table to a file beside the article: CSV, or an Excel workbook (.xlsx). Works on a table in ' +
        'the article, and on a table figure render_table made, from the data kept with its image. Needs no Google ' +
        'account. Cells are plain text without markdown marks. In CSV, a cell a spreadsheet could run as a formula gets a ' +
        'leading apostrophe, listed under apostrophes: tell the user. Never replaces a file unless overwrite is true, ' +
        'which you pass only after the user says yes. The article isn’t changed unless link is true: then the figure’s ' +
        'image links to the file, in place of any Google Sheet link, as one change undo_change can reverse. Pass link only ' +
        'if the user asks, and tell them the file must be published beside the article for readers to open it. No PDF: the ' +
        'figure’s image does that job.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        line: z.number().int().min(1).describe('Any line of the table, or the line of a table figure’s image or caption'),
        format: z.enum(TABLE_FORMATS).optional().describe('csv (the default) or xlsx'),
        file: z
          .string()
          .optional()
          .describe('The file’s name, without a folder, ending in .csv or .xlsx. By default it is named after the figure or the article, with a number if that name is taken'),
        overwrite: z.boolean().optional().describe('Replace the file named in file if it exists. Only after the user says yes'),
        link: z.boolean().optional().describe('Link the table figure’s image to the file. Only for a table that is already a figure, and not in a Google Doc'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    (args) => {
      const save = async () => ({ ...(await tableFiles.save(args)) });
      return run(args.link ? recorded('save_table', args.path, save) : save, scrub);
    },
  );

  server.registerTool(
    'renumber_figures',
    {
      title: 'Renumber figures',
      description:
        'Put every figure caption ("Figure N." or "Fig. N:") in order, 1, 2, 3 …, and update references in the text ' +
        '("Figure 3", "Figures 2 and 3", "Figs. 2–4") so they still point at the same figures. Use after adding, moving or ' +
        'deleting a figure. References to a figure that no longer exists are left alone and listed under problems. The ' +
        'renumbering is one change undo_change can reverse.',
      inputSchema: z.object({ path: z.string().describe(ARTICLE_PATH) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ path }) =>
      run(
        recorded('renumber_figures', path, async () => {
          const { text: _text, ...r } = await tables.renumber(path);
          return { ...shortRenumbering(r) };
        }),
        scrub,
      ),
  );

  server.registerTool(
    'get_criteria',
    {
      title: 'Get the user’s criteria',
      description:
        'Return the user’s criteria for a job, as text for you to follow: what makes a good pull quote, and how many to ' +
        'suggest. The user’s own file is used when there is one (.draftsman/criteria/<job>.md, or a path in the config); ' +
        'otherwise the shipped sample. Read it before suggesting pull quotes. When you talk to the user, call them what about ' +
        'says (like "your rules for picking pull quotes") and say where they came from as source does; don’t call them criteria.',
      inputSchema: z.object({ job: z.enum(CRITERIA_JOBS).describe('Which criteria') }),
      outputSchema: z.object({ job: z.string(), about: z.string(), source: z.string(), from: z.enum(['config', 'project', 'sample']), file: z.string(), text: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ job }) => run(async () => ({ ...(await getCriteria(job, cwd, config)) })),
  );

  server.registerTool(
    'find_blockquotes',
    {
      title: 'Find blockquotes',
      description:
        'List the blockquotes (lines starting with >) in an article: their lines, text, and attribution when the last ' +
        'line is like "— Name". Any of them can be turned into a styled image with render_pullquote, given its line. ' +
        'GitHub alerts (> [!NOTE] and the like) are listed with kind "alert" and stay as text. Blockquotes inside code are ignored.' +
        IN_PARTS,
      inputSchema: z.object({ path: z.string().describe(ARTICLE_PATH), startLine: START_LINE }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, startLine }) => run(async () => ({ ...partFrom(await pullquotes.findBlockquotes(path), { blockquotes: 'blockquotes' }, startLine) })),
  );

  server.registerTool(
    'render_pullquote',
    {
      title: 'Make a pull quote',
      description:
        'Turn a quote from the article into a styled image placed right after the paragraph it comes from. The quote ' +
        'must be copied word for word from one paragraph: only whitespace, inline markdown and curly-versus-straight ' +
        'quote marks and dashes may differ. Anything else is refused, including an ellipsis standing for cut words, ' +
        'and the error says where it stops matching. Give the line when the same words appear twice. The alt text is ' +
        'the quote. Only place quotes the user has chosen. To style an existing blockquote instead, leave out the quote ' +
        'and give the blockquote’s line from find_blockquotes: the blockquote is replaced by its image. The edit is one ' +
        'change undo_change can reverse.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        quote: z.string().min(1).optional().describe('The exact words, copied from one paragraph; leave out to style a blockquote'),
        line: z.number().int().min(1).optional().describe('A line of the source paragraph, or of the blockquote to style'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ path, quote, line }) =>
      run(
        recorded('render_pullquote', path, async () => ({
          ...(await pullquotes.render({ path, ...(quote !== undefined ? { quote } : {}), ...(line !== undefined ? { line } : {}) })),
        })),
      ),
  );

  server.registerTool(
    'render_cover',
    {
      title: 'Make a cover image',
      description:
        'Make the article’s header or link-preview image: its title, an optional subtitle, and optionally a photo already ' +
        'placed in the article behind them, in the active style. The PNG goes in the images folder with a provenance ' +
        'file. The article is not changed unless place is true, which puts the cover under the title as one change ' +
        'undo_change can reverse: only do that when the user asks. A photo is used only if its provenance file shows it ' +
        'passed the license check. A credit the license requires is drawn on the cover. Tell the user everything in ' +
        'obligations, such as share-alike. Sizes are named in the style file; the default is link-preview, 1200 by 630. ' +
        'A long title is drawn smaller to fit.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        title: z.string().min(1).optional().describe('Leave out to use the article’s own title, its first level-one heading'),
        subtitle: z.string().min(1).optional().describe('A line under the title, in words the user gave or approved'),
        photo: z.string().min(1).optional().describe('An image already in the article: its address there, or its file name'),
        size: z.string().min(1).optional().describe('One of the style’s cover sizes; default link-preview'),
        place: z.boolean().optional().describe('Also put the cover in the article, under its title. Default false'),
        alt: z.string().min(1).optional().describe('Alt text; default the title and subtitle'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ path, title, subtitle, photo, size, place, alt }) => {
      const body = async () => ({
        ...(await covers.render({
          path,
          ...(title !== undefined ? { title } : {}),
          ...(subtitle !== undefined ? { subtitle } : {}),
          ...(photo !== undefined ? { photo } : {}),
          ...(size !== undefined ? { size } : {}),
          ...(place !== undefined ? { place } : {}),
          ...(alt !== undefined ? { alt } : {}),
        })),
      });
      return run(place ? recorded('render_cover', path, body) : body);
    },
  );

  server.registerTool(
    'find_lists',
    {
      title: 'Find lists',
      description:
        'List the bullet and numbered lists in an article: their lines, items (nested items under their parent), the ' +
        'list as written, and the paragraph before and after, so you can judge whether a list is really a table, an ' +
        'argument or a paragraph. Read get_criteria with job "lists" first. Lists inside code and blockquotes are ignored.' +
        IN_PARTS,
      inputSchema: z.object({ path: z.string().describe(ARTICLE_PATH), startLine: START_LINE }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, startLine }) =>
      run(async () => {
        const article = await articles.open(path);
        return { ...partFrom({ path: article.path, lists: findLists(article.text) }, { lists: 'lists' }, startLine) };
      }),
  );

  server.registerTool(
    'apply_change',
    {
      title: 'Apply an accepted change',
      description:
        'Replace a range of lines in an article with new markdown, as one edit that undo_change can reverse. Only call it ' +
        'after the user has accepted the change you showed them. Give the exact current text of those lines as original: ' +
        'if the article no longer reads that way, nothing is changed and the error shows what the lines say now.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        startLine: z.number().int().min(1).describe('First line to replace, 1-based'),
        endLine: z.number().int().min(1).describe('Last line to replace, inclusive'),
        original: z.string().describe('Exactly what those lines say now'),
        replacement: z.string().describe('The new markdown; an empty string deletes the lines'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    (args) => run(async () => ({ ...(await changes.apply(args)) })),
  );

  server.registerTool(
    'undo_change',
    {
      title: 'Undo the last change',
      description:
        'Reverse the last change on an article made by apply_change, place_image, picture_to_table, render_table, render_pullquote, render_cover, ' +
        'save_table (its link), set_table_source or renumber_figures, putting the original lines back where the new text still stands, ' +
        'even if other parts of the file were edited since. Call it again to undo earlier changes, one at a time. If the ' +
        'new text itself was edited, it refuses and changes nothing.',
      inputSchema: z.object({ path: z.string().describe(ARTICLE_PATH) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ path }) => run(async () => ({ ...(await changes.undo({ path })) })),
  );

  server.registerTool(
    'build_carousel',
    {
      title: 'Build the carousel',
      description:
        'Make a portrait slide deck (Marp markdown, <article>-carousel.md) and a PDF (<article>-carousel.pdf, 1080 by 1350 ' +
        'pixels a page, the size LinkedIn carousels use) beside the article, from its summary block and its images: a ' +
        'title slide, one slide per summary point, and a closing slide with the link when you give one. The summary is ' +
        'the section under a heading like "Executive Summary", "Summary" or "Key takeaways". If the deck already exists, ' +
        'the PDF is built from it as it stands (it may have been edited); pass fromArticle to rebuild the deck from the article. ' +
        'For a Google Doc both files go in .draftsman/gdocs/<document ID>/ in the working folder, named from the Doc’s title.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        link: z.string().optional().describe('The published article’s link, for the closing slide'),
        fromArticle: z.boolean().optional().describe('Rebuild the deck from the article, replacing an existing one'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ path, link, fromArticle }) =>
      run(async () => ({ ...(await carousel.build({ path, ...(link ? { link } : {}), ...(fromArticle ? { fromArticle } : {}) })) })),
  );

  server.registerTool(
    'plan_batch',
    {
      title: 'Plan a batch',
      description:
        'The dry run that starts every batch. Find the articles (markdown or Word files) under a folder or glob (like "posts" or ' +
        '"posts/**/*.md"), skipping node_modules, dot folders, code folders (src, lib, dist, build …) and carousel decks, or ' +
        'take Google Docs by their links (from pick_google_doc), separated by spaces or commas, and ' +
        'list for each one the work it holds: image spots, tables, lists, blockquotes, figure numbers out of order and ' +
        'whether it has a summary block. Articles with uncommitted git changes, untracked or ignored by git are refused ' +
        'and listed apart. Also returns the user’s auto-accept settings per job and any warnings, such as a folder not ' +
        'under git or a Google Doc (git has no copy of one, so undo_change is the only way back), and pullQuotes: what the pull-quotes ' +
        'job can do here and how to turn on what isn’t on. Always tell the user about pull quotes, even when no blockquotes were found. ' +
        'If a batch on these articles was stopped, earlier says what it changed and what it didn’t: tell the user, and don’t do that again. ' +
        'Changes nothing. Show the whole plan to the user and wait for them to say go before changing anything.',
      inputSchema: z.object({ target: z.string().min(1).describe('A folder, an article file (.md, .markdown or .docx) or a glob, absolute or relative to the working folder; or Google Doc links from pick_google_doc, separated by spaces or commas') }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ target }) => run(async () => ({ ...(await batch.plan({ target })) })),
  );

  server.registerTool(
    'summarize_batch',
    {
      title: 'Summarize a batch',
      description:
        'End a batch: one entry per article in the plan, listing each change made since plan_batch through Draftsman’s ' +
        'tools (which tool, where, how many lines), "No changes." when there were none, and a note when a file changed some ' +
        'other way, and how many review_article findings it still has (links not checked; run review_article for the list). ' +
        'Also repeats the articles the plan refused. Show it to the user as the batch’s last step, then run review_article ' +
        'on each article with findings and show what it lists now; never report findings from before the batch.',
      inputSchema: z.object({ batch: z.string().min(1).describe('The batch id from plan_batch') }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ batch: id }) => run(async () => ({ ...(await batch.summarize({ batch: id })) })),
  );

  server.registerTool(
    'list_setup',
    {
      title: 'Show the setup',
      description:
        'Show which image sources, styles and Google sign-in are set up and ready. For each source: on or off, whether it needs a key ' +
        'and whether one was found (never the key itself), whether it is limited until the user adds their own free registration, its folder for a local folder source, and for an enabled one that ' +
        'isn’t ready, how to fix it. For styles: the active one, every one available (shipped and the user’s own), and any ' +
        'style file that fails to parse, with the error. For Google: whether the user is signed in (a refresh token is stored; ' +
        'never the token), and if not, that tables get no Sheet link and the sign-in command. Local checks only, no network ' +
        'calls. Use it when a first run ' +
        'finds no images, a source is skipped, or the user asks what is set up; read the summary back to the user.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        sources: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            kind: z.enum(['api', 'folder']),
            added: z.boolean(),
            enabled: z.boolean(),
            needsKey: z.boolean(),
            keyFound: z.boolean().nullable(),
            keyFrom: z.enum(['env', 'keychain']).optional(),
            folder: z.string().optional(),
            status: z.enum(['ready', 'limited', 'off', 'needs a key', 'needs a folder', 'folder not found']),
            fix: z.string().optional(),
          }),
        ),
        google: z.object({
          clientSetUp: z.boolean(),
          signedIn: z.boolean(),
          tokenFrom: z.enum(['env', 'keychain']).optional(),
          status: z.enum(['signed in', 'not signed in', 'not set up']),
          fix: z.string().optional(),
        }),
        styles: z.object({
          active: z.object({ id: z.string(), name: z.string(), file: z.string() }),
          available: z.array(
            z.object({ id: z.string().nullable(), name: z.string().nullable(), file: z.string(), shipped: z.boolean(), active: z.boolean(), error: z.string().optional() }),
          ),
        }),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const { summary, ...setup } = await listSetup({
        sources,
        keys,
        presetsDir: options.presetsDir ?? PRESETS_DIR,
        style,
        styleChoice: config.style,
        stylesDir: options.stylesDir ?? STYLES_DIR,
        cwd,
        googleClientSetUp: client !== undefined,
        ...(clientIdProblem(client) ? { googleClientProblem: clientIdProblem(client)! } : {}),
      });
      return { content: [{ type: 'text' as const, text: summary }], structuredContent: { ...setup } };
    },
  );

  server.registerTool(
    'review_article',
    {
      title: 'Review before publishing',
      description:
        'List what is left before an article is ready to publish. Changes nothing. Each finding has its line, a kind, a ' +
        'one-line message and the tool that fixes it (fix: null when it is the user’s call): image placeholders still ' +
        'pending; placed images, table figures and pull quotes whose file, provenance file, alt text or required credit is ' +
        'missing; pictures with no credit and no record of where they came from (ask the user whose they are, and never write a ' +
        'credit they didn’t give you); tables not yet figures; figure captions out of order, duplicated or unnumbered, and references to figures ' +
        'that don’t exist; pictures with no caption when others in the article are numbered; pull quotes no longer word for word in the article; relative links to missing files; and, with ' +
        'checkLinks (on by default), dead http(s) links. A link that times out or answers 5xx is "couldn’t check", not dead. ' +
        'Links in the credit of an image Draftsman placed aren’t checked (creditLinksSkipped): they came from the image source itself. ' +
        'suggestions are extras that don’t keep the article from being ready, such as a table figure that names no source: ' +
        'offer them last, and never as problems. It doesn’t judge bullet lists: do that with find_lists and get_criteria. Ask the user before running any fix. ' +
        'Tell the user each finding by its message, not its kind (a name like table-not-figure is for you, not them). ' +
        'In a long article the findings come in parts, and counts is for all of them: when nextLine is there, call again with startLine set to ' +
        'it, until it isn’t. When linksLeft is there, time ran out before every link was checked: call again with the same input to check the rest.',
      inputSchema: z.object({
        path: z.string().describe(ARTICLE_PATH),
        checkLinks: z.boolean().optional().describe('Check http(s) links over the network (default true). Off: only relative links are checked.'),
        startLine: START_LINE,
      }),
      outputSchema: z.object({
        path: z.string(),
        checkLinks: z.boolean(),
        findings: z.array(
          z.object({
            line: z.number(),
            where: z.string().optional(),
            kind: z.enum(FINDING_KINDS),
            message: z.string(),
            fix: z.enum(['place_image', 'render_table', 'render_pullquote', 'render_cover', 'renumber_figures', 'apply_change']).nullable(),
          }),
        ),
        suggestions: z.array(z.object({ line: z.number(), where: z.string().optional(), message: z.string(), fix: z.enum(['set_table_source']) })),
        counts: z.record(z.string(), z.number()),
        linksChecked: z.number(),
        creditLinksSkipped: z.number(),
        linksLeft: z.number().optional().describe('Links not checked yet, because time ran out'),
        ...partShape,
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ path, checkLinks, startLine }) =>
      run(async () => {
        const found = await review.review({ path, ...(checkLinks !== undefined ? { checkLinks } : {}), goOn: startLine !== undefined && startLine > 1 });
        return { ...partFrom(found, { findings: 'findings', suggestions: 'suggestions' }, startLine) };
      }, scrub),
  );

  server.registerTool(
    'sync_panel',
    {
      title: 'Update the side panel’s list',
      description:
        'For a Word file (.docx) the user works on with Draftsman’s side panel in Word. Reads back what the user decided ' +
        'in the panel since the last call (findings applied or skipped, alt text approved, edited, rejected or marked ' +
        'decorative, brand corrections to save), then checks the document again and writes the fresh findings, and any alt ' +
        'text drafts you give, into the file for the panel to show. Findings: long blocks of text, colors and fonts off the ' +
        'brand, uneven spacing, low contrast and pictures with no alt text. Colors, fonts and spacing are compared with the ' +
        'brand profile in .draftsman/brand.json when there is one. Changes nothing the reader sees: the notes are a part of ' +
        'the file of their own. Refuses a file open in Word: ask the user to close it first. To draft alt text, look at the ' +
        'pictures the alt-missing findings name, write one plain description each, and call again with altText; the user ' +
        'approves each in the panel. A finding whose location has a part, such as the header of section 2, is outside the main text, where the panel can’t ' +
        'jump or make changes: tell the user where it is, and that alt text there is set in Word. Tell the user what they decided that you will act on (a correction to save to the ' +
        'brand, say), never the finding kinds or ids.',
      inputSchema: z.object({
        path: z.string().describe('The article: a Word file (.docx), absolute or relative to the working folder. Not markdown or a Google Doc'),
        altText: z
          .array(z.object({ picture: z.string().describe('The picture’s id, as the alt-missing finding gives it'), text: z.string().describe('One or two plain sentences: what the picture shows and why it is there') }))
          .optional()
          .describe('Alt text drafts for the user to approve in the panel (default none). A picture whose alt text the user already approved, edited or marked decorative keeps it'),
        corrections: z
          .array(z.object({ change: BrandChangeInput, scope: z.enum(CORRECTION_SCOPES).describe('brand: save it for every document; document or document-kind: only here') }))
          .optional()
          .describe('Brand corrections for the panel to ask about: "Save this to the brand?" (default none). Queue one when the user fixes the same look by hand, or says the brand has changed. Saved to the brand only after the user says yes in the panel'),
      }),
      outputSchema: z.object({
        path: z.string(),
        decided: z.object({
          findings: z.object({ applied: z.array(z.object({ id: z.string(), kind: z.string(), message: z.string() })), skipped: z.array(z.object({ id: z.string(), kind: z.string(), message: z.string() })) }),
          altText: z.object({
            approved: z.array(z.object({ picture: z.string(), text: z.string() })),
            edited: z.array(z.object({ picture: z.string(), text: z.string() })),
            rejected: z.array(z.object({ picture: z.string(), text: z.string() })),
            decorative: z.array(z.string()),
            pending: z.array(z.string()),
          }),
          corrections: z.array(BrandCorrection),
        }),
        findings: z.object({ total: z.number(), open: z.number(), byKind: z.partialRecord(z.enum(MAILBOX_FINDING_KINDS), z.number()) }),
        metrics: z.record(z.string(), z.unknown()),
        altText: z.object({ added: z.array(z.string()), keptAsDecided: z.array(z.string()) }),
        brandProfile: z.string().nullable(),
        corrections: z.object({ savedToBrand: z.array(z.string()), queued: z.array(z.string()) }),
        part: z.string(),
      }),
    },
    ({ path, altText, corrections }) => run(async () => ({ ...(await panel.sync(path, altText ?? [], (corrections ?? []).map((c) => ({ change: brandChange(c.change), scope: c.scope })))) })),
  );

  server.registerTool(
    'set_brand',
    {
      title: 'Set up the brand profile',
      description:
        'The brand profile that review checks and the side panels compare a document with: the colors and fonts text may use, ' +
        'paragraph spacing, how captions look, and four questions on who it is for and how it sounds. Kept in the working folder, ' +
        `${BRAND_PATH}. Called with nothing, it changes nothing and returns the profile and the questions not yet answered, in order: ` +
        'ask the user one at a time, in your own words, and call again with each answer. Give only what the user said; a list or a ' +
        'section you give replaces the one there. Never make up a color or font: if the user points to a page or a file, read it and ' +
        'show them what you found first. Brand corrections the user approves in a side panel are saved by sync_panel, not here.',
      inputSchema: z.object({
        palette: z.array(HEX).optional().describe('Every color text may have, like #1f2933'),
        fonts: z.array(z.string().min(1)).optional().describe('Every font text may use'),
        spacing: z
          .object(Object.fromEntries([...PARAGRAPH_KINDS, 'table'].map((k) => [k === 'list-item' ? 'listItem' : k, SIDES.optional()])))
          .optional()
          .describe('Space before and after, in points, by kind of paragraph; table is for paragraphs in tables'),
        captions: z
          .object({
            font: z.string().min(1).optional(),
            size: z.number().min(0).optional(),
            italic: z.boolean().optional(),
            position: z.enum(['above', 'below']).optional(),
            align: z.enum(['left', 'center', 'right']).optional(),
            label: z.string().min(1).optional().describe('What comes before the number: Figure, Table, Chart'),
          })
          .optional(),
        quiz: z
          .object({
            audience: z.string().min(1).optional().describe('Who it is for, and what pain it takes away'),
            positioning: z.string().min(1).optional().describe('Why choose it over what they do now'),
            valueProposition: z.string().min(1).optional().describe('One plain sentence on what the reader gets'),
            tone: z.string().min(1).optional().describe('How it sounds'),
          })
          .optional(),
      }),
      outputSchema: z.object({
        path: z.string(),
        saved: z.boolean(),
        profile: z.record(z.string(), z.unknown()),
        questions: z.array(z.object({ field: z.string(), question: z.string(), why: z.string() })),
      }),
    },
    (args) =>
      run(async () => {
        const { brand } = await readBrand(cwd);
        // The schema says listItem, a name every app's model takes; the brand file says list-item.
        const { listItem, ...spacing } = (args.spacing ?? {}) as Record<string, unknown>;
        const fixed = args.spacing ? { ...args, spacing: { ...spacing, ...(listItem ? { 'list-item': listItem } : {}) } } : args;
        const given = Object.fromEntries(Object.entries(fixed).filter(([, v]) => v !== undefined));
        if (!Object.keys(given).length) return { path: BRAND_PATH, saved: false, profile: brand, questions: unanswered(brand) };
        const next = BrandFile.safeParse(withAnswers(brand, given as Parameters<typeof withAnswers>[1]));
        if (!next.success) throw new FormatError(`The brand profile wasn't saved: ${next.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}.`);
        await writeBrand(cwd, next.data);
        return { path: BRAND_PATH, saved: true, profile: next.data, questions: unanswered(next.data) };
      }),
  );

  server.registerTool(
    'export_article',
    {
      title: 'Export a copy to publish',
      description:
        'Write a publish-ready copy of a finished markdown or Word article in a folder beside it, <article>-export: one HTML page to ' +
        'open in a browser and copy from, the same article as markdown, its image files numbered in order, and image-list.txt, ' +
        'which says where each image goes, with its alt text, caption, credit and link. Changes nothing in the article, ' +
        'publishes nothing and uses no network. A second export replaces only the files the first one wrote. Not for ' +
        'a Google Doc yet. From a Word file, warnings also name what the copy can’t carry, such as comments and footnotes. If ready is false, the copy isn’t fit to publish yet: tell the user every warning, and each ' +
        'finding by its message, before anything else. They are what review_article finds without checking web links, so run ' +
        'review_article first when the links haven’t been checked. Then tell the user where the page and the image list are. ' +
        'What a site’s editor keeps when the page is pasted isn’t known, so don’t promise it: tell the user to compare the ' +
        'draft with the page and the image list.',
      inputSchema: z.object({
        path: z.string().describe('The article: a markdown file (.md or .markdown) or a Word file (.docx), absolute or relative to the working folder. Not a Google Doc'),
      }),
      outputSchema: z.object({
        path: z.string(),
        folder: z.string(),
        page: z.string(),
        markdown: z.string(),
        imageList: z.string(),
        images: z.array(
          z.object({
            number: z.number(),
            line: z.number(),
            place: z.string(),
            header: z.boolean(),
            status: z.enum(['copied', 'on the web', 'missing', 'not chosen yet']),
            file: z.string().nullable(),
            source: z.string(),
            alt: z.string(),
            caption: z.string().nullable(),
            credit: z.string().nullable(),
            link: z.string().nullable(),
            license: z.string(),
          }),
        ),
        dataFiles: z.array(z.string()),
        ready: z.boolean(),
        warnings: z.array(z.string()),
        findings: z.array(z.object({ line: z.number(), kind: z.enum(FINDING_KINDS), message: z.string(), fix: z.string().nullable() })),
        notes: z.array(z.string()),
        replaced: z.boolean(),
        more: partShape.more,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ path }) => run(async () => ({ ...shortExport(await exporter.export({ path })) }), scrub),
  );

  return server;
}

/**
 * `draftsman google-sign-in`: the one-time Google sign-in, run in a terminal.
 * With --pick it also opens Google's Picker and prints the picked Doc's link,
 * as pick_google_doc does, for an AI app that can't open a browser.
 */
async function googleSignInCommand(pick: boolean): Promise<void> {
  const { config } = loadConfig(process.cwd());
  const client = googleClient(process.env, config.google.clientId, builtinClient());
  if (!client) {
    console.error(`draftsman: ${NOT_SET_UP}`);
    process.exit(1);
  }
  const problem = clientIdProblem(client);
  if (problem) {
    console.error(`draftsman: ${problem}`);
    process.exit(1);
  }
  const noKeeping = await cannotKeepSignIn();
  if (noKeeping) throw new GoogleError(noKeeping);
  const store = keychainStore(runWithInput);
  if (pick) {
    const google = new Google({ http: liveHttp, keys: keyLookup(process.env), client });
    const doc = await google.pickDoc({ store, say: (m) => console.error(m) });
    console.error(`Signed in to Google and picked "${doc.title}". Give your AI this link:`);
    // The link alone on stdout, so it can be copied or piped.
    console.log(doc.link);
    if (doc.tabs) console.error(`That is its first tab. The Doc has ${doc.tabs.length}, each with its own link:\n${doc.tabs.map((x) => `  ${x.title}: ${x.link}`).join('\n')}`);
    return;
  }
  const secret = await clientSecret(client, keyLookup(process.env));
  await signIn({ http: liveHttp, clientId: client.id, clientSecret: secret, store, say: (m) => console.error(m) });
  console.error('Signed in to Google. Tables will now link to new sheets in your Drive. To open a Google Doc, run this again with --pick.');
}

/** The names of the keys Draftsman looks for, with this folder's sources. */
function keyNames(): string[] {
  const names = loadSources(process.cwd()).sources.flatMap(({ def }) => {
    if (def.kind !== 'api' || def.auth.type === 'none') return [];
    return takesRegistration(def) ? Object.values(registrationKeys(def)).map((k) => k.id) : 'env' in def.auth ? [def.id] : [];
  });
  return [...names, CLIENT_SECRET_KEY.id];
}

/** Runs the command line: serves, unless the arguments ask for something else. start.ts calls it. */
export function main(): void {
  try {
    dropUnfilledSettings(process.env);
    const folder = workingFolder(process.env);
    if (folder) process.chdir(folder);
  } catch (e) {
    if (!(e instanceof FolderError)) throw e;
    console.error(`draftsman: can't start.\n${e.message}`);
    process.exit(1);
  }
  if (process.argv[2] === 'google-sign-in') {
    const args = process.argv.slice(3);
    const unknown = args.filter((a) => a !== '--pick');
    if (unknown.length) {
      console.error(`draftsman: google-sign-in takes only --pick, not ${unknown.join(' ')}`);
      process.exit(1);
    }
    googleSignInCommand(args.includes('--pick')).catch((e: Error) => {
      console.error(`draftsman: ${e.message}`);
      process.exit(1);
    });
  } else if (process.argv[2] === 'save-key' || process.argv[2] === 'remove-key') {
    const command = process.argv[2];
    (async () => keyCommand(command, process.argv.slice(3), { platform: process.platform, keys: windowsKeys(), known: keyNames(), read: readSecret, say: (m) => console.error(m) }))().then(
      (code) => (process.exitCode = code),
      (e: Error) => {
        console.error(`draftsman: ${e.message}`);
        process.exitCode = 1;
      },
    );
  } else {
    const { out, note, exit } = commandLine(process.argv.slice(2), !!process.stdin.isTTY, VERSION);
    if (out !== undefined) console.log(out);
    if (note !== undefined) console.error(note);
    if (exit !== undefined) process.exit(exit);
    // Check every source definition and style before serving: a bad one stops
    // here with a readable error instead of failing on first use.
    try {
      createServer();
    } catch (e) {
      if (!(e instanceof DefinitionError)) throw e;
      console.error(`draftsman: can't start.\n${e.message}`);
      process.exit(1);
    }
    // serveStdio speaks protocol 2026-07-28 and still serves hosts that open the
    // older way, from the same factory.
    serveStdio(() => createServer(), { onerror: (e) => console.error(`draftsman: ${e.message}`) });
  }
}

// `node dist/server.js` still works, as a checkout's setup uses it. Nothing
// starts when tests import this file.
const entry = process.argv[1];
if (entry && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) main();
