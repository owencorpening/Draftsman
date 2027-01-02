// docs/tools.md: what each tool does, needs and can change.
//
// Names, inputs and "only reads" come from the tool definitions in
// src/server.ts. The entries below add what a definition doesn't hold: a plain
// sentence, the defaults, what the tool changes, the services it uses and an
// example. test/tools-page.test.ts runs every example and checks every claim.
//
// Each entry has the fingerprint of the definition it was written for. When a
// tool changes, npm run tools-page stops and names it: read its entry again,
// correct it, and copy in the new fingerprint.

import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

import { loadSources } from '../src/config.js';
import { createServer } from '../src/server.js';
import { UI_EXTENSION, UI_MIME } from '../src/ui/image-grid.js';

export const TOOLS_PAGE = path.resolve('docs/tools.md');

interface Property {
  type?: string;
  enum?: string[];
  description?: string;
  minimum?: number;
  maximum?: number;
  items?: { type?: string };
}

export interface ToolDefinition {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { properties?: Record<string, Property>; required?: string[] };
  annotations?: { readOnlyHint?: boolean };
}

/** yes: every time. asked: only when an input says so. no: never. */
export type Touches = 'yes' | 'asked' | 'no';

export interface Entry {
  /** The fingerprint of the definition this entry was written for. */
  seen: string;
  does: string;
  /** Set when it takes markdown and Word files, but not a Google Doc. */
  filesOnly?: true;
  /** Set when it takes Word files only. */
  wordOnly?: true;
  /** What each optional input is when left out: its value, or words for it. */
  defaults?: Record<string, { value: string | number | boolean } | { words: string }>;
  /** Whether it changes the article, as a file and as a Google Doc, and how. */
  article?: { file: Touches; doc: Touches; how: string; undo: string | { no: string } };
  /** Other files it writes in the working folder. */
  files?: { when: Touches; what: string };
  /** What it does outside the article and its files: a Google Sheet, a saved sign-in. */
  sheet?: string;
  elsewhere?: string;
  /** What it keeps in Draftsman's cache folder, for a tool that otherwise only reads. */
  cache?: string;
  /** The services it uses with an article that is a file. A Google Doc always goes through Google. */
  network?: { short: string; what: string; hosts: string[] };
  example: { ask: string; args: Record<string, unknown>; back: string };
}

const SHEETS = ['oauth2.googleapis.com', 'sheets.googleapis.com', 'www.googleapis.com'];
const article = 'article.md';

