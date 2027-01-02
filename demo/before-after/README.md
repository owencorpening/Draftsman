# Before and after

Two plain drafts, the messages that were typed, and what Draftsman made of them. They are for screen recordings. The garden, its members and all the numbers are made up; don't cite them.

| Folder | The draft | Shows |
| --- | --- | --- |
| [one-prompt](one-prompt/README.md) | Dense text, two lists, one picture with no credit | Photos found, licensed, credited and placed |
| [tables](tables/README.md) | A table, and the same table as a screenshot | A table figure with a caption, source line, alt text and a link to its data, and a screenshot turned into a real table |

Each folder has the draft in Markdown and Word (`before.md`, `before.docx`) and Draftsman's results in `after/markdown/` and `after/word/`. **Nothing in `after/` was edited by hand.** What Draftsman didn't do is listed in each README.

## How the runs were done

With this repo's own build and skills, Claude Code 2.1.358 and Claude Opus 5.6: tables on 2027-01-01, one-prompt on 2027-01-02. Each of the four files had a fresh Claude Code session (`claude -p`, continued for each reply), in an empty git folder that held only the draft, as `article.md` or `article.docx`, and for Markdown the picture it links to. It had only Draftsman's tools, its skills and `Read`: no shell and no file editing. Google was off, and `list_setup` was asked first to make sure. The Pixabay key came from the computer's keychain.

`claude -p` starts Draftsman again for each reply, so it forgot its photo searches in between and had to repeat them. In an ordinary session it keeps running.

A new run won't match these word for word. The AI may offer other photos or ask other questions.

**The first message alone adds no photos or table figures.** The AI reminds you of them, and you ask: "Add photos", or "Turn the table into a figure". Each README has the exact messages.

## Before you record: turn Google off

If you're signed in to Google, `render_table` makes a **Google Sheet that anyone with the link can open**. These runs had Google off. To do the same, give Draftsman a client ID it will reject, in the terminal you start Claude Code from. From this repo, after `npm ci && npm run build`:

```sh
repo="$PWD"
mkdir ~/garden-demo && cd ~/garden-demo && git init
cp "$repo/demo/before-after/one-prompt/before.md" article.md
cp "$repo/demo/before-after/one-prompt/garden-plan.png" .
mkdir .claude && cp -r "$repo/skills" .claude/skills
claude mcp add draftsman -- node "$repo/dist/server.js"
export DRAFTSMAN_GOOGLE_CLIENT_ID=google-is-off
claude
```

For the tables demo, copy `tables/before.md` and `tables/mulch-screenshot.png` instead. For Word, copy only `before.docx`, as `article.docx`.

Ask **"What does Draftsman's list_setup say about Google?"** first. It should say that the client ID isn't valid. If it says you're ready to make Sheets, stop.

When you're done, `claude mcp remove draftsman -s local` in that folder removes this copy of Draftsman from it.

## The pictures

`garden-plan.png` and `mulch-screenshot.png` were drawn for this demo by `scripts/make-before-after-drafts.py`, which also makes the Word drafts. So the plan has no credit, as the demo needs, and no real rights problem.

The photos in `one-prompt/after/` are other people's work from Wikimedia Commons, under CC BY-SA 4.0, not covered by this repo's license. Each one's source and license are in the `.provenance.json` beside it.
