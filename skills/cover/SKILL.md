---
name: cover
description: Make the header or link-preview (Open Graph) image for a markdown, Word or Google Docs article from its title, with an optional subtitle and a licensed photo already in the article, using the Draftsman tools. Use when the user asks for a cover, header, hero, social or link-preview image.
---

# Cover

The image shown at the top of a post or when its link is shared: the article's title in the user's style, plain or over a photo.

## Steps

1. Ask what the user wants, unless they said: a subtitle, a photo from the article, and whether to put the cover in the article or only make the file, and wait for the user to answer. If they only want "a cover", make it plain and don't place it.
2. Call `render_cover` with the article. It uses the article's own title; give `title` only when the article has none or the user wants other words.
3. For a photo, pass one already in the article, by its address there or its file name. If the user wants a new one, use the images skill first: it searches, checks the license and places it.
4. If the photo is refused, say why in plain words. Its provenance file must show that it passed the license check. Never edit a provenance file to get past this; offer another photo or a plain cover.
5. Tell the user where the file is, and everything in `obligations`. If `photo.creditDrawn` is false and there is a credit, offer it to add beside the cover.
6. Set `place` to true only when the user asks for the cover in the article. It goes under the title.

## Rules

- Never invent a subtitle. Use the user's words, or suggest one and wait for a yes.
- Share-alike means the finished cover must be shared under the photo's license. Say so before the user publishes it.
- Sizes are named in the style file. `link-preview`, 1200 by 630, is the default; to add another, the user edits `cover.sizes` in their own style file.
- Making a cover again writes a new file and leaves the old one. The article can hold one placed cover: undo the first before placing another.
- Placing is one edit that `undo_change` reverses; the image file stays in the images folder. Tell the user so.
- In a Google Doc, say where things are with each result's `where`, not line numbers.
- For a Google Doc, call `pick_google_doc` first and pass the link it returns as the path. If it answers with status "waiting", call it again.
- If a result has `notes`, tell the user each one.