export const GROUPS: { title: string; tools: Record<string, Entry> }[] = [
  {
    title: 'Setting up',
    tools: {
      list_setup: {
        seen: 'fab10391',
        does: 'Shows which image sources, styles and Google sign-in are ready, and how to fix one that isn’t. It never shows a key.',
        example: { ask: 'What’s set up in Draftsman?', args: {}, back: 'Ready: Local folder and Pixabay. Off: The Cleveland Museum of Art, The Metropolitan Museum of Art, Openverse, Pexels and Wikimedia Commons. Style: Neutral. Google: not signed in.' },
      },
      set_image_folder: {
        seen: '67d3beb3',
        does: 'Remembers where you keep your own images, so image search looks there too.',
        defaults: { folder: { words: 'none; give this or `none`' }, none: { value: false } },
        files: { when: 'yes', what: 'your settings, `.draftsman/config.json` in the working folder: only the image folder in them' },
        example: { ask: 'My pictures are in the pictures folder.', args: { folder: 'pictures' }, back: 'The image folder is on, and set to “pictures”.' },
      },
      pick_google_doc: {
        seen: '41505c3c',
        does: 'Opens Google’s file picker in your browser, so you can choose the Google Doc to work on. Draftsman can open only a Doc you picked this way. For a Doc with more than one tab, it gives each tab’s own link, and Draftsman works in the tab whose link it gets.',
        elsewhere: 'saves your Google sign-in in your computer’s keychain. The Doc itself isn’t changed',
        network: { short: 'Google', what: 'Google: the sign-in, the picker, and the Doc’s title', hosts: ['oauth2.googleapis.com', 'docs.googleapis.com'] },
        example: { ask: 'Open my Google Doc.', args: {}, back: 'Your browser opens and you pick the Doc. The AI gets its link and its title, “Who Keeps the Water Running”.' },
      },
    },
  },
  {
    title: 'Reading the article',
    tools: {
      read_article: {
        seen: 'b54ada7c',
        does: 'Gives the AI the article’s text, with the line numbers the other tools use. It’s how the AI reads a Word file or a Google Doc. A long article comes in parts.',
        defaults: { startLine: { value: 1 } },
        example: { ask: 'Read article.md.', args: { path: article }, back: 'All 54 lines, each with its number. The title, “Who Keeps the Water Running in a Town of 800”, is on line 3. There are no pictures yet.' },
      },
      view_picture: {
        seen: 'b13840e1',
        does: 'Lets the AI look at a picture already in the article, to write its alt text or to see whether it fits. A large one is made smaller first. In an app that doesn’t pass pictures on, the AI is told to ask you what it shows. A picture on the web isn’t downloaded. A picture in a Google Doc is, from Google.',
        defaults: { picture: { value: 1 } },
        example: { ask: 'What does the first picture show?', args: { path: article, line: 7 }, back: 'The AI sees the picture, 447 by 213, and that its alt text is “a small-town water tower at sunrise”.' },
      },
    },
  },
  {
    title: 'Images',
    tools: {
      find_slots: {
        seen: '29417b8a',
        does: 'Lists the image spots in an article: the places marked as waiting for a picture.',
        defaults: { startLine: { value: 1 } },
        example: {
          ask: 'Which pictures does article.md still need?',
          args: { path: article },
          back: 'Three: “a small-town water tower at sunrise” (line 7), “an operator checking a pump station gauge” (line 23) and “a hand-drawn map of a town\'s water lines” (line 43).',
        },
      },
      mark_slot: {
        seen: '2fd33957',
        does: 'Adds one image spot at a line you choose, with a few words on what the picture should show.',
        article: { file: 'yes', doc: 'yes', how: 'adds the image spot as a paragraph of its own', undo: { no: '`undo_change` can’t take this back. Delete the spot yourself, or ask the AI to' } },
        example: {
          ask: 'Add a spot for a picture of a leaking valve just above the section on money.',
          args: { path: article, line: 24, description: 'a leaking valve' },
          back: 'A new image spot, “a leaking valve”, on line 25.',
        },
      },
      search_images: {
        seen: '59d9ebdd',
        does: 'Searches your image sources for pictures that could fill a spot, with the creator, source and license of each.',
        defaults: {
          count: { value: 10 },
          sources: { words: 'every source that is turned on' },
          shape: { words: 'any shape' },
          type: { words: 'any type a source has, but only photos from Pixabay and no vector graphics from Wikimedia Commons' },
          minWidth: { words: 'any width' },
          minHeight: { words: 'any height' },
        },
        cache: 'what each online source answered, for as long as the source asks, so the same search isn’t sent twice',
        network: { short: 'Your image sources', what: 'the image sources you’ve turned on: SOURCES. A search of your own folder uses no network', hosts: ['pixabay.com'] },
        example: {
          ask: 'Look in my own pictures for a water tower.',
          args: { query: 'water tower', sources: ['local'] },
          back: 'One picture: “Water tower at sunrise” by Sam Lee, from Local folder, license cc0.',
        },
      },
      check_license: {
        seen: 'e469bba5',
        does: 'Checks whether you may use a picture from the search. It passes only when the license clearly allows both commercial use and changes.',
        example: { ask: 'Can I use that one?', args: { ref: 'local:water-tower.png' }, back: 'Yes: CC0, which asks for no credit.' },
      },
      show_image_grid: {
        seen: '7752097a',
        does: 'Shows pictures that passed the license check side by side, so you can click the one you want.',
        defaults: { spot: { words: 'no caption' } },
        network: { short: 'Your image sources', what: 'the sites the small preview pictures come from. Pictures in your own folder use no network', hosts: ['cdn.pixabay.com'] },
        example: { ask: 'Show me the pictures for the water tower spot.', args: { refs: ['local:water-tower.png'], spot: 'a small-town water tower at sunrise' }, back: 'A grid with one picture: “Water tower at sunrise”, CC0.' },
      },
      place_image: {
        seen: 'a14b9dbb',
        does: 'Puts a picture that passed the license check into a spot, with its alt text and credit. Give it a caption and it becomes a numbered figure, like the table figures.',
        defaults: { alt: { words: 'the spot’s own description' }, caption: { words: 'no caption and no number' }, allowUnknownLicense: { value: false } },
        article: { file: 'yes', doc: 'yes', how: 'replaces the spot with the picture and adds the credit under it. With a caption, that goes between them as “Figure N.”, every figure is numbered in order again, and mentions such as “see Figure 2” are updated to match. A mention that fits no figure is left as you wrote it, and you’re told', undo: 'The picture’s files stay in the images folder.' },
        files: { when: 'yes', what: 'the picture, and a record of where it came from and its license, in the images folder. Word files and Google Docs can’t hold a WebP, so one is converted to PNG or JPEG with Chrome or Edge, and the original is kept beside the copy' },
        network: { short: 'The image’s source', what: 'the site the picture is downloaded from. A picture from your own folder uses no network', hosts: ['cdn.pixabay.com'] },
        example: {
          ask: 'Use it for the first spot.',
          args: { path: article, line: 7, ref: 'local:water-tower.png' },
          back: 'The picture is on line 7, with the credit “Water tower at sunrise by Sam Lee, CC0”.',
        },
      },
      find_original: {
        seen: '3ae4fada',
        does: 'Looks for the original of a picture in your own folder whose license you don’t know, by comparing it with what the image sources have.',
        defaults: { accept: { words: 'none: it only looks' } },
        files: { when: 'asked', what: 'the license, creator and page of the original you accept, in the small `.json` file beside your picture. What the file said before is kept inside it' },
        network: { short: 'Your image sources and the page it came from', what: 'the page the picture was saved from, and the image sources you’ve turned on', hosts: ['news.example', 'pixabay.com', 'cdn.pixabay.com'] },
        example: {
          ask: 'Where did my pump station picture come from?',
          args: { ref: 'local:pump-station.png' },
          back: 'The same picture is on Pixabay, by Kim, under the Pixabay Content License. The page it was saved from also links to Wikimedia Commons.',
        },
      },
    },
  },
  {
    title: 'Tables and figures',
    tools: {
      find_tables: {
        seen: '3c70ecad',
        does: 'Lists the tables in an article, with their columns and rows. It also lists pictures that may be tables: those with no record of where they came from. It can’t see what a picture shows, so the AI has to look.',
        defaults: { startLine: { value: 1 } },
        example: { ask: 'What tables are in article.md?', args: { path: article }, back: 'Two: “Town size” with 4 columns and 3 rows (line 15), and “Cost” with 2 columns and 5 rows (line 29).' },
      },
      picture_to_table: {
        seen: 'e125d1a5',
        does: 'Puts a table the AI typed from a picture in the picture’s place, once you’ve checked the numbers. A cell the AI couldn’t read is marked `[?]`, not guessed.',
        article: { file: 'yes', doc: 'yes', how: 'replaces the picture with the table', undo: 'The picture’s own file is never changed. In a Google Doc, the picture goes in again from a copy kept with the undo history on your computer; you add its alt text and any cropping again by hand.' },
        example: {
          ask: 'Yes, those numbers match the screenshot.',
          args: { path: article, line: 43, picture: '![](pump-hours.png)', table: '| Pump | Hours |\n| --- | ---: |\n| North | 310 |\n| South | 275 |' },
          back: 'The picture on line 43 is now a table with 2 columns and 2 rows.',
        },
      },
      render_table: {
        seen: 'b505686e',
        does: 'Turns a table into an image with a numbered caption, and a line under it saying whose data it is if you give one. If you’re signed in to Google, the image links to a new Google Sheet with the data.',
        defaults: { alt: { words: 'the table’s columns and number of rows' }, source: { words: 'no source line' }, sourceLink: { words: 'the source has no link' } },
        article: { file: 'yes', doc: 'yes', how: 'replaces the table with its image, caption and source, and renumbers the figures', undo: 'The image’s files stay in the images folder, and a Google Sheet stays in your Drive.' },
        files: { when: 'yes', what: 'the image, and a record with the table’s data, in the images folder' },
        sheet: 'if you’re signed in to Google, makes a new Sheet in your Drive that anyone with the link can view. It never changes a Sheet you already have',
        network: { short: 'Google, if signed in', what: 'Google Sheets and Google Drive, if you’re signed in to Google. Otherwise none', hosts: SHEETS },
        example: {
          ask: 'Make the town size table a figure.',
          args: { path: article, line: 15, caption: 'Operators by town size' },
          back: 'The table is now an image with the caption “Figure 1. Operators by town size.” There is no Google Sheet, because you aren’t signed in.',
        },
      },
      set_table_source: {
        seen: '16dac285',
        does: 'Adds a line under a table figure’s caption saying whose data it is, or replaces the one there. The image isn’t drawn again. It can also note that a table needs no source, so the review stops suggesting one.',
        defaults: { source: { words: 'only with `none`' }, sourceLink: { words: 'the source has no link' }, none: { value: false } },
        article: { file: 'yes', doc: 'yes', how: 'puts one line under the figure’s caption. With `none`, it changes nothing there', undo: 'The image’s record in the images folder still names the source.' },
        files: { when: 'yes', what: 'the figure’s record in the images folder, which it updates' },
        example: {
          ask: 'The town size numbers are from the state water board. Say so under the figure.',
          args: { path: article, line: 15, source: 'State water board' },
          back: 'Under the caption it now says “Source: State water board”.',
        },
      },
      save_table: {
        seen: 'f753ec8c',
        does: 'Saves a table’s data as a CSV file or an Excel workbook beside the article. It needs no Google account.',
        defaults: { format: { value: 'csv' }, file: { words: 'a name made from the figure or the article' }, overwrite: { value: false }, link: { value: false } },
        article: { file: 'asked', doc: 'no', how: 'with `link`, makes a table figure’s image link to the file. Not in a Google Doc', undo: 'The data file stays.' },
        files: { when: 'yes', what: 'the CSV or Excel file. It replaces a file of the same name only with `overwrite`' },
        example: { ask: 'Save the cost table as a CSV file.', args: { path: article, line: 29 }, back: 'A new file, article-table.csv, with 5 rows and 2 columns.' },
      },
      renumber_figures: {
        seen: '4da14d4b',
        does: 'Puts the figure numbers back in order, and updates “Figure 3” and the like in the text to match.',
        article: { file: 'yes', doc: 'yes', how: 'corrects figure numbers in captions and in the text', undo: '' },
        example: { ask: 'I took out the first table figure. Fix the numbers.', args: { path: article }, back: 'Figure 2 is now Figure 1.' },
      },
    },
  },
  {
    title: 'Pull quotes and covers',
    tools: {
      find_blockquotes: {
        seen: '4baa7513',
        does: 'Lists the quotes already set apart in an article, and who said each one.',
        defaults: { startLine: { value: 1 } },
        example: {
          ask: 'Are any quotes set apart in article.md?',
          args: { path: article },
          back: 'One, on line 39: “The cheapest water system is the one where someone wrote down how it works.” (A retired operator, after 31 years)',
        },
      },
      get_criteria: {
        seen: 'b45ea08c',
        does: 'Reads your rules for picking pull quotes, or for which lists should become something else. Until you write your own, it reads Draftsman’s sample rules.',
        example: { ask: 'What are my rules for picking pull quotes?', args: { job: 'pullquotes' }, back: 'Draftsman\'s sample rules, since you haven\'t written your own. They start: “Stands on its own.”' },
      },
      render_pullquote: {
        seen: '82934739',
        does: 'Makes an image of a sentence from the article, word for word, or of a quote already set apart.',
        defaults: { quote: { words: 'the quote set apart at `line`' }, line: { words: 'found from the quote’s words' } },
        article: { file: 'yes', doc: 'yes', how: 'adds the image after the paragraph it quotes, or replaces the quote that was set apart', undo: 'The image’s files stay in the images folder.' },
        files: { when: 'yes', what: 'the image, and a record of the quote, in the images folder' },
        example: {
          ask: 'Make a pull quote of the line about the valve.',
          args: { path: article, quote: 'They fail because nobody is left who knows which valve sticks.' },
          back: 'An image of “They fail because nobody is left who knows which valve sticks.” right after its paragraph.',
        },
      },
      render_cover: {
        seen: 'cb0af101',
        does: 'Makes a header or link-preview image from the article’s title, with a subtitle and a photo from the article if you like.',
        defaults: {
          title: { words: 'the article’s own title' },
          subtitle: { words: 'no subtitle' },
          photo: { words: 'no photo' },
          size: { value: 'link-preview' },
          place: { value: false },
          alt: { words: 'the title and subtitle' },
        },
        article: { file: 'asked', doc: 'asked', how: 'with `place`, puts the cover under the title', undo: 'The cover’s files stay in the images folder.' },
        files: { when: 'yes', what: 'the cover, and a record of how it was made, in the images folder' },
        example: { ask: 'Make a cover for article.md.', args: { path: article }, back: 'A cover image, 1200 by 630, titled “Who Keeps the Water Running in a Town of 800”. The article is as it was.' },
      },
    },
  },
  {
    title: 'Changing the text',
    tools: {
      find_lists: {
        seen: '9b97da18',
        does: 'Lists the bullet and numbered lists in an article, so the AI can spot one that would be better as a table or a paragraph.',
        defaults: { startLine: { value: 1 } },
        example: { ask: 'Does article.md have any lists?', args: { path: article }, back: 'One bullet list of 4 items, under “Summary” (line 51).' },
      },
      apply_change: {
        seen: '16978716',
        does: 'Makes one change to the text that you’ve said yes to. If the text has changed since you saw it, nothing happens.',
        article: { file: 'yes', doc: 'yes', how: 'replaces the lines you agreed to change', undo: '' },
        example: {
          ask: 'Yes, shorten that last point.',
          args: {
            path: article,
            startLine: 54,
            endLine: 54,
            original: '- Pairing a trainee, writing things down and sharing operators help most.',
            replacement: '- Train a successor, write things down and share operators.',
          },
          back: 'Line 54 now says “Train a successor, write things down and share operators.”',
        },
      },
      undo_change: {
        seen: 'b06986a1',
        does: 'Takes back the last change Draftsman made to the article, other than an image spot added with `mark_slot`. Used again, it goes further back, one change at a time.',
        article: { file: 'yes', doc: 'yes', how: 'puts the lines back as they were before the change. Edits made elsewhere since then stay', undo: { no: 'there is no redo' } },
        example: { ask: 'Undo that.', args: { path: article }, back: 'The town size table is back, on lines 15 to 19. Its image is still in the images folder.' },
      },
    },
  },
  {
    title: 'The finished article',
    tools: {
      review_article: {
        seen: '3a702b08',
        does: 'Lists what’s left to do before you publish: empty image spots, pictures with no credit or source, missing credits or alt text, figure numbers out of order, pictures without a number when others have one, dead links and more. Apart from those, it suggests a source for a table figure that names none.',
        defaults: { checkLinks: { value: true }, startLine: { value: 1 } },
        network: { short: 'The article’s links', what: 'asks each site the article links to whether the page is there. With `checkLinks` off, none', hosts: ['example.org'] },
        example: { ask: 'Is article.md ready to publish?', args: { path: article }, back: 'Not yet, five things are left: 3 image spots are empty and 2 tables aren’t figures.' },
      },
      set_brand: {
        seen: '85c8d6f4',
        does: 'Sets up the brand profile that checks compare with: the colors and fonts text may use, paragraph spacing, how captions look, and four questions on who it’s for and how it sounds. Asked with nothing, it lists the questions still open.',
        defaults: { palette: { words: 'unchanged' }, fonts: { words: 'unchanged' }, spacing: { words: 'unchanged' }, captions: { words: 'unchanged' }, quiz: { words: 'unchanged' } },
        files: { when: 'asked', what: 'the brand profile, `.draftsman/brand.json` in the working folder, when you give answers' },
        example: { ask: 'Set up my brand.', args: {}, back: 'Nothing is set yet. 8 questions are open, starting with: Which colors may text be? Hex codes, like #1f2933, or a page or file that lists them.' },
      },
      sync_panel: {
        seen: 'df93b3e0',
        does: 'Keeps the side panel in Word up to date: reads back what you decided there, checks the document again against your brand, and leaves the new list, any alt text the AI drafted and any brand corrections to ask you about, for you to go through in the panel.',
        wordOnly: true,
        defaults: { altText: { words: 'none' }, corrections: { words: 'none' } },
        files: { when: 'asked', what: 'the brand profile, `.draftsman/brand.json`, when you said yes in the panel to saving a correction to the brand' },
        article: { file: 'yes', doc: 'no', how: 'keeps the side panel’s list inside the Word file, as a part of its own. Nothing a reader sees changes', undo: { no: '`undo_change` can’t take this back, and needn’t: the list changes nothing a reader sees' } },
        example: { ask: 'Get article.docx ready for the side panel.', args: { path: 'article.docx' }, back: 'The panel’s list is ready, with 4 findings: four headings in a blue that is too pale on white, and no picture without alt text. Its blockiness score is 16, where higher is blockier.' },
      },
      export_article: {
        seen: '9af27c4e',
        does: 'Makes a copy of a finished article to publish from, in a folder beside it: a web page to open and copy from, the same article as markdown, the pictures numbered in order, and a list of where each one goes. It says what’s missing or not yet known, such as a picture’s license, and what a Word file has that the copy can’t, such as comments and footnotes. It never publishes.',
        filesOnly: true,
        files: { when: 'yes', what: 'the folder `<article>-export`. A second export replaces only the files the first one wrote. If you’ve changed one of them, or put a file of your own in the way, it stops and says which' },
        example: { ask: 'Make a copy of article.md I can publish from.', args: { path: article }, back: 'A folder, article-export, with article.html, article.md and image-list.txt. It isn’t ready to publish: 3 images are missing, and the review still finds 5 things.' },
      },
      build_carousel: {
        seen: '5c0bd490',
        does: 'Makes a slide deck and a PDF, in the size LinkedIn carousels use, from the article’s summary and pictures.',
        defaults: { link: { words: 'no link on the last slide' }, fromArticle: { value: false } },
        files: { when: 'yes', what: 'the deck (`<article>-carousel.md`) and the PDF, beside the article. The PDF is replaced each time; a deck you already have is kept unless you ask for a new one with `fromArticle`' },
        example: { ask: 'Make a carousel from article.md.', args: { path: article }, back: 'article-carousel.md and article-carousel.pdf, with 5 slides.' },
      },
      plan_batch: {
        seen: '52e877bd',
        does: 'Looks through a folder of articles, or several Google Docs, and lists the work each one needs before anything is changed. If an earlier batch was stopped, it says what that one changed and what it didn’t, and goes on from there.',
        cache: 'the plan, so that the summary can compare with it later',
        example: { ask: 'What needs doing in article.md?', args: { target: article }, back: '3 image spots, 2 tables, 1 list and 1 quote set apart, and it has a summary. Nothing is changed until you say go.' },
      },
      summarize_batch: {
        seen: '911a753a',
        does: 'Lists what changed in each article since the plan, and how much the review still finds in each.',
        example: { ask: 'What did you change?', args: { batch: 'the id from plan_batch' }, back: 'article.md: 1 change: 1 pull quote placed. The review still finds 5 things.' },
      },
    },
  },
];

