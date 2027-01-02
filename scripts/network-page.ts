// Every address Draftsman contacts: the one list. docs/network.md is written
// from it, and test/network.test.ts runs every tool and fails on an address
// that isn't here. To contact somewhere new, add it here first, then run
// npm run network-page. The privacy page on owensappliedthinking.com says the
// same in other words, so read that again too.

import path from 'node:path';

export const NETWORK_PAGE = path.resolve('docs/network.md');

export interface Contact {
  name: string;
  /** Host names; "*.example.com" is any name under example.com. */
  hosts: string[];
  /** For an address that can be on any site: which one, in words. */
  anySite?: string;
  /** The tools that contact it, or any tool given a Google Doc. */
  by: string[] | 'any tool, with a Google Doc';
  when: string;
  sent: string;
  on: string;
  /** The image source it belongs to: the id in sources/. */
  source?: string;
}

const DOC = 'any tool, with a Google Doc';

const source = (id: string, name: string, hosts: string[], sent: string, on: string): Contact => ({
  name,
  source: id,
  hosts,
  by: ['search_images', 'show_image_grid', 'place_image', 'find_original'],
  when: 'You search for images, or look at or place a result',
  sent: `${sent}. For a picture, only the request`,
  on,
});

export const CONTACTS: Contact[] = [
  {
    name: 'Google sign-in',
    hosts: ['oauth2.googleapis.com'],
    by: DOC,
    when: 'You sign in, and before other calls to Google, about once an hour',
    sent: 'The code or token from your sign-in, and Draftsman’s own ID with Google',
    on: 'Signing in to Google',
  },
  {
    name: 'Google Docs',
    hosts: ['docs.googleapis.com'],
    by: DOC,
    when: 'A tool reads or changes a Doc you picked',
    sent: 'The Doc’s ID and the change',
    on: 'Signing in, and picking that Doc',
  },
  {
    name: 'Pictures in a Google Doc',
    hosts: ['docs.google.com', '*.googleusercontent.com'],
    by: DOC,
    when: 'A tool needs a picture that is in the Doc',
    sent: 'Only the request for the picture',
    on: 'Signing in, and picking that Doc',
  },
  {
    name: 'Google Drive',
    hosts: ['www.googleapis.com'],
    by: DOC,
    when: 'A picture goes into a Doc, or a table gets a Google Sheet',
    sent: 'The picture, and who may open it or the Sheet: anyone with the link. The picture’s share is taken off again',
    on: 'Signing in',
  },
  {
    name: 'Google Sheets',
    hosts: ['sheets.googleapis.com'],
    by: ['render_table'],
    when: 'You turn a table into a figure',
    sent: 'The table, its caption and source, and the article’s file name or the Doc’s link',
    on: 'Signing in',
  },
  source('wikimedia', 'Wikimedia Commons', ['commons.wikimedia.org', 'upload.wikimedia.org', 'thumb.wikimedia.org'], 'Your search words', 'On until you turn it off'),
  source('pixabay', 'Pixabay', ['pixabay.com', 'cdn.pixabay.com'], 'Your search words and your Pixabay key', 'Adding your key'),
  {
    ...source('openverse', 'Openverse', ['api.openverse.org'], 'Your search words, and your Openverse registration if you have one', 'Turning it on'),
    anySite: 'the site that holds the picture you place, such as Flickr',
  },
  source('pexels', 'Pexels', ['api.pexels.com', 'images.pexels.com'], 'Your search words and your Pexels key', 'Turning it on, and adding your key'),
  source('cleveland', 'The Cleveland Museum of Art', ['openaccess-api.clevelandart.org', 'openaccess-cdn.clevelandart.org'], 'Your search words', 'Turning it on'),
  source('metmuseum', 'The Metropolitan Museum of Art', ['collectionapi.metmuseum.org', 'images.metmuseum.org'], 'Your search words, then the number of each record found', 'Turning it on'),
  {
    name: 'The links in your article',
    hosts: [],
    anySite: 'Each site your article links to',
    by: ['review_article'],
    when: 'You run the check before publishing',
    sent: 'Only a request for the page',
    on: 'On; ask your AI to skip the links (`checkLinks` off)',
  },
  {
    name: 'The page a picture was saved from',
    hosts: [],
    anySite: 'The page noted beside a picture in your own folder',
    by: ['find_original'],
    when: 'You ask where that picture came from',
    sent: 'Only a request for the page. The image sources you have on are then searched by the page’s title',
    on: 'Asking for it',
  },
];

