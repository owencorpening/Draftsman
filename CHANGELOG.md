# Changelog

## Unreleased

Short notes for 1.0, with the known limits: [docs/release-notes-1.0.md](docs/release-notes-1.0.md). Every tool, with an example: [docs/tools.md](docs/tools.md).

**Articles**

- Every job works on a markdown file, a Word file (`.docx`) and a Google Doc, except `export_article`, which doesn't take a Doc. `read_article` gives the AI the text, and `view_picture` a picture in it, so alt text can say what it shows.
- Word files: only the paragraphs that change are written. Footnotes, comments and bookmarks stay at their words, and a change that would lose something markdown can't show, such as a tracked change or an equation, is refused with the reason. A picture you undo or replace leaves the file, so nobody can unzip it and find a photo you turned down.
- Word files made by other programs: quotes from LibreOffice and pandoc are read as quotes, and files whose parts have other names inside than Word's usual ones open. A password, an old `.doc`, a `.docm` and Strict Open XML are refused with how to save a copy that works ([what was tried](docs/getting-started/word.md#writing-for-draftsman-in-word)).
- Google Docs: `pick_google_doc` opens Google's file picker in your browser, and Draftsman can open only a Doc you picked. `npx draftsman google-sign-in --pick` does the same from a terminal. One Google permission, `drive.file`. On Windows, signing in works in tests, but nobody has signed in to Google there yet ([#162](https://github.com/owencorpening/Draftsman/issues/162)). Each edit is refused if the Doc changed since it was read. Pictures go through a "Draftsman images" folder in your Drive, shared by link only while Google copies them; if unsharing fails, you're told which file. Docs takes no alt text from Draftsman, so you're told what to add by hand.
- Google Docs with tabs: give your AI a tab's link and Draftsman works in that tab. Each change says which tab it went in.
- Google Docs has no quote style, so name the one you use, such as `"google": { "quoteStyle": "Heading 6" }` in `.draftsman/config.json`.
- `apply_change` makes one accepted change and `undo_change` takes changes back, one at a time.
- If your computer, the disk or the AI app stops in the middle of a job, your article is the old one or the new one, never half of one, and `undo_change` still works. A full disk or a read-only folder gives a plain message and changes nothing. With the same article open in two AI apps, the second is told that it changed.
- Reports of hundreds of pages work. The AI gets long lists in parts that say so, instead of an answer its app may cut. `review_article` checks links at many sites at once, at most 3 at any one, and stops in time for your AI app, saying how many are left ([times](docs/long-articles.md)).
- Safer with files other people send you: a Word file built to fill your memory is refused with the reason, and an article can't get a picture from outside its folder or the working folder read, exported or uploaded, not even through a link ([the limits](docs/untrusted-files.md)).

**Images**