export const ENTRIES: Record<string, Entry> = Object.assign({}, ...GROUPS.map((g) => g.tools));

/** The part of a definition an entry describes, in eight characters. */
export function fingerprint({ name, title, description, inputSchema, annotations }: ToolDefinition): string {
  return createHash('sha256').update(JSON.stringify([name, title, description, inputSchema.properties, inputSchema.required, annotations])).digest('hex').slice(0, 8);
}

/** Draftsman's tools as an app is offered them, away from any settings of yours; `apps`, whether the app shows MCP Apps pages. */
export async function listTools(apps: boolean): Promise<ToolDefinition[]> {
  const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-tools-page-'));
  const client = new Client({ name: 'tools-page', version: '0.0.0' }, { capabilities: apps ? { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } } } : {} });
  try {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer({ cwd, cacheDir: cwd, env: {}, keys: async () => undefined, builtinGoogleClient: null }).connect(serverSide);
    await client.connect(clientSide);
    return (await client.listTools()).tools as ToolDefinition[];
  } finally {
    await client.close();
    await rm(cwd, { recursive: true, force: true });
  }
}

const optional = (t: ToolDefinition) => Object.keys(t.inputSchema.properties ?? {}).filter((p) => !t.inputSchema.required?.includes(p));

/** Where the entries and the definitions disagree, each in one line. */
export function problems(tools: ToolDefinition[]): string[] {
  const out: string[] = [];
  for (const t of tools) {
    const e = ENTRIES[t.name];
    if (!e) {
      out.push(`${t.name} has no entry. Add one to GROUPS in scripts/tools-page.ts.`);
      continue;
    }
    const now = fingerprint(t);
    if (e.seen !== now) out.push(`${t.name} has changed since its entry was written. Read the entry again, correct it, then set seen: '${now}'.`);
    const [has, needs] = [Object.keys(e.defaults ?? {}).sort(), optional(t).sort()];
    if (has.join() !== needs.join()) out.push(`${t.name}: defaults are given for ${has.join(', ') || 'nothing'}, but its optional inputs are ${needs.join(', ') || 'none'}.`);
    const changes = !!(e.article || e.files || e.sheet || e.elsewhere);
    if (changes === !!t.annotations?.readOnlyHint) out.push(`${t.name}: its definition says it ${changes ? 'only reads' : 'can change things'}, and its entry says the opposite.`);
  }
  for (const name of Object.keys(ENTRIES)) if (!tools.some((t) => t.name === name)) out.push(`${name} has an entry, but there is no such tool.`);
  return out;
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

function typeOf(p: Property): string {
  if (p.enum) return list(p.enum.map((v) => `\`${v}\``)).replace(/ and (?=\S+$)/, ' or ');
  if (p.type === 'array') return 'a list';
  if (p.type === 'boolean') return 'yes or no';
  if (p.type !== 'integer' && p.type !== 'number') return 'text';
  // JSON Schema gives a whole number with no set limit JavaScript's largest.
  const max = p.maximum !== undefined && p.maximum < Number.MAX_SAFE_INTEGER ? p.maximum : undefined;
  return max !== undefined ? `a number, ${p.minimum} to ${max}` : 'a number';
}

function inputs(t: ToolDefinition, e: Entry, articlePath: string): string[] {
  const props = Object.entries(t.inputSchema.properties ?? {});
  if (!props.length) return ['**Needs:** nothing.', ''];
  const rows = props.map(([name, p]) => {
    const d = e.defaults?.[name];
    const ifLeftOut = !d ? '**needed**' : 'words' in d ? d.words : typeof d.value === 'boolean' ? (d.value ? 'yes' : 'no') : `\`${d.value}\``;
    const what = p.description === articlePath ? '[The article](#the-article)' : (p.description ?? '').replace(/([^.!?])$/, '$1.');
    return `| \`${name}\` | ${cell(typeOf(p))} | ${cell(ifLeftOut)} | ${cell(what)} |`;
  });
  return ['| It takes | Kind | If left out | What it is |', '| --- | --- | --- | --- |', ...rows, ''];
}

const SHORT: Record<Touches, string> = { yes: 'changes it', asked: 'only if asked', no: '–' };

/** The page's text. `everywhere` is the names of the tools every app is offered. */
export function toolsPage(tools: ToolDefinition[], everywhere: string[]): string {
  const { sources } = loadSources(path.resolve('docs')); // no settings there: the sources as they come
  const online = sources.filter((s) => s.def.kind === 'api');
  const named = (on: boolean) => list(online.filter((s) => s.enabled === on).map((s) => s.def.name).sort());
  const sourceNames = `${named(true)}, unless you turn them off, and ${named(false)} if you turn them on`;

  const byName = new Map(tools.map((t) => [t.name, t]));
  const articlePath = byName.get('find_slots')!.inputSchema.properties!['path']!.description!;
  const out: string[] = [
    '<!-- Written by npm run tools-page from src/server.ts and scripts/tools-page.ts. Don’t edit it here. -->',
    '',
    '# Draftsman’s tools',
    '',
    `Draftsman gives your AI app ${tools.length} tools. You don’t call them yourself: you ask for something in your own words, and the AI picks the tool. This page is for looking up what a tool does, what it needs and what it can change. To get started, see the [guides](README.md).`,
    '',
    'Every example here is run on the [demo article](../demo/article.md) by Draftsman’s tests, which also check what each tool changes and which services it uses. The people and numbers in the demo are made up.',
    '',
    '## The article',
    '',
    'Most tools take an article. It can be:',
    '',
    '- a markdown file (`.md` or `.markdown`) or a Word file (`.docx`), by its full path or its path from the working folder, the folder your AI app has open',
    '- a Google Doc, by the link [`pick_google_doc`](#pick_google_doc) gives',
    '',
    'Two things hold for every tool:',
    '',
    '- **With a Google Doc, the tool goes through Google**, to read the Doc and to change it, even if its network line says none. A Doc’s pictures and other files go in `.draftsman/gdocs/` in the working folder. A picture going into a Doc is uploaded to your Google Drive first, and shared by link only until Google has copied it.',
    '- **Pictures are drawn on your computer**, by the Chrome or Edge you have installed, with its network access off ([what Draftsman contacts](network.md)).',
    '',
    'This page covers what Draftsman itself does. Your AI app also sends what it reads to its own model.',
    '',
    'Line numbers are lines of the article as markdown. For a Word file or a Google Doc they’re for the AI’s use: it tells you the place in words.',
    '',
    'Under each tool, “What it is” gives the tool’s own words, which are written for the AI.',
    '',
    '## What each tool can change',
    '',
    'A dash means never. “Only if asked” means one of the tool’s inputs has to say so.',
    '',
    '| Tool | Article file | Google Doc | Other files | Google Sheet | Network, with a file |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const g of GROUPS) {
    for (const [name, e] of Object.entries(g.tools)) {
      const files = e.files ? { yes: 'writes them', asked: 'only if asked', no: '–' }[e.files.when] : '–';
      out.push(`| [\`${name}\`](#${name}) | ${SHORT[e.article?.file ?? 'no']} | ${SHORT[e.article?.doc ?? 'no']} | ${files} | ${e.sheet ? 'makes a new one' : '–'} | ${e.network?.short ?? '–'} |`);
    }
  }
  out.push('');
  for (const g of GROUPS) {
    out.push(`## ${g.title}`, '');
    for (const [name, e] of Object.entries(g.tools)) {
      const t = byName.get(name)!;
      out.push(`### ${name}`, '', e.does, '');
      if (!everywhere.includes(name)) out.push('Only in apps that can show Draftsman’s own pages in the chat (MCP Apps). In other apps, the AI lists the pictures instead.', '');
      if (e.filesOnly) out.push('Markdown and Word files only, so far: not a Google Doc.', '');
      if (e.wordOnly) out.push('Word files only, so far: not markdown or a Google Doc.', '');
      out.push(...inputs(t, e, articlePath));
      if (t.annotations?.readOnlyHint) out.push(`- **Changes:** nothing; it only reads.${e.cache ? ` In Draftsman’s cache folder, not beside your article, it keeps ${e.cache}.` : ''}`);
      if (e.article) {
        out.push(`- **Changes in the article:** ${e.article.how}.`);
        out.push(`- **Undo:** ${typeof e.article.undo === 'object' ? `${e.article.undo.no}.` : `yes, with \`undo_change\`.${e.article.undo ? ` ${e.article.undo}` : ''}`}`);
      }
      if (e.files) out.push(`- **Writes files:** ${e.files.when === 'asked' ? 'only if asked: ' : ''}${e.files.what}.`);
      if (e.sheet) out.push(`- **Google Sheet:** ${e.sheet}.`);
      if (e.elsewhere) out.push(`- **Changes:** ${e.elsewhere}.`);
      out.push(`- **Network:** ${e.network ? `${e.network.what.replace('SOURCES', sourceNames)}.` : 'none.'}`, '');
      out.push(`> **You ask:** “${e.example.ask}”`, '>', `> **What comes back:** ${e.example.back}`, '');
    }
  }
  return out.join('\n').replace(/\n+$/, '\n');
}
