# Draftsman product spec

Nov 25, 2026

## In one line

Draftsman takes a markdown or Word draft to a publish-ready post. You talk to the AI you already use, and Draftsman does the layout work: images found, licensed and credited, tables turned into figures, pull quotes picked and styled, figures numbered, weak lists fixed and a carousel built from the summary. It works with any AI app on your computer that can run MCP tools, such as VS Code, Claude Code, Claude Desktop, Codex or Grok Build (formerly Cursor), and it has no model of its own. The ChatGPT app and web-only chat apps can't reach it, because it works on files on your machine.

## Why a rewrite

- Today this work is spread over separate commands in two extensions plus written procedures, with no stated goal and no finish line.
- The image step has no AI. It takes the first result whose license is safe.
- The pull quote finder calls one AI directly, so it only works with that AI.
- Several steps lean on private setup: a server that holds stock keys and makes data sheets, a separate images repo and fixed local paths.
- So it gets a new repo, written from this spec. The old code is a reference for lessons, not a base to copy.

## Who it's for

- **Main user:** a solo writer who drafts long articles in markdown or Word, in an editor or agent with AI built in (VS Code with Copilot, Claude Code, Cursor, Claude Desktop), and publishes to a newsletter or blog, Substack in particular, which can't show markdown tables.
- **Also:** people writing docs or reports who want credited images and clean figures without a design tool.
- **Not for:** image editing, teams that need a shared asset library, or formats other than markdown, Word and Google Docs.

## What else is out there

No tool found does the whole pass; each piece exists on its own. Draftsman's case is the whole pass in one place, with licenses checked and recorded, driven by any AI. The tools, a feature comparison and the sources are in [docs/competitors.md](docs/competitors.md).

## What a user can do

1. **Mark image spots while writing.** One keystroke drops a placeholder with a short description, so writing never stops for a picture hunt.
2. **Fill the images.** The AI reads the article, offers two or three candidates per spot with their license, the user picks, and Draftsman places each with its credit. (Generating an image when stock fails comes in version 2.)
3. **Turn tables into figures.** Each markdown table becomes a styled, clickable image with a numbered caption. Clicking it opens a new Google Sheet with the full data, so the table shows on platforms that can't render tables and readers can still use the numbers.
4. **Add pull quotes.** The AI suggests sentences that stand on their own, using the user's criteria. Each one the user accepts becomes a styled image placed by its source. Existing blockquotes can be styled the same way.
5. **Keep figures numbered.** Captions stay in order after any figure is added, moved or removed.
6. **Fix weak lists.** The AI flags bullet lists that are really a table, an argument or a paragraph, and proposes the change. Nothing changes until the user accepts.
7. **Build a carousel.** From the article's summary block and its images, Draftsman makes a slide deck and a PDF in the portrait size LinkedIn carousels use.
8. **Check before publishing.** One review lists anything missing: credits, alt text, unpromoted tables, figure numbers out of order, dead links.
9. **Keep a record.** Every image and figure it makes has a provenance file: what it came from, its license and when.
10. **Run a whole folder.** Point it at a folder or a file pattern, see the plan for every article first, and let the jobs the user trusts run without asking each time.

## The AI is the interface

Draftsman has no chat window and makes no model calls. The user's AI host does the talking and judging, and Draftsman gives it tools, rules and the user's criteria. That is what makes it AI-agnostic from the first line of code: whatever model the host runs is the model Draftsman uses.

A typical exchange in any host:

> **You:** Get this post ready to publish. **AI:** It has three image spots, two tables and no pull quotes yet. I'll start with the tables: both are now figures 1 and 2, each linked to a new Google Sheet. For the first image spot I found three photos, all free for commercial use. Which one? **You:** The second. Then pull quotes. **AI:** Placed. Here are four pull quote candidates from your criteria. Which should go in?

This follows where the platforms are heading:

- The MCP spec of July 28, 2026 deprecated sampling, the way a tool server could borrow the host's model, and tells servers to call model providers directly instead. A server that never needs a model avoids that problem.
- VS Code has deprecated chat participants. Its recommended way to ship an AI workflow is an agent plugin: skills plus an MCP server.

### Which AI apps can use it

Draftsman works on files on your computer, so it needs an AI app that runs local MCP tools.

