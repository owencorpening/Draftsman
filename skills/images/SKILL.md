---
name: images
description: Fill the image spots in a markdown, Word or Google Docs article with licensed, credited images using the Draftsman tools. Use when the user wants images found, chosen or placed for a draft, or asks to mark where an image should go.
---

# Images

Draftsman marks an image spot as a markdown image whose link is `draftsman:pending`, like `![drought map of Texas](draftsman:pending)`. You find candidates, the user picks, and Draftsman places the pick with its credit, alt text and provenance.

## Steps

1. Call `find_slots` on the article. If there are none and the user wants images, read the article, propose where images would help, and call `mark_slot` only for the spots the user agrees to.
2. For each spot, read its description and the paragraph around it, and call `search_images` with a few words saying what the image should show.
3. Call `check_license` on each candidate you might offer. Drop any that fail. Never offer or place an image that hasn't passed.
4. Offer two or three candidates per spot: title, creator, source, thumbnail link and what the license still asks for (credit, share-alike). Always say which source each one is from.
5. Wait for the user to choose. Never pick for them.
6. Call `place_image` with the spot's line and the chosen ref. Write alt text that says what the image shows for someone who can't see it; the spot's description is the default.
7. Tell the user what was placed, the credit that was added, and anything the license still asks of them.

## Rules

- No image goes in unless `check_license` passed it in this session. If none pass, say so and suggest a different search; don't lower the bar.
- If a source is skipped for lack of a key, pass on the message about how to add one.
- If a search finds nothing because sources are skipped or off, or the user asks what is set up, call `list_setup` and read its summary back. It never shows a key.
- For a Google Doc, call `pick_google_doc` first: tell the user a browser window is opening where they pick the Doc, then pass the link it returns as the path. Draftsman can open only a Doc the user picked this way; if a tool says to pick it first, do the same. If no browser can open, ask the user to run `npx draftsman google-sign-in --pick` in a terminal and paste the link it prints.
- If a result has `notes`, tell the user each one. In a Google Doc they say which pictures need their alt text added by hand (Google doesn't take it from Draftsman) and whether a picture's copy in Drive is still shared by link.
- Line numbers change after each placement. Call `find_slots` again before placing the next one.
- Each placement is one edit that `undo_change` reverses; undo puts the spot back and leaves the downloaded file in the images folder.
- In a Word file (.docx), the picture goes into the file itself, so only images from a source that downloads them can be placed. If `place_image` refuses a source for that, offer candidates from another one. If it says the file is open in Word, ask the user to close it and try again.

## In a batch with images on auto-accept

Only inside a batch run, and only when `plan_batch` shows `images` on: skip steps 4 and 5. Pick the candidate that best fits the spot from those that passed `check_license`, place it, and list it with its source and credit in your report. If none pass, leave the spot empty and say so.
