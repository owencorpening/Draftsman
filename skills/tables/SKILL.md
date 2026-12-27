---
name: tables
description: Turn the tables in a markdown, Word or Google Docs article into numbered, styled figure images linked to a Google Sheet of the data, or save a table as CSV or Excel, using the Draftsman tools. Use when the user wants tables made into figures or saved as a data file, or figure numbers fixed.
---

# Tables

Many platforms can't show a markdown table. Draftsman turns each one into a styled image with a numbered caption. When the user is signed in to Google, the image links to a new Google Sheet that anyone with the link can view, so readers can still use the numbers.

## Only when asked

A table becomes a figure only when the user asks for it ("turn the tables into figures"), in Markdown, Word and Google Docs alike. The one exception is a batch with `tables` on auto-accept. A broad request such as "make this publish-ready" or "finish this article" isn't asking: don't render anything, do the rest of the job, then end with the reminder line in the review skill, under "A broad request". If the user then says yes, start at step 1, so they see the captions before anything is rendered, however broad the first request was.

## Steps

1. Call `find_tables` on the article. When you need more of the text than it gives, call `read_article`. If the draft has a picture of a table, see "A table pasted in as a picture" below.
2. For each table, write a short caption saying what it shows, from the table and the paragraph before it. Show the captions to the user and let them change any before rendering.
3. Find out whose data each table shows. If the article itself names the source of these numbers, offer that; otherwise ask the user where they come from, once for all the tables. See "Whose data it is" below.
4. Call `render_table` for each table with its line and caption, and its `source` (and `sourceLink`) if there is one. Line numbers change after each one, so call `find_tables` again before the next.
5. Pass on any warnings. If there's no sheet because Google isn't set up or the user isn't signed in, say so once and tell them they can run `npx draftsman google-sign-in` in a terminal. The image still goes in, and `save_table` can give them the data as a file.
6. After adding, moving or deleting any figure by hand, call `renumber_figures`, and tell the user about any reference it couldn't match.

## Rules

- In a Google Doc, say where things are with each result's `where` (the nearest heading and a few words of the text there), not line numbers or markdown such as `##`: a Doc shows neither.
- Don't write "Figure N." in the caption; Draftsman numbers it.
- Alt text names the columns and row count by default. Give better alt text when the table's point can be said in a sentence.
- For a Google Doc, call `pick_google_doc` first: tell the user a browser window is opening where they pick the Doc and click Insert (Google's name for the button; it only lets Draftsman open the Doc, nothing is inserted), then pass the link it returns as the path. If it answers with status "waiting", the user hasn't picked yet: call it again, which keeps waiting on the same window. Draftsman can open only a Doc the user picked this way; if a tool says to pick it first, do the same. If no browser can open, ask the user to run `npx draftsman google-sign-in --pick` in a terminal and paste the link it prints.
- If a result has `notes`, tell the user each one. In a Google Doc they say which pictures need their alt text added by hand (Google doesn't take it from Draftsman) and whether a picture's copy in Drive is still shared by link.
- Each `render_table` and each `renumber_figures` is one edit that `undo_change` reverses. Undoing a table puts it back but can't delete its Google Sheet; tell the user it's still in their Drive.

## Whose data it is

`source` puts a line such as "Source: State water board" under the caption, in the look of a photo credit.

- Never make a source up, and don't guess one from the topic or from what you know. Use only what the user tells you or what the article says about these numbers, and a link only if one of them gives it.
- When the numbers are the user's own, write a line such as "Source: the author's measurements" only if the user says that is what it should say.
- If the user doesn't know or doesn't answer, render without one and say so. For a figure already in the article, add it later with `set_table_source`, given the line of its image or caption: the image isn't drawn again.
- If the user says a table needs no source, call `set_table_source` with `none: true` once it is a figure, so `review_article` stops suggesting one.

## A table pasted in as a picture

`find_tables` also lists `pictures` that may be tables. It goes only by what is on record about them, so most may be ordinary photos.

1. Look at each picture with `view_picture`, giving the `line` and `picture` from the list. Leave out the ones that aren't tables; don't tell the user a picture is a table before you have seen it.
2. Type the table from the picture, every row and column, as it stands there. Don't round, reorder or correct anything. Write `[?]` in a cell you can't read; never guess one.
3. Show the user the typed table beside the picture, or with the picture's file name if your app can't show it. Ask them to check the numbers against it, name each `[?]` and ask for its value. Then wait for a yes, in a batch on auto-accept too.
4. On the yes, call `picture_to_table`. The picture leaves the article, but its file stays; a picture from a Word file stays inside that file until Word next saves it. A picture leaves a Google Doc for good, but Draftsman keeps a copy first. `undo_change` can bring it back in every case; tell the user any `notes` in its result. If the result lists `unread` cells, settle those with the user before going on.
5. The table is now like any other: go on with the steps above. If the result has a `caption`, use its words for the figure, and offer to delete the old caption line with `apply_change`, or there will be two. Then call `renumber_figures`.

If your app can't show you pictures, or the file is missing, say so and ask the user for the numbers, or for the spreadsheet they came from. Don't type a table from the alt text or the text around it.

If `picture_to_table` says a picture shares its paragraph with text, ask the user to put it in a paragraph of its own, then call `find_tables` again.

A drawing in a Google Doc can't be shown or replaced (`exists` is false): ask the user for the numbers and to take the drawing out in Docs. If `picture_to_table` says no copy of a picture could be kept, nothing was changed: try once more, then tell the user why.

## A table as a file

When the user wants the data as CSV or Excel, call `save_table` with the table's line, or the line of a figure's image or caption. It needs no Google account.

- If a named file exists, ask before passing `overwrite`.
- Tell the user where the file is, and which cells got an apostrophe (`apostrophes`).
- Pass `link` only if the user asks for the figure to link to the file. It takes the place of a Google Sheet link (`replacedLink`), and readers can open it only if the file is published beside the article.
- There's no PDF: the figure's image shows the table.

## In a batch on auto-accept

Only inside a batch run:

- When `plan_batch` shows `figures` on, call `renumber_figures` on each article whose figures are out of order, without asking, and report what changed.
- When it shows `tables` on, write each caption and render each table without waiting for the user, and list each caption and sheet link in your report. Give a `source` only where the article itself names it for those numbers; list the other tables in your report as having none, and ask about them there. Tables have their own switch because every one makes a Google Sheet anyone with the link can open; if `tables` is off, show the captions and wait as usual, even when other jobs are on.
