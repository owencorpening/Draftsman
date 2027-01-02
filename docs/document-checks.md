# The document checks: what each metric counts

**Status:** `sync_panel` and the Word panel run them; neither is released yet. What they cover of WCAG, and what they get wrong, is in [accessibility-coverage.md](accessibility-coverage.md).

[`src/document-checks.ts`](../src/document-checks.ts) has six checks for the Word and Google Docs side panels. `checkDocument(document, profile)` runs all six and returns `metrics` and `findings`; each check can also be called alone. The findings are in the [mailbox](mailbox.md) format. Nothing here changes the document, and the same document always gives the same findings, with the same ids.

## What goes in

**The document**, as a list of paragraphs and tables in order. A paragraph has a kind (`text`, `heading`, `list-item`, `quote`, `pullquote`, `code`, `caption` or `rule`), the space before and after it, and its text and pictures. Text comes in runs, each with a font, size, color and highlight. A table has a header flag and its cells. Include empty paragraphs, so that the paragraph numbers agree with the mailbox's. Text outside the main text goes in `parts`, each with `where` it is, such as `the header of section 2`. Only contrast and alt text read those.

**The brand profile:**

```json
{
  "palette": ["#1f2933", "#1f4e79"],
  "fonts": ["Source Sans 3", "Lora"],
  "spacing": { "text": { "before": 0, "after": 8 }, "heading": { "before": 18 }, "table": { "after": 0 } }
}
```

`spacing` is in points, for each kind of paragraph; `table` is for every paragraph in a table. An empty palette or font list, or a kind or side with no spacing, means that isn't checked.

A profile isn't a [style file](../README.md). A style file is for the images Draftsman draws. A profile can take its palette and fonts from one, but a style file has no paragraph spacing.

## What comes out

| Metric | Counts | A finding for | Fix |
| --- | --- | --- | --- |
| `blockiness` | A score (higher is blockier), the longest run of plain text in words, all words, breaks and headings | The longest run, if it is over 300 words | None |
| `colorDrift` | Places where the text color isn't in the palette, and which colors | Each place | If the palette has one color |
| `fontDrift` | Places where the font isn't in the profile, and which fonts | Each place | If the profile has one font |
| `spacing` | Paragraphs whose space before or after isn't the profile's | Each paragraph | Always, for the sides that are off |
| `contrast` | Places under 4.5:1 (WCAG 1.4.3), the lowest contrast in the document, and the places it can't tell (`unknown`) | Each place | None |
| `altText` | All pictures: with alt text, decorative and missing | Each picture that is missing it | None |

A place is a stretch of text in one paragraph with one color or font. Text that is only spaces isn't counted.

## What the document doesn't say

A font, color or space that is inherited or automatic is never guessed:

- **Color drift** skips text with no color of its own, or with a word such as `auto` in its place.
- **Contrast** uses the color the text shows in, `shownColor`, when the model gives it, and the text's own color when not. Text with neither, or with `auto`, is skipped: the editor picks a color that can be read. No highlight at all means a white page. A `shownColor` or a highlight that isn't a color, such as `unknown`, means that it can't be told. Those places are counted in `unknown`, with the first one's words, and are never a finding.
- **Font drift** skips text with no font of its own.
- **Spacing** skips a side with no value.

So a low count can mean that the document says little about its look. For contrast, the Word reader fills in what styles say; see below.

## Details

- **Colors:** `#ABC`, `#aabbcc` and `#AABBCC` are one color. **Fonts:** capitals and extra spaces make no difference. **Spacing:** less than 0.05 points apart is the same.
- **Contrast** compares the exact ratio, and rounds only to show it. Large text is held to 4.5:1 too. In a shaded paragraph or table cell, give the shading as the text's highlight, or white text on a dark header is measured on white. The Word reader does this, and gives hidden text no color.
- **Colors from styles, in Word files** ([`src/formats/docx-colors.ts`](../src/formats/docx-colors.ts)). The text's own color wins, then its character style, its paragraph style, the table's style and the document's defaults. Each style is followed through the ones it is based on. Shading goes the same way, with the table cell and the page's background color behind it. Theme colors are looked up in the document's theme, with its tint or shade. Only contrast uses these: color drift still compares the text's own color, because that is what its fix changes. Where Word's order or the file leaves a doubt, the answer is `unknown`; [the list](accessibility-coverage.md#what-the-two-checks-get-wrong) says where.
- **Outside the main text, in Word files** ([`src/formats/docx-parts.ts`](../src/formats/docx-parts.ts)). Headers, footers, footnotes, endnotes, comments and text boxes are read once each, where Word shows them. A note has the number Word gives it, unless the file leaves that open, such as numbers that start again on each page. A text box is named by the words before it, and its text is measured on its fill. The other four checks leave these places out, so a header doesn't count as the article's text.
- **Alt text** that is only spaces, or only a file's name such as `IMG_2041.jpeg`, is missing. A picture marked decorative is never missing it.
- **Groups, drawn shapes, ink and old pictures** have a `kind` (`group`, `shape`, `ink` or `old`), and their finding says to add the alt text in Word. A group is one picture, with its parts' alt text when it has none of its own and every part has some. A paragraph that starts with a shape or ink doesn't break a run of text for blockiness.

### Blockiness

The score is the one in [oat-tools' blockiness report](https://github.com/owencorpening/oat-tools/tree/main/tools/blockiness), with the same formula. A run of text is broken by a heading, a quote, a pull quote, code, a rule, a table, or a paragraph that starts with a picture. Lists, captions and empty paragraphs neither break a run nor add words to it. That goes for lists typed by hand with `-`, `1.`, ✅ or ❌ too, and for a line such as "Good points:" right above a list.

A document isn't markdown, so an article can score a little differently in the report:

- The report counts list dashes, numbers and table bars as words. They aren't text in a document.
- It knows a list's label by its bold type as well. Here only one that ends in a colon counts.
- It has a rule for `<details>`, which documents don't have.
- It gives an empty file 30. Here a document with no words has 0.
