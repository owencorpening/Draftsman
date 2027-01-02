<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/banner/draftsman-readme-1280x320-dark.png">
  <img src="brand/banner/draftsman-readme-1280x320.png" alt="Draftsman: Publishing assistant your AI drives." width="100%">
</picture>

# Draftsman

[![tests](https://img.shields.io/github/actions/workflow/status/owencorpening/Draftsman/ci.yml?label=tests)](https://github.com/owencorpening/Draftsman/actions/workflows/ci.yml) [![status](https://img.shields.io/badge/status-early-lightgrey)](https://github.com/owencorpening/Draftsman)

Draftsman takes a markdown or Word draft to a publish-ready post. You talk to the AI you already use, and Draftsman does the layout work: images found, licensed and credited, tables turned into figures, pull quotes picked and styled, figures numbered, weak lists fixed and a carousel built from the summary.

It is a local [MCP](https://modelcontextprotocol.io) server, and it calls no model of its own. It works in the Claude desktop app and in coding tools like Claude Code, Codex, Copilot and Grok Build (formerly Cursor). ChatGPT's app can't run it yet. So far only Claude Code has a recorded run; for the others, tests check that each tool meets the app's published rules ([docs/clients.md](docs/clients.md)).

**New here?** The [getting-started guides](docs/README.md) walk you through VS Code, Word and Google Docs. [Draftsman’s tools](docs/tools.md) lists every tool, with what it can change and an example. Something not working? See [Troubleshooting](docs/troubleshooting.md). Want it gone? See [Taking Draftsman out again](docs/removing-draftsman.md).

**Status: early work, not ready to use.** [SPEC.md](SPEC.md) describes what version 1 will do. Built so far:

- `read_article` gives your AI the article's text with line numbers, so it can read a Word file or a Google Doc. A long article comes in parts.
- `view_picture` lets your AI look at a picture already in the article, to write its alt text or judge whether it fits. It opens pictures inside a Word file, files beside the article or in your working folder, and pictures in a Google Doc, which it asks Google for. It downloads nothing else.
- `find_slots` lists the image spots in an article. An image spot is a markdown image whose link is `draftsman:pending`, like `![drought map of Texas](draftsman:pending)`.
- `mark_slot` adds an image spot at a given line.
- `search_images` searches the image sources you've turned on. It can ask for a shape (landscape, portrait or square) and a smallest width and height: see [Shape and size](#shape-and-size). It can also ask for photos, illustrations or vector graphics: see [Type](#type).
- `show_image_grid` shows the candidates as pictures to pick from, in apps that support MCP Apps (Claude Desktop and VS Code, by MCP's own list). Other apps list them in the chat.
- `check_license` passes an image only when its license clearly allows both commercial use and changes.
- `find_original` looks for where an image from your own folder came from, when its license is unknown. It reads the page the image was saved from, searches the image sources by that page's title, and compares each result's picture with yours. It offers the same picture where its license passes, and links on the saved page worth following by hand. Only on your yes does it write the original's license into the image's sidecar.
- `place_image` fills an image spot with an image that passed: it saves the image beside the article, writes the credit and alt text, and keeps a provenance file recording where the image came from and under what license. Give it a caption and the image becomes a numbered figure, in one count with the table figures. Mentions like "see Figure 2" are updated when numbers move, and you're told which.
- `find_tables` lists the markdown tables in an article. It also lists, apart, the pictures with no record of where they came from, since any of them may be a table pasted in as a screenshot. It can't tell which: your AI looks.
- `picture_to_table` puts a table your AI typed from such a picture in the picture's place, after you've checked the numbers. A row with a cell too many or too few is refused, and cells the AI couldn't read are marked `[?]`, not guessed. The picture's file is kept. It works in markdown, Word and Google Docs; in a Doc the picture goes, and Draftsman keeps a copy on your computer so `undo_change` can put it back.
- `render_table` turns a table into a styled image with a numbered caption. If you're signed in to Google, the data also goes into a new Google Sheet that anyone with the link can view, and the image links to it. The sheet has your brand's color and font in its header, banded rows, money, percentages and dates formatted as such, a filter, the highest and lowest values marked, a chart on its own tab, and an About tab naming the article, the caption and the source. Without Google you get the image alone. Give it a source, with a link if you have one, and it writes a line such as "Source: State water board" under the caption.
- `set_table_source` adds that line to a table figure already in the article, without drawing it again, or notes that the table needs none. Your AI is told to ask you or use a source the article names, and never to make one up.
- `save_table` saves a table's data beside the article as CSV or an Excel workbook, with no Google account. See [Tables as CSV or Excel](#tables-as-csv-or-excel).
- `renumber_figures` puts figure captions back in order after you add, move or delete one, and updates "Figure 3"-style references to match.
- `get_criteria` gives the AI your rules for picking pull quotes.
- `render_pullquote` turns a sentence from the article into a styled image placed after its paragraph. The quote must be word for word from one paragraph; anything else is refused. It can also turn an existing blockquote into the same kind of image.
- `render_cover` makes the article's header or link-preview image, 1200 by 630 unless you pick another size: its title, an optional subtitle, and optionally a photo already in the article. A photo is used only if its provenance file shows it passed the license check, and a credit the license requires is drawn on the image. The article changes only if you ask to have the cover placed.
- `find_blockquotes` lists the blockquotes in an article.
- `find_lists` lists the bullet and numbered lists, so the AI can spot ones that are really a table, an argument or a paragraph, judged by your criteria.
- `apply_change` makes one accepted change, refusing if the article changed since the AI read it. `undo_change` reverses the last one, and can go back further one at a time. Placing an image or a cover, putting a table in place of a picture, rendering a table or pull quote and renumbering figures are each one change it can reverse too. The history is kept in Draftsman's cache folder, not beside your article.
- `build_carousel` makes a portrait slide deck (Marp markdown) and a PDF, 1080 by 1350 a page as LinkedIn carousels use, from the article's summary block and its images. Each slide with a photo carries the photo's credit.
- `plan_batch` dry-runs a batch over a folder or file pattern, and `summarize_batch` reports what changed in each article afterward, with how many review findings each still has. See [Batches and auto-accept](#batches-and-auto-accept).
- `set_brand` sets up your brand profile, the colors and fonts text may use, spacing, how captions look, and four questions on who it's for and how it sounds, by asking you one question at a time ([the profile](docs/brand-profile.md)). Checks compare with it.
- `review_article` is the check before publishing. It lists what's left, each with the tool that fixes it, and changes nothing: image spots still pending; placed images, table figures and pull quotes missing their file, provenance, alt text or credit; tables not yet figures; figure numbers out of order; pictures with no number when others have one; pull quotes no longer word for word; links to missing files; and dead web links (a link that times out or answers 5xx is reported as "couldn't check", not dead). The links in a credit Draftsman wrote aren't checked, since they came from the image source itself. `checkLinks: false` skips the web links. It leaves bullet lists to the AI: the review skill judges them by your criteria.
- `sync_panel` keeps the list for the coming side panel in Word up to date: it reads back what you decided in the panel, checks the document again (long blocks of text, colors and fonts off your brand, uneven spacing, low contrast, pictures with no alt text) and leaves the new list, and any alt text drafts, inside the file. Nothing a reader sees changes. Word files only, so far ([how it works](docs/side-panel-sync.md)).
- `export_article` makes a copy of a finished markdown or Word article to publish from, in the folder `<article>-export` beside it: a web page to open and copy from, the same article as markdown, the images numbered in order, and `image-list.txt`, which says where each one goes, with its alt text, caption, credit and link. It names what `review_article` still finds, and warns of a missing image or an unknown license. It never publishes. What Substack, WordPress and Medium keep when you paste the page hasn't been checked yet ([how to check](docs/paste-check.md)), so compare your draft with the list. HTML comments are left out of the page but stay in the markdown copy. From a Word file, it also names what the copy can't carry, such as comments, footnotes and a picture's crop, and where each was. Google Docs can't be exported yet.
- The `handoff` skill takes that copy into a private Substack draft, if you already have a Substack MCP server with `upload_image` and `create_draft`, such as [substack-mcp](https://github.com/conorbronsdon/substack-mcp): it says what is still open, asks you, uploads each image and swaps in the addresses. Without one, it gives the [steps by hand](skills/handoff/by-hand.md) for Substack, WordPress and Medium. It never publishes, and Draftsman holds no Substack login. It has been tested with a stand-in server only, not yet with a real one.
- A renderer that turns an HTML template into a PNG or PDF with your installed Chrome or Edge.

## Styles

Every image Draftsman draws uses one style file: colors, fonts and an optional watermark. Two ship in [styles/](styles/): `default` (neutral) and `sample-brand` (an example to copy). Pick one, or point to your own, in `.draftsman/config.json`:

```json
{ "style": "sample-brand" }
```

A style's fonts are files beside it, embedded when rendering, so a figure looks the same on any computer. The format is [styles/style.schema.json](styles/style.schema.json). The shipped fonts are DejaVu, whose license is in [styles/fonts/](styles/fonts/).

## Criteria

What makes a good pull quote, and when a list should be something else, is up to you. Draftsman ships samples in [criteria/](criteria/): `pullquotes.md` and `lists.md`. Copy one to `.draftsman/criteria/` in your project and edit it, or name another file in the config, like `"criteria": { "lists": "path/to/file.md" }`. The AI reads it through `get_criteria` before it suggests quotes.

A style's `pullquote` section sets the quote's font (`text` or `heading`), size, image width, the large quote mark, the accent color and the longest quote accepted. Every field has a default.

A style's `cover` section sets the title's font and largest size, the padding, the accent color, and the shade drawn over a photo. The shade is made more solid when the text needs it to stay readable. `sizes` names the image sizes, in pixels; `link-preview` is always there, and you can add your own:

```json
"cover": { "sizes": { "link-preview": { "width": 1200, "height": 630 }, "header": { "width": 1456, "height": 816 } } }
```

Every field has a default, so a style file without the section works as it is.

## Carousels

The summary block is the section under a heading named "Executive Summary", "Summary" or "Key takeaways", at any level, also inside a blockquote. Its bullets become slides; if it has none, its paragraphs that start with a bold label ("**The Problem:** …") do; otherwise its one paragraph does. The deck and PDF go beside the article as `<article>-carousel.md` and `<article>-carousel.pdf`. Edit the deck and build again to remake the PDF from your edits.

The slides use your Draftsman style. To use your own Marp theme instead, or other summary headings:

```json
{ "carousel": { "theme": "themes/my-theme.css", "summaryHeadings": ["The argument in one paragraph"] } }
```

Your theme needs a `/* @theme name */` comment and must make slides 1080 by 1350 (for example with `/* @size 1080x1350 1080px 1350px */`).

## Word files

Every tool takes a Word file (.docx) as well as markdown. Draftsman shows your AI the Word file as markdown, line numbers included, and writes each change back into the Word file, rebuilding only the paragraphs and tables that changed, so the rest keeps its look.

- **Close the file in Word first.** While Word has it open, Draftsman refuses to write and says so. It also refuses if the file changed since your AI read it.
- **Image spots** are typed as plain text in the Word file, like `![a lighthouse at dusk](draftsman:pending)`. The mark-a-spot keystroke is for markdown files.
- **Images go into the Word file itself**, so they come only from sources that download them, such as Pixabay, and must be PNG, JPEG or GIF. A WebP is converted to PNG or JPEG for you, with Chrome or Edge, and the original is kept beside it. The image file and its provenance stay in the images folder beside the article, where `review_article` and `build_carousel` find them.
- **Table figures** are Word pictures with a Word caption, and link to their Google Sheet when you're signed in.
- **What markdown can't show is never dropped silently.** When a paragraph is rewritten, its footnotes, comments and bookmarks stay at their words. If it holds something Draftsman can't write again (a tracked change, an equation, a citation or cross-reference, superscript, struck-through text, a text box, a link to another place in the document), the change is refused, with the reason, and nothing changes. The same goes for a table with a footnote or comment in it.
- **`undo_change`** puts the original paragraphs and tables back with their own look. A picture Draftsman put in leaves the Word file with the last place that shows it, so a photo you turned down isn't left inside for someone else to find. Draftsman never takes your own pictures out of the file. When a change takes one out of the text, Draftsman keeps a copy with the undo history, because Word drops it the next time it saves. A file an earlier version worked on can still hold old ones, which Draftsman leaves alone.

Google Docs come in 1.0 (Jan 12). To work on a Doc, ask your AI to open it: it calls `pick_google_doc`, your browser opens Google's file picker, you pick the Doc, and the AI gets its link. Draftsman can open only a Doc you picked this way. If your AI app can't open a browser, run `npx draftsman google-sign-in --pick` in a terminal and give your AI the link it prints. Every job runs on a Doc, and each picture Draftsman puts in is traced back to its file and license by the ID Google gives it, so review and the carousel work on a Doc as on a file. Docs takes only PNG, JPEG and GIF, so a WebP is converted as it is for a Word file. A full session on real Docs is recorded in [demo/runs/claude-code-gdocs.md](demo/runs/claude-code-gdocs.md). A Doc's own files (picture copies, provenance, the carousel) go in `.draftsman/gdocs/<document ID>/` in your working folder, and since git has no copy of a Doc, `undo_change` is the way back. In a Doc, Google doesn't take alt text for a picture Draftsman inserts, so your AI will list each picture's alt text for you to add by hand. A change that would lose a footnote, a suggestion, an equation, a smart chip or the like is refused, as in Word. Comments are the exception: Google doesn't tell Draftsman about them, so a comment on a paragraph Draftsman rewrites can lose its place. See the [Google Docs guide](docs/getting-started/google-docs.md).

## Batches and auto-accept

Ask your AI to run Draftsman over a folder (`posts`) or a file pattern (`posts/**/*.md`). It works in three steps:

1. **A dry run.** `plan_batch` lists every article it found (markdown and Word files) and the work in each (image spots, tables, lists, blockquotes, figures out of order, a summary block), and changes nothing. It skips `node_modules`, folders starting with a dot, code folders (`src`, `lib`, `dist`, `build`, `out`, `vendor`, `target`, `coverage`, `__pycache__`, `venv`, `bower_components`) the carousel decks Draftsman made and Word's lock files. Naming a skipped folder before any wildcard, like `posts/.drafts/*.md`, walks it anyway.
2. **Git check.** An article with uncommitted changes, one git doesn't track yet and one git ignores are refused, so the batch's changes always stand apart from yours. Commit first. A Word file that's open in Word or LibreOffice is refused too, until you close it. A folder that isn't under git is allowed, and the plan says so plainly: `undo_change` is then the only way back.
3. **A summary.** `summarize_batch` ends the run with one entry per article: each change made, by which tool, or "No changes."

Nothing changes until you say go after the dry run. By default the AI still asks you before every change, as it does for one article. To let some jobs run without asking during a batch, turn them on in `.draftsman/config.json`:

```json
{ "autoAccept": { "pullquotes": true, "figures": true, "lists": true, "images": true } }
```

`"autoAccept": true` turns those four on. Tables have their own switch, `"tables": true`, and `true` alone never turns it on, because each table makes a Google Sheet that anyone with the link can open. Images placed without asking are always ones that passed the license check. Every change made without asking is one edit that `undo_change` reverses; undoing a table can't delete its sheet, so remove that in Drive. Auto-accept only applies inside a batch.

For one article, photos and table figures go in only when you ask for them, such as "add photos" or "turn the tables into figures". "Make this publish-ready" does the rest and reminds you of those two.

## Tables as CSV or Excel

Ask your AI to save a table as a file. It needs no Google account, and works in a markdown file, a Word file or a Google Doc, on a table or on a table figure Draftsman already made, from the data kept in the provenance file beside its image. If that file is gone, it says so.

- **CSV** is the default: UTF-8, marked so Excel reads accents and other scripts correctly. In countries where Excel separates columns with semicolons, a CSV opens as one column; save as Excel instead.
- **Excel** (`.xlsx`) keeps plain numbers and percentages as numbers. Anything in doubt, such as `007` or `12 kg`, stays text.
- **Cells are plain text**, without markdown marks. In CSV, a cell a spreadsheet could run as a formula, such as `=1+1` or `@name`, gets an apostrophe in front, and your AI tells you which. Negative numbers are left alone. An Excel file needs no apostrophe: its cells are stored as text.
- **Nothing is overwritten** unless you say so, and your article isn't changed. The file goes beside the article, inside your working folder (for a Google Doc, in the Doc's own folder there).
- **A figure can link to the file** if you ask, where the Google Sheet link would go. `undo_change` reverses that. Readers can open it only if you publish the file beside the article. In a Google Doc a figure can't link to a file on your computer, so use a Sheet there.

There's no PDF: the figure's image shows the table, and the Sheet or file holds its data.

## Google Sheets for tables

To link table images to sheets, sign in once from a terminal:

```sh
npx draftsman google-sign-in
```

It opens Google's consent page in your browser and asks only for permission to manage the files Draftsman creates or you pick for it (`drive.file`), nothing else in your Drive. With `--pick` it also opens Google's file picker, for opening a Google Doc (see [Word files](#word-files)). The sign-in is kept in your system keychain. On Ubuntu that needs `secret-tool` (`sudo apt install libsecret-tools`). You can also set `DRAFTSMAN_GOOGLE_REFRESH_TOKEN` yourself.

You don't need a Google Cloud project or a client ID. The published package has Draftsman's own Google client built in, so `google-sign-in` works as soon as it's installed. Google says a desktop app's client secret can't be kept confidential, and PKCE protects each sign-in. The client's ID and secret are written into the package when it's released and are never in this repo, so running from source has no built-in client.

To use your own OAuth client instead (a Desktop app client), or when running from source, set `DRAFTSMAN_GOOGLE_CLIENT_ID`, or put the ID in the config as `"google": { "clientId": "…" }`; it isn't secret. The environment variable wins over the config, and either wins over the built-in client. Google also requires your client's secret, even with PKCE: set `DRAFTSMAN_GOOGLE_CLIENT_SECRET`, or store it in the keychain (`secret-tool store --label="Draftsman Google client secret" service draftsman account google-client-secret`). Your secret never goes in the config or any file. With no client at all, tables still render, and the result says Google isn't set up.

Docs has no blockquote, so if you set quotes in a Doc in a paragraph style of your own (say Heading 6), name it in the config as `"google": { "quoteStyle": "Heading 6" }`. See the [Google Docs guide](docs/getting-started/google-docs.md#writing-for-draftsman-in-docs).

## Image sources

| Source | On by default | Needs a key |
| --- | --- | --- |
| Pixabay | Yes | Yes, free: [pixabay.com/api/docs](https://pixabay.com/api/docs/) |
| Wikimedia Commons | Yes | No |
| Openverse | No | No, but without a free registration it allows only a few searches a day: see [Openverse](#openverse) |
| The Cleveland Museum of Art | No | No. Pictures of artworks the museum has released under CC0: see [The Cleveland Museum of Art](#the-cleveland-museum-of-art) |
| The Metropolitan Museum of Art | No | No. Pictures of artworks in the public domain: see [The Metropolitan Museum of Art](#the-metropolitan-museum-of-art) |
| Pexels | No | Yes. Pexels has paused new keys, so this is only for people who already have one. |
| A local folder | No | No |

Image search works as soon as Draftsman is installed: Wikimedia Commons needs no key. Add a Pixabay key for stock photos too.

Turn sources on or off in `.draftsman/config.json` in your project folder:

```json
{
  "sources": { "openverse": true, "wikimedia": false, "local": { "folder": "~/Pictures/blog" } }
}
```

Each source is a JSON file in [sources/](sources/), and the rules in it (download or link, how long to cache, how to credit) come from that source's own terms, which the file links to. You can add your own source: write a file in the same format ([sources/source.schema.json](sources/source.schema.json)) and list it under `"extraSources"` in the config.

### Shape and size

Ask for "a wide photo for the header" or "at least 1200 pixels wide", and your AI passes it to `search_images` as `shape` (`landscape`, `portrait` or `square`, where square means sides within 5% of each other), `minWidth` and `minHeight`. For a cover image it is told to ask for landscape, at least 1200 wide.

| Source | Filters itself | Filtered by Draftsman |
| --- | --- | --- |
| Pixabay | landscape, portrait, smallest width and height | square |
| Wikimedia Commons | smallest width and height | shape |
| Openverse | shape | smallest width and height |
| Pexels | shape | smallest width and height |
| The Cleveland Museum of Art | | all, from the size it gives |
| The Metropolitan Museum of Art | | none: it gives no sizes, so with a shape or size asked for, all its pictures are left out |
| A local folder | | all, from the size in each image file |

This is from each source's documentation, read December 24, 2026 (Cleveland's: December 25; the Met's: December 27); the source's file in [sources/](sources/) says what it is asked. Draftsman also checks every result's own width and height. It tells the AI how many results it left out and why, including any whose size isn't known. With no filter, nothing is left out.

Sizes are those of the original. The copy Draftsman saves can be smaller: Pixabay's is at most 1280 pixels on its longer side, and a Wikimedia Commons one is about 1600 pixels wide. For The Cleveland Museum of Art, the size shown is that of the copy saved: a JPEG of up to 3400 pixels on its longer side.

### Type

Ask for "an illustration, not a photo", and your AI passes it to `search_images` as `type`: `photo`, `illustration` or `vector`.

| Source | `photo` | `illustration` | `vector` |
| --- | --- | --- | --- |
| Pixabay | yes | yes, with some vector graphics among them | yes |
| Wikimedia Commons | can't tell | can't tell | yes |
| Openverse | yes | yes | can't tell |
| Pexels | yes, it has only photos | not searched | not searched |
| The Cleveland Museum of Art | yes, works that are photographs | can't tell | can't tell |
| The Metropolitan Museum of Art | yes, works that are photographs | can't tell | can't tell |
| A local folder | can't tell | can't tell | can't tell |

A source that can't tell is still searched. The result says so, and marks each of its pictures `typeUnknown`, so your AI knows they may be of any type. A vector graphic is saved as a PNG or JPEG picture of it. With no type, Pixabay is asked for photos and Wikimedia Commons for anything but vector graphics, as before. This is from the sources' documentation and answers, read December 27, 2026.

### Keys

Draftsman reads a key from an environment variable, or else from your system keychain. It never writes a key to a file, except on Windows, where the file is encrypted for your account.

- Environment: `DRAFTSMAN_PIXABAY_KEY`, `DRAFTSMAN_PEXELS_KEY`, and for Openverse `DRAFTSMAN_OPENVERSE_CLIENT_ID` and `DRAFTSMAN_OPENVERSE_CLIENT_SECRET`
- Linux keychain: `secret-tool store --label="Draftsman pixabay" service draftsman account pixabay`
- macOS keychain: `security add-generic-password -s draftsman -a pixabay -w`
- Windows: `npx draftsman save-key pixabay`, then paste the key. `npx draftsman remove-key pixabay` forgets it.

### Openverse

Without a registration, Openverse allows a few searches a day (10 when checked on December 23, 2026), and one image search can use several of them, because Draftsman tries shorter phrases when too few results match. When they're used up, Draftsman says so and the other sources still search.

Registering is free and raises the limit. It takes two steps:

1. Send Openverse a name of your own for the registration, a description and your email address. It answers with a `client_id` and a `client_secret`, which it shows only once. Then click the link it emails you; until you do, the lower limit stays.

   ```sh
   curl -X POST -H "Content-Type: application/json" \
     -d '{"name": "YOUR NAME for Draftsman", "description": "Image search for my articles", "email": "YOU@example.com"}' \
     https://api.openverse.org/v1/auth_tokens/register/
   ```

2. Store both in your keychain, or set the two environment variables above. On Linux:

   ```sh
   secret-tool store --label="Draftsman Openverse ID" service draftsman account openverse-client-id
   secret-tool store --label="Draftsman Openverse secret" service draftsman account openverse-client-secret
   ```

   On a Mac:

   ```sh
   security add-generic-password -s draftsman -a openverse-client-id -w
   security add-generic-password -s draftsman -a openverse-client-secret -w
   ```

Draftsman trades them for a short-lived token, which it keeps in memory only and renews when it runs out. This was built from Openverse's documentation and tested against a stand-in server; it hasn't been tried with a real registration yet.

### The Cleveland Museum of Art

Paintings, prints, photographs and objects from the [museum's open access collection](https://www.clevelandart.org/open-access), with no key. Turn it on with `"cleveland": true` under `"sources"`.

It is off by default because it has only artworks: a search for "water meter" brings back a Buddha, which would crowd the photos most articles need. Sources are searched at the same time, so it adds a wait only when it is the slowest to answer.

- **License:** only a picture whose own record says CC0 passes the license check. Anything else, or nothing, fails. CC0 covers the museum's rights, not those of a person or brand in the picture, so your AI is told to pass that on.
- **Credit:** the museum doesn't require one, but would like it. Draftsman writes title, artist, museum and license, and keeps the record's caution about who made it: "studio of Rembrandt van Rijn", not "Rembrandt van Rijn".

### The Metropolitan Museum of Art

Paintings, prints, photographs and objects from the [Met's open access collection](https://metmuseum.github.io/), with no key. Turn it on with `"metmuseum": true` under `"sources"`. Like Cleveland, it has only artworks, so it is off by default.

- **License:** only a picture whose own record says it is in the public domain passes the license check. A work still under copyright comes without a picture, so it isn't offered.
- **Credit:** title, artist, museum and "Public domain", with the record's caution about who made it, such as "In the Style of".
- **Searching:** the museum's search gives only record numbers, so Draftsman looks up at most 40 records for each search it sends, five at a time. Many are still under copyright, so you can get fewer pictures than you asked for.

### A local folder of images

You don't need to set anything up first. The first time your AI searches for images and no folder is set, it asks you where your image folder is, or whether you have one, and saves your answer in `.draftsman/config.json` (the `set_image_folder` tool). Say you have none and it won't ask again.

Draftsman can't tell an image's license from the file, so each image in your folder needs a sidecar file with the same name and `.json` in place of the image extension. An image without one fails the license check.

```json
{ "license": "unsplash", "title": "Harbor light at dusk", "creator": "Ann Lee", "creatorUrl": "https://unsplash.com/@annlee", "sourceUrl": "https://unsplash.com/photos/harbor-light-abc123" }
```

`license` can be `own`, `cc0`, `public domain`, `cc-by`, `cc-by-sa`, `unsplash`, `pexels`, `pixabay` or `unknown`.

Images saved with [CreditLine](https://github.com/owencorpening/oat-creditline) need no sidecar of their own. With its `.meta.json` setting on, CreditLine saves `<image>.meta.json` beside each image, and Draftsman reads it when there's no `<image>.json`. It takes the license ("Unsplash License", "Pexels License", "Pixabay Content License", or one CreditLine read from the page, such as "CC BY-SA 2.0" with its link), the photographer and the page the image came from. A capture CreditLine couldn't tell the license of ("MANUAL CHECK REQUIRED") counts as `unknown`, below, with its page kept in the provenance file. If an image has both files, its own `.json` wins.

- **Unsplash and Pexels** photos pass, since both licenses allow commercial use and changes. The credit reads "Photo by Ann Lee on Unsplash" (or "on Pexels"), linking the creator's `creatorUrl` and, if you give it, `sourceUrl`, the page the photo came from. The provenance file records that page and the license page ([unsplash.com/license](https://unsplash.com/license), [pexels.com/license](https://www.pexels.com/license/)).
- **Other licenses** are credited with the image's `title`, linked to the page it came from (`pageUrl` or `sourceUrl`), then the creator and the license, as Creative Commons asks: "[Lighthouse](…) by [Kim](…), [CC BY 2.0](…)". With no title it reads "Image by …", and "Image" links the page if there is one. The license link follows `licenseVersion`, so CC BY 2.0 links the 2.0 license, not 4.0.
- **Your own pictures, already in the article.** `review_article` and `export_article` point out a picture with no credit and no record of where it came from. If it's yours, add a line below it, such as *Photo by the author*. To show no credit, save `{ "license": "own" }` beside the picture under its name (`plan.json` for `plan.png`); in a Word file or a Google Doc only the line works. For someone else's picture, a line such as *Photo by Kim Lee* counts as its credit, but Draftsman can't tell whether you may use it.
- **`unknown`**, or a sidecar with no `license`, always fails the license check. Your AI may still offer the image, saying its license is unknown, and place it only if you say yes to that one image. It's never placed automatically, not even in a batch with images on auto-accept. Its provenance file records "license unknown, placed on user's say-so" with the date, and `review_article` lists it every time until you find its real license, put it in the sidecar and place it again, or replace it.
- To find an unknown image's real license, ask your AI to look for the original (`find_original`). It reads the page the image was saved from (the sidecar's `pageUrl`, or CreditLine's `url`) for links to Wikimedia Commons, Flickr, Unsplash, Pexels or Pixabay pages and to a Creative Commons license. It searches your image sources by that page's title, or the file's name, and compares each result's picture with your image. A result counts as found only when it's the same picture, at another size or quality, and its license passes; a cropped or edited copy won't match. Nothing is written until you confirm one. Then the sidecar gets the original's license, version, creator and page, plus a `foundBy` note, and any earlier sidecar is kept inside it as `previous`. Place the image again and `review_article` stops listing it.
- `sourceUrl` is optional; `pageUrl` still works for the same thing. A sidecar may also give `licenseVersion` and `licenseUrl`, as `find_original` writes them, so a CC license is credited with its own version.

Openverse: image search through Openverse is made using the [Openverse API](https://openverse.org). Draftsman is not endorsed or certified by Openverse.

## Install

You need [Node](https://nodejs.org) 22.12 or later, and Chrome or Edge for rendering. For a step-by-step walkthrough, see the [getting-started guides](docs/README.md).

Draftsman is an agent plugin: the skills in [skills/](skills/) plus the MCP server, which runs with `npx draftsman`. It isn't on npm yet, so these steps work from the first release.

- **VS Code** (Copilot agent mode): run **Chat: Install Plugin from Source** from the Command Palette and enter `https://github.com/owencorpening/Draftsman`.
- **Claude Code:** run `/plugin marketplace add owencorpening/Draftsman`, then `/plugin install draftsman@draftsman`.
- **The mark-a-spot keystroke** is a small VS Code extension in [extension/](extension/): Ctrl+Alt+Shift+I in a markdown file drops a placeholder without opening a chat. In `extension/`, `npm test` builds it and runs its tests inside VS Code 1.140, downloaded to `.vscode-test/` the first time (about 330 MB); on Linux without a display, use `xvfb-run -a npm test`. `npm run package` and `npm run check-package` build the file for the stores and check what's in it.
- **Any other MCP app:** add a local stdio server that runs `npx -y draftsman`. The skills are plain markdown you can give the app as instructions.

[docs/works-with.md](docs/works-with.md) has the setup for Claude Desktop, Cursor and the apps below, and says how far each app is checked.

### Your first run

1. Make a new folder, download the demo article, [demo/article.md](demo/article.md), into it, and open the folder in your AI app. In Copilot, switch the chat to **Agent**.
2. Ask: **Use Draftsman to get article.md ready to publish. Add photos and turn the tables into figures.** Photos and table figures go in only when you ask for them.
3. Allow Draftsman's tools when the app asks, then pick a photo for each spot. For a pull quote, ask: **Suggest pull quotes.** No key or Google account is needed: photos come from Wikimedia Commons, and tables become figures without a Sheet link.
4. Ask: **Build a carousel from article.md.** Say yes to the slides it shows, and you get `article-carousel.pdf`.
5. Ask: **Make a copy of article.md I can publish from.** You get `article-export`, with a web page to copy from and the images in order.

The first start downloads Draftsman, so it needs an internet connection and takes longer than later ones.

### Gemini CLI

Untested by hand. Add Draftsman to `~/.gemini/settings.json` (or `.gemini/settings.json` in a project):

```json
{
  "mcpServers": {
    "draftsman": {
      "command": "npx",
      "args": ["-y", "draftsman"]
    }
  }
}
```

Gemini CLI starts local servers only in a folder you trust: start `gemini` in your writing folder once and choose **Trust folder**. It asks before each tool call unless you allow the tool or the server.

### Grok

Untested by hand. With xAI's `grok` CLI:

```sh
grok mcp add draftsman -- npx -y draftsman
```

That adds a `[mcp_servers.draftsman]` entry to `~/.grok/config.toml`. Everything after `--` is the command that starts Draftsman.

### Codex

Untested by hand. With OpenAI's Codex CLI:

```sh
codex mcp add draftsman -- npx -y draftsman
```

That adds a `[mcp_servers.draftsman]` entry to `~/.codex/config.toml`. Everything after `--` is the command that starts Draftsman.

### ChatGPT

Untested by hand, and not a simple setup. ChatGPT can't start a local command itself: its developer mode connects to an MCP server by URL (SSE or streaming HTTP). OpenAI's [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) is the documented way to reach a server on your own computer: its `tunnel-client` runs a stdio command such as `npx -y draftsman` and forwards ChatGPT's calls to it. It needs an OpenAI Platform organization where you have the tunnel role, and your ChatGPT workspace has to allow custom MCP servers.

All of these read the same tools as every other app. [docs/clients.md](docs/clients.md) lists what Gemini CLI, Grok, Codex, OpenAI's models, GitHub Copilot and Cursor reject in a tool, and `test/portability.test.ts` checks every Draftsman tool against it.

### If something isn't working

You don't need to run anything before you start. If images don't turn up, ask your AI to run `list_setup`. It shows each image source (on or off, whether it needs a key and whether one was found, whether it's limited until you register, and how to fix one that isn't ready) and your styles (the active one, every one available, and any style file that fails to parse, with the error), and whether you're signed in to Google. It never shows a key or token, and it makes no network calls, so it works offline.

- **No images found:** Wikimedia Commons is turned off and a source that needs a key has none (see [Keys](#keys)), or every source is off (see [Image sources](#image-sources)).
- **Wikimedia Commons says its search is too busy:** Draftsman already tried again for half a minute. Ask for the search again in a few minutes, or add a Pixabay key.
- **Openverse says its daily limit is used up:** add your own free registration (see [Openverse](#openverse)), or wait until the time it gives.
- **A local folder is skipped:** tell your AI where the folder is and it saves it, or fix the path `list_setup` says isn't there.
- **Google says "OAuth client was not found" or "redirect_uri_mismatch":** only with your own client. Draftsman checks that your client ID looks like one before signing in, but Google still has to know it: copy the Client ID of a **Desktop app** client from the Google Cloud console (APIs & Services, Credentials). A Web application client gets `redirect_uri_mismatch`.
- **Tables have no Sheet link:** you aren't signed in to Google. Run `npx draftsman google-sign-in` once (see [Google Sheets for tables](#google-sheets-for-tables)).
- **A style fails to parse:** fix the field the error names. If it's the active style, restart Draftsman afterwards.

## Build it yourself

To use Draftsman, [install it](#install). This is for working on its code, from a clone of this repo.

```sh
npm install
npm run test-browser   # once: the pinned Chrome for Testing the render test uses (~170 MB)
npm test
npm run build
```

To try it in an MCP client, point the client at `node /path/to/Draftsman/dist/server.js` over stdio. Draftsman works in the folder it is started in; if your app starts it somewhere else, set `DRAFTSMAN_FOLDER` to your writing folder. To render with a browser in a non-standard place, set `DRAFTSMAN_BROWSER` to its path.

### Run from source

A local build has no `google-client.json` (the release workflow writes it from repository secrets), so it has no built-in Google client. To use Google Docs and Sheets from a build of your own:

1. Set `DRAFTSMAN_GOOGLE_CLIENT_ID` to the Client ID of a **Desktop app** OAuth client (it isn't secret).
2. Give its client secret through the keychain, under service `draftsman` and account `google-client-secret`, or as `DRAFTSMAN_GOOGLE_CLIENT_SECRET`. On Linux:

   ```sh
   secret-tool store --label="Draftsman Google client secret" service draftsman account google-client-secret
   ```

   On macOS: `security add-generic-password -s draftsman -a google-client-secret -w`. Never put the secret in the config or any file.
3. Build with `npm run build`, then register the server with Claude Code:

   ```sh
   claude mcp add draftsman --scope user -e DRAFTSMAN_GOOGLE_CLIENT_ID=<your client ID> -- node <repo>/dist/server.js
   ```

   The name (`draftsman`) must come before `-e`; `<repo>` is the absolute path to your clone. Rebuild after each change and restart the session so it picks up the new build.

## Development

- `npm run lint`, `npm run typecheck`, `npm test`
- `UPDATE_REFERENCE=1 npm test` rewrites the reference image after a deliberate change to the sample table.
- Tests never reach a live API: they use recorded responses in `test/fixtures/recordings/`. `npm run record` records a new one, with any key replaced by `REDACTED`. The Pixabay search is a live recording; its image download is a small placeholder, since a real photo can't be redistributed on its own. The Pexels recordings were built from its documentation, because no key was available. Openverse is always recorded without a registration, and its token answers in the tests are hand-made. Each says which in its `note`.
- `scripts/pre-commit.sh` is a pre-commit hook that runs the no-keys repo scan with your real keys: from `DRAFTSMAN_*` variables, the OS keychain and a generated built-in client. CI has no keychain, so only this catches a real key whose shape the scan doesn't know. Install it once per clone with `ln -s ../../scripts/pre-commit.sh .git/hooks/pre-commit`. If you set `core.hooksPath` globally, have your global pre-commit run the repo's `.git/hooks/pre-commit`.
- `npm run mcpb` builds the Claude Desktop package and its MCP registry entry; see [docs/claude-desktop-package.md](docs/claude-desktop-package.md). Neither is released yet.
- `npm run network-page` writes [docs/network.md](docs/network.md), every address Draftsman contacts, from the one list in `scripts/network-page.ts`. A test fails if a tool contacts an address that isn't there.
- `npm run release:check` says whether the next release is ready, item by item. It only reads. See [docs/release-day.md](docs/release-day.md).
- `npm run schema` regenerates the JSON schemas, such as `sources/source.schema.json`, after a change to a definition format.
- `npm run tools-page` writes [docs/tools.md](docs/tools.md) from the tool definitions in `src/server.ts` and the entries in `scripts/tools-page.ts`. After a change to a tool it stops and names the entry to read again, and the tests fail until the page is written.
- `npm run check-clients` (after `npm run build`) starts Draftsman from each MCP app it finds installed (Claude Code, Gemini CLI, Codex) and reports whether it connected, using a throwaway home folder, so your own settings aren't read or changed. No model runs. CI runs it with Claude Code.
- `scripts/render-agents-demo.sh` cuts the agents demo video from two screen recordings; see [docs/agents-demo-video.md](docs/agents-demo-video.md). `--self-test` checks it with made-up clips. `scripts/setup-agents-demo.sh` and `scripts/setup-walkthroughs.sh` make the folders to record in, outside your home folder; see [docs/recording.md](docs/recording.md).
- `scripts/check-private-names.sh` fails if any name in the `PRIVATE_NAMES` environment variable (one per line) appears in the repo. CI runs it with the repository secret of the same name.

## Alternatives

- If you only need stock photos in a Substack post, Substack's own editor searches Unsplash.
- If you write in WordPress, StockPack searches stock libraries from the media library and records each image's license.
- If you only need tables as images and write in Obsidian, Table Exporter does that.

See [docs/competitors.md](docs/competitors.md) for a sourced comparison.

## License

All rights reserved. See LICENSE.

Brand art in `brand/` is not covered by this licence; see `brand/license.txt`.

---

<sub>**AN OAT TOOL** from [Owen's Applied Thinking](https://owensappliedthinking.com/): *Where reasoning meets the real world.*</sub>
