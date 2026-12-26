# From the export to a draft by hand

For Substack, WordPress and Medium. You need the folder `export_article` made: `<article>-export`, with the page `<article>.html`, the folder `images` and `image-list.txt`.

**Not tried:** nobody has yet pasted this page into any of the three and written down what came through. What is below comes from the sites' help pages, read on 2026-12-25. [The paste check](https://github.com/owencorpening/Draftsman/blob/main/docs/paste-check.md) is the test still to be done.

## What each site keeps

| | Substack | WordPress (block editor) | Medium |
| :--- | :--- | :--- | :--- |
| Pictures in a pasted page | Not said. Not tried | "May automatically upload copied images" from tools such as Word or Google Docs [[1]](#sources). From this page: not tried | May have to be added by hand [[2]](#sources). Not tried |
| Headings, bold, links | Not said. Not tried | Not tried | May need fixing in the editor [[2]](#sources). Not tried |
| Alt text | Not said. Not tried | Not said. Not tried | Not said. Not tried |
| A picture's caption | Not said. Not tried | Not said. Not tried | Not said. Not tried |
| A link on a picture | Not said. Not tried | Not said. Not tried | Not said. Not tried |
| Picture files it takes | AVIF, GIF, JPG, PNG, WebP [[3]](#sources) | Depends on the site | Not checked |

So go through every picture with `image-list.txt`, whatever the paste seems to have kept.

## The same on every site

1. Open `<article>.html` in a browser. If there is a red box on top, read it: it names what isn't ready.
2. Press Ctrl+A, then Ctrl+C (Cmd on a Mac).
3. Start a new, empty draft, click in its body and press Ctrl+V. Wait until it stops changing.
4. If the title came in as the first line, move it to the title field.
5. Go down `image-list.txt`, one picture at a time. If the picture isn't there, add its file from `images` at the place the list names. Then set its alt text, caption, credit and link, as below.
6. Save, reload the draft, and look at every picture again. One can show at first and be gone after a reload.
7. Publishing is yours, when it looks right.

## Substack

- **Add a picture:** drag the file into the draft, or use the image button [[3]](#sources).
- **Alt text:** the three dots at the picture's top right, then **Edit alt text** [[4]](#sources).
- **Caption:** the same three dots, then **Edit caption** [[5]](#sources). Put the credit there too, or leave it as the line under the picture.
- **Link on a picture,** such as a table's Sheet: click the picture so it has a blue border, then the link button or Ctrl+K [[5]](#sources).
- These need the editor on the web; the app doesn't have all of them.

## WordPress

- **Pasted pictures:** click each one. If its toolbar has **Upload to Media Library** (an arrow pointing up), press it, or the picture may break later [[1]](#sources).
- **Add a picture:** type `/image` and press Enter, then upload the file [[1]](#sources).
- **Alt text:** the **Alternative text** box in the block's settings [[1]](#sources).
- **Caption:** **Add caption** in the block's toolbar [[1]](#sources).
- **Link on a picture:** the link button in the block's toolbar [[1]](#sources).

## Medium

- **Add a picture:** drag the file into the story, or upload it from the editor's menu [[6]](#sources).
- **Alt text:** click the picture, then **Alt text** [[6]](#sources).
- **Caption:** click the picture and type. Captions can't be in italics [[6]](#sources).
- **Link on a picture:** click it, then Ctrl+K [[6]](#sources).
- Medium's own import tool needs a public web address, so it can't read this page from your computer [[7]](#sources).

## Sources

WordPress's page was read in full. Substack's and Medium's help pages don't open for a script, so those were read as a search engine quotes them; check them if a button isn't where this says.

1. WordPress: [Image block](https://wordpress.org/documentation/article/image-block/)
2. Medium: [Trouble importing content using the import tool](https://help.medium.com/hc/en-us/articles/360033931713-Trouble-importing-content-using-the-import-tool)
3. Substack: [How do I embed media in my post](https://support.substack.com/hc/en-us/articles/360037832971-How-do-I-embed-media-in-my-post-e-g-images-video-GIFs)
4. Substack: [How do I add alt text to an image](https://support.substack.com/hc/en-us/articles/48404618511508-How-do-I-add-alt-text-to-an-image-on-a-Substack-post)
5. Substack: [How can I edit images on a Substack post](https://support.substack.com/hc/en-us/articles/4414829453204-How-can-I-edit-images-on-a-Substack-post)
6. Medium: [Using images](https://help.medium.com/hc/en-us/articles/215679797-Using-images)
7. Medium: [Importing a post to Medium](https://help.medium.com/hc/en-us/articles/214550207-Importing-a-post-to-Medium)
