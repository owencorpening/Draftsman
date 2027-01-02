<!-- Written by npm run tools-page from src/server.ts and scripts/tools-page.ts. Don’t edit it here. -->

# Draftsman’s tools

Draftsman gives your AI app 32 tools. You don’t call them yourself: you ask for something in your own words, and the AI picks the tool. This page is for looking up what a tool does, what it needs and what it can change. To get started, see the [guides](README.md).

Every example here is run on the [demo article](../demo/article.md) by Draftsman’s tests, which also check what each tool changes and which services it uses. The people and numbers in the demo are made up.

## The article

Most tools take an article. It can be:

- a markdown file (`.md` or `.markdown`) or a Word file (`.docx`), by its full path or its path from the working folder, the folder your AI app has open
- a Google Doc, by the link [`pick_google_doc`](#pick_google_doc) gives

Two things hold for every tool:

- **With a Google Doc, the tool goes through Google**, to read the Doc and to change it, even if its network line says none. A Doc’s pictures and other files go in `.draftsman/gdocs/` in the working folder. A picture going into a Doc is uploaded to your Google Drive first, and shared by link only until Google has copied it.
- **Pictures are drawn on your computer**, by the Chrome or Edge you have installed, with its network access off ([what Draftsman contacts](network.md)).

This page covers what Draftsman itself does. Your AI app also sends what it reads to its own model.

Line numbers are lines of the article as markdown. For a Word file or a Google Doc they’re for the AI’s use: it tells you the place in words.

Under each tool, “What it is” gives the tool’s own words, which are written for the AI.

## What each tool can change

A dash means never. “Only if asked” means one of the tool’s inputs has to say so.

| Tool | Article file | Google Doc | Other files | Google Sheet | Network, with a file |
| --- | --- | --- | --- | --- | --- |
| [`list_setup`](#list_setup) | – | – | – | – | – |
| [`set_image_folder`](#set_image_folder) | – | – | writes them | – | – |
| [`pick_google_doc`](#pick_google_doc) | – | – | – | – | Google |
| [`read_article`](#read_article) | – | – | – | – | – |
| [`view_picture`](#view_picture) | – | – | – | – | – |
| [`find_slots`](#find_slots) | – | – | – | – | – |
| [`mark_slot`](#mark_slot) | changes it | changes it | – | – | – |
| [`search_images`](#search_images) | – | – | – | – | Your image sources |
| [`check_license`](#check_license) | – | – | – | – | – |
| [`show_image_grid`](#show_image_grid) | – | – | – | – | Your image sources |
| [`place_image`](#place_image) | changes it | changes it | writes them | – | The image’s source |
| [`find_original`](#find_original) | – | – | only if asked | – | Your image sources and the page it came from |
| [`find_tables`](#find_tables) | – | – | – | – | – |
| [`picture_to_table`](#picture_to_table) | changes it | changes it | – | – | – |
| [`render_table`](#render_table) | changes it | changes it | writes them | makes a new one | Google, if signed in |
| [`set_table_source`](#set_table_source) | changes it | changes it | writes them | – | – |
| [`save_table`](#save_table) | only if asked | – | writes them | – | – |
| [`renumber_figures`](#renumber_figures) | changes it | changes it | – | – | – |
| [`find_blockquotes`](#find_blockquotes) | – | – | – | – | – |
| [`get_criteria`](#get_criteria) | – | – | – | – | – |
| [`render_pullquote`](#render_pullquote) | changes it | changes it | writes them | – | – |
| [`render_cover`](#render_cover) | only if asked | only if asked | writes them | – | – |
| [`find_lists`](#find_lists) | – | – | – | – | – |
| [`apply_change`](#apply_change) | changes it | changes it | – | – | – |
| [`undo_change`](#undo_change) | changes it | changes it | – | – | – |
| [`review_article`](#review_article) | – | – | – | – | The article’s links |
| [`set_brand`](#set_brand) | – | – | only if asked | – | – |
| [`sync_panel`](#sync_panel) | changes it | – | only if asked | – | – |
| [`export_article`](#export_article) | – | – | writes them | – | – |
| [`build_carousel`](#build_carousel) | – | – | writes them | – | – |
| [`plan_batch`](#plan_batch) | – | – | – | – | – |
| [`summarize_batch`](#summarize_batch) | – | – | – | – | – |

## Setting up

### list_setup

Shows which image sources, styles and Google sign-in are ready, and how to fix one that isn’t. It never shows a key.

**Needs:** nothing.

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “What’s set up in Draftsman?”
>
> **What comes back:** Ready: Local folder and Pixabay. Off: The Cleveland Museum of Art, The Metropolitan Museum of Art, Openverse, Pexels and Wikimedia Commons. Style: Neutral. Google: not signed in.

### set_image_folder

Remembers where you keep your own images, so image search looks there too.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `folder` | text | none; give this or `none` | The folder, as the user gave it: absolute, ~/…, or relative to the working folder. |
| `none` | yes or no | no | The user has no image folder: turn the local source off. |

- **Writes files:** your settings, `.draftsman/config.json` in the working folder: only the image folder in them.
- **Network:** none.

> **You ask:** “My pictures are in the pictures folder.”
>
> **What comes back:** The image folder is on, and set to “pictures”.

### pick_google_doc

Opens Google’s file picker in your browser, so you can choose the Google Doc to work on. Draftsman can open only a Doc you picked this way. For a Doc with more than one tab, it gives each tab’s own link, and Draftsman works in the tab whose link it gets.

**Needs:** nothing.

- **Changes:** saves your Google sign-in in your computer’s keychain. The Doc itself isn’t changed.
- **Network:** Google: the sign-in, the picker, and the Doc’s title.

> **You ask:** “Open my Google Doc.”
>
> **What comes back:** Your browser opens and you pick the Doc. The AI gets its link and its title, “Who Keeps the Water Running”.

## Reading the article

### read_article

Gives the AI the article’s text, with the line numbers the other tools use. It’s how the AI reads a Word file or a Google Doc. A long article comes in parts.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `startLine` | a number | `1` | First line to return, 1-based. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “Read article.md.”
>
> **What comes back:** All 54 lines, each with its number. The title, “Who Keeps the Water Running in a Town of 800”, is on line 3. There are no pictures yet.

### view_picture

Lets the AI look at a picture already in the article, to write its alt text or to see whether it fits. A large one is made smaller first. In an app that doesn’t pass pictures on, the AI is told to ask you what it shows. A picture on the web isn’t downloaded. A picture in a Google Doc is, from Google.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `line` | a number | **needed** | 1-based line the picture is on. |
| `picture` | a number | `1` | Which picture on that line, when it has more than one. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “What does the first picture show?”
>
> **What comes back:** The AI sees the picture, 447 by 213, and that its alt text is “a small-town water tower at sunrise”.

## Images

### find_slots

Lists the image spots in an article: the places marked as waiting for a picture.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `startLine` | a number | `1` | Only for the next part of a long answer: the nextLine the last one gave. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “Which pictures does article.md still need?”
>
> **What comes back:** Three: “a small-town water tower at sunrise” (line 7), “an operator checking a pump station gauge” (line 23) and “a hand-drawn map of a town's water lines” (line 43).

### mark_slot

Adds one image spot at a line you choose, with a few words on what the picture should show.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `line` | a number | **needed** | 1-based line where the placeholder goes; one past the last line appends. |
| `description` | text | **needed** | One line saying what the image should show; becomes its alt text. |

- **Changes in the article:** adds the image spot as a paragraph of its own.
- **Undo:** `undo_change` can’t take this back. Delete the spot yourself, or ask the AI to.
- **Network:** none.

> **You ask:** “Add a spot for a picture of a leaking valve just above the section on money.”
>
> **What comes back:** A new image spot, “a leaking valve”, on line 25.

### search_images

Searches your image sources for pictures that could fill a spot, with the creator, source and license of each.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `query` | text | **needed** | What the image should show, in a few words. |
| `count` | a number, 1 to 50 | `10` | Results per source; default 10. |
| `sources` | a list | every source that is turned on | Only these source ids; default all enabled sources. |
| `shape` | `landscape`, `portrait` or `square` | any shape | Only images wider than tall (landscape), taller than wide (portrait) or with sides within 5% of each other (square). |
| `type` | `photo`, `illustration` or `vector` | any type a source has, but only photos from Pixabay and no vector graphics from Wikimedia Commons | Only photos, drawn or painted pictures (illustration) or vector graphics, from the sources that can search by it. |
| `minWidth` | a number | any width | Only images at least this many pixels wide. |
| `minHeight` | a number | any height | Only images at least this many pixels high. |

- **Changes:** nothing; it only reads. In Draftsman’s cache folder, not beside your article, it keeps what each online source answered, for as long as the source asks, so the same search isn’t sent twice.
- **Network:** the image sources you’ve turned on: Pixabay and Wikimedia Commons, unless you turn them off, and Openverse, Pexels, The Cleveland Museum of Art and The Metropolitan Museum of Art if you turn them on. A search of your own folder uses no network.

> **You ask:** “Look in my own pictures for a water tower.”
>
> **What comes back:** One picture: “Water tower at sunrise” by Sam Lee, from Local folder, license cc0.

### check_license

Checks whether you may use a picture from the search. It passes only when the license clearly allows both commercial use and changes.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `ref` | text | **needed** | A ref from search_images, like "pixabay:123". |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “Can I use that one?”
>
> **What comes back:** Yes: CC0, which asks for no credit.

### show_image_grid

Shows pictures that passed the license check side by side, so you can click the one you want.

Only in apps that can show Draftsman’s own pages in the chat (MCP Apps). In other apps, the AI lists the pictures instead.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `refs` | a list | **needed** | Refs from search_images that passed check_license, best first. |
| `spot` | text | no caption | What the image spot should show, as its description says. |

- **Changes:** nothing; it only reads.
- **Network:** the sites the small preview pictures come from. Pictures in your own folder use no network.

> **You ask:** “Show me the pictures for the water tower spot.”
>
> **What comes back:** A grid with one picture: “Water tower at sunrise”, CC0.

### place_image

Puts a picture that passed the license check into a spot, with its alt text and credit. Give it a caption and it becomes a numbered figure, like the table figures.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `line` | a number | **needed** | The line of the placeholder, from find_slots. |
| `ref` | text | **needed** | A ref from search_images that passed check_license. |
| `alt` | text | the spot’s own description | Alt text describing the image for readers who can’t see it; default is the placeholder’s description. |
| `caption` | text | no caption and no number | What the picture shows, in one line, without “Figure N.”: makes it a numbered figure. Left out, the picture has no caption. |
| `allowUnknownLicense` | yes or no | no | Only after the user said yes to this specific image with its license unknown. Never set it on your own or in a batch. |

- **Changes in the article:** replaces the spot with the picture and adds the credit under it. With a caption, that goes between them as “Figure N.”, every figure is numbered in order again, and mentions such as “see Figure 2” are updated to match. A mention that fits no figure is left as you wrote it, and you’re told.
- **Undo:** yes, with `undo_change`. The picture’s files stay in the images folder.
- **Writes files:** the picture, and a record of where it came from and its license, in the images folder. Word files and Google Docs can’t hold a WebP, so one is converted to PNG or JPEG with Chrome or Edge, and the original is kept beside the copy.
- **Network:** the site the picture is downloaded from. A picture from your own folder uses no network.

> **You ask:** “Use it for the first spot.”
>
> **What comes back:** The picture is on line 7, with the credit “Water tower at sunrise by Sam Lee, CC0”.

### find_original

Looks for the original of a picture in your own folder whose license you don’t know, by comparing it with what the image sources have.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `ref` | text | **needed** | The local image’s ref from search_images, like "local:harbor.jpg". |
| `accept` | text | none: it only looks | A ref from this image’s found list, only after the author confirmed it is the same picture. |

- **Writes files:** only if asked: the license, creator and page of the original you accept, in the small `.json` file beside your picture. What the file said before is kept inside it.
- **Network:** the page the picture was saved from, and the image sources you’ve turned on.

> **You ask:** “Where did my pump station picture come from?”
>
> **What comes back:** The same picture is on Pixabay, by Kim, under the Pixabay Content License. The page it was saved from also links to Wikimedia Commons.

## Tables and figures

### find_tables

Lists the tables in an article, with their columns and rows. It also lists pictures that may be tables: those with no record of where they came from. It can’t see what a picture shows, so the AI has to look.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `startLine` | a number | `1` | Only for the next part of a long answer: the nextLine the last one gave. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “What tables are in article.md?”
>
> **What comes back:** Two: “Town size” with 4 columns and 3 rows (line 15), and “Cost” with 2 columns and 5 rows (line 29).

### picture_to_table

Puts a table the AI typed from a picture in the picture’s place, once you’ve checked the numbers. A cell the AI couldn’t read is marked `[?]`, not guessed.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `line` | a number | **needed** | The picture’s line, from find_tables. |
| `picture` | text | **needed** | The picture exactly as written there: its markdown from find_tables. |
| `table` | text | **needed** | The whole markdown table: header row, \| --- \| row, then the rows. |

- **Changes in the article:** replaces the picture with the table.
- **Undo:** yes, with `undo_change`. The picture’s own file is never changed. In a Google Doc, the picture goes in again from a copy kept with the undo history on your computer; you add its alt text and any cropping again by hand.
- **Network:** none.

> **You ask:** “Yes, those numbers match the screenshot.”
>
> **What comes back:** The picture on line 43 is now a table with 2 columns and 2 rows.

### render_table

Turns a table into an image with a numbered caption, and a line under it saying whose data it is if you give one. If you’re signed in to Google, the image links to a new Google Sheet with the data.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `line` | a number | **needed** | Any line of the table, e.g. its startLine from find_tables. |
| `caption` | text | **needed** | What the table shows, one line, without "Figure N.". |
| `alt` | text | the table’s columns and number of rows | Alt text; by default it names the table’s columns and row count. |
| `source` | text | no source line | Whose data it is, one line, without "Source:". Only what the user said or the article names. |
| `sourceLink` | text | the source has no link | The source’s web address, if the user or the article gives one. Needs source. |

- **Changes in the article:** replaces the table with its image, caption and source, and renumbers the figures.
- **Undo:** yes, with `undo_change`. The image’s files stay in the images folder, and a Google Sheet stays in your Drive.
- **Writes files:** the image, and a record with the table’s data, in the images folder.
- **Google Sheet:** if you’re signed in to Google, makes a new Sheet in your Drive that anyone with the link can view. It never changes a Sheet you already have.
- **Network:** Google Sheets and Google Drive, if you’re signed in to Google. Otherwise none.

> **You ask:** “Make the town size table a figure.”
>
> **What comes back:** The table is now an image with the caption “Figure 1. Operators by town size.” There is no Google Sheet, because you aren’t signed in.

### set_table_source

Adds a line under a table figure’s caption saying whose data it is, or replaces the one there. The image isn’t drawn again. It can also note that a table needs no source, so the review stops suggesting one.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `line` | a number | **needed** | The line of the table figure’s image or caption. |
| `source` | text | only with `none` | Whose data it is, one line, without "Source:". |
| `sourceLink` | text | the source has no link | The source’s web address, if there is one. Needs source. |
| `none` | yes or no | no | The user says this table needs no source. Leave source out. |

- **Changes in the article:** puts one line under the figure’s caption. With `none`, it changes nothing there.
- **Undo:** yes, with `undo_change`. The image’s record in the images folder still names the source.
- **Writes files:** the figure’s record in the images folder, which it updates.
- **Network:** none.

> **You ask:** “The town size numbers are from the state water board. Say so under the figure.”
>
> **What comes back:** Under the caption it now says “Source: State water board”.

### save_table

Saves a table’s data as a CSV file or an Excel workbook beside the article. It needs no Google account.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `line` | a number | **needed** | Any line of the table, or the line of a table figure’s image or caption. |
| `format` | `csv` or `xlsx` | `csv` | csv (the default) or xlsx. |
| `file` | text | a name made from the figure or the article | The file’s name, without a folder, ending in .csv or .xlsx. By default it is named after the figure or the article, with a number if that name is taken. |
| `overwrite` | yes or no | no | Replace the file named in file if it exists. Only after the user says yes. |
| `link` | yes or no | no | Link the table figure’s image to the file. Only for a table that is already a figure, and not in a Google Doc. |

- **Changes in the article:** with `link`, makes a table figure’s image link to the file. Not in a Google Doc.
- **Undo:** yes, with `undo_change`. The data file stays.
- **Writes files:** the CSV or Excel file. It replaces a file of the same name only with `overwrite`.
- **Network:** none.

> **You ask:** “Save the cost table as a CSV file.”
>
> **What comes back:** A new file, article-table.csv, with 5 rows and 2 columns.

### renumber_figures

Puts the figure numbers back in order, and updates “Figure 3” and the like in the text to match.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |

- **Changes in the article:** corrects figure numbers in captions and in the text.
- **Undo:** yes, with `undo_change`.
- **Network:** none.

> **You ask:** “I took out the first table figure. Fix the numbers.”
>
> **What comes back:** Figure 2 is now Figure 1.

## Pull quotes and covers

### find_blockquotes

Lists the quotes already set apart in an article, and who said each one.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `startLine` | a number | `1` | Only for the next part of a long answer: the nextLine the last one gave. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “Are any quotes set apart in article.md?”
>
> **What comes back:** One, on line 39: “The cheapest water system is the one where someone wrote down how it works.” (A retired operator, after 31 years)

### get_criteria

Reads your rules for picking pull quotes, or for which lists should become something else. Until you write your own, it reads Draftsman’s sample rules.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `job` | `pullquotes` or `lists` | **needed** | Which criteria. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “What are my rules for picking pull quotes?”
>
> **What comes back:** Draftsman's sample rules, since you haven't written your own. They start: “Stands on its own.”

### render_pullquote

Makes an image of a sentence from the article, word for word, or of a quote already set apart.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `quote` | text | the quote set apart at `line` | The exact words, copied from one paragraph; leave out to style a blockquote. |
| `line` | a number | found from the quote’s words | A line of the source paragraph, or of the blockquote to style. |

- **Changes in the article:** adds the image after the paragraph it quotes, or replaces the quote that was set apart.
- **Undo:** yes, with `undo_change`. The image’s files stay in the images folder.
- **Writes files:** the image, and a record of the quote, in the images folder.
- **Network:** none.

> **You ask:** “Make a pull quote of the line about the valve.”
>
> **What comes back:** An image of “They fail because nobody is left who knows which valve sticks.” right after its paragraph.

### render_cover

Makes a header or link-preview image from the article’s title, with a subtitle and a photo from the article if you like.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `title` | text | the article’s own title | Leave out to use the article’s own title, its first level-one heading. |
| `subtitle` | text | no subtitle | A line under the title, in words the user gave or approved. |
| `photo` | text | no photo | An image already in the article: its address there, or its file name. |
| `size` | text | `link-preview` | One of the style’s cover sizes; default link-preview. |
| `place` | yes or no | no | Also put the cover in the article, under its title. Default false. |
| `alt` | text | the title and subtitle | Alt text; default the title and subtitle. |

- **Changes in the article:** with `place`, puts the cover under the title.
- **Undo:** yes, with `undo_change`. The cover’s files stay in the images folder.
- **Writes files:** the cover, and a record of how it was made, in the images folder.
- **Network:** none.

> **You ask:** “Make a cover for article.md.”
>
> **What comes back:** A cover image, 1200 by 630, titled “Who Keeps the Water Running in a Town of 800”. The article is as it was.

## Changing the text

### find_lists

Lists the bullet and numbered lists in an article, so the AI can spot one that would be better as a table or a paragraph.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `startLine` | a number | `1` | Only for the next part of a long answer: the nextLine the last one gave. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “Does article.md have any lists?”
>
> **What comes back:** One bullet list of 4 items, under “Summary” (line 51).

### apply_change

Makes one change to the text that you’ve said yes to. If the text has changed since you saw it, nothing happens.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `startLine` | a number | **needed** | First line to replace, 1-based. |
| `endLine` | a number | **needed** | Last line to replace, inclusive. |
| `original` | text | **needed** | Exactly what those lines say now. |
| `replacement` | text | **needed** | The new markdown; an empty string deletes the lines. |

- **Changes in the article:** replaces the lines you agreed to change.
- **Undo:** yes, with `undo_change`.
- **Network:** none.

> **You ask:** “Yes, shorten that last point.”
>
> **What comes back:** Line 54 now says “Train a successor, write things down and share operators.”

### undo_change

Takes back the last change Draftsman made to the article, other than an image spot added with `mark_slot`. Used again, it goes further back, one change at a time.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |

- **Changes in the article:** puts the lines back as they were before the change. Edits made elsewhere since then stay.
- **Undo:** there is no redo.
- **Network:** none.

> **You ask:** “Undo that.”
>
> **What comes back:** The town size table is back, on lines 15 to 19. Its image is still in the images folder.

## The finished article

### review_article

Lists what’s left to do before you publish: empty image spots, pictures with no credit or source, missing credits or alt text, figure numbers out of order, pictures without a number when others have one, dead links and more. Apart from those, it suggests a source for a table figure that names none.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `checkLinks` | yes or no | yes | Check http(s) links over the network (default true). Off: only relative links are checked. |
| `startLine` | a number | `1` | Only for the next part of a long answer: the nextLine the last one gave. |

- **Changes:** nothing; it only reads.
- **Network:** asks each site the article links to whether the page is there. With `checkLinks` off, none.

> **You ask:** “Is article.md ready to publish?”
>
> **What comes back:** Not yet, five things are left: 3 image spots are empty and 2 tables aren’t figures.

### set_brand

Sets up the brand profile that checks compare with: the colors and fonts text may use, paragraph spacing, how captions look, and four questions on who it’s for and how it sounds. Asked with nothing, it lists the questions still open.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `palette` | a list | unchanged | Every color text may have, like #1f2933. |
| `fonts` | a list | unchanged | Every font text may use. |
| `spacing` | text | unchanged | Space before and after, in points, by kind of paragraph; table is for paragraphs in tables. |
| `captions` | text | unchanged |  |
| `quiz` | text | unchanged |  |

- **Writes files:** only if asked: the brand profile, `.draftsman/brand.json` in the working folder, when you give answers.
- **Network:** none.

> **You ask:** “Set up my brand.”
>
> **What comes back:** Nothing is set yet. 8 questions are open, starting with: Which colors may text be? Hex codes, like #1f2933, or a page or file that lists them.

### sync_panel

Keeps the side panel in Word up to date: reads back what you decided there, checks the document again against your brand, and leaves the new list, any alt text the AI drafted and any brand corrections to ask you about, for you to go through in the panel.

Word files only, so far: not markdown or a Google Doc.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | The article: a Word file (.docx), absolute or relative to the working folder. Not markdown or a Google Doc. |
| `altText` | a list | none | Alt text drafts for the user to approve in the panel (default none). A picture whose alt text the user already approved, edited or marked decorative keeps it. |
| `corrections` | a list | none | Brand corrections for the panel to ask about: "Save this to the brand?" (default none). Queue one when the user fixes the same look by hand, or says the brand has changed. Saved to the brand only after the user says yes in the panel. |

- **Changes in the article:** keeps the side panel’s list inside the Word file, as a part of its own. Nothing a reader sees changes.
- **Undo:** `undo_change` can’t take this back, and needn’t: the list changes nothing a reader sees.
- **Writes files:** only if asked: the brand profile, `.draftsman/brand.json`, when you said yes in the panel to saving a correction to the brand.
- **Network:** none.

> **You ask:** “Get article.docx ready for the side panel.”
>
> **What comes back:** The panel’s list is ready, with 4 findings: four headings in a blue that is too pale on white, and no picture without alt text. Its blockiness score is 16, where higher is blockier.

### export_article

Makes a copy of a finished article to publish from, in a folder beside it: a web page to open and copy from, the same article as markdown, the pictures numbered in order, and a list of where each one goes. It says what’s missing or not yet known, such as a picture’s license, and what a Word file has that the copy can’t, such as comments and footnotes. It never publishes.

Markdown and Word files only, so far: not a Google Doc.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | The article: a markdown file (.md or .markdown) or a Word file (.docx), absolute or relative to the working folder. Not a Google Doc. |

- **Writes files:** the folder `<article>-export`. A second export replaces only the files the first one wrote. If you’ve changed one of them, or put a file of your own in the way, it stops and says which.
- **Network:** none.

> **You ask:** “Make a copy of article.md I can publish from.”
>
> **What comes back:** A folder, article-export, with article.html, article.md and image-list.txt. It isn’t ready to publish: 3 images are missing, and the review still finds 5 things.

### build_carousel

Makes a slide deck and a PDF, in the size LinkedIn carousels use, from the article’s summary and pictures.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `path` | text | **needed** | [The article](#the-article) |
| `link` | text | no link on the last slide | The published article’s link, for the closing slide. |
| `fromArticle` | yes or no | no | Rebuild the deck from the article, replacing an existing one. |

- **Writes files:** the deck (`<article>-carousel.md`) and the PDF, beside the article. The PDF is replaced each time; a deck you already have is kept unless you ask for a new one with `fromArticle`.
- **Network:** none.

> **You ask:** “Make a carousel from article.md.”
>
> **What comes back:** article-carousel.md and article-carousel.pdf, with 5 slides.

### plan_batch

Looks through a folder of articles, or several Google Docs, and lists the work each one needs before anything is changed. If an earlier batch was stopped, it says what that one changed and what it didn’t, and goes on from there.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `target` | text | **needed** | A folder, an article file (.md, .markdown or .docx) or a glob, absolute or relative to the working folder; or Google Doc links from pick_google_doc, separated by spaces or commas. |

- **Changes:** nothing; it only reads. In Draftsman’s cache folder, not beside your article, it keeps the plan, so that the summary can compare with it later.
- **Network:** none.

> **You ask:** “What needs doing in article.md?”
>
> **What comes back:** 3 image spots, 2 tables, 1 list and 1 quote set apart, and it has a summary. Nothing is changed until you say go.

### summarize_batch

Lists what changed in each article since the plan, and how much the review still finds in each.

| It takes | Kind | If left out | What it is |
| --- | --- | --- | --- |
| `batch` | text | **needed** | The batch id from plan_batch. |

- **Changes:** nothing; it only reads.
- **Network:** none.

> **You ask:** “What did you change?”
>
> **What comes back:** article.md: 1 change: 1 pull quote placed. The review still finds 5 things.
