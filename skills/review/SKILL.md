---
name: review
description: Review a markdown, Word or Google Docs article before publishing with the Draftsman tools, listing what's left (image spots, pictures with no credit or source, missing credits or alt text, tables not yet figures, figure numbers out of order, pull quotes that no longer match, dead links) and offering the tool that fixes each one, then judging its bullet lists by the user's criteria. Use when the user asks whether a draft is ready, for a pre-publish check, to review an article, or broadly to finish one or make it publish-ready.
---

# Review

The last check before publishing. Draftsman finds what it can check for itself; you judge the lists, and the user decides what gets fixed. Nothing here changes the article unless the user says yes.

## Steps

1. Call `review_article` on the article. Links are checked over the network by default; pass `checkLinks: false` if the user is offline or asks for a quick check. In a long article, get every part (`nextLine`) and the links not checked yet (`linksLeft`) before you show the list.
2. If it finds nothing, say the article is clean, mention any `suggestions`, then go on to step 5.
3. Group the findings by kind and show each group with its lines and messages, in this order: image spots and images (missing files, provenance, alt text, credits), tables, figure numbers, pull quotes, links. Put "couldn't check" links last, as links for the user to check by hand, not as problems. After those, mention the `suggestions`, such as a table figure that doesn't say where its numbers come from: they are offers, and an article with only suggestions is ready.
4. For each group, offer the tool that fixes it, named in the finding's `fix`, and wait for the user to agree before running anything:
   - `place_image` for image spots: use the images skill, which searches with `search_images`, checks with `check_license` and places only what passed.
   - `render_table` for tables, and `renumber_figures` for figure numbers: use the tables skill.
   - A picture with no "Figure N." caption in an article that numbers the others: offer a caption that says what it shows, add it with `apply_change` as its own line below the picture (`*Figure ?. What it shows.*`), then call `renumber_figures`. The user may want it left without one; that's fine.
   - `set_table_source` for a suggested table source: ask the user whose data it is, or offer the source the article itself names. Never make one up. If they say it needs none, pass `none: true`.
   - `render_pullquote` for a pull quote that no longer matches: offer to re-render it from the article's current text, or to remove it.
   - `render_cover` for a cover whose file or provenance is missing: use the cover skill to make it again.
   - `apply_change` for alt text, a missing credit, a caption, a reference or a link: show the line as it is and as it would be, and apply only the version the user accepts.
   - A picture with no credit and no record of where it came from (`source-unknown`): ask the user whose it is. If they say it's theirs, add a line below it in their words, such as "Photo by the author", or, if they want no credit shown and the finding offers it, save the sidecar file it names. If it's someone else's, ask who made it and where it's from, or offer to replace it. Never write a credit or a license the user didn't give you, and never assume a picture is theirs.
   - No tool (`fix` is null): tell the user what to check or do by hand. For a picture in a Google Doc with no alt text, that's adding it in Docs (right-click the picture, Alt text), using the alt text the finding quotes. Don't try `apply_change` for it: Google Docs doesn't take alt text from Draftsman, and the edit would put the picture in again, still without.
5. Call `get_criteria` with job `lists`, then `find_lists` on the article, and judge each list by the criteria, as the lists skill does. Show only the lists worth changing, each as it is and as proposed, with one line on why.
6. After any fix, call `review_article` again and show what's left. Each change Draftsman makes is one edit that `undo_change` reverses.
7. When the user is done with a markdown or Word article, offer a copy to publish from, and call `export_article` if they want it. Read out its `warnings` and `findings` first, then say where the page and the image list are. Nobody has checked what a site's editor keeps when the page is pasted, so ask them to compare the draft with the list. If they want it in Substack as a draft, or the steps for WordPress or Medium, use the handoff skill. It never publishes, and neither do you.

## A broad request

"Make this publish-ready" or "finish this article" is permission for the rest of the job, not for photos or tables. In Markdown, Word and Google Docs alike, those two need the user to ask for them, or a batch with that job on auto-accept.

1. Do the other jobs the article needs, each as its own skill says, still asking where that skill asks. Leave out `search_images`, `mark_slot`, `place_image`, `render_table` and `picture_to_table`.
2. End with one short line that photos and tables can be added too: what this article could use, the words to ask with, and the setting that makes it automatic. For example: "Photos and tables are as you left them. Say \"add photos\" or \"turn the tables into figures\" and I'll do it; to skip the asking in batches, set `autoAccept` in `.draftsman/config.json`."
3. Fit the line to the article, and recommend one thing:
   - Leave out photos or tables if it has no use for them.
   - If the site it's going to can't show a markdown table, recommend the figures.
   - For one article, recommend just asking. For many alike, recommend a batch with `"autoAccept": { "images": true }`, or `"tables": true` in the same place. It works only in a batch, which can be a single file.
   - If you recommend `tables`, say that every table then becomes a Google Sheet anyone with the link can open, when Google is set up.
4. Say it once, and don't change the config yourself. If the user says yes, follow the images or tables skill from its first step: they still pick each photo and see each caption first.

## The brand profile

Colors, fonts and spacing are checked only against a brand profile. If the user wants them checked and `set_brand` called with nothing says questions are open, ask them one at a time, in your own words, and save each answer with `set_brand`. Never make up a color or font; if the user points to a page or file, read it and show what you found before saving. Wait for the user to confirm each answer.

## A Word file with the side panel

When the user works on a Word file with Draftsman's side panel in Word, the panel shows its own list: long blocks of text, colors and fonts off the brand, uneven spacing, low contrast and pictures with no alt text. Keep that list current with `sync_panel`.

1. Ask the user to close the file in Word first; `sync_panel` refuses a file that is open.
2. Call `sync_panel` on the file. Its `decided` part is what the user did in the panel since the last call. Corrections they said yes to in the panel are now in the brand (`corrections.savedToBrand`); tell them which.
3. When the user fixes the same look by hand, or says the brand has changed, offer to ask about it in the panel, and when the user agrees, call `sync_panel` again with `corrections`. The panel asks "Save this to the brand?"; nothing is saved until they say yes there.
4. For each picture an `alt-missing` finding names, look at the picture and write one plain description. Show the drafts, and when the user agrees, call `sync_panel` again with `altText`. The user approves, edits or rejects each one in the panel; nothing goes into the document until they do.
5. Tell the user the list is ready in the panel, and how many findings are open. Never name a finding's kind or id.

## Rules

- In a Google Doc, say where things are with each result's `where` (the nearest heading and a few words of the text there), not line numbers or markdown such as `##`: a Doc shows neither.
- Never edit on your own. Ask before running any fix, and wait for the user to confirm each one.
- Don't run a fix the user didn't pick, even when the finding names a tool.
- A dead link may have moved. Offer to look for where it went, and suggest the new address; don't drop the link unasked.
- Line numbers move after each change. Use the latest `review_article` or `find_lists` result before the next one.