- `search_images` searches Wikimedia Commons, which needs no key, and Pixabay with your own free key. Openverse, Pexels, The Cleveland Museum of Art, The Metropolitan Museum of Art and a folder of your own are off until you turn them on. You can ask for a shape, a smallest size, or photos, illustrations or vector graphics, and the AI is told what was left out and why.
- `check_license` passes only a license that clearly allows commercial use and changes. An image of yours whose license is unknown goes in only when you say yes to that one, never in a batch, and `review_article` keeps listing it.
- `place_image` saves the image with a record of its source and license, and writes the credit and alt text. With a caption it becomes a numbered figure ([#100](https://github.com/owencorpening/Draftsman/issues/100)). For Word and Google Docs a WebP picture is converted to PNG or JPEG.
- `show_image_grid` shows the candidates as pictures to click, in apps that support MCP Apps ([#83](https://github.com/owencorpening/Draftsman/issues/83)). Not yet tried in the real apps.
- Your own image folder: your AI asks where it is and `set_image_folder` saves the answer. It reads a license file beside each image, or one saved by [CreditLine](https://github.com/owencorpening/oat-creditline), and takes Unsplash, Pexels and Pixabay photos. `find_original` looks for where an image of unknown license came from.
- Openverse allows only a few searches a day without a registration, so you can add your own free one. Tested with a stand-in server, not yet the real service.

**Tables and figures**

- `render_table` turns a table into a styled image with a numbered caption and, if you give one, a source line ([#101](https://github.com/owencorpening/Draftsman/issues/101)). `set_table_source` adds that line later. In Word and Google Docs, text is the same size in every table figure.
- Signed in to Google, the table's data also goes into a new Google Sheet that anyone with the link can view, with your brand's color and font, number formats, a filter, a chart and a tab that says where the table comes from.
- `save_table` saves a table as CSV or an Excel workbook, with no Google account.
- `picture_to_table` puts a real table in place of one pasted in as a screenshot, after you've checked the numbers ([#102](https://github.com/owencorpening/Draftsman/issues/102)). Not yet tried on a real Google Doc.
- `renumber_figures` puts captions back in order and updates mentions such as "see Figure 2".

**Pull quotes, lists, covers and carousels**

- `render_pullquote` styles a quote that is word for word from your article. `find_lists` finds lists that may read better as something else. Your own rules for both go in `.draftsman/criteria/`.
- `render_cover` makes a header or link-preview image, with the photo's credit drawn on it when the license requires one ([#84](https://github.com/owencorpening/Draftsman/issues/84)).
- `build_carousel` makes a portrait slide deck and PDF from the article's summary.

**Checking and publishing**

- `review_article` lists what's left before you publish, including a picture with no credit ([#103](https://github.com/owencorpening/Draftsman/issues/103)), a credit left behind by a removed picture, and dead links. With no internet connection, links are reported as not checked.
- `export_article` makes a copy of a markdown or Word article to publish from: a web page to paste from, the images in order, and a list of where each goes ([#82](https://github.com/owencorpening/Draftsman/issues/82)). It names what the copy can't carry. What each site's editor keeps isn't known yet ([docs/paste-check.md](docs/paste-check.md)).
- The `handoff` skill takes that copy to a private Substack draft through a Substack MCP server you already have, or gives the steps by hand. It never publishes. Tested with a stand-in server only.
- `plan_batch` and `summarize_batch` run the jobs over a folder or several Docs, with a dry run first. Changes without asking are off until you turn them on; tables have their own switch. After a batch that was stopped, `plan_batch` says what was done and what wasn't, and goes on from there.
- "Make this publish-ready" doesn't add photos or turn tables into figures unless you ask for them, or turn them on for a batch ([#106](https://github.com/owencorpening/Draftsman/issues/106)).

**Setup**

- On a Node older than 22.12, `npx draftsman` says in one line which version it needs. Draftsman is tested on Node 22.12.0, the newest 22 and the newest release.
- The VS Code extension marks an image spot with one keystroke (Ctrl+Alt+Shift+I, or Cmd+Alt+Shift+I on a Mac), also in a new file you haven't saved yet, and leaves your cursor where it was. In a read-only file, or one that isn't markdown, it says why it can't.
- Works in any app that starts a local MCP server. [docs/works-with.md](docs/works-with.md) has the setup for each and how far it's checked.
- On Windows, `npx draftsman save-key pixabay` keeps an image key, encrypted by Windows for your account; the Google sign-in is kept the same way. `remove-key` forgets either.
- A [troubleshooting page](docs/troubleshooting.md): the messages you may see while setting up, what to do on Linux, macOS and Windows, and where the logs are.
- [How to take Draftsman out again](docs/removing-draftsman.md): what it leaves on your computer and in Google, and which files to keep.
- [What Draftsman contacts](docs/network.md): every address, when, what is sent and what switches it on. Starting Draftsman and reading a file contact nothing.
- The Chrome or Edge that draws your pictures can't reach the internet while it does. Before, Chrome asked Google's servers for updates and the like each time it started.
- `list_setup` shows which image sources, styles and sign-ins are ready. `npx draftsman --help` and `--version` work in a terminal.
- `set_brand` saves your colors, fonts, spacing and caption style in `.draftsman/brand.json` ([docs/brand-profile.md](docs/brand-profile.md)).
- `DRAFTSMAN_FOLDER` sets the working folder, for apps that can't start Draftsman where you write.
- Draftsman finds Chrome, Edge or Chromium, including Snap and Flatpak installs on Linux. If it can't start one, it says why and changes nothing.
- License: all rights reserved. Versions up to commit 856c7fd stay under the MIT License.

**Built, not offered yet**

- A side panel in Word ([its guide](docs/getting-started/word-panel.md)): six checks of the open document, and the list `sync_panel` leaves in the file. It works by keyboard and with a screen reader. When something fails, it says what to do next. Contrast follows colors from styles, table styles and the theme, and says when it can't tell. Contrast and alt text are checked in headers, footers, footnotes, endnotes, comments and text boxes too, and each finding says where it is. Missing alt text is also found on grouped pictures, drawn shapes, ink and pictures in an old Word format; you add it in Word ([#151](https://github.com/owencorpening/Draftsman/issues/151)). [What the checks cover of WCAG 2.2](docs/accessibility-coverage.md). A paid pack, not on sale, adds one-click fixes and alt text approval ([docs/pack-license.md](docs/pack-license.md)).
- A page that gives a buyer of the pack their license key right after paying, and the same key if they come back ([docs/pack-sales.md](docs/pack-sales.md)). Tested with Stripe test purchases only. It works by keyboard, with scripts off and at 200% text, and each page without a key says what to do next.
- The start of a side panel in Google Docs ([panels/gdocs](panels/gdocs/README.md)).
- A package Claude Desktop installs on a double-click, and an entry for the MCP registry ([docs/claude-desktop-package.md](docs/claude-desktop-package.md)).

What `undo_change` can't take back, so you clean it up by hand if you want it gone:

- **A table's Google Sheet.** Undo puts the table back in the article, but the Sheet stays in your Drive, still viewable by anyone with its link. Delete it in Drive.
- **An image's files.** Undo puts the placeholder back, but the downloaded image and its provenance file stay in the images folder beside the article (for a Google Doc, in `.draftsman/gdocs/<document ID>/`).
- **A Google Doc picture's copy in Drive.** It stays in the "Draftsman images" folder in your Drive, unshared.
- **Anything done outside Draftsman's tools.** Undo goes only through changes Draftsman recorded; your own edits since are left as they are, and it refuses if you edited the text the change wrote.
