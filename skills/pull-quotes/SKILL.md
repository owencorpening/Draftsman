---
name: pull-quotes
description: Suggest pull quotes from a markdown, Word or Google Docs article by the user's own criteria and place the chosen ones as styled images, or style existing blockquotes, using the Draftsman tools. Use when the user asks for pull quotes or wants blockquotes styled.
---

# Pull quotes

A pull quote is a sentence from the article, set large as an image beside where it appears. It must be the article's own words, exactly.

## Steps

1. Call `get_criteria` with job `pullquotes` and follow what it says. It is the user's own file when they have one.
2. Read the article with `read_article` and pick more candidates than the criteria say to use. For each, give the exact sentence, its line, and why it meets the criteria.
3. Wait for the user to choose. Never place a pull quote the user hasn't picked, unless pull quotes are on auto-accept in a batch run (see below).
4. Call `render_pullquote` with each chosen quote, copied exactly from the article. If the same words appear twice, give the line.
5. If it's refused because the words don't match, copy the sentence again from the article. Never shorten a quote with "…" or change a word to make it fit; pick a different sentence instead.

## Blockquotes

- Call `find_blockquotes` to list them. Offer to style the ones the user wants, then call `render_pullquote` with the blockquote's line and no quote. The blockquote is replaced by its image.
- GitHub alerts (`> [!NOTE]` and the like) stay as text.

## Rules

- In a Google Doc, say where things are with each result's `where` (the nearest heading and a few words of the text there), not line numbers or markdown such as `##`: a Doc shows neither.
- The quote's alt text is the quote itself, so it must read well on its own.
- Line numbers change after each placement. Call `read_article` again before the next one.
- Each placement is one edit that `undo_change` reverses; tell the user so.
- For a Google Doc, call `pick_google_doc` first: tell the user a browser window is opening where they pick the Doc and click Insert (Google's name for the button; it only lets Draftsman open the Doc, nothing is inserted), then pass the link it returns as the path. If it answers with status "waiting", the user hasn't picked yet: call it again, which keeps waiting on the same window. Draftsman can open only a Doc the user picked this way; if a tool says to pick it first, do the same. If no browser can open, ask the user to run `npx draftsman google-sign-in --pick` in a terminal and paste the link it prints.
- If a result has `notes`, tell the user each one. In a Google Doc they say which pictures need their alt text added by hand (Google doesn't take it from Draftsman) and whether a picture's copy in Drive is still shared by link.

## In a batch with pull quotes on auto-accept

Only inside a batch run, and only when `plan_batch` shows `pullquotes` on: still call `get_criteria` first, then place the best candidates yourself, no more than the criteria say to use, instead of waiting for the user to pick. List each placed quote with its line in your report. Blockquotes are styled only if the user asked for that in the batch.
