# The brand profile

What the checks compare a document with, and the four questions on who it is for and how it sounds. It lives in the working folder, `.draftsman/brand.json`, and `set_brand` writes it.

## The questions

`set_brand` called with nothing changes nothing and lists the questions still open, in this order. The AI asks them one at a time and saves each answer with another `set_brand` call.

| Field | The question | What the answer changes |
| --- | --- | --- |
| `palette` | Which colors may text be? | Text in any other color is flagged; low contrast is measured against these |
| `fonts` | Which fonts may text use? | Text in any other font is flagged |
| `spacing` | Space before and after body paragraphs, headings and list items, in points | Paragraphs spaced differently are flagged |
| `captions` | Font, size, italic, above or below, alignment, and the label (Figure, Table) | Captions that look different are flagged; new captions are written this way |
| `quiz.audience` | Who is this for, and what pain does it take away? | Drafted captions and headings speak to them |
| `quiz.positioning` | Why choose it over what they do now? | Summaries lead with it |
| `quiz.valueProposition` | In one plain sentence, what does the reader get? | The opening line suggested for covers and summaries |
| `quiz.tone` | How does it sound? | Drafted captions and headings take this tone. Alt text never does: it describes the picture plainly |

A list or a section given replaces the one there; the quiz's answers replace one by one. The AI is told never to make up a color or font. Only `palette`, `fonts` and `spacing` are checked so far; the captions check and the quiz's uses come with later steps of the panels spec.

## The file

```json
{
  "version": 1,
  "palette": ["#1f2933", "#2563eb"],
  "fonts": ["Source Sans 3"],
  "spacing": { "text": { "after": 8 }, "heading": { "before": 18, "after": 6 } },
  "captions": { "italic": true, "position": "below", "label": "Figure" },
  "quiz": { "audience": "…", "positioning": "…", "valueProposition": "…", "tone": "…" }
}
```

`spacing` takes the paragraph kinds of [document-checks.md](document-checks.md), and `table` for paragraphs in tables. A file with only `palette` and `fonts`, as earlier versions wrote, still reads.

## Corrections: "Save this to the brand?"

When the user fixes the same look by hand, or says the brand has changed, the AI can queue a correction with `sync_panel`'s `corrections`. It goes into the document's mailbox as `pending`, and the Word panel asks "Save this to the brand?". Nothing changes in the brand until the person says Save there.

The next `sync_panel` saves each correction they said yes to whose scope is `brand`: a color or font takes the place of the one it replaces, or joins the list; spacing becomes the body text's, since a correction doesn't say which kind of paragraph. It then takes the correction off the list and logs it. One they said no to is never saved. Corrections for one document, or one kind of document, are kept as they are for now.

`sync_panel` also keeps a copy of the brand in the Word file, as a custom XML part in the namespace `urn:draftsman:brand`, so the panel's strip compares with it too.

## Tests

`test/brand.test.ts`: the questions in order, the file valid after each answer, bad answers refused, older files read, the brand kept in a Word file, corrections saved only after a yes and never after a no.
