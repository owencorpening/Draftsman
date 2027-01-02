# Tables: which mulch kept the beds damp?

A plain table becomes a numbered figure that links to its data, and a screenshot of a table becomes a real table. The garden and its numbers are made up. The draft has the same table twice, once as a table and once pasted in as a screenshot, a common shortcut. `mulch-screenshot.png` was drawn for this demo.

**Turn Google off first**, or your recording makes a Google Sheet that anyone with the link can open: see [Before you record](../README.md#before-you-record-turn-google-off).

## What to type

The prompt, exactly:

> Using Draftsman, make this document as publish-ready as you can

It needs the file's name, as a second line: `The file is article.md.` or `The file is article.docx.`

The AI changed nothing yet. In both runs it said the picture repeats the table and has no alt text or credit, and suggested cutting that section. The reply, the same for both:

> Keep the section, but turn the screenshot into a real table. Turn the first table into a figure, and save its data as a CSV that the figure links to.

Still nothing changed. The AI showed the table it had typed from the screenshot, to be checked against it, and a caption, alt text and source line for the figure. It also noticed that "This is the picture the members passed around" would no longer be true, and offered new words. After checking every number against the screenshot, the second reply:

> Yes to all. Then make a copy I can publish from.

## Shot list

About 2 minutes, the same for both formats. In Word, close the document before you type the prompt, and open it again for shot 6.

| # | Time | On screen | What to do | Narration |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:20 | The draft | Stop at the table, then at the screenshot | "Here's a table, and the same table as a screenshot. Many sites can't show the first, and nobody can use the numbers in the second." |
| 2 | 0:20–0:30 | The AI chat | Type the prompt and the file's name | "One request, to the AI I already use." |
| 3 | 0:30–0:45 | The AI's answer, then the first reply | Type the reply | "It spotted that they're the same. I want both, done properly." |
| 4 | 0:45–1:05 | The typed table beside the screenshot | Compare a row or two | "The AI typed the screenshot out. Nothing changes until I've checked its numbers." |
| 5 | 1:05–1:10 | The AI chat | Type the second reply | "They're right, so yes." |
| 6 | 1:10–1:35 | The finished article | Stop at the figure, then at the new table | "The first is a clean picture with a number, a caption and a source. The screenshot is a real table now." |
| 7 | 1:35–1:50 | The figure, then the CSV in a spreadsheet | Click the figure to open the CSV (Ctrl+click in Word) | "Click the figure and you get the data." |
| 8 | 1:50–2:00 | `article-export/article.html` in a browser | Hold on the page | "And a copy to paste into my site. The data link works once the file is online." |

Don't say that Draftsman offered to convert the screenshot, or that Draftsman read it. I asked for it, and the AI read the picture.

## What's in after/

**[markdown/](after/markdown/)**

| File | What it is |
| --- | --- |
| `article.md` | The finished article |
| `mulch-screenshot.png` | The draft's screenshot, no longer in the article |
| `mulch-moisture.csv` | The first table's data, which the figure links to |
| `images/soil-moisture-and-days-until-dry-under-each-cover-table.png` | The first table as a figure |
| `images/soil-moisture-and-days-until-dry-under-each-cover-table.provenance.json` | What it was made from: the table, caption, alt text, source and style |
| `article-export/` | The copy to publish from: `article.html`, `article.md`, `image-list.txt`, the figure and the CSV |

**[word/](after/word/)**

| File | What it is |
| --- | --- |
| `article.docx` | The finished article, with a real Word caption and a real Word table |
| `soil-moisture-and-days-until-dry-for-four-tomato-b-table.csv` | The first table's data, which the figure links to |
| `images/soil-moisture-and-days-until-dry-for-four-tomato-b-table.png` | The first table as a figure |
| `images/soil-moisture-and-days-until-dry-for-four-tomato-b-table.provenance.json` | What it was made from: the table, caption, alt text, source and style |
| `images/which-mulch-kept-the-beds-damp-cover.png` | A link-preview image, made without being asked for. It isn't in the article |
| `images/which-mulch-kept-the-beds-damp-cover.provenance.json` | How it was made |
| `article-export/` | The copy to publish from, as for Markdown |

## What Draftsman still didn't do

- **Offer to convert the screenshot.** Both runs looked at the picture, saw the same table, and suggested cutting it. They typed it out only when asked.
- **Call the copy ready.** Each `image-list.txt` gives two reasons: the CSV has to be put online before the figure's link works for readers, and the second table is a plain table, which some sites can't show.
- **Take the old screenshot out of the Word file.** It no longer shows, but it stays inside `article.docx`, so that undo can bring it back. Anyone who unzips the file can see it.
- **Ask before making the cover** in the Word run.

## How these runs were done

On 2027-01-01, as described [one folder up](../README.md#how-the-runs-were-done): a fresh Claude Code session for each file (version 2.1.358, Claude Opus 5.6), with only Draftsman's tools, its skills and `Read`. Google was off, and `list_setup` was asked first to make sure. `after/` is what came out, unedited, from the first run of each.

The numbers in both new tables were checked against the screenshot by eye, and `test/before-after-demo.test.ts` checks them too.
