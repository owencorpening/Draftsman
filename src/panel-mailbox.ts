// sync_panel: the agent's side of the mailbox (docs/mailbox.md) in a Word file.
//
// One call does both halves: it reads back what the person decided in the side
// panel since the last call (findings applied or skipped, alt text approved,
// edited or rejected, brand corrections), then checks the document again and
// writes fresh findings, plus any alt text drafts the AI wrote, for the panel
// to show. The document's text is never changed: only the mailbox's own part.

import { access } from 'node:fs/promises';
import path from 'node:path';

import { checkDocument, type DocumentModel, type Metrics, type Paragraph, type Picture } from './document-checks.js';
import { docxBytes, openDocx } from './formats/docx.js';
import { findPart, putMailbox, putPart, readStoredMailbox } from './formats/docx-mailbox.js';
import { BRAND_NS, BRAND_PATH, brandXml, checksProfile, describeChange, withCorrection, type BrandChange } from './brand.js';
import { readBrand, writeBrand } from './brand-store.js';
import { docxModel } from './formats/docx-model.js';
import { lockFiles } from './formats/docx-write.js';
import { FormatError } from './formats/index.js';
import { saveZip } from './formats/safe-docx.js';
import { CORRECTION_SCOPES, MAILBOX_VERSION, type AltTextDraft, type BrandCorrection, type LogEntry, type Mailbox, type MailboxFinding } from './mailbox.js';
import { replaceFile, withLock } from './safe-write.js';

/** Where a brand profile is kept, in the working folder. */
export const BRAND_FILE = BRAND_PATH;
/** The most log entries a mailbox keeps; the oldest go first. */
export const MAX_LOG = 200;

export const emptyMailbox = (): Mailbox => ({ version: MAILBOX_VERSION, findings: [], altText: [], corrections: [], log: [] });

/** What the person decided in the panel, as found at the start of a sync. */
export interface PanelDecisions {
  findings: { applied: Pick<MailboxFinding, 'id' | 'kind' | 'message'>[]; skipped: Pick<MailboxFinding, 'id' | 'kind' | 'message'>[] };
  altText: { approved: Omit<AltTextDraft, 'status'>[]; edited: Omit<AltTextDraft, 'status'>[]; rejected: Omit<AltTextDraft, 'status'>[]; decorative: string[]; pending: string[] };
  corrections: BrandCorrection[];
}

export function decisionsIn(mailbox: Mailbox): PanelDecisions {
  const pick = (f: MailboxFinding) => ({ id: f.id, kind: f.kind, message: f.message });
  const drafts = (status: AltTextDraft['status']) => mailbox.altText.filter((d) => d.status === status).map((d) => ({ picture: d.picture, text: d.text }));
  return {
    findings: { applied: mailbox.findings.filter((f) => f.status === 'applied').map(pick), skipped: mailbox.findings.filter((f) => f.status === 'skipped').map(pick) },
    altText: {
      approved: drafts('approved'),
      edited: drafts('edited'),
      rejected: drafts('rejected'),
      decorative: mailbox.altText.filter((d) => d.status === 'decorative').map((d) => d.picture),
      pending: mailbox.altText.filter((d) => d.status === 'pending').map((d) => d.picture),
    },
    corrections: mailbox.corrections,
  };
}

export interface Merged {
  mailbox: Mailbox;
  /** Pictures whose new draft went in, waiting for the person. */
  draftsAdded: string[];
  /** Pictures whose draft was left as the person decided it. */
  draftsKept: string[];
}

/**
 * The next mailbox: the fresh findings, with any the person skipped still
 * skipped; every alt text decision kept; new drafts waiting, except over a
 * decision the person made; corrections as they were; and a log line.
 */