/** Opened for you by another program, so Draftsman itself sends nothing there. */
export const ELSEWHERE: { name: string; hosts: string[]; what: string }[] = [
  { name: 'Your browser', hosts: ['accounts.google.com'], what: 'Google’s sign-in and file picker, when you sign in or pick a Doc. Google then sends your browser back to Draftsman on your own computer (`127.0.0.1`).' },
  {
    name: 'Word',
    hosts: ['owensappliedthinking.com', 'appsforoffice.microsoft.com'],
    what: 'The side panel’s page, and the script from Microsoft that every Word add-in loads, when you open the panel. The panel sends nothing about your document. Its guide links to Draftsman’s own page.',
  },
];

const matches = (host: string, pattern: string) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern);

/**
 * The entry that covers a request a tool made, or undefined if none does.
 * `anySite` is the addresses the test itself put where a tool may find them,
 * each under the name of its entry: nothing else counts as "any site".
 */
export function contactFor(url: string, tool: string, doc: boolean, anySite: Record<string, string[]> = {}): Contact | undefined {
  const { protocol, host } = new URL(url);
  const may = (c: Contact) => (c.by === DOC ? doc || tool === 'pick_google_doc' || tool === 'render_table' : c.by.includes(tool));
  const named = protocol === 'https:' ? CONTACTS.find((c) => may(c) && c.hosts.some((h) => matches(host, h))) : undefined;
  return named ?? CONTACTS.find((c) => may(c) && c.anySite && anySite[c.name]?.includes(url));
}

const code = (hosts: string[]) => hosts.map((h) => `\`${h}\``).join(', ');

const address = (c: Contact) => [...(c.hosts.length ? [code(c.hosts)] : []), ...(c.anySite ? [c.anySite] : [])].join(', and ');

/** The page's text. */
export function networkPage(): string {
  return [
    '<!-- Written by npm run network-page from scripts/network-page.ts. Don’t edit it here. -->',
    '',
    '# What Draftsman contacts',
    '',
    'Draftsman runs on your computer. It has no analytics and no telemetry, and it calls no AI model. Starting it contacts nothing, and neither does reading a markdown or Word file.',
    '',
    'This is every address it contacts. Draftsman’s tests run every tool and fail if one contacts anything else.',
    '',
    '| What | Address | When | What is sent | What switches it on |',
    '| --- | --- | --- | --- | --- |',
    ...CONTACTS.map((c) => `| ${c.name} | ${address(c)} | ${c.when} | ${c.sent} | ${c.on} |`),
    '',
    'Every request also carries Draftsman’s name, its version and the address of its GitHub page. As with any web request, the site sees your internet address, and it can send the request on to another address.',
    '',
    'An image source you add yourself (`extraSources` in the settings) is contacted at the addresses in its file.',
    '',
    '## Opened in other programs',
    '',
    '| In | Address | What |',
    '| --- | --- | --- |',
    ...ELSEWHERE.map((e) => `| ${e.name} | ${code(e.hosts)} | ${e.what} |`),
    '',
    '## What this page doesn’t cover',
    '',
    '- **Your AI app.** Draftsman gives it what you ask for, such as your article’s text, and the app sends that to its AI model under its own privacy policy.',
    '- **Installing.** `npx` and your AI app’s store download Draftsman. That is between them and the store.',
    '- **The browser that draws pictures.** Draftsman starts the Chrome or Edge you have installed, hidden and with a new, empty profile, and stops it from looking up any address.',
    '',
  ].join('\n');
}
