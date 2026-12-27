# The side panel's list in a Word file

`sync_panel` is the AI's half of the side panel in Word. The panel itself comes later (build steps 4 to 6); this is what it will read.

## What one call does

1. **Reads back** what the person decided in the panel since the last call: findings applied or skipped, alt text approved, edited, rejected or marked decorative, and brand corrections. These come back in `decided`, for the AI to act on with the person.
2. **Checks the document again** with the six checks in [document-checks.md](document-checks.md): long blocks of text, colors and fonts off the brand, uneven spacing, low contrast and pictures with no alt text. Colors, fonts and spacing are compared with the brand profile in `.draftsman/brand.json` ([brand-profile.md](brand-profile.md)) when the working folder has one; with none, only blockiness, contrast and alt text are checked.
3. **Writes the mailbox** ([mailbox.md](mailbox.md)) into the file and logs one line for it, with any brand corrections the AI queued for the panel to ask about ([brand-profile.md](brand-profile.md)).

Before it checks, it saves to the brand each correction the person said yes to in the panel, so the check already uses it. When there is a brand profile, it also keeps a copy of it in the file, for the panel's strip.

## What it keeps

- A finding the person skipped stays skipped while the same finding comes back. A finding that is fixed is gone from the list.
- Alt text the person approved, edited or marked decorative is never replaced by a new draft. A rejected or waiting draft is replaced by a new one.
- A correction the person said yes to, for the whole brand, is saved to the brand and taken off the list. Others stay as the panel left them. A new one the same as one still waiting isn't added twice.
- The log keeps its last 200 lines.

## Where it is in the file

The mailbox is a custom XML part, the place Word keeps data for add-ins: `customXml/itemN.xml`, with its properties part and the relationships and content types Word needs. Its root is `<mailbox xmlns="urn:draftsman:mailbox">`, holding the mailbox as JSON. A second call writes over the same part. The brand's copy is a part of the same kind, in the namespace `urn:draftsman:brand`. Every other part of the file stays byte for byte the same, so nothing a reader sees changes.

## What it refuses

It changes nothing when:

- the file is open in Word or LibreOffice (its lock file is beside it);
- the mailbox in the file can't be read, for example one written by a newer panel;
- a draft names a picture the document doesn't have, is empty, or there are two for one picture;
- the file isn't a Word file. Google Docs come with build step 7.

## Tests

`test/panel-mailbox.test.ts`: the model the checks read, the part added with every other part unchanged, a second call after the panel's decisions, the brand profile, each refusal, and a file LibreOffice opens with the same text. The tools page tests run the example on the demo Word article.
