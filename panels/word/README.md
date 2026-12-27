# Draftsman's side panel in Word

A task pane for Word on Windows, Mac and the web. It reads the open document, runs the same six checks as `sync_panel` ([docs/document-checks.md](../../docs/document-checks.md)) and shows them as a strip: blockiness, color, fonts, spacing, contrast and alt text. Colors, fonts and spacing say "No brand yet" until the panel has a brand profile (panels spec, job 10).

This is the skeleton (job 4). The findings list with Jump and Skip comes in job 5, and alt text approval in job 6.

## Files

| File | What it is |
| --- | --- |
| `manifest.xml` | The add-in's manifest. `{BASE}` and `{VERSION}` are filled in by the build |
| `taskpane.html`, `taskpane.css` | The panel's page |
| `commands.html` | The command file Word requires; it only loads Office.js |
| `assets/` | Icons from the Draftsman brand kit (see `assets/license.txt`) |
| `node-stub.ts` | What the bundle gets in place of Node's modules |

The panel's code is in `src/panels/word/`: `panel.ts` (Word's API in, the checks out), `strip.ts` (the strip's readings) and `taskpane.ts` (the page). It reads the document with `body.getOoxml()`, Word's flat XML of the document, through `src/formats/flat-opc.ts`, so it uses the same Word reader as the rest of Draftsman.

## Build

```bash
npm run word-panel -- --base https://example.org/draftsman/word-panel/
```

This writes `panels/word/out/`: the manifest with every address under `--base`, the page, `taskpane.js` (bundled for the browser) and the icons. `--base` is where the files will be served from: https, ending in a slash. Without it, the build uses `DRAFTSMAN_PANEL_BASE`, and then `https://owensappliedthinking.com/draftsman/word-panel/`, which doesn't serve the panel yet.

## Checks

- `test/word-panel.test.ts`: the document read through a stand-in of Word's API gives the same model as the .docx; the strip; the manifest's addresses, icons and resources; the bundle runs with no Node.
- CI's "Word panel manifest" job runs Microsoft's validator, `office-addin-manifest validate`, which asks Microsoft's validation service.

## Trying it in Word

The files have to be served over https first, at the `--base` the build used. Then, in Word on the web: Insert, Add-ins, Upload My Add-in, and pick `manifest.xml`. The panel opens from **Check document** on the Home tab.
