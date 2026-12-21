// The credit line for an image, in its source's format.

import { escapeMarkdown, fillCredit, markdownUrl } from './fields.js';
import type { LicenseVerdict } from './licenses.js';
import type { SourceDefinition } from './schema.js';
import type { Candidate } from './search.js';

/** The credit for a candidate that went through the license check, as markdown. */
export function creditFor(def: SourceDefinition, c: Candidate, verdict: LicenseVerdict): string {
  const link = (text: string | undefined, url: string | undefined) =>
    text ? (url ? `[${escapeMarkdown(text)}](${markdownUrl(url)})` : escapeMarkdown(text)) : undefined;
  // A local folder image from Unsplash or Pexels: credited the way those sites ask,
  // "Photo by <creator> on <site>", the site linking the image's own page if the sidecar gives one.
  const site = def.kind === 'folder' ? verdict.license?.site : undefined;
  if (site) {
    const siteLink = link(site, c.sourceUrl)!;
    return c.creator ? `Photo by ${link(c.creator, c.creatorUrl)} on ${siteLink}` : `Photo from ${siteLink}`;
  }
  const template = def.credit;
  const sourceName = def.name;
  const licenseName = verdict.license ? [verdict.license.name, verdict.license.version].filter(Boolean).join(' ') : undefined;
  return fillCredit(template, {
    title: c.title ? escapeMarkdown(c.title) : undefined,
    creator: c.creator ? escapeMarkdown(c.creator) : undefined,
    creatorLink: link(c.creator, c.creatorUrl),
    page: c.pageUrl ? markdownUrl(c.pageUrl) : undefined,
    licenseName,
    licenseLink: link(licenseName, verdict.license?.url),
    // A local folder image: its title, or "Image", linked to the page it came from when the sidecar gives one
    // (never to the file on disk), as Creative Commons asks for title and source where they're known.
    subjectLink: link(c.title ?? 'Image', def.kind === 'folder' ? c.sourceUrl : c.pageUrl),
    sourceName,
  });
}
