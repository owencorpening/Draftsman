// The provenance record: what an image came from, its license and the check it passed, and its credit.
// The caller adds what only it knows (which article, which line, its own version) and writes the file.

import type { LicenseVerdict } from './licenses.js';
import type { SourceDefinition } from './schema.js';
import type { Candidate } from './search.js';

export interface RecordedFile {
  file: string;
  sha256: string;
  bytes: number;
  contentType: string;
}

export interface ProvenanceInput {
  def: SourceDefinition;
  candidate: Candidate;
  /** The verdict of the check, with when it was made. */
  verdict: LicenseVerdict & { checkedAt: string };
  /** The downloaded file, or the link the image is used from where the source says to hotlink. */
  image: (RecordedFile & {
    /** The file as downloaded, when `file` is a copy of it in another format. */
    convertedFrom?: RecordedFile & { note?: string };
  }) | { hotlink: string };
  alt: string;
  credit: string;
  /** What the source was searched for, if known. */
  query?: string;
  /** The source's on-pick call, if it has one and it was made. */
  onPick?: { url: string; method: string; status: number | string };
  /** Set when the license is unknown and the image was used on the user's say-so, with when. */
  unknownPlacedAt?: string;
}

export interface ProvenanceRecord {
  image: Record<string, unknown>;
  source: { id: string; name: string; termsRead: string; terms: string[]; use: string };
  original: Record<string, unknown>;
  license: Record<string, unknown>;
  credit: string;
  search: { query: string | null };
  onPick: { url: string; method: string; status: number | string } | null;
}

export function provenanceRecord(p: ProvenanceInput): ProvenanceRecord {
  const { def, candidate: c, verdict } = p;
  return {
    image: { ...p.image, alt: p.alt },
    source: { id: def.id, name: def.name, termsRead: def.terms.read, terms: def.terms.links.map((l) => l.url), use: def.use.mode },
    original: {
      id: c.id,
      title: c.title ?? null,
      pageUrl: c.pageUrl,
      imageUrl: c.imageUrl,
      creator: c.creator ?? null,
      creatorUrl: c.creatorUrl ?? null,
      ...(def.kind === 'folder' ? { sourceUrl: c.sourceUrl ?? null } : {}),
      width: c.width ?? null,
      height: c.height ?? null,
    },
    license: {
      pass: verdict.pass,
      id: verdict.license?.id ?? null,
      name: verdict.license?.name ?? null,
      version: verdict.license?.version ?? null,
      url: verdict.license?.url ?? null,
      asStated: verdict.raw,
      checkedAt: verdict.checkedAt,
      obligations: verdict.obligations,
      ...(p.unknownPlacedAt ? { unknown: { note: "license unknown, placed on user's say-so", placedAt: p.unknownPlacedAt } } : {}),
    },
    credit: p.credit,
    search: { query: p.query ?? null },
    onPick: p.onPick ?? null,
  };
}
