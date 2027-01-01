# What the accessibility checks cover

Draftsman checks two things that [WCAG 2.2](https://www.w3.org/TR/WCAG22/) asks for: text contrast, and alt text on pictures. It looks at part of each. Word's own Accessibility Checker looks at more, so use both.

**A clean result isn't proof that a document is accessible.** It means these checks found nothing in the parts they read. No tool can certify a document, and Word's can't either: Microsoft says its checker [misses some issues](https://support.microsoft.com/en-us/accessibility/office-accessibility/rules-for-the-accessibility-checker).

## Not covered

Draftsman doesn't look at any of these:

- **Reading order**, and pictures or boxes that float out of it.
- **Headings:** whether there are any, whether they're real heading styles, and whether a level is skipped.
- **Table headers**, and merged or nested cells. The checks read whether a header row is marked, but nothing uses it.
- **The document's language.**
- **Link text**, such as "click here".
- **Meaning given by color alone.**
- **Whether alt text is right.** The checks see only that there is some and that it isn't a file's name.
- **Pictures of text.** Draftsman makes them itself: a table turned into a figure, or a pull quote, is a picture. WCAG 1.4.5 prefers real text where it can do the job. Where accessibility matters most, keep the table a table.

## Criterion by criterion

Every level A and AA criterion that can apply to a Word document, going by W3C's note on [documents that aren't web pages](https://www.w3.org/TR/wcag2ict-22/). "Fix" means the panel can put the change in the document once you say yes. The Word column is what Microsoft's [list of rules](https://support.microsoft.com/en-us/accessibility/office-accessibility/rules-for-the-accessibility-checker) says it checks in Word; we haven't tested it. All three pages were read on January 1, 2027.

| WCAG 2.2 | Level | Draftsman | Word's checker |
| --- | --- | --- | --- |
| 1.1.1 Non-text Content | A | **Checks part, fixes part.** Pictures in the main text with no alt text, or only a file name. You approve alt text your AI drafted | Yes, for all objects |
| 1.2.1 to 1.2.5 Audio and video | A, AA | No | No. Its captions rule is for PowerPoint and OneNote |
| 1.3.1 Info and Relationships | A | No | Part: heading styles used, table header rows, simple tables |
| 1.3.2 Meaningful Sequence | A | No | No. Its reading order rule is for PowerPoint |
| 1.3.3 Sensory Characteristics ("the box on the right") | A | No | No |
| 1.4.1 Use of Color | A | No | No. Microsoft names it as a limit |
| 1.4.3 Contrast (Minimum) | AA | **Checks part.** Text in the main text with a color set on it. No fix: you choose the color | Yes |
| 1.4.5 Images of Text | AA | No | No |
| 1.4.11 Non-text Contrast (charts, icons) | AA | No | No |
| 2.2.2 and 2.3.1 Moving and flashing pictures | A | No | No |
| 2.4.2 Page Titled | A | No | No |
| 2.4.4 Link Purpose (In Context) | A | No | No |
| 2.4.6 Headings and Labels (do they describe?) | AA | No | No |
| 3.1.1 Language of Page | A | No | No |
| 3.1.2 Language of Parts | AA | No | No |
| 1.3.5, 2.4.3, 2.5.3, 3.3.1 to 3.3.4, 3.3.7 and 4.1.2 Forms in a document | A, AA | No | Part: every content control has a title |

Left out of the table:

- **For a set of documents, not one:** 2.4.1, 2.4.5, 3.2.3, 3.2.4 and 3.2.6.
- **Up to Word, or whatever opens the file, more than the document:** 1.3.4, 1.4.2, 1.4.4, 1.4.10, 1.4.12, 1.4.13, 2.1.1, 2.1.2, 2.1.4, 2.2.1, 2.4.7, 2.4.11, 2.5.1, 2.5.2, 2.5.4, 2.5.7, 2.5.8, 3.2.1, 3.2.2, 3.3.8 and 4.1.3.

Word's checker also looks at two things with no row here: whether the document's permissions shut out screen readers, and alt text that Office wrote by itself and you should read over.

Draftsman's other four readings (blockiness, color, fonts and spacing) are about easy reading and your brand. They aren't WCAG criteria.

## What the two checks get wrong

[`test/accessibility-coverage.test.ts`](../test/accessibility-coverage.test.ts) runs the checks on 27 small Word documents with 20 known problems between them. They were picked to be hard, so the counts don't say how often the checks are wrong in an ordinary document. The checks miss 5 of them and flag 3 places that are fine.

**Missed:**

- A pale text color that comes from a style, not set on the text itself.
- Pale text in a header. Footers, footnotes, comments and text boxes aren't read either.
- A picture in a header.
- Pictures grouped together. Shapes and ink, which Word saves the same way, aren't seen either.
- A picture saved by an old version of Word.

**Flagged, though WCAG allows it:**

- Large text with a contrast between 3:1 and 4.5:1. WCAG allows that from 18 points, or 14 points in bold (two of the three).
- White text on a dark table row, when the dark color comes from the table's style.

A page with a background color is measured as if it were white.