export function mergeMailbox(old: Mailbox, fresh: MailboxFinding[], drafts: { picture: string; text: string }[], at: string): Merged {
  const skipped = new Set(old.findings.filter((f) => f.status === 'skipped').map((f) => `${f.kind} ${f.id}`));
  const findings = fresh.map((f) => (skipped.has(`${f.kind} ${f.id}`) ? { ...f, status: 'skipped' as const } : f));

  const altText = old.altText.map((d) => ({ ...d }));
  const draftsAdded: string[] = [];
  const draftsKept: string[] = [];
  for (const draft of drafts) {
    const there = altText.find((d) => d.picture === draft.picture);
    if (there && ['approved', 'edited', 'decorative'].includes(there.status)) {
      draftsKept.push(draft.picture);
      continue;
    }
    if (there) Object.assign(there, { text: draft.text, status: 'pending' as const });
    else altText.push({ picture: draft.picture, text: draft.text, status: 'pending' });
    draftsAdded.push(draft.picture);
  }

  const open = findings.filter((f) => f.status === 'open').length;
  const said = [`Checked the document: ${findings.length} ${findings.length === 1 ? 'finding' : 'findings'}, ${open} open.`];
  if (draftsAdded.length) said.push(`Added ${draftsAdded.length} alt text ${draftsAdded.length === 1 ? 'draft' : 'drafts'} to approve.`);
  const log: LogEntry[] = [...old.log, { who: 'agent' as const, what: said.join(' '), at }].slice(-MAX_LOG);

  return { mailbox: { version: MAILBOX_VERSION, findings, altText, corrections: old.corrections, log }, draftsAdded, draftsKept };
}

function pictures(model: DocumentModel): Set<string> {
  const ids = new Set<string>();
  const walk = (blocks: DocumentModel['blocks']) => {
    for (const b of blocks) {
      if (b.type === 'table') b.rows.forEach((row) => row.forEach(walk));
      else (b as Paragraph).content.filter((c): c is Picture => c.type === 'picture').forEach((p) => ids.add(p.id));
    }
  };
  walk(model.blocks);
  model.parts?.forEach((part) => walk(part.blocks));
  return ids;
}

/** A brand correction the AI noticed (the user fixed the same thing by hand, say), for the panel to ask about. */
export interface NewCorrection {
  change: BrandChange;
  scope: (typeof CORRECTION_SCOPES)[number];
}

/** New corrections join the mailbox as pending, each with an id of its own; one the same as one already there isn't added twice. */
export function queueCorrections(m: Mailbox, add: NewCorrection[]): { corrections: BrandCorrection[]; added: string[] } {
  const corrections = [...m.corrections];
  const added: string[] = [];
  const key = (c: { change: unknown; scope: string }) => JSON.stringify([c.change, c.scope]);
  let n = corrections.length;
  for (const c of add) {
    if (corrections.some((x) => x.status === 'pending' && key(x) === key(c))) continue;
    let id = `correction-${++n}`;
    while (corrections.some((x) => x.id === id)) id = `correction-${++n}`;
    corrections.push({ id, change: c.change, scope: c.scope, status: 'pending' } as BrandCorrection);
    added.push(describeChange(c.change));
  }
  return { corrections, added };
}

export interface SyncResult {
  path: string;
  /** What the person had decided in the panel, read before this sync. */
  decided: PanelDecisions;
  findings: { total: number; open: number; byKind: Record<string, number> };
  metrics: Metrics;
  altText: { added: string[]; keptAsDecided: string[] };
  /** The brand profile the checks compared with, or null when there is none yet. */
  brandProfile: string | null;
  /** Brand corrections: those the person said yes to, now saved in the brand file, and those queued for the panel to ask about. */
  corrections: { savedToBrand: string[]; queued: string[] };
  /** Where the mailbox is in the file. */
  part: string;
}

export interface PanelMailboxOptions {
  cwd: string;
  now?: () => Date;
}

export class PanelMailbox {
  constructor(private readonly o: PanelMailboxOptions) {}

  async sync(file: string, drafts: { picture: string; text: string }[] = [], corrections: NewCorrection[] = []): Promise<SyncResult> {
    const full = path.resolve(this.o.cwd, file);
    if (path.extname(full).toLowerCase() !== '.docx') {
      throw new FormatError('sync_panel works on Word files (.docx) so far. The Google Docs panel comes later; markdown has no panel.');
    }
    return withLock(full, () => this.syncFile(full, file, drafts, corrections));
  }

