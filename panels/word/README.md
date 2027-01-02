# Draftsman's side panel in Word

A task pane for Word on Windows, Mac and the web. It reads the open document, runs the same six checks as `sync_panel` ([docs/document-checks.md](../../docs/document-checks.md)) and shows them as a strip: blockiness, color, fonts, spacing, contrast and alt text. Colors, fonts and spacing are compared with the brand profile that `sync_panel` keeps in the file ([docs/brand-profile.md](../../docs/brand-profile.md)), and say "No brand yet" without one. When your AI queued a brand correction, the panel asks "Save this to the brand?"; the next `sync_panel` saves each one you said yes to.

Below the strip is the list your AI left in the document with `sync_panel` ([docs/side-panel-sync.md](../../docs/side-panel-sync.md)): each open finding, with **Jump**, which selects its place; **Apply**, for a finding with one certain fix (a color or font off a one-color or one-font brand, or spacing), which makes it once it has checked the place still has what the check saw; and **Skip**, which marks it skipped in the document and logs it. When the words have changed since the check, Jump selects nothing and says to check again, as [docs/mailbox.md](../../docs/mailbox.md) says. Under it are the alt text drafts your AI wrote: change the words if you like, then **Approve** (the alt text goes into the picture), **Reject** (your AI can draft again) or **Decorative** (for a picture that needs none). Word's add-in API can't mark a picture decorative, so the panel asks you to tick it in Word's Alt Text pane, and it can't reach a picture that floats beside the text; for that one it says so. Every decision is logged in the mailbox, and the next `sync_panel` keeps it.

The guide for people who use the panel is [docs/getting-started/word-panel.md](../../docs/getting-started/word-panel.md). `npm run word-panel-pictures` draws its pictures again after a change to how the panel looks.

## Free and with the pack

The strip, the findings list, Jump and Skip are free. Apply, alt text approval and brand corrections come with the Accessibility and Brand Pack: a key typed into the panel, checked there with no server ([docs/pack-license.md](../../docs/pack-license.md)).

## Accessibility

The panel sells accessibility, so it has to pass its own checks:

- Everything works by keyboard. When an item leaves a list, focus goes to the one that took its place, or to the list's heading when none is left. When something can't be done, the item says why and keeps focus.
- Results and errors are said through one live region, `#say`. Messages elsewhere on the page are plain text, so nothing is heard twice.
- Each reading says "Good" or "Needs a look" in words, and **What these readings mean** has the sentence behind each.
- It is dark when Office's theme is dark. Word has no event for a changed theme, so the panel reads it again when it gets focus. In Windows' high contrast themes the system's colors are used.
- Sizes are in `rem`, so the reader's text size counts. Keep it that way, and keep new colors in the two lists at the top of `taskpane.css`, where the tests measure them.

## Files

| File | What it is |
| --- | --- |
| `manifest.xml` | The add-in's manifest. `{BASE}` and `{VERSION}` are filled in by the build |
| `taskpane.html`, `taskpane.css` | The panel's page |
| `commands.html` | The command file Word requires; it only loads Office.js |
| `assets/` | Icons from the Draftsman brand kit (see `assets/license.txt`) |
| `node-stub.ts` | What the bundle gets in place of Node's modules |

The panel's code is in `src/panels/word/`: `panel.ts` (Word's API in, the checks and the mailbox out), `places.ts` (finding a finding's place again), `strip.ts` (the strip's readings), `theme.ts` (whether Word is dark) and `taskpane.ts` (the page). It reads and writes the mailbox through Office's custom XML parts. It reads the document with `body.getOoxml()`, Word's flat XML of the document, through `src/formats/flat-opc.ts`, so it uses the same Word reader as the rest of Draftsman.

## Build

```bash
npm run word-panel -- --base https://example.org/draftsman/word-panel/
```

This writes `panels/word/out/`: the manifest with every address under `--base`, the page, `taskpane.js` (bundled for the browser), the icons, `LICENSE.txt`, and `THIRD-PARTY-LICENSES.txt` with the licence of every project in the bundle. Serve those two with the rest. `--base` is where the files will be served from: https, ending in a slash. Without it, the build uses `DRAFTSMAN_PANEL_BASE`, and then `https://owensappliedthinking.com/draftsman/word-panel/`, which doesn't serve the panel yet. [docs/word-panel-hosting.md](../../docs/word-panel-hosting.md) is the plan for that.

For a release, `npm run word-panel:copy -- <tag> <folder>` builds the panel from the tag and copies it to a folder, and `npm run word-panel:check` asks the address it is served from for every file. Neither publishes anything.

## Checks

- `test/word-panel-findings.test.ts`: places found and lost, Jump's selection, Skip saved with a log line and kept by the next `sync_panel`. Word is the stand-in in `test/fake-office.ts`.
- `test/word-panel-alt-text.test.ts`: Approve and Edit set the picture's alt text and log it; Reject and Decorative change only the mailbox; a floating picture is refused; the next `sync_panel` keeps what was decided.
- `test/word-panel-apply.test.ts`: Apply sets the color, font or spacing, marks the finding applied and logs it, and changes nothing when the place has changed or is lost.
- `test/word-panel.test.ts`: the document read through a stand-in of Word's API gives the same model as the .docx; the strip; the manifest's addresses, icons and resources; the bundle runs with no Node.
- `test/word-panel-trouble.test.ts`: tracked changes, comments, footnotes, text boxes, empty and protected documents, text that moves while Apply works, and Word refusing a call or never answering.
- `test/word-panel-accessibility.test.ts`: the built page in a real browser with the stand-in of Word (`test/panel-page.ts`): every action by keyboard, where focus goes, what is said, names, contrast in light, dark and high contrast, 320 pixels wide at 200% text, and axe's rules.
- `test/word-panel-release.test.ts`: the two release commands, with tags in a throwaway clone and a web server on this computer.
- CI's "Word panel manifest" job runs Microsoft's validator, `office-addin-manifest validate`, which asks Microsoft's validation service.

## Trying it in Word

The files have to be served over https first, at the `--base` the build used. Then, in Word on the web: Insert, Add-ins, Upload My Add-in, and pick `manifest.xml`. The panel opens from **Check document** on the Home tab.

`npm run measure-word-panel` makes reports of 10, 50 and 200 pages and times the check and Jump in the built panel, with the stand-in of Word. What Word itself takes to hand over the document isn't in its numbers.
