# Tables: which mulch kept the beds damp?

A plain table becomes a numbered figure that links to its data. The garden and its numbers are made up. The draft also has the same table pasted in as a screenshot, a common shortcut. `mulch-screenshot.png` was drawn for this demo.

**Turn Google off first**, or your recording makes a Google Sheet that anyone with the link can open: see [Before you record](../README.md#before-you-record-turn-google-off).

## What to type

The prompt, exactly:

> Using Draftsman, make this document as publish-ready as you can

It needs the file's name, as a second line: `The file is article.md.` or `The file is article.docx.`

Each needed one reply. It asks for the data file, which isn't part of the one prompt.

- **Markdown:**
  > Keep the section and the wording. Save the table's data as a CSV and link it from the figure.
- **Word:**
  > The alt text is right, and keep the section. Save the table's data as a CSV and link it from the figure.

## Shot list

About 1 minute 40 seconds, the same for both formats. In Word, close the document before you type the prompt, and open it again for shot 4.

| # | Time | On screen | What to do | Narration |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:20 | The draft | Stop at the table, then at the screenshot | "Here's a table, and the same table as a screenshot. Many sites can't show the first, and nobody can use the numbers in the second." |
| 2 | 0:20–0:30 | The AI chat | Type the prompt and the file's name | "One request, to the AI I already use." |
| 3 | 0:30–0:50 | The AI's summary, then the reply | Type the reply | "The table is a figure now. I also want readers to have the numbers, so I ask for a data file." |
| 4 | 0:50–1:15 | The finished article | Stop at the figure and its caption | "A clean picture of the table, with a number and a caption. Its alt text has every number, for people who can't see it." |
| 5 | 1:15–1:30 | The figure, then the CSV in a spreadsheet | Click the figure to open the CSV (Ctrl+click in Word) | "Click it and you get the data." |
| 6 | 1:30–1:40 | The article again | Hold on the figure | "The link works for readers once the file is online beside the article." |

Don't say that Draftsman converted the screenshot, or that the figure has a credit. It did neither.

## What's in after/

**[markdown/](after/markdown/)**

| File | What it is |
| --- | --- |
| `article.md` | The finished article |
| `mulch-screenshot.png` | The draft's screenshot, unchanged |
| `soil-moisture-and-days-until-dry-for-four-tomato-b-table.csv` | The table's data, which the figure links to |
| `images/soil-moisture-and-days-until-dry-for-four-tomato-b-table.png` | The table as a figure |
| `images/soil-moisture-and-days-until-dry-for-four-tomato-b-table.provenance.json` | What it was made from: the table, caption, alt text and style |
| `article-export/` | The copy to publish from: `article.html`, `article.md`, `image-list.txt`, the pictures and the CSV |

**[word/](after/word/)**

| File | What it is |
| --- | --- |
| `article.docx` | The finished article, with a real Word caption |
| `moisture-and-drying-time-for-a-bare-bed-and-beds-u-table.csv` | The table's data, which the figure links to |
| `images/moisture-and-drying-time-for-a-bare-bed-and-beds-u-table.png` | The table as a figure |
| `images/moisture-and-drying-time-for-a-bare-bed-and-beds-u-table.provenance.json` | What it was made from: the table, caption, alt text and style |

## What's missing

| Piece | Markdown | Word | Issue |
| --- | --- | --- | --- |
| A credit or source line under the figure | Missing | Missing | [#101](https://github.com/owencorpening/Draftsman/issues/101) |
| The screenshot noticed as a table, or turned into one | Alt text only; the AI suggested cutting it | Alt text only, written without seeing the picture | [#102](https://github.com/owencorpening/Draftsman/issues/102), [#105](https://github.com/owencorpening/Draftsman/issues/105) |
| A warning that the screenshot has no source | Only in the exported copy | Missing | [#103](https://github.com/owencorpening/Draftsman/issues/103) |
| Showing the caption before making the figure | Didn't | Didn't | [#106](https://github.com/owencorpening/Draftsman/issues/106) |
| A copy to publish from | Made | Not made: `export_article` has taken Word files only since 2026-12-27, after this run | [#82](https://github.com/owencorpening/Draftsman/issues/82) |

These are the runs of 2026-12-26. Since then `find_tables` lists such a picture in a markdown article, and `picture_to_table` replaces it with a table the user has checked ([#102](https://github.com/owencorpening/Draftsman/issues/102)). The demo hasn't been run again.

`review_article` on both finished files finds nothing left to fix. It doesn't look for the pieces above.