  private async syncFile(full: string, file: string, drafts: { picture: string; text: string }[], corrections: NewCorrection[]): Promise<SyncResult> {
    await this.refuseIfOpen(full);
    const bytes = await docxBytes(full).catch((e: NodeJS.ErrnoException) => {
      throw e.code === 'ENOENT' ? new FormatError(`${file} does not exist.`) : e;
    });
    const pkg = await openDocx(bytes, file, { others: true });
    const stored = await readStoredMailbox(pkg.zip);
    if (stored.found && 'problems' in stored) {
      throw new FormatError(
        `The side panel's notes in ${path.basename(full)} can't be read, so nothing was changed: ${stored.problems.map((p) => p.message).join(' ')} If the panel is newer than Draftsman, update Draftsman.`,
      );
    }
    const old = stored.found && 'mailbox' in stored ? stored.mailbox : emptyMailbox();

    const model = docxModel(pkg);
    const known = pictures(model);
    const unknown = drafts.filter((d) => !known.has(d.picture)).map((d) => d.picture);
    if (unknown.length) throw new FormatError(`No picture in ${path.basename(full)} has the id ${unknown.join(', ')}. Use the ids sync_panel lists under alt-missing findings.`);
    const empty = drafts.filter((d) => !d.text.trim()).map((d) => d.picture);
    if (empty.length) throw new FormatError(`The alt text draft for ${empty.join(', ')} is empty. For a picture that needs none, the person marks it decorative in the panel.`);
    const twice = drafts.filter((d, i) => drafts.findIndex((e) => e.picture === d.picture) !== i).map((d) => d.picture);
    if (twice.length) throw new FormatError(`Give one draft for each picture; ${[...new Set(twice)].join(', ')} has more than one.`);

    const at = (this.o.now?.() ?? new Date()).toISOString();
    // What the person said yes to in the panel goes into the brand first, so this check already uses it.
    let { brand, exists } = await readBrand(this.o.cwd);
    const saving = old.corrections.filter((c) => c.status === 'approved' && c.scope === 'brand');
    for (const c of saving) brand = withCorrection(brand, c.change as BrandChange);
    const savedToBrand = saving.map((c) => describeChange(c.change as BrandChange));
    const kept = { ...old, corrections: old.corrections.filter((c) => !saving.includes(c)), log: [...old.log, ...savedToBrand.map((what) => ({ who: 'agent' as const, what: `Saved to the brand: ${what}.`, at }))] };

    const { metrics, findings } = checkDocument(model, checksProfile(brand));
    const merged = mergeMailbox(kept, findings, drafts, at);
    const queued = queueCorrections(merged.mailbox, corrections);
    merged.mailbox.corrections = queued.corrections;

    if (saving.length) {
      await writeBrand(this.o.cwd, brand);
      exists = true;
    }
    if (exists) await putPart(pkg.zip, BRAND_NS, brandXml(brand), await findPart(pkg.zip, BRAND_NS), pkg.parts.rels);
    const part = await putMailbox(pkg.zip, merged.mailbox, stored.found ? stored.part : undefined, pkg.parts.rels);
    const out = await saveZip(pkg.zip);

    await this.refuseIfOpen(full);
    await replaceFile(full, out);

    const byKind: Record<string, number> = {};
    for (const f of merged.mailbox.findings) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
    return {
      path: full,
      decided: decisionsIn(old),
      findings: { total: merged.mailbox.findings.length, open: merged.mailbox.findings.filter((f) => f.status === 'open').length, byKind },
      metrics,
      altText: { added: merged.draftsAdded, keptAsDecided: merged.draftsKept },
      brandProfile: exists ? BRAND_FILE : null,
      corrections: { savedToBrand, queued: queued.added },
      part,
    };
  }

  private async refuseIfOpen(file: string): Promise<void> {
    for (const lock of lockFiles(file)) {
      if (await access(lock).then(() => true, () => false)) {
        throw new FormatError(`${path.basename(file)} is open in Word or LibreOffice (its lock file ${path.basename(lock)} is beside it). Close it there and try again. Nothing was changed.`);
      }
    }
  }
}
