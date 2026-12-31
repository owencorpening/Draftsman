# Before and after

Two plain drafts, the one prompt that was typed, and what Draftsman made of them. They are for screen recordings. The garden, its members and all the numbers are made up; don't cite them.

| Folder | The draft | Shows |
| --- | --- | --- |
| [one-prompt](one-prompt/README.md) | Dense text, two lists, one picture with no credit | Photos found, licensed, credited and placed |
| [tables](tables/README.md) | A table, and the same table as a screenshot | A table figure with a caption, alt text and a link to its data |

Each folder has the draft in Markdown and Word (`before.md`, `before.docx`) and Draftsman's results in `after/markdown/` and `after/word/`. **Nothing in `after/` was edited by hand.** What Draftsman didn't do is listed in each README, with its issue.

## How the runs were done

On 2026-12-26, with this repo's own build and skills, in a fresh Claude Code session for each of the four files (`claude -p`, continued for each reply). Each session worked in an empty git folder that held only the draft, as `article.md` or `article.docx`, and the picture it links to. It had only Draftsman's tools, its skills and `Read`: no shell and no file editing. The Pixabay key came from the computer's keychain.

The two tables drafts were run once before, and those results were thrown away: the draft itself had contradicted its own numbers. The draft was corrected and both were run again from the start.

A new run won't match these word for word. The AI may offer other photos or ask other questions.

**Since 2026-12-27 the prompt alone no longer adds photos or table figures** ([#106](https://github.com/owencorpening/Draftsman/issues/106)). The AI does the rest and reminds you of them. To record a new run, reply "Add photos" or "Turn the table into a figure", then pick the photos or check the caption.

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

The photos in `one-prompt/after/` are other people's work from Wikimedia Commons, under CC BY and CC BY-SA, not covered by this repo's license. Each one's source and license are in the `.provenance.json` beside it.
