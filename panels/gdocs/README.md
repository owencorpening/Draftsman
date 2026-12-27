# Draftsman's side panel in Google Docs

An Apps Script sidebar for Google Docs. It reads the open Doc with `DocumentApp`, runs the same six checks as the Word panel ([docs/document-checks.md](../../docs/document-checks.md)) and shows them as the same strip: blockiness, color, fonts, spacing, contrast and alt text. Colors, fonts and spacing say "No brand yet" until the panel has a brand profile (panels spec, job 10).

This is the skeleton (job 8). It asks Google for two things only: this Doc (`@OnlyCurrentDoc`, the `documents.currentonly` scope) and a sidebar. The findings list and alt text approval come after the Google mailbox spike (jobs 7 and 9).

## Files

| File | What it is |
| --- | --- |
| `appsscript.json` | The Apps Script manifest, with the two scopes |
| `Code.js` | The menu item, the sidebar, and `panelState()`, which the sidebar calls |
| `Sidebar.html` | The sidebar, drawn as text only |
| `Panel.js` (built) | The checks, bundled from `src/panels/gdocs/` and Draftsman's own checks, as the global `DraftsmanPanel` |

## Build and try it

```bash
npm run gdocs-panel
```

This writes `panels/gdocs/out/`, ready for `clasp push`. To try it on a Doc: make an Apps Script project bound to a test Doc (Extensions, Apps Script), put its script id in a `.clasp.json` in `panels/gdocs/out/`, run `clasp push`, then reload the Doc and choose Extensions, Draftsman, Check document.

## What differs from Word

- Apps Script gives an inline picture no id, so the panel numbers pictures in order: `image-1`, `image-2`. The Docs mailbox (job 7) decides how that lines up with the object ids Google's Docs API uses.
- Google Docs has no header-row mark Apps Script can read, so no table is taken to have one.

## Checks

`test/gdocs-panel.test.ts`: a Doc read through a stand-in of `DocumentApp`; the strip; the two scopes; and the built project run as Apps Script runs it, with stand-ins for `DocumentApp` and `HtmlService`.