- **Works:** VS Code with Copilot, Claude Code, Claude Desktop, Grok Build (formerly Cursor), Windsurf, and Codex. Gemini CLI connects, checked in CI on every change ([docs/works-with.md](docs/works-with.md)).
- **Doesn't work:** the ChatGPT app, on the web or desktop, which can't start a local server (ChatGPT users can use Codex instead; OpenAI's Secure MCP Tunnel is the only route, see [docs/clients.md](docs/clients.md#chatgpt)); Claude on the web; and Microsoft Copilot, which only reaches tools hosted online. A model on its own, such as a local Ollama model, needs one of the apps above to run it.
- **Probably works, not yet checked:** Zed, JetBrains, Cline and Continue.

## How it's built

- **Core: a local MCP server** in TypeScript on the official SDK, at protocol version 2026-07-28, over stdio. It is deterministic and calls no model.
- **Skill files:** plain instructions for the AI, one per job: images, tables, pull quotes, lists, carousel and review. They say when to ask the user, and they never let the AI place anything that fails a check.
- **Criteria files:** the rules for choosing pull quotes and judging lists, kept as editable text the user can replace with their own. Samples ship with it.
- **Renderer:** HTML templates turned into PNGs by a local headless browser. It uses an installed Chrome or Edge when there is one, and otherwise downloads one only after asking.
- **Styles:** one style file sets colors, fonts and an optional watermark for every image it renders, plus the wording style for generation prompts (read by image generators in version 2). Neutral by default, with a sample brand style and room for the user's own.
- **Packaging:** the server is an npm package. The repo is an agent plugin (skills plus the MCP server), installed from the repo in VS Code and Claude Code; VS Code agent plugins are their own format, not extensions, and aren't listed on the Marketplace. The same server and skills also install in other MCP clients. The one editor command ships as a small VS Code extension on the Marketplace and Open VSX.
- **One editor command without AI:** the mark-a-spot keystroke, because opening a chat to mark a spot would break the flow of writing.
- **Picking:** an image grid through MCP Apps where the host shows one (experimental in VS Code). Otherwise a plain list in the chat with links. Forms through MCP elicitation where the host supports it.
- **Image sources:** generic source definitions in JSON (search URL, auth, field map, license map and rules such as download or hotlink, credit format, cache time and the URL to call when a photo is picked). Wikimedia Commons and Pixabay are on by default: Commons needs no key, so the first search works on a fresh install, and Pixabay joins in once the user adds a key. Openverse, The Cleveland Museum of Art, The Metropolitan Museum of Art and a local folder are ready-made presets, off until the user turns them on. Pexels is a preset only for people who already have a Pexels key, because Pexels paused new API keys in November 2026 with no date to resume. Users add their own keys, and their own Openverse registration if they want more than its few searches a day, kept in the OS keychain or an environment variable and never shipped.
- **Table data:** each table image links to a new Google Sheet made in the user's own Google account, viewable by anyone with the link. It asks only for Google's narrowest Drive permission, `drive.file`, which covers files the app creates. Google rates it non-sensitive, so the full verification for sensitive scopes doesn't apply, but `drive.file` still needs Google's basic (brand) verification for the consent screen to show Draftsman's name: a home page on a domain the author owns, a privacy policy, and the consent screen set up to match. That verification passed on Nov 28, 2026, so the consent screen shows Draftsman's name; it is still checked before the first release (see Milestones). A live run on Nov 25 confirmed this permission also lets it share the new sheet. People who don't sign in to Google get the styled image alone, with no link.
- **Where files go:** a folder in the writer's project. (A git destination comes in version 2.)

### Tools the server offers

| Tool | What it does |
| --- | --- |
| `read_article`, `view_picture` | Return the article's text as markdown with the line numbers the other tools use, in parts when it is long, and one picture already in it as an image the AI can look at |
| `find_slots`, `mark_slot` | List or add image placeholders |
| `search_images`, `check_license` | Search the enabled sources, and pass only images where commercial use and changes are both clearly allowed |
| `place_image` | Download or hotlink as the source requires, write the credit and alt text, save provenance, call the on-pick URL |
| `find_tables`, `picture_to_table`, `render_table` | List tables and pictures that may be tables, put a typed table in a picture's place, and turn a table into a clickable styled image with a caption, linked to a new Google Sheet of its data, with a source line if one is given |
| `set_table_source` | Add or replace the source line of a table figure already in the article, or record that it needs none |
| `save_table` | Save a table's data, or a table figure's, as CSV or Excel beside the article, and link the figure to it if asked |
| `render_pullquote` | Turn a quote into a styled image placed by its source, refusing any text not found word for word in the article |
| `render_cover` | Make the header or link-preview image from the article's title, with an optional subtitle and a photo already in the article that passed the license check |
| `find_blockquotes` | List blockquotes so they can be styled the same way |
| `get_criteria` | Return the user's criteria for a job (pull quotes, lists), or the shipped sample |
| `renumber_figures` | Put every figure caption in order |
| `find_lists`, `apply_change`, `undo_change` | List bullet lists with their context, apply an accepted change as one edit, and undo it |
| `build_carousel` | Make the slide deck and PDF from the summary block and the article's images |
| `plan_batch`, `summarize_batch` | Dry-run a batch over a folder or file pattern, and report what changed in each file afterward |
| `review_article` | List every problem the jobs above would catch |
| `export_article` | Write a publish-ready copy of a markdown or Word article in a folder beside it: a page to copy from, the markdown, the images numbered in order and a list of where each goes |
| `list_setup` | Show which sources, styles and Google sign-in are set up and ready |
| `pick_google_doc` | Open Google's Picker in the browser, sign in, and return the picked Doc's link and title for the other tools |

The image placeholder is a markdown image with a `draftsman:` address, like `![drought map of Texas](draftsman:pending)`. It stays plain markdown and shows up as a missing image in any preview, so an unfilled spot is easy to see.

## Definition of done

### Version 1 is done when all of these are true

1. A new user on a clean machine can install it, add a Pixabay key, sign in to Google and take the demo article (three image spots, two tables, a summary block) to a publish-ready post plus a carousel PDF in under 15 minutes, using only the README.
2. Every job works in VS Code with Copilot agent mode and in Claude Code, each shown by a recorded run on the demo article.
3. Draftsman makes no model calls. A test fails the build if any model SDK appears in its dependencies (`test/no-model-sdk.test.ts`).
4. No image is placed unless `check_license` passes. Tests cover the license mapping of every preset, including at least one rejection each.
5. Every placed image has a credit in the source's required format, alt text and a provenance file, and each source's rules on downloading, hotlinking, caching and on-pick calls are followed. Tests use recorded responses, not live APIs.
6. Every table becomes a clickable image with a numbered caption, linked to a new Google Sheet that anyone with the link can view. Users without Google get the image alone. Rendered images match reference images in tests within a small tolerance.
7. Pull quotes are always word for word from the article. A test feeds altered text and expects a refusal.
8. Figure numbers are in order after any add, move or delete. Tests cover each case.
9. A list changes only after the user accepts, and the change is one edit that undo reverses.
10. The carousel PDF is portrait 1080 by 1350, built from the summary block and the article's images. A test checks the page size and that every summary point has a slide.
11. Running `review_article` on the finished demo article reports nothing.
12. Keys never appear in the repo, logs or provenance files. A test scans all of them.
13. No private repo names appear in the package, README or source. The name check runs in CI.
14. CI runs the tests on every push, and a tag publishes to both stores.
15. Batch mode takes a file pattern or a folder, skips dependency, hidden and code folders, shows a dry run before any change, refuses files with uncommitted git changes, and ends with one summary per file. Auto-accept is off by default, with tables on their own switch, and every change it applies unasked is one edit that `undo_change` reverses.
16. The author has used it on three real articles and published them.
17. Every job also works on a Word (.docx) article: the demo article saved from Word goes through every job and reviews clean, undo puts the Word blocks back as they were, and a .docx Draftsman wrote opens without repair in LibreOffice in CI. Shown by `test/word.test.ts`, a recorded run on the demo .docx in Claude Code, and the author opening the result in Word.
18. Every job also works on a Google Doc the user picked in Google's Picker: the demo article as a Doc goes through every job and reviews clean, each picture goes in through the Drive uploader with its share taken off again, and the AI tells the user which pictures need their alt text added by hand. Shown by `test/gdoc-demo.test.ts` and a recorded run on a real Doc in Claude Code ([demo/runs/claude-code-gdocs.md](demo/runs/claude-code-gdocs.md), [#22](https://github.com/owencorpening/Draftsman/issues/22)).

### Any piece of work is done when

- Its acceptance check is written in SPEC.md before the code.
- It has automated tests, and they pass in CI.
- It works from the chat in both VS Code and Claude Code.
- The README covers it.
- Any new network call has a recorded test response.

## Acceptance checks

One list per piece, written before its code or with it. Each list names the tests that hold it.

### Server

- It runs over stdio and agrees protocol 2026-07-28 with a client that asks for it. A client that opens with the older `initialize` handshake is still served.
- It offers the tools built so far, and marks the read-only ones read-only.
- A tool given bad input returns an error the AI can read and act on, and changes no file.

Tests: `test/server.test.ts`

### Image placeholders: `find_slots` and `mark_slot`

- `find_slots` lists every `![description](draftsman:pending)` in a .md, .markdown or .docx file (a Word file through its markdown view), or in a Google Doc picked with `pick_google_doc` (through its markdown view, by the link the tool returned), with its line, column and description, the block that holds it, and the blocks before and after.
- It accepts a title, angle brackets around the link, escaped characters and one level of brackets in the description, and several placeholders on one line.
- It ignores placeholders in fenced code (including a fence that is never closed) and in inline code, and ignores ordinary images and other `draftsman:` addresses.
- `mark_slot` puts one placeholder at the given line as its own block, adds blank lines only where needed, and returns it as `find_slots` would.
- It refuses, and leaves the file unchanged, for: a line that would split a block, a line inside a code block, a line outside the file, an empty or multi-line description, and a file that isn't markdown or Word or doesn't exist.
- It keeps the file's line endings and whether the file ends with a newline.
- A description with brackets or backslashes comes back from `find_slots` unchanged.

Tests: `test/slots.test.ts`, `test/server.test.ts`

### Renderer

- It turns an HTML template into a PNG with an installed Chrome or Edge, or the browser named in `DRAFTSMAN_BROWSER`. With none, it fails with a message saying what to install, and downloads nothing.
- It makes no network requests unless asked to.
- Fonts passed in are embedded. A font that doesn't load is an error, never a silent switch to another font.
- A sample table renders within 8 pixels of its reference image on any machine. Changing one digit in the table fails the comparison.
- The test renders with one pinned Chrome for Testing build and a fixed font setup, so a browser update or a machine's font settings can't change the result. Draftsman itself still uses the installed browser. The pixel comparison runs on Linux only: the fixed font setup is fontconfig's, and on Windows and macOS text is drawn slightly differently. There the render tests still draw every image and check it is a PNG.

Tests: `test/render.test.ts`

### Private names check and CI

- `scripts/check-private-names.sh` fails if any pattern in `PRIVATE_NAMES` (one per line, any case) appears in a file's contents or path, in where a symbolic link points, or in a new commit message, however long. A line that isn't valid UTF-8 is checked too. Files git ignores are skipped; new files that aren't ignored are checked.
- Its output says where a match is, never the matching text or the pattern.
- It fails when `PRIVATE_NAMES` is empty or unset, or holds an invalid pattern, so a missing secret can't pass. It also fails when a file can't be read.
- The patterns are never written into the repo.
- CI runs lint, the type check, the tests and the name check on every push. The name check reads the `PRIVATE_NAMES` repository secret.

Tests: `test/check-private-names.test.ts`; CI: `.github/workflows/ci.yml`

### Images: sources, `search_images`, `check_license` and `place_image`

Source definitions and presets

- Each source is one JSON file: search URL, auth, field map, license map, the download or hotlink rule, credit format, cache time, an optional on-pick URL, and links to the terms its rules came from. A JSON Schema describes the format, and the committed schema matches the code.
- Every definition, preset or the user's own, is checked when the server starts. A bad one stops it with an error naming the file, the field and what is wrong.
- Presets: Wikimedia Commons and Pixabay are on by default. Openverse, The Cleveland Museum of Art, The Metropolitan Museum of Art, a local folder and Pexels are off until the user turns them on. The museums are off because they have only artworks, which would crowd the photos most articles need. Pexels is for people who already have a key. A config that turns a source on or off always wins over the default.
- With no config and no keys, `search_images` returns Wikimedia Commons results.
- Openverse is asked only for licenses that allow commercial use and changes (`license_type=commercial,modification`). `check_license` still runs on every pick.
- Each preset's rules follow its terms as read on Nov 25, 2026 (Openverse and Wikimedia Commons: Dec 23, 2026; The Cleveland Museum of Art: Dec 25, 2026; The Metropolitan Museum of Art: Dec 28, 2026), and cite them: Pixabay images are downloaded, never hotlinked, and its searches are cached for 24 hours. No preset has an on-pick URL, because none of the sources asks for one.

Tests: `test/sources.test.ts`

Keys

- A key comes from an environment variable or the OS keychain. A source that needs a key and has none is skipped with a message saying how to add one, and the other sources still search.
- Openverse takes the user's own free registration, a client ID and secret, and needs none (auth type `client-credentials`). They come from `DRAFTSMAN_OPENVERSE_CLIENT_ID` and `DRAFTSMAN_OPENVERSE_CLIENT_SECRET`, or the keychain accounts `openverse-client-id` and `openverse-client-secret`. They are traded for an access token, kept in memory only, replaced when it has under a minute left, and once if Openverse refuses it early. With no registration, or half of one, searches go without a token. Draftsman never registers for the user.
- Not yet tried against the real service: registering and the token were built from Openverse's API description and tested with a stand-in server.
- No key, registration or token appears in the repo, test recordings, logs, provenance files, the search cache or tool results. A test runs a search and a placement with known fake ones and scans all of them, and scans the repo for anything shaped like a Pixabay or Pexels key or an Openverse secret. Error text from a source is scrubbed before it's cut short.

Tests: `test/keys.test.ts`, `test/registration.test.ts`, `test/no-keys.test.ts`

`search_images`

- It searches the enabled sources and returns candidates with source, title, creator, page and thumbnail links, size, and the license as the source states it. One source failing doesn't stop the others, and a source that fails partway keeps what its earlier queries found.
- An Openverse 429 is reported as the limit it is (without a registration, the daily one), with when it can be searched again and how to register. One reached with a registration whose email isn't verified says to click the link.
- An error a source sends with a 200 answer (`search.error` in its definition, as Wikimedia Commons does when its search is busy) is reported as an error, not taken for no results, and isn't cached. When it says the source is busy, the search is tried again after 5, 10 and 15 seconds before it's reported.
- It takes an optional shape (landscape, portrait, square) and a smallest width and height. A source that can filter by one says how in its definition (`search.filters`, with the page and the date it was read); the rest is filtered by each result's width and height, and more results are asked for to make up for it. A local folder's sizes are read from the image files.
- `leftOut` says how many results of the search used were left out, by source and reason. A result whose size isn't known is left out and counted as that. With no filter there is no `leftOut`, and the requests and results are the same as before filters existed.
- It takes an optional type (photo, illustration, vector). A source that can search by one says how in its definition (`search.types`), and one that has a single type says that (`only`) and isn't searched for the others; it's listed under `skipped`. Any other source is searched all the same, listed under `typeNotFiltered` with the reason, and each of its results is marked `typeUnknown`. Nothing in a result is used to guess its type.
- With no type, Pixabay is asked for photos only, whatever the other filters.
- A repeated search within a source's cache time is answered from the cache.
- Tests use recorded responses only, with keys scrubbed. A request with no recording fails the test, so no test reaches a live API.

Tests: `test/images.test.ts`, `test/registration.test.ts`, `test/search-filters.test.ts`

`show_image_grid`

- Listed only to an app that says it supports MCP Apps (extension `io.modelcontextprotocol/ui`, specification 2026-01-26), decided per request. Every other app gets the same tools and the same results as without it.
- It shows only refs that passed `check_license` in this session and still pass. The others come back under `notShown` with the reason. Showing an image doesn't check it, and `place_image` keeps every check.
- A pick sends the AI one message naming the ref. The page calls no tool, and no title or name from a source goes into the message.
- The page is one self-contained document that may load nothing from the network, by its own content security policy and by the one it gives the app. The server fetches the thumbnails, without any key, and sends them as data in the result's `_meta`, which the MCP Apps specification keeps from the model. One that can't be had shows "No preview".
- Titles, creators and licenses are shown as text, never HTML. Each picture has alt text, and the grid works by keyboard and in light and dark.
- Display terms, read Dec 24, 2026: Pixabay allows its image addresses for "temporarily displaying search results" and asks that users see where images are from; Pexels asks for a prominent link to Pexels and credit for the photographer; Openverse asks that a product say it uses Openverse and isn't endorsed by it; Wikimedia serves thumbnails only in its [standard sizes](https://www.mediawiki.org/wiki/Common_thumbnail_sizes). So each image names its source and creator and links its page, the grid says Draftsman isn't endorsed, and Commons thumbnails are asked for at 330 pixels. Openverse's terms say nothing about thumbnails. Pexels' separate terms page couldn't be read, only its API documentation.

Tests: `test/image-grid.test.ts`, `test/portability.test.ts`, `test/clients.test.ts`

`check_license`

- It passes only when the license is known and allows both commercial use and changes. Unknown or missing licenses, non-commercial, no-derivatives and sampling licenses fail, with the reason. So does a file the source flags as restricted (trademarks, personality rights) or non-free.
- A pass lists what the license still asks for: credit, share-alike, and the source's prohibited uses.
- Each preset's license mapping is tested with at least one pass and one rejection, using recorded results.

Tests: `test/licenses.test.ts`

`place_image`

- It refuses any image that hasn't passed `check_license` in this session, and any image that no search returned.
- It downloads or hotlinks as the source's rule says. A downloaded image goes in an `images` folder beside the article.
- It replaces the placeholder at the given line with the image and its alt text, and adds the credit in the source's format as its own paragraph below.
- It writes a provenance file beside the image: source and terms link, page, original URL, creator, license and its check, credit, alt text, the article and line, the file's hash, and when it was placed.
- It calls the source's on-pick URL where there is one, and records the result. A test source covers this, since no preset has one.
- If a step fails, the article is left unchanged.

Tests: `test/images.test.ts`

Finding the original of a local image whose license is unknown: `find_original`

- It takes a local folder image whose check says `unknown: true`, and refuses any other.
- It fetches the page the image was saved from, once, and takes the page's title (`og:title`, else `<title>`, without a trailing site name) and its links to Wikimedia Commons, Flickr, Unsplash, Pexels, Pixabay and Creative Commons license pages, as leads for the author.
- It searches the enabled sources that have an API by the title's words, or the file's name when there's no page, and fetches each result's thumbnail.
- It compares pictures by a 64-bit difference hash computed in Chrome with the network off. Two pictures are the same when at most 10 bits differ: a resized or recompressed copy matches, a cropped or mirrored one doesn't.
- A match counts as found only if its license passes `check_license`. Matches whose license fails are listed apart, as where the picture lives.
- Nothing is written by a search. With `accept` set to one of that image's found refs, after the author confirmed it, it writes `<image>.json` with the original's license id, version, license URL, title, creator, creator link and page, and a `foundBy` record; an earlier `<image>.json` is kept inside it as `previous`. CreditLine's `.meta.json` is never changed.

Tests: `test/originals.test.ts`

### Tables: `find_tables`, `render_table` and `renumber_figures`

Finding tables

- `find_tables` lists every markdown pipe table with its lines, header, column alignment, rows and the paragraph before it. Tables inside code are ignored. Pipes in inline code, and escaped pipes, stay inside their cell.

Tests: `test/tables.test.ts`

Tables pasted in as pictures (markdown, Word and Google Docs)

- `find_tables` lists, apart from the tables, each picture with no provenance file, sidecar or CreditLine record, and says it can't know whether one is a table. Image spots and pictures Draftsman made or placed aren't in it. Each has the line and number `view_picture` takes. `review_article` goes by the same records, but a credit under a picture settles its question and not this one: a credit says whose the picture is, not what it shows.
- `picture_to_table` replaces a picture on a line of its own with one markdown table the AI typed from it, as one change. It refuses a row whose cell count differs from the header's, and lists cells marked `[?]`. The picture's file is never touched.
- In a Word file the table is a Word table, with an empty paragraph between it and a table right beside it, so Word doesn't join them. A picture that shares its paragraph with text is refused. The writer's picture stays inside the .docx, and the undo history has a copy, because Word drops a picture nothing shows when it saves.
- In a Google Doc, `find_tables` lists each picture whose ID is in no provenance file. `view_picture` gets one from the address `documents.get` gives for it (`contentUri`, good for about 30 minutes to anyone who has it): the request carries no token, goes only to Google's own hosts, and the address never appears in a result or an error. A drawing has no such address, so it is listed with `exists` false. The table goes in as a Docs table in one `batchUpdate`. Google drops the picture with its text, so the writer first puts a copy of its bytes with the undo history, as for Word, and `picture_to_table` refuses, changing nothing, if it can't. Every other edit that takes a user's own picture out of a Doc keeps a copy too, and says so in a note when it can't. Undo uploads the copy again at the size it had; its alt text, cropping, rotation and color changes can't be set through the API, so a note asks the user to add them by hand. Tested on recorded Docs answers and the stand-in, not yet run on Google itself.

Tests: `test/table-pictures.test.ts`, `test/table-pictures-word.test.ts`, `test/table-pictures-gdoc.test.ts`

Rendering

- `render_table` turns one table into a PNG with the installed Chrome or Edge, styled by a style file: colors, font, column alignment and an optional watermark. Bold, italic and code in cells keep their look; links show as their text.
- A neutral default style and a sample brand style ship with it, and the user can name their own in the config. Every style file is checked when the server starts, with an error naming the file and field.
- Rendered tables match reference images within the renderer's tolerance, for both shipped styles.
- In the article, the table is replaced by the image, linked to the sheet when there is one, with alt text and a numbered caption below it ("Figure N. …"). The image goes in the `images` folder beside the article with a provenance file holding the original table, the sheet, the style and the file's hash. If a step fails, the article is left unchanged.
- With a source, a line in the look of a photo credit goes under the caption: `*Source: [name](link)*`, the link optional. The name comes from the user or the article, never from the AI's own knowledge. `set_table_source` writes the same line for a figure already there, without drawing it again.

Tests: `test/render-table.test.ts`, `test/table-source.test.ts`

Google Sheets

- Signing in to Google is a one-time command run in a terminal. It asks only for the `drive.file` permission, uses PKCE with a loopback address, and keeps the refresh token in the OS keychain or an environment variable, never in a file Draftsman writes.
- Google's token endpoint requires the client secret even for Desktop clients using PKCE (found in the first live sign-in, 2026-11-25). Draftsman reads it from `DRAFTSMAN_GOOGLE_CLIENT_SECRET` or the keychain (account `google-client-secret`), never from a file, and sends it on the code exchange and on every token refresh. It is scrubbed from logs and results like a token. When it's missing and Google asks for it, the error says where to put it. The published package carries Draftsman's own client (Decision 6; see Built-in Google client and release).
- With Google signed in, each rendered table gets a new Google Sheet in the user's Drive holding its data, shared so anyone with the link can view it, and the image links to the sheet.
- Without Google, or when creating or sharing the sheet fails, the table still becomes an image, unlinked, and the result says why.
- Tests use recorded responses for the Sheets, Drive and token endpoints. Tokens never appear in files, logs, provenance or tool results.
- Checked live on 2026-11-25 with the real OAuth client: under `drive.file` alone, Draftsman creates the sheet, fills it, and shares it with anyone who has the link.

Tests: `test/google.test.ts`, `test/no-keys.test.ts`

Figure numbering

- `renumber_figures` numbers every caption that starts "Figure N" or "Fig. N", in document order, and updates references in the text ("Figure 3", "Figures 2 and 3", "Figs. 2–4") so they follow their figures. Code is left alone.
- Numbers are in order after a figure is added, moved or deleted, and references still point at the same figures. A reference to a deleted figure is left as it is and reported.
- `render_table` numbers its new caption the same way.
- A source line under a caption (`*Source: …*`) is left as it is: a "Figure 2" in it is a figure of that source.

Tests: `test/figures.test.ts`

### Pull quotes and blockquotes: `get_criteria`, `render_pullquote` and `find_blockquotes`

Criteria

- `get_criteria` returns the criteria text for a job (`pullquotes` now, `lists` later) and says where it came from. The user's own file wins: `.draftsman/criteria/<job>.md` in the project, or a path named in the config. Otherwise the shipped sample in `criteria/` is used.
- The shipped pull-quote sample is plain markdown the user can copy and edit. Draftsman doesn't interpret it; the AI reads it and judges.

Tests: `test/criteria.test.ts`

Rendering a pull quote

- `render_pullquote` takes the article, the quote, and optionally its line. It refuses any quote that isn't word for word in one paragraph of the article. Differences in whitespace, inline markdown (bold, italic, code, link markup) and typographic quote marks, apostrophes and dashes are ignored. Nothing else is: a changed, added or dropped word or punctuation mark is refused, and so is an ellipsis standing in for cut text. The refusal says where the quote stops matching.
- A test feeds altered quotes (a changed word, a dropped word, changed punctuation, an ellipsis, two paragraphs joined) and expects a refusal for each.
- When the quote appears more than once and no line is given, it refuses and lists the lines. A quote longer than the style's limit is refused.
- The image is a PNG in the active style, which gains a `pullquote` section (font, size, width, quote mark, rule color). It matches reference images for both shipped styles.
- The image is placed right after the paragraph the quote comes from. Its alt text is the quote, exactly. It gets no figure number. It goes in the `images` folder with a provenance file holding the quote, its source line, the style and the file's hash. If a step fails, the article is left unchanged.
- Rendering a quote that's already placed as a pull quote is refused.

Tests: `test/pullquotes.test.ts`

Blockquotes

- `find_blockquotes` lists every `>` blockquote with its lines and text, and an attribution line ("— Name") when there is one. Blockquotes inside code are ignored. GitHub alerts (`> [!NOTE]` and the like) are listed as alerts and can't be rendered.
- `render_pullquote` given a blockquote's line replaces that blockquote with its image, styled the same as a pull quote, with the attribution kept below the quote in the image and the full text as alt text.

Tests: `test/blockquotes.test.ts`

### Covers: `render_cover`

- `render_cover` makes a PNG from the article's title (its first level-one heading, or one given), an optional subtitle and an optional photo. The file is exactly the size named.
- Sizes are named in the style's `cover` section, the first `link-preview`, 1200 by 630. The section has defaults, so a style file written before it loads unchanged.
- A photo must already be in the article, and its provenance file must show that it passed the license check and describe that exact file. A missing or unreadable provenance file counts as not passed, and so does an image placed on the user's say-so with its license unknown.
- A credit the license requires is drawn on the cover; any other is returned for the user to add. Share-alike is reported.
- A long title is drawn smaller, then has its longest word broken, and is refused rather than cut off when even small text doesn't fit.
- Text over a photo has a contrast of at least 4.5 to 1 whatever the photo, by a shade solid enough for black and for white. A test measures it in the drawn pixels.
- The cover and its provenance file go in the `images` folder. The article changes only when the user asks for the cover to be placed, under the title, and `undo_change` reverses that.
- Covers match reference images for both shipped styles, with and without a photo and with a long title.

Tests: `test/cover.test.ts`

### Skills

- `skills/` holds one skill per job: `images`, `tables`, `pull-quotes`, `cover`, `lists`, `carousel`, `batch`, `review` and `handoff`.
- Each is a `skills/<name>/SKILL.md` in the open Agent Skills format: `name` matches the folder, lowercase letters, digits and hyphens, at most 64 characters; `description` at most 1024 characters. A test checks every skill.
- Every tool a skill names exists on the server (the `handoff` skill also names two of a Substack server's), and a test cross-checks the two lists, so a renamed tool can't leave a skill pointing at nothing.
- Each skill says when to ask the user before acting. The images skill never places an image that hasn't passed `check_license`; the pull-quotes skill calls `get_criteria` first and offers candidates for the user to pick, never placing one unasked.

Tests: `test/skills.test.ts`

### Packaging

- The server is an npm package, `draftsman`, runnable as `npx draftsman`. The npm name is checked before the first publish (it was unpublished in 2020). `npm pack` contents are tested: the package holds `dist`, `sources`, `styles`, `criteria` and `skills`, and no tests, fixtures, recordings or source maps. The server reads its version from `package.json`. CI installs the packed tarball into an empty folder and lists the tools over stdio.
- The repo is also an agent plugin. `plugin.json` (Agent Plugins 1.0) for VS Code and `.claude-plugin/plugin.json` for Claude Code name the plugin; `skills/` holds the skills; `mcp.json` and `.mcp.json` start the server with `npx -y draftsman@<version>`. A test checks both manifests' required fields, and that every version number matches `package.json`.
- The mark-a-spot keystroke is a small VS Code extension, published to the Marketplace and Open VSX. It needs no AI and no server. Its command asks for a short description and inserts `![description](draftsman:pending)` at the cursor. A test runs the command in a VS Code test instance.

Tests: `test/package.test.ts`, `extension/test/`

### Built-in Google client and release

Built-in client (Decision 6)

- The OAuth client is chosen in this order: `DRAFTSMAN_GOOGLE_CLIENT_ID`, then `google.clientId` in the config, then the built-in client. With none of them, Google is "not set up", and the message names the variable and the config field to set.
- A client ID from `DRAFTSMAN_GOOGLE_CLIENT_ID` or `google.clientId` must be shaped like Google's (`<digits>-<letters and digits>.apps.googleusercontent.com`, as the release script already checks). One that isn't counts as no client: sign-in, the Picker and every Google call stop before a browser opens or Google is asked, with a message naming where the ID was set (not the ID itself) and saying it must be a Desktop app client's, since a Web client gets `redirect_uri_mismatch`. `list_setup` shows Google as not set up, with the same message. Met by `test/google.test.ts` and `test/setup.test.ts` ([#29](https://github.com/owencorpening/Draftsman/issues/29)).
- A client from the environment or the config takes its secret from `DRAFTSMAN_GOOGLE_CLIENT_SECRET` or the keychain, as before. The built-in client always uses its own secret, so a stray `DRAFTSMAN_GOOGLE_CLIENT_SECRET` can't pair with Draftsman's ID.
- The built-in client is read from `google-client.json` at the package root, holding `clientId` and `clientSecret`. The file is generated, git-ignored and never committed, so the repo and CI have no built-in client. A missing file means no built-in client; a file that is present but malformed is an error that doesn't quote its contents.
- `scripts/write-google-client.ts` writes the file from `DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID` and `DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET`. It refuses empty values or an ID that isn't a Google OAuth client ID, and never prints either value.
- `draftsman google-sign-in` and the server both use the same order.
- The built-in secret never appears in logs, tool results, files Draftsman writes or provenance, even when Google echoes it back in an error.
- The no-keys repo scan also looks for anything shaped like a Google client secret (`GOCSPX-`). It checks that `google-client.json` is git-ignored and not tracked, so a generated file in the working folder doesn't fail the scan but a committed one would.
- When the release builds the package, `npm pack` includes `google-client.json`. Outside a release it isn't required.

Tests: `test/google.test.ts`, `test/no-keys.test.ts`, `test/package.test.ts`

Release workflow

- `.github/workflows/release.yml` runs on a version tag (`v*`) and nowhere else. It fails unless the tag matches the version in `package.json` and `extension/package.json`.
- In order: it tests and packages the VS Code extension, so a failure there can't leave npm published alone. Then it writes `google-client.json` from repository secrets, builds, runs lint, the type check, the tests (with the packed-tarball install) and the private names check. Only then does it publish the npm package, with provenance, and the VS Code extension to the Marketplace and Open VSX.
- The Marketplace publish uses Trusted Publishing (`vsce publish --oidc`), so no Marketplace token is stored: the extension job has `id-token: write`, and the Marketplace trusts publisher `owencorpening` from this repository's `release.yml`.
- Open VSX registers a trusted publisher only for an extension that already has a published version. So the first release publishes with the `OVSX_PAT` repository secret. After it, register the trusted publisher on open-vsx.org (`owencorpening.draftsman-mark`, this repository, `release.yml`) and delete the secret. The step uses `OVSX_PAT` when the secret is set, and `ovsx publish --trusted-publishing` when it isn't.
- npm reads its token from the `NPM_TOKEN` repository secret. The Google client comes from `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. None of them is printed, and each is passed only to the step that needs it.
- The extension is tested, packaged once, and that same `.vsix` goes to both stores. `@vscode/vsce` and `ovsx` are pinned dev dependencies of the extension.

- On release day, `npm run release:prepare -- <version>` sets the version in every manifest, lockfile and MCP config, turns the changelog's "Unreleased" into the version, and takes out the README and docs wording that says Draftsman isn't released. It writes nothing if any step can't be applied, and stops on pre-release wording it doesn't know. `test/prepare-release.test.ts` runs it on a copy of the repo on every change, so a docs edit that would break it fails CI that day.

CI: `.github/workflows/release.yml`

### Working in VS Code and Claude Code

- `demo/article.md` is the demo article: three image spots, two tables and a summary block.
- The plugin installs from the repo in VS Code (Copilot agent mode) and in Claude Code, using only the README.
- In each, a recorded run takes the demo article through images, tables and pull quotes. The runs are saved in `demo/runs/` with keys and tokens removed. They are redone before each release.

### Lists: `find_lists`, `apply_change` and `undo_change`

Finding lists

- `find_lists` lists every bullet and numbered list outside code, with its lines, its items (nested items under their parent), and the paragraph before and after it, so the AI can judge it.
- `get_criteria` gains a `lists` job, with a shipped sample in `criteria/lists.md`: when a list is really a table, an argument or a paragraph, and when it should stay a list.

Tests: `test/lists.test.ts`

Changing and undoing

- `apply_change` replaces a range of lines with new markdown, given the exact text it replaces. If those lines no longer match, it refuses and changes nothing, so an edit is never made against a stale reading. Draftsman can't see whether the user accepted; the tool description and the lists skill say to call it only after they have.
- Each change is one edit. `undo_change` reverses the last change on an article: it puts the original lines back where the new text still stands, even if other parts of the file were edited since. If the new text itself was edited, it refuses and says so. Undo goes back through earlier changes one at a time.
- The undo history is kept outside the project, in Draftsman's cache folder, never in the article's folder.

- A `lists` skill calls `get_criteria`, shows each proposed change as before and after, applies only the ones the user accepts, and tells them `undo_change` can reverse it.

Tests: `test/changes.test.ts`, `test/skills.test.ts`

### Carousel: `build_carousel`

The summary block

- The summary is the section under a heading named "Executive Summary", "Summary" or "Key takeaways" (any heading level, also inside a blockquote), up to the next heading, thematic break or the end of the blockquote. The config can name other headings.
- Its points are its bullet items; or else its paragraphs that start with a bold label ("**The Problem:** …"), each with its label; or else its single paragraph, which becomes one point. No summary block is an error that says what to add.

Building

- `build_carousel` writes `<article>-carousel.md` and `<article>-carousel.pdf` beside the article. The deck is Marp markdown, so it can be edited and opened in the Marp tools the user already has.
- Slides: a title slide with the article's title and first image; one slide per summary point, each paired in order with an article image while they last; and a closing slide with the article's link when one is given.
- The PDF is rendered from the deck with Marp's own converter and the installed Chrome or Edge, so it looks like the deck. Every page is portrait, 1080 by 1350 pixels. A test checks the page size, and that there is a slide for every summary point.
- The theme comes from the active style (colors, fonts, watermark). The config can name the user's own Marp theme file instead.
- Running it again after editing the deck builds the PDF from the edited deck and leaves the deck alone; `fromArticle: true` rebuilds the deck from the article.
- Rendered slides match reference images for both shipped styles.

- A `carousel` skill checks the summary with the user before building, and says where the deck and PDF went.

Tests: `test/carousel.test.ts`, `test/skills.test.ts`

### Batch mode and auto-accept: `plan_batch` and `summarize_batch`

Finding the articles

- `plan_batch` takes a folder or a glob (`*`, `**`, `?`, `{a,b}`), relative to the working folder or absolute, and walks the tree for `.md`, `.markdown` and `.docx` files. A single file is also accepted. Word's lock files (`~$…`, `.~lock.…#`) are skipped, and a .docx that can't be read is listed with the refused files, as is one open in Word or LibreOffice (its lock file is beside it), so a batch never starts on a document someone has open. Met by `test/word.test.ts`. It also takes Google Docs by their links, separated by spaces or commas (no git check; each gets a warning that `undo_change` is the only way back). Met by `test/gdoc-jobs.test.ts`.
- It skips `node_modules`, every folder whose name starts with a dot, and code folders: `src`, `lib`, `dist`, `build`, `out`, `vendor`, `target`, `coverage`, `__pycache__`, `venv`, `bower_components`. Carousel decks it made (`*-carousel.md`) are skipped too. A skipped folder named in the pattern's fixed part, before any wildcard, is still walked, because the user asked for it.
- It lists at most 200 articles and says when there were more.

The dry run

- `plan_batch` changes nothing. For each article it lists the work it found: image spots, tables, lists, blockquotes, whether figure numbers are out of order and whether there is a summary block.
- Each article's git state is checked. An article with uncommitted changes, an untracked article and an article git ignores are refused, listed apart with the reason, and left out of the batch. An article in a folder that isn't under git (or with git not installed) stays in, and the plan says plainly that `undo_change` is then the only way back.
- The plan includes the auto-accept settings, so the user sees what will run unattended before saying go.
- It returns a batch id. The plan is kept in Draftsman's cache folder with each article's content hash at planning time.

Auto-accept

- Auto-accept is set per job in `.draftsman/config.json` under `autoAccept`: `pullquotes`, `figures`, `lists`, `images` and `tables`, each `false` unless set. `"autoAccept": true` turns on the first four, never `tables`. It applies only inside a batch run; one article at a time, the skills always ask. A broad request ("make this publish-ready") isn't permission for photos or tables: the skills do the rest, then say in one line how to ask for them and which setting makes it automatic (decided Dec 27, [#106](https://github.com/owencorpening/Draftsman/issues/106)).
- Pull quotes, figure numbering and list fixes may run unattended, because each is one edit that `undo_change` reverses. `render_pullquote` and `renumber_figures` now record that edit in the same history `apply_change` uses.
- Images auto-place only results that pass `check_license`. `place_image` records its edit for `undo_change` too; undo puts the placeholder back and leaves the downloaded file and its provenance in place.
- Tables need `autoAccept.tables` set on its own, because each table makes a Google Sheet anyone with the link can open. `render_table` records its edit for `undo_change`; undo puts the table back but can't delete the sheet, and says so.
- The config is checked like the rest: an unknown job name is an error that names it.

The summary

- `summarize_batch` takes the batch id and gives one entry per article: each change made since the plan through a Draftsman tool, with its job and lines, still undoable with `undo_change`; "no changes" when there were none; and a note when the file changed in some other way since the plan. Each entry also has the article's `review_article` finding count (see Review).

- A `batch` skill calls `plan_batch`, shows the whole plan and waits for the user to say go, runs each job's skill on each article with that job's auto-accept setting, and ends with `summarize_batch`. Each job skill says what it does when auto-accept is on.

Tests: `test/batch.test.ts`, `test/changes.test.ts`, `test/skills.test.ts`

### Review: `review_article`

What it finds

- `review_article` takes an article and lists what's left before publishing. It changes nothing. Each finding has its line, a kind, a one-line message and the tool that fixes it (none when it's a hand edit or the user's call).
- Image placeholders still at `draftsman:pending`. Fixed by `place_image`.
- Placed images, table figures and pull-quote images whose file is missing, whose provenance file is missing, or whose alt text is empty; and placed stock images whose credit, in the source's format as recorded in the provenance, is no longer in the article. An image counts as Draftsman's when it's in the config's images folder beside the article; any other local image is still checked for its file and its alt text.
- Pictures with no visible credit and no record of where they came from (`source-unknown`), in markdown, Word and Google Docs, and a picture whose file isn't the one its record describes. `src/picture-source.ts` decides, for `export_article` too, so the two can't disagree. A credit is a line such as "Photo by …", "Source: …" or a license name, beside the picture, in its caption, or in the two blocks below it. The user says a picture is their own with such a line ("Photo by the author") or, for a file beside the article, with `"license": "own"` in its sidecar. Draftsman never guesses a credit or a license.
- Markdown tables not yet turned into figures. Fixed by `render_table`.
- Apart from the findings, as a suggestion: a table figure with no line under it saying whose data it is. Fixed by `set_table_source`, which can also record that the user wants none. A suggestion isn't in the counts, and an article with only suggestions is ready.
- Figure captions out of order, duplicated, or still numbered "?", and references to a figure that doesn't exist, all read from the same logic as `renumber_figures`, never a copy of it. A table figure with no caption below it is reported too.
- Pull-quote images whose quote is no longer word for word in one paragraph of the article, by `render_pullquote`'s matching rules (whitespace, inline markdown and typographic marks ignored, nothing else). Styled blockquotes are left alone, since their text was replaced by the image. The message says where the quote stops matching.
- Relative links to files that don't exist (a `#fragment` or `?query` is ignored; root-relative links are skipped, since the site's root isn't known).
- With `checkLinks` on (the default), http(s) links that are dead. Each is tried with HEAD, then GET when HEAD answers 405. 404, 410 and a host that doesn't resolve are dead. Timeouts, 5xx and any other answer are reported as "couldn't check", not dead. Each address is checked once per run, at most four at a time, with a 5-second timeout. Links and images in code are skipped. Links in the credit of an image Draftsman placed aren't checked while that credit is still word for word as written: they came from the image source's own answer, and image sites often refuse automated requests (Pixabay answers 403 to every one), so checking them would only ever say "couldn't check". The result counts them as `creditLinksSkipped`.
- It doesn't judge bullet lists, since that needs the AI. The review skill does that with `find_lists` and the user's criteria.
- The finished demo article reviews clean (Definition of done item 11).

The skill and batches

- A `review` skill calls `review_article`, groups the findings by kind, and offers to run the tool that fixes each one. Then it calls `find_lists` and judges each list with `get_criteria` the way the lists skill does. It asks before any change and never edits on its own.
- `summarize_batch` adds each article's finding count, from a review without link checks, so a batch summary makes no network calls.

Link checks in tests use recorded responses only, including recorded DNS failures and timeouts; no test reaches the network.

### Export: `export_article`

- For markdown and Word files, not a Google Doc. The check in real editors ([docs/paste-check.md](docs/paste-check.md)) comes later (#82).
- A Word file is exported from its markdown view, so the page and the list are made the same way. Its pictures come out of the file, byte for byte; one Draftsman put in gets back its own file name, credit and license. What the copy can't carry, or shows another way, is a warning with its place (`src/formats/docx-copy.ts`): comments, footnotes, tracked changes, hidden, superscript or struck-through text, equations, drawings, fields, merged cells, and a picture that is cropped or turned in Word, whose file is the whole one. Fonts, colors, headers and footers are named once, in a note. A numbered list keeps its count after a paragraph in between; a new list starts at 1, whatever Word shows.
- It writes `<article>-export/` beside the article: `<article>.html`, `<article>.md`, `images/01-….png` and so on in the article's order, `image-list.txt`, and `files/` for a CSV or Excel file the article links to. The article isn't changed, nothing is published, no login is kept and no network request is made.
- `.draftsman-export.json` in that folder records each file written and its hash. A later export replaces a file only if the record has it and it hasn't changed since; otherwise it stops, names the file and writes nothing. `plan_batch` skips a folder with that record.
- The page holds its pictures itself and has a policy that allows nothing else: no script, nothing from the web. HTML in the article is shown as text, and HTML comments are left out. A picture used from the web is named in its place, not loaded.
- Warnings are in the answer, in a box on top of the page (which isn't selected when the page is copied) and in the list: a missing or unchosen image, a license that is unknown, a picture with neither a record nor a credit, a file that isn't the one its record describes, a lost credit, a link to a file on the writer's computer, a picture inside HTML. `review_article`'s findings are added, with links not checked. `ready` is true only when there are none of either.
- The `handoff` skill takes the export to a private draft through a Substack MCP server the user set up, using only that server's `upload_image` and `create_draft`, as [substack-mcp](https://github.com/conorbronsdon/substack-mcp) 1.7.0 defines them. It lists what is open, asks once before the first upload, stops without a draft when an upload fails, and never publishes. With no such server, or one with other names or inputs, it gives the steps in [skills/handoff/by-hand.md](skills/handoff/by-hand.md). Draftsman itself holds no Substack login and no Substack address, and `test/handoff.test.ts` keeps it so.

Tests: `test/export.test.ts`, `test/handoff.test.ts`, `test/review.test.ts`, `test/demo.test.ts`, `test/batch.test.ts`, `test/skills.test.ts`

### Word and Google Docs in 1.0 (Decisions 7 and 9)

Word ships in 1.0: every tool takes a .docx as it takes a markdown file. Google Docs ships in 1.0 too (Decision 9, Dec 1, from the Google spike's results). Its reader, writer and image uploader are on main with their own tests, and the tools open a Doc the user picked in Google's Picker ([#21](https://github.com/owencorpening/Draftsman/issues/21)). Every job runs on a Doc, with its files in `.draftsman/gdocs/<document ID>/` and each picture traced back to its file by the ID Google gives it; a recorded run on a real Doc ([#22](https://github.com/owencorpening/Draftsman/issues/22)) comes next. For markdown nothing here changes how 1.0 behaves.

The format layer (`src/formats/`)

- An adapter turns a document into a markdown view: the document as markdown text, a stale-reading version, and a map from each view line to the place in the document it came from. Line numbers in tool results refer to the view, and the AI passes them back as it does now.
- The jobs' finders run on the view unchanged. One `analyze` call returns what every finder finds (image spots, tables, lists, blockquotes, the summary block, figure captions), so a test can compare a .docx or a Google Doc with the matching markdown fixture.
- A job's edit is the view's new text. The layer turns it into line splices, each naming the lines it removes and the lines it inserts, and the adapter applies them to the document. Applying the splices to the old view gives back the new text exactly, for every kind of edit the jobs make.
- An edit against a document that changed since it was read is refused and changes nothing.
- The markdown adapter is the identity: its view is the file's text, each view line maps to the same line of the file, its version is the file's hash, and it writes the job's new text byte for byte. Every existing test passes, and running each job's finder through it gives the same result as on the file.
- Text from a Doc or a .docx that would read as markdown structure where a block starts (a heading, list, blockquote, table, fence or setext marker) is escaped in the view with a backslash, and leading spaces are dropped, so the finders don't see structure that isn't there. An image placeholder is never escaped. Escaping doesn't change what the word-for-word quote check sees.
- `.md` and `.markdown` go to the markdown adapter and `.docx` to the Word adapter. A Google Doc link goes to the Google Docs adapter the server builds around its Google sign-in (`adapterFor` takes it as an argument); without one, as in a batch, a Doc link is refused as one that can't be opened there. Anything else is refused as not an article.

Tests: `test/formats.test.ts`

Word (in 1.0)

- A .docx view maps each line to its paragraph, table or image. `analyze` on a .docx fixture matches the same article in markdown. Met by `test/docx.test.ts`: the demo article read from a Word-made and a LibreOffice-saved `.docx` is the markdown demo line for line, and `features.docx` (formatting, links, soft breaks, typed list markers, pictures, a Word caption, nested lists, tracked changes, merged cells, a quote) reads as `features.md`. A picture shows as `![alt](docx:word/media/…)`.
- Edits keep every part, style and setting Draftsman doesn't touch. An edit is refused when `word/document.xml` changed since the view was read, and when the file is open in Word (its `~$` lock file is present), with a message saying to close it. Met by `test/docx-write.test.ts`: an edit rebuilds only the blocks whose lines changed (every other part of the zip is byte for byte the same, and so is every other paragraph), a rebuilt paragraph keeps the paragraph and run look of the one it replaces, a section break survives its paragraph being taken out, and a stale view, a Word or LibreOffice lock file or a bad picture is refused with the file unchanged.
- What the view can't show is never dropped silently. A rewritten Word paragraph carries its footnotes, endnotes, comments and bookmarks; anything else a rewrite would lose (`hiddenInWord`, `hiddenInDoc`) refuses the edit and names it. Met by `test/writers-words.test.ts`. Not covered: comments in a Google Doc, which the Docs API doesn't return.
- Images are media parts with their relationships and content types; a table image links to its sheet. Captions Draftsman adds are Word captions (Caption style, `SEQ Figure` field), and `renumber_figures` updates plain-text captions and the cached number of `SEQ` fields. Met by `test/docx-write.test.ts`: pictures are sized to the page's text width, a linked picture carries its link, a missing style, numbering part or content type is added, and renumbering after a new caption gives the Word captions new cached numbers while a typed caption stays typed.
- Every tool takes a .docx. Line numbers in results refer to its markdown view. Met by `test/word.test.ts`: the demo article saved from Word goes through every job with the real tools (three images placed from a recorded Pixabay search, both tables made figures, the blockquote styled) and reviews clean with links checked; `apply_change` and a figure made from a table are undone back to the original view; the carousel finds the placed pictures again; `plan_batch` lists a .docx and skips Word's lock file.
- A Word file holds its pictures, so an image goes in only from a source that downloads; a hotlink source is refused with a message saying so. Pictures must be PNG, JPEG or GIF. `place_image` converts a WebP on the way in, with the Chrome or Edge it renders with: to PNG if it was saved without loss or has a see-through part, else to JPEG, at the same size in pixels and with the turn its EXIF asks for made. An animated one becomes its first frame, and the result says so. Both files stay in the images folder, and the provenance file describes the copy under `image` and the original under `image.convertedFrom`. With no browser, or a damaged file, the message says which formats work and what to do, and nothing changes. Met by `test/word-webp.test.ts`. A WebP put in another way, as with `apply_change`, is refused with what to do instead. Each picture Draftsman puts in is named for its bytes (`word/media/draftsman-<12 hex digits>`), so `review_article` and `build_carousel` trace it back to its file and provenance in the images folder. Placeholders stay literal text in the Word file.
- A .docx Draftsman wrote opens without repair in LibreOffice in CI. Met by the "Word files open in LibreOffice" CI job, which runs `test/docx-write.test.ts` with LibreOffice installed: the demo after a job's edits is saved again by LibreOffice and reads back the same.
- Undo restores the original paragraphs, and refuses when the inserted text was edited since. A write returns the blocks it took out (`saved`), the undo history keeps them with the change, and `undo_change` gives them back (`restore`) so each block returns exactly as it was; refusing when the new text was edited is the history's existing check on the view's lines.

Google Docs (in 1.0, Decision 9: reading, writing, the image uploader, opening a picked Doc (#21), every job on a Doc and tracing its pictures (#22, parts A and B) are built; the recorded demo run on a real Doc (#22, part C) comes next)

- A Doc view maps each line to the index range of its paragraph or table, and its version is the Doc's revision ID. `analyze` on a Doc matches the same article in markdown. Met on hand-made samples by `test/gdoc.test.ts`: the demo article as a Doc reads as the markdown demo line for line, and `features.json` (formatting, links, soft breaks, typed list markers, pictures, a caption, nested lists, suggested edits, a merged cell, a quote) reads as `features.md`. A picture shows as `![alt](gdoc:<object id>)`. Docs has no blockquote, so only paragraphs in a named style the user picks as their quote style count as quotes; with none picked there are none. A Doc is fetched with its tabs (`includeTabsContent`) and read from the tab its link names. A link naming no tab, or `t.0`, means the tab the Doc was made with; if that one is gone and several are left, the link is refused with the links of those that are. Every location and range in a request names its tab, since Google applies one that doesn't to the first. Met by `test/gdoc-tabs.test.ts` ([#138](https://github.com/owencorpening/Draftsman/issues/138)), on the stand-in only: no Doc with several tabs has been tried with Google. The samples are written by `scripts/make-gdoc-fixtures.ts` in the Docs API's shape and get swapped for recorded answers from a real Doc; until then the reader is checked against Google's documentation, not Google.
- A Doc is opened only after the user picks it in Google's Picker for desktop apps, under `drive.file` alone. A Doc that wasn't picked gives an error saying how to pick it. No new scope is added. Confirmed in the spike with the Draftsman Desktop client and no API key: the Picker is the usual sign-in address plus `trigger_onepick=true` and `prompt=consent`, the picked Doc comes back as `picked_file_ids` on the redirect beside the code, and `documents.get` reads it under `drive.file`. The Picker API has to be enabled in the client's Cloud project. Built (#21): `pick_google_doc` is the main way in, since the AI is the interface. It opens the Picker in the browser through the same loopback sign-in as `google-sign-in` (offering only Docs, `mimetypes=application/vnd.google-apps.document`), waits for the redirect, stores the new refresh token as a sign-in does, and returns the picked Doc's link, document ID and title (read with `documents.get`). For an AI app that can't open a browser, `npx draftsman google-sign-in --pick` does the same from a terminal and prints the link. The server registers the Google Docs adapter with the Google client's `docs()` and the `Google` class as its picture drive. A Doc Google answers 403 or 404 for on reading gets an error saying to pick it with `pick_google_doc` first; a 403 saying the Docs API is switched off keeps Google's own message; not signed in gets the sign-in message, before any call to Google. Met by `test/gdoc-picker.test.ts`, which replays the Picker redirect and `documents.get` answer recorded in the spike: the picked Doc's link and title come back, the refresh token is stored, `find_slots` then opens the link through the server, and no token, code or client secret appears in a result or a log line. The 403 and 404 answers for a Doc that wasn't picked are in Google's error shape, not recorded from Google. AI apps stop waiting for a tool after a time of their own, as short as a minute (the MCP SDKs' default), and a pick can take longer (#25). So each `pick_google_doc` call waits at most 45 seconds and then answers `status: "waiting"`; the next call keeps waiting on the same pick, with no new browser window, and a pick that finished between calls is returned by the next one. While it waits, a call sends progress every 10 seconds when the AI app asked for progress, for apps that start their timeout again on it. The whole pick still ends after 5 minutes.
- Each edit is one `batchUpdate` sent with the revision it was read at, so Google refuses it if the Doc changed. Built and tested on a stand-in: `writeGdoc` reads the Doc fresh, refuses a stale view, sends one batch with `requiredRevisionId` and reads the Doc back; `test/gdoc-write.test.ts` runs the same job edits as the Word tests and every kind of block from scratch through `test/fake-docs.ts`, an in-memory Doc that counts indices as the Docs API does and refuses what Google documents as invalid (text outside a paragraph, the body's last newline, the newline before a table or section break, half a table) and drops the characters Google drops. `test/gdoc-beside.test.ts` checks what stands beside an edit, with random Docs and edits too. Blocks that still read the same are untouched; a rebuilt paragraph keeps the paragraph and text look of the one it replaces; a block taken out comes back with its own look for undo; a changed list is written again as one list; a new table's first row is pinned as its header. The stand-in is checked against the samples, not Google, so the recorded runs from the spike (piece 4) are what confirm it. Confirmed on Google in the spike (piece 4, `scripts/spike-gdoc.ts`): every recorded batch reads back as `writeGdoc` returned it, and `test/gdoc-recorded.test.ts` replays each one on the stand-in from the Doc Google started with and expects the Doc Google gave back. The spike found that Google refuses `pageBreakBefore` on a paragraph in a table, so the writer leaves it out there and the stand-in refuses it as Google does; that a new Doc's one empty paragraph is written into, not left above the article; and that Google answers a stale revision with a 400 ("The required revision ID … does not match the latest revision"), which `writeGdoc` turns into the same stale-view error as its own check.
- Known limits, from the Docs API: a picture Draftsman inserts has no alt text, since no request sets it (confirmed in the spike: Docs keeps alt text in the picture's `description`, which the reader shows, and its editor has no title field), so the user adds it by hand; a list's levels are all numbered or all bulleted, since a new list comes from one preset and the API can't change a level's glyph, so a bullet nested under a numbered item reads back numbered. (Confirmed in the spike. Making the nested item a one-item bulleted list of its own looks nested in Docs, but Google turns its leading tab into an indent at level 0, so it reads back as a separate list; the writer doesn't use it.)
- Images are uploaded to the user's Drive and inserted with `insertInlineImage`; a table image links to its sheet. The spike found the way: upload under `drive.file`, share it with anyone who has the link, insert it from `https://drive.google.com/uc?export=view&id=<file id>`, then take the share off again. Google keeps its own copy, so the picture stays in the Doc; a link on a picture is set with `updateTextStyle` over its one index. Built as the Drive image uploader (`src/drive-pictures.ts`), used by the Google Docs adapter (`src/gdoc-adapter.ts`), which every job that places a picture writes through: each new local picture goes into a "Draftsman images" folder in the user's Drive (made once; under `drive.file` Draftsman sees only its own), is shared and inserted from its Drive address, and the share comes off after the batch, or after Google refuses it. A picture from a hotlinking source is inserted from its own address, with no upload. `place_image` converts a WebP first, as it does for a Word file: the copy goes to Drive and into the Doc, and both files and their record are kept in the Doc's images folder. Met by `test/gdoc-webp.test.ts`. Any other picture that isn't PNG, JPEG or GIF, or a WebP put in another way, is refused before anything is uploaded. Calls use the signed-in Google client and its token, as the sheets do. Met by `test/drive-pictures.test.ts` on a stand-in Drive and the Docs stand-in: the calls go upload, share, batch, unshare; a failed upload or share sends no batch and changes nothing; a failed unshare still inserts the picture and reports the share left on; a refused batch still takes the shares off. The write's result carries notes for the AI: each new picture's alt text, which the user adds by hand, and any share left on, which the user turns off in Drive; every tool that edits an article passes them on.
- Every job opens a Doc by its link, the way it opens a file by its path. A Doc goes by one name, `https://docs.google.com/document/d/<id>/edit`, whichever link or bare ID it was given as (any tab but the first goes by that link with `?tab=<tab id>`, and has a folder of its own in the Doc's): its undo history and the notes its writes return are kept under that name, so `undo_change` reverses a change made through any form of the link. Its own files go in `.draftsman/gdocs/<document ID>/` in the working folder, where a file's would go beside it: pictures and their provenance in its images folder (which the uploader reads from), and the carousel deck and PDF, named from the Doc's title. A provenance file names its Doc by that link. `plan_batch` takes Docs by their links, separated by spaces or commas, with no git check: each is listed with git state `google doc` and a warning that `undo_change` is the only way back for it. Met by `test/gdoc-jobs.test.ts`, through the server against a stand-in for Google built on `test/fake-docs.ts`.
- A Doc's view shows a picture as `gdoc:<object ID>`, an ID Google makes up, so each picture is traced by it. The writer reads the ID Google gives each inserted picture from batchUpdate's replies (`replies[i].insertInlineImage.objectId`, as recorded in the spike's `e3-insert.json`), and the adapter adds it to the picture's provenance file under `image.gdocObjectIds` (`src/gdoc-pictures.ts`). `review_article` finds a Doc picture's provenance by it, so the credit, figure caption and pull quote checks run on a Doc as on a file; a picture with no provenance is the user's own and isn't flagged. A Doc picture with no alt text is reported as something to add by hand in Docs (right-click, Alt text), quoting the alt text from its provenance, with no fixing tool: an edit to its markdown would insert the picture again, still without alt text. Once the user adds it, Docs keeps it as the picture's description, which the reader shows, and the finding goes. `build_carousel` finds a placed photo again as its file. An undo that puts back a picture no longer in the Doc uploads it again from its file and records the new ID beside the old; one Draftsman has neither a file nor a kept copy of is refused, changing nothing. Met by `test/gdoc-jobs.test.ts`. Seen from Google itself in the recorded demo run ([demo/runs/claude-code-gdocs.md](demo/runs/claude-code-gdocs.md)): `documents.get` drops a deleted picture from `inlineObjects`, as the stand-in does, and an undo uploads it again and records its new ID.
- The demo article as a Doc goes through every job end to end. Met by `test/gdoc-demo.test.ts`, the Doc twin of `test/word.test.ts`, through the server against the stand-in: three images placed from a recorded Pixabay search, both tables made figures, the blockquote styled, with the quote style set to Heading 6. Review then finds only the six pictures' alt text to add by hand; with it added, it reviews clean with links checked. Each picture's share by link is taken off again, every file goes in the Doc's folder, the carousel finds the pictures, and `apply_change` is undone back to the original view.
- A Doc's quote style is set in the config as `google.quoteStyle`, by the name Docs shows (`"Heading 6"`) or the API's (`"HEADING_6"`): Title, Subtitle or a heading, never normal text. Paragraphs in it read as a blockquote, and a quote written to the Doc goes in it. Without it nothing in a Doc is a quote, and writing one is refused. A name outside the list is refused when the config is read, naming the ones allowed. Met by `test/gdoc-demo.test.ts` ([#28](https://github.com/owencorpening/Draftsman/issues/28)).
- A connection that closes before its answer arrives (undici's bare "terminated") is a network failure like any other, and the error says which call it was: the image download (naming its host), the picture upload to Drive, sharing or unsharing in Drive, or the edit to the Doc. A failure before the article is written says nothing was changed. A cut upload adds that a copy may be left, unshared, in the Drive folder. A cut edit says Google may have made it, so the Doc is read again before trying again: undo has no record of an edit whose answer never came. Met by `test/http.test.ts` and `test/gdoc-demo.test.ts` ([#30](https://github.com/owencorpening/Draftsman/issues/30)).
- Tests use recorded responses for the Docs, Drive and Picker endpoints. Tokens never appear in files, logs, provenance or results.

## Not in version 1

- A paid tier inside Draftsman. Draftsman stays free. The Accessibility and Brand Pack for the side panels is sold separately from 1.0 and unlocked by a signed key checked in the panel, with no server ([docs/pack-license.md](docs/pack-license.md)). Only the sale uses one: a page on Cloudflare's free plan that gives the buyer their key ([docs/pack-sales.md](docs/pack-sales.md)).
- Unsplash. Its terms rule out downloading and need app approval.
- Image editing, or hosting images anywhere.
- Image generators and the git destination. They come in version 2 (Decision 8); see [Version 2](#version-2).
- Posting to Substack, LinkedIn or anywhere else. It prepares files; the user publishes.
- A chat window of Draftsman's own.

## Version 2

Planned after 1.0 (Decision 8). These are the design notes as written for 1.0, kept for when the work starts. The git destination and the image generator are built, and both are switched off: no tool or setting reaches them.

- **Image generators.** When stock fails, the AI writes a prompt in the user's style (the style file's `promptStyle`) and Draftsman generates the image if the user has set up a generator. Generators use the same generic approach as image sources, starting with OpenAI-style image endpoints, always on the user's own key. Built Dec 25 behind the door, like the git destination: `src/image-generator.ts`, with the design in [docs/image-generator.md](docs/image-generator.md).
- **Git destination.** Images go to a folder in the writer's project by default. An optional destination pushes images to a git repo the user owns and uses its public file links, for platforms that take image links. Built Dec 24 behind the door, as Decision 7 did for the format adapters: `src/git-destination.ts`, with the design in [docs/git-destination.md](docs/git-destination.md).
- **Tools.** `style_prompt` writes a generation prompt in the chosen style, and `generate_image` generates through a generator the user has set up. `list_setup` also shows which generators and destinations are set up and ready.

## Milestones

The wider scope moves the first release to mid-January.

| Week of | Done means |
| --- | --- |
| Dec 1 | New repo with SPEC.md, server skeleton, image placeholders, the renderer, CI and the name check |
| Dec 8 | Images: sources, license check, placing, credits and provenance |
| Dec 15 | Tables as clickable figures linked to new Google Sheets, and figure numbering |
| Dec 22 | Pull quotes and blockquotes, skills and plugin packaging, working in VS Code and Claude Code |
| Dec 29 | Lists and the carousel |
| Jan 5 | Review, batch mode and auto-accept, use on three real articles |
| Jan 12 | Listing and first release. Release blocker: Google's basic (brand) verification of the Draftsman OAuth client has passed, with its home page, privacy policy and consent screen. LinkedIn post after. |

## Decisions (Nov 25)

1. The name stays Draftsman, though it now covers more than images. A Marketplace and Open VSX name check comes before the first publish.
2. Version 1 promises VS Code and Claude Code. Cursor and the other apps that work are best effort: supported if they run it, but not tested before each release.
3. Google sign-in uses its own OAuth client, a Desktop app client named Draftsman, published to Production. In Testing, Google ends every sign-in after seven days.
4. (superseded by Decision 11) Image search, the license check and the provenance record are built as a separate open-source library inside the Draftsman repo, with its own folder, public interface, tests and README. Draftsman uses it like any other caller, so other tools can use it too, and it could be sold on its own later. It ships with the January release, and the release date doesn't move. Built Dec 21: `src/imagelib/`, with its public interface in `index.ts`, its README there and its tests in `test/imagelib/`. ESLint fails CI if any other code reaches past `index.ts` or the library reaches outside its folder. It isn't published as its own package yet.
5. (Nov 27) Batch mode and auto-accept are in version 1. A new tool takes a glob or a folder, walks the tree and lists the markdown articles it would touch, skipping `node_modules`, dot folders and code folders. Auto-accept is a per-job setting in `.draftsman/config.json` that the skills read, off by default. Pull quotes, figure numbering and list fixes may run unattended, since each is one edit that `undo_change` reverses. Images auto-place only results that pass `check_license`. Tables need their own switch, because each one makes a Google Sheet anyone with the link can open. Every batch run starts with a dry run of the whole plan, refuses files with uncommitted git changes (and says plainly when a folder isn't under git), and ends with one summary of what changed in each file. The Jan 12 date doesn't move.
6. (Nov 27) Draftsman 1.0 ships with its own Google client built in, so users sign in without a Google Cloud project of their own. The release workflow writes the Draftsman Desktop client's ID and secret into the published package from repository secrets; they are never committed. Google says desktop-app secrets can't be kept confidential, and PKCE protects each sign-in. `DRAFTSMAN_GOOGLE_CLIENT_ID` and `DRAFTSMAN_GOOGLE_CLIENT_SECRET`, or the config, still override the built-in client.
7. (Nov 29) Version 2 runs every job on a Google Doc and on a Word (.docx) file as well as on markdown, on the same core. Each format gets an adapter that turns the document into a markdown view with a map back to the document; the existing finders run on the view, and the job's edit goes back through the adapter as the format's own edit. Google Docs are edited with the Docs API directly, not through a separate Docs MCP server, because the word-for-word, stale-reading and undo checks have to run on the same reading Draftsman edits. A Doc is opened only after the user picks it in Google's Picker for desktop apps, which works under `drive.file` alone, so the consent screen and Google's verification don't change. Word files are edited on the user's computer as OOXML, with no add-in. The port is built behind the door: adapters land on main as code the server doesn't use, and the tools accept a Doc or a .docx only after 1.0 is tagged. The Jan 12 date doesn't move. Amended Nov 29: Word moves into 1.0. The tools take a .docx from 1.0, because Word needs no Google permission or verification. Google Docs stays behind the door until the Google test (piece 4) settles how a Doc is opened, so it can't move the Jan 12 date. Amended Dec 1: Google Docs moves into 1.0 as well (Decision 9).

8. (Nov 30) Image generators and the git destination (pushing output to a git repo the user owns) move from 1.0 to version 2. Their design notes stay in [Version 2](#version-2). Word stays in 1.0. The Jan 12 date doesn't move.

9. (Dec 1) Google Docs ship in 1.0, on Jan 12, alongside markdown and Word. The Google spike (piece 4) settled what kept them out: a Doc opens through Google's Picker for desktop apps under `drive.file` alone, the writer's batches read back from Google exactly, and pictures go in through Drive (upload, share by link, insert, unshare) with Google keeping its own copy. The limits Google sets stay and are told to the user: a picture inserted through the API has no alt text, so the user adds it by hand, and a list's levels are all numbered or all bulleted. Still to build for 1.0: opening a picked Doc (#21) and every job on a Doc (#22). The Jan 12 date doesn't move.

10. (Dec 21) CC BY-SA images keep passing the license check in 1.0. The license allows commercial use and changes, which is the check's rule. A pass lists the share-alike obligation beside the credit ("a changed version of the image must be shared under the same license"), and the images skill tells the user, so an author who crops or edits such an image knows the edit carries the same license.

11. (Dec 31, 2026) Supersedes Decision 4. `src/imagelib/` is part of Draftsman and is covered by the same all-rights-reserved license. It is not a separate open-source library.

## Sources

- [VS Code: AI extensibility overview](https://code.visualstudio.com/api/extension-guides/ai/ai-extensibility-overview), read Nov 25, 2026
- [VS Code: chat participants (deprecated)](https://code.visualstudio.com/api/extension-guides/chat), read Nov 25, 2026
- [VS Code: MCP developer guide](https://code.visualstudio.com/api/extension-guides/ai/mcp), read Nov 25, 2026
- [MCP: client concepts, 2026-07-28](https://modelcontextprotocol.io/docs/2026-07-28/learn/client-concepts)
- [MCP blog: the 2026-07-28 specification](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
