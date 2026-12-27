---
name: images
description: Fill the image spots in a markdown, Word or Google Docs article with licensed, credited images using the Draftsman tools. Use when the user wants images found, chosen or placed for a draft, or asks to mark where an image should go.
---

# Images

Draftsman marks an image spot as a markdown image whose link is `draftsman:pending`, like `![drought map of Texas](draftsman:pending)`. You find candidates, the user picks, and Draftsman places the pick with its credit, alt text and provenance.

## Only when asked

Photos go in only when the user asks for them ("add photos", "find an image for this spot"), in Markdown, Word and Google Docs alike. The one exception is a batch with `images` on auto-accept. A broad request such as "make this publish-ready" or "finish this article" isn't asking, and neither is an image spot already marked in the draft. For a broad request, don't search, mark spots or place anything: do the rest of the job, then end with the reminder line in the review skill, under "A broad request".

## Steps

1. Call `find_slots` on the article. If there are none and the user wants images, read the article with `read_article`, propose where images would help, and call `mark_slot` only for the spots the user agrees to.
2. For each spot, read its description and the paragraph around it, and call `search_images` with a few words saying what the image should show. If the spot needs a shape or size, set it: a cover, header or link-preview image is `shape: landscape` with `minWidth: 1200`; otherwise leave the filters out. If the user wants a photo, an illustration or a vector graphic, set `type`; results marked `typeUnknown` may be of any type, so say that or look at them first. If `leftOut` leaves too few to choose from, say how many were left out and why, and offer a looser filter.
3. Call `check_license` on each candidate you might offer. Drop any that fail, except one marked `unknown: true` (see "Images whose license is unknown" below). Never offer or place an image that hasn't passed, other than an unknown-license one the user said yes to.
4. If the tool `show_image_grid` is there (only apps that can show it have it), call it with the refs that passed, best first, and the spot's description as `spot`. The user sees the pictures and picks one; don't list them again in the chat. If it isn't there, offer two or three candidates per spot in the chat: title, creator, source, thumbnail link and what the license still asks for (credit, share-alike). Always say which source each one is from.
5. Wait for the user to choose. Never pick for them. A pick in the grid arrives as their message naming a ref; place that ref. If they ask for something else instead, search again.
6. Call `place_image` with the spot's line and the chosen ref. Write alt text that says what the image shows for someone who can't see it; the spot's description is the default.
   - **Captions.** Look at the article's other pictures and table figures. If they are numbered ("Figure 1. …"), this one is too: write a short caption saying what it shows, show it to the user with the choice of picture, and pass it as `caption`. If none are numbered, offer a caption once, and leave it out if the user doesn't want one. Don't write "Figure N." in it; Draftsman numbers it. A cover or header image gets no caption.
7. Tell the user what was placed, the credit that was added, the figure number if it has one, and anything the license still asks of them. A new figure can move the numbers after it: tell them each mention in the text that changed (`renumbered.updated`, such as "Figure 2" to "Figure 3"), and each one that fits no figure (`renumbered.problems`), which is left as they wrote it.

## Rules

- For a picture already in the article, such as one with no alt text, call `view_picture` with the line `read_article` lists it on, and look at it before you describe it. If you can't see it, ask the user what it shows. Never write alt text from the sentences around it.
- In a Google Doc, say where things are with each result's `where` (the nearest heading and a few words of the text there), not line numbers or markdown such as `##`: a Doc shows neither.
- No image goes in unless `check_license` passed it in this session. If none pass, say so and suggest a different search; don't lower the bar.
- If a source is skipped for lack of a key, pass on the message about how to add one, once; the others' results are still good to offer.
- If a source is under `errors` (Openverse's daily limit, say), pass its message on and go on with the results you have.
- The first time `search_images` lists the local folder under skipped because no folder is set, ask the user where their own image folder is, or whether they have one. If they name one, call `set_image_folder` with it; if they have none, call it with `none: true` so they aren't asked again. Don't send them to `list_setup` or the config file for this. Tell them each image in the folder needs a `<image>.json` sidecar giving its license.
- If a search finds nothing because sources are skipped or off, or the user asks what is set up, call `list_setup` and read its summary back. It never shows a key.
- For a Google Doc, call `pick_google_doc` first: tell the user a browser window is opening where they pick the Doc and click Insert (Google's name for the button; it only lets Draftsman open the Doc, nothing is inserted), then pass the link it returns as the path. If it answers with status "waiting", the user hasn't picked yet: call it again, which keeps waiting on the same window. Draftsman can open only a Doc the user picked this way; if a tool says to pick it first, do the same. If no browser can open, ask the user to run `npx draftsman google-sign-in --pick` in a terminal and paste the link it prints.
- If a result has `notes`, tell the user each one. In a Google Doc they say which pictures need their alt text added by hand (Google doesn't take it from Draftsman) and whether a picture's copy in Drive is still shared by link.
- Line numbers change after each placement. Call `find_slots` again before placing the next one.
- Each placement is one edit that `undo_change` reverses; undo puts the spot back and leaves the downloaded file in the images folder.
- In a Word file (.docx), the picture goes into the file itself, so only images from a source that downloads them can be placed. If `place_image` refuses a source for that, offer candidates from another one. If it says the file is open in Word, ask the user to close it and try again.

## Images whose license is unknown

A local folder image whose sidecar says `"license": "unknown"`, or gives no license, fails `check_license` with `unknown: true`. It can still be used, but only when the user decides, one image at a time:

- Offer it only if no candidate that passed fits, and say plainly that its license is unknown, so using it is their risk.
- Call `place_image` with `allowUnknownLicense: true` only after the user said yes to that specific image. Never set it on your own, never for several images at once, and never in a batch, whatever auto-accept says.
- Tell them `review_article` will keep listing it until they find its real license, put it in the sidecar and place it again, or replace it.
- Offer to look for the original with `find_original` (the image's ref). It reads the page the image was saved from, searches the sources and compares pictures. Show the user each result in `found`, with its source, creator, license and page to open, and the `leads` to follow by hand. Call it again with `accept` set to an original's ref only after the user confirms it is the same picture; that writes the license into the image's sidecar. Then search for the image again, check it, and place it again where it was placed with its license unknown. Never accept on your own or in a batch.

## In a batch with images on auto-accept

Only inside a batch run, and only when `plan_batch` shows `images` on: skip steps 4 and 5 (no grid). Pick the candidate that best fits the spot from those that passed `check_license`, place it, and list it with its source and credit in your report. If the article's other pictures are numbered, write its caption too, and list the caption and every mention that changed. If none pass, leave the spot empty and say so. An image whose license is unknown never counts as passing here: never set `allowUnknownLicense` in a batch.
