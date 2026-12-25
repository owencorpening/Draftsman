# What Substack, WordPress and Medium keep when you paste

`export_article` makes a web page to copy an article from. Nobody has checked yet what each site's editor keeps when that page is pasted into it, so Draftsman makes no promise about it. This is the check. It needs your own accounts, and takes about 10 minutes a site. Nothing gets published.

## Make the page

1. In your AI app, open a folder with a finished markdown article. The best one has a header image, a stock photo with a credit, a table figure linked to a Google Sheet, a pull quote, a list and a few links in the text.
2. Ask: `Export article.md so I can publish it.` (with your article's name)
3. Open the page it names, `article-export/article.html`, in Chrome.
4. If there is a red box on top, read it. It isn't copied with the rest.

## Paste it

Do this once for each site, in a new draft: a Substack post, a WordPress post in the block editor, and a Medium story.

1. On the page, press Ctrl+A, then Ctrl+C.
2. Click in the body of the empty draft and press Ctrl+V. Wait until it stops changing.
3. Compare the draft with the page, and fill in the row below: yes, no, or what happened instead.
4. Reload the draft and look at the pictures again. A picture can show at first and be gone after a reload.
5. Delete the draft.

| What to look for | Substack | WordPress | Medium |
| :--- | :--- | :--- | :--- |
| Date, and the browser | | | |
| Every picture is there after a reload | | | |
| Pictures are in the right places | | | |
| A table figure still links to its Sheet (click it) | | | |
| A picture's alt text is there (open the picture's settings) | | | |
| The credit is under its photo, and its links work | | | |
| The caption is under its figure: as text, or as the site's own caption? | | | |
| Headings, bold, italics, lists and quotes look right | | | |
| Links in the text work | | | |
| The title came in as text in the body (delete it there if so) | | | |
| Pasting `article.md` as plain text (Ctrl+Shift+V) instead: is markdown understood? | | | |

## If a picture doesn't come along

`article-export/image-list.txt` has the way by hand: each picture's file, in order, where it goes, and its alt text, caption, credit and link to copy in. Note how long that takes for one article. It says how much the next step, handing the export to a Substack server you already have, is worth.

Put the filled-in table here, or in [issue #82](https://github.com/owencorpening/Draftsman/issues/82). The format of the export follows from it.
