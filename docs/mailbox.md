# The mailbox: what the side panels read

**Status:** `sync_panel` writes and reads it in Word files ([side-panel-sync.md](side-panel-sync.md)). No panel reads it yet, and Google Docs aren't covered.

The mailbox is a piece of JSON kept with a document. The AI writes its findings and drafts into it, the Word and Google Docs side panels show them, and the panel writes back what the person decided. [`src/mailbox.ts`](../src/mailbox.ts) is the format, and `npm run schema` writes [`schemas/mailbox.schema.json`](../schemas/mailbox.schema.json) from it.

## Example

```json
{
  "version": 2,
  "findings": [
    {
      "id": "color-1",
      "kind": "color-drift",
      "location": {
        "type": "text",
        "paragraph": 4,
        "text": "three dams",
        "before": "The river has ",
        "after": " above the city."
      },
      "message": "This blue isn't in the brand palette. The brand's is #1f4e79.",
      "fix": { "set": "color", "from": "#1f4e7a", "to": "#1f4e79" },
      "status": "open"
    },
    {
      "id": "alt-1",
      "kind": "alt-missing",
      "location": { "type": "picture", "paragraph": 7, "picture": "kix.a1b2c3" },
      "message": "This picture has no alt text.",
      "status": "open"
    }
  ],
  "altText": [
    { "picture": "kix.a1b2c3", "text": "A concrete dam seen from the river below", "status": "pending" }
  ],
  "corrections": [
    {
      "id": "correction-1",
      "change": { "set": "font", "from": "Arial", "to": "Source Sans 3" },
      "scope": "document-kind",
      "status": "pending"
    }
  ],
  "log": [
    { "who": "agent", "what": "Checked the document: 2 findings.", "at": "2027-01-12T09:30:00.000Z" }
  ]
}
```

All five fields are always there. An empty mailbox has `"version": 2` and four empty lists.

## `version`

The version of the format, now 2. A reader refuses any field or word it doesn't know, so every change to the format raises the number, even a new finding kind. A panel that meets a higher number than its own leaves the mailbox alone and asks the person to update the panel.

Version 2 added `part` to a location. A mailbox of version 1 still opens, with everything in it, and is saved as version 2 at the next change.

## `findings`

| Field | What it holds |
| --- | --- |
| `id` | Any text that no other finding in this mailbox has. |
| `kind` | `blockiness`, `color-drift`, `font-drift`, `spacing`, `contrast` or `alt-missing`. |
| `location` | Where it is; see [below](#location). |
| `message` | What is wrong, in plain words, for the writer. |
| `fix` | Only when one fix is certain. Otherwise the field is left out. |
| `status` | `open`, `applied` (the fix was made) or `skipped` (the person chose to leave it). |

`alt-missing` is the name `review_article` already gives a picture with no alt text. The other five are new. `review_article`'s other kinds, such as dead links, aren't in the mailbox.

A fix has `set`, `from` and `to`:

| `set` | `from` and `to` |
| --- | --- |
| `color` | Text colors with six digits, like `#1f2933`. Capitals make no difference. |
| `font` | Font names. |
| `spacing` | `before`, `after` or both: the space around the paragraph, in points. `from` and `to` name the same sides. |

## `location`

Word and Google Docs have no paragraph id in common, so a location is a place to look first, plus the words that have to be there.

| Field | What it holds |
| --- | --- |
| `type` | `text` or `picture`. |
| `paragraph` | The paragraph's number, counted from 0. Every paragraph of the main text counts, in order: empty ones, headings, list items and those in table cells. Headers, footers, footnotes, comments and text boxes don't; with `part`, the count starts from 0 in that place. |
| `text` | For `text`: the exact words the finding is about, or the whole paragraph if it's about all of it. When it covers several paragraphs, those in the first one. Empty only for an empty paragraph. |
| `before`, `after` | For `text`, optional: up to about 30 characters on each side, in the same paragraph. They tell two places with the same words apart. |
| `paragraphs` | For `text`, optional: how many paragraphs it covers, counting the first. Left out, it's 1. |
| `picture` | For `picture`: the id the document gives it. In Google Docs that is the object id (`kix.…`), in Word the `id` of the drawing's `docPr`, or the shape's id (`_x0000_i1025`) for a picture in the old format. In a header, footer, note or comment the name of its part in the file comes first, such as `header1:3`, because each part has its own ids. |
| `part` | Optional: where it is when that isn't the main text, in words that go after "in", such as `the header of section 2`, `footnote 3` or `a text box near “The river has”`. The panel can't select or change anything there, so **Jump** says where to look. |

### When the text has moved

The panel compares words with every run of spaces, tabs and line breaks as one space, and leaves out pictures and the marks of footnotes and comments. A spacing fix needs a paragraph with these words and no others; when several paragraphs have the same words, or none, the panel makes it only if checking the document again still gives it for that paragraph.

1. **Look in `paragraph`.** If `text` is there once, with `before` and `after` around it when they are given, that's the place.
2. **If not, look through the whole document** for the same. If there is exactly one, that's the place. If `text` is empty, skip this step: an empty paragraph can't be told from another.
3. **None, or more than one:** the place is lost. The panel says that the text has changed since the check, keeps the finding `open`, doesn't offer the fix, and suggests checking again. It doesn't pick the nearest.

For a picture, it looks for the id. If no picture has it, or two do (a copied picture in Word can keep its id), the place is lost in the same way. `paragraph` then only helps to scroll near it.

Before making a fix, the panel also checks that the place still has the `from` value. If it doesn't, someone has changed it, and the panel leaves it alone. When `paragraphs` is more than 1, it checks every one of them.

## `altText`

| Field | What it holds |
| --- | --- |
| `picture` | The picture's id, as in a location. One draft for each picture. |
| `text` | The draft or, once edited, the person's own words. |
| `status` | `pending` (waiting for the person), `approved`, `edited` (approved with the person's own words), `rejected`, or `decorative` (the picture needs no alt text). Only a decorative picture's `text` can be empty. |

## `corrections`

Changes to the brand that the person made or asked for, waiting for approval.

| Field | What it holds |
| --- | --- |
| `id` | Any text that no other correction in this mailbox has. |
| `change` | `set`, `from` and `to`, as in a fix. Without `from`, the value is new: the brand gets one more color, say. |
| `scope` | `document` (this document), `document-kind` (this kind of document) or `brand` (the whole brand). |
| `status` | `pending`, `approved` or `rejected`. |

## `log`

What was done, oldest first.

| Field | What it holds |
| --- | --- |
| `who` | `panel` or `agent`. |
| `what` | What was done, in plain words. |
| `at` | When, in UTC, like `2027-01-12T09:30:00.000Z`. |

## Checking a mailbox

`checkMailbox(text)` takes the stored text and gives the mailbox, or every problem with its field and a sentence: "findings[0].status is "done", expected one of open, applied, skipped." `[0]` is the first in the list.

The JSON schema can't say everything the function checks. These are only in `checkMailbox`: ids and pictures that must not repeat, alt text that is empty but not decorative, and spacing that names no side or different ones in `from` and `to`.
