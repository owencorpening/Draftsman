# Draftsman 1.0

Draftsman takes a draft to a publish-ready post. You ask the AI app you already use, and Draftsman does the layout work. It runs on your computer and calls no AI model. It's free; all rights are reserved.

## What you need

- [Node](https://nodejs.org) 22.12 or later, and Chrome or Edge.
- An AI app that runs local MCP tools, such as Claude Code or VS Code with Copilot.
- Optional: a free Pixabay key for stock photos, and a Google account for Google Docs and table Sheets.

## Install

- **Claude Code:** `/plugin marketplace add owencorpening/Draftsman`, then `/plugin install draftsman@draftsman`.
- **VS Code:** run **Chat: Install Plugin from Source** and enter `https://github.com/owencorpening/Draftsman`.
- **Other apps:** [setup for each](works-with.md).

Then do the [first run](getting-started/vscode.md). Stuck? See [Troubleshooting](troubleshooting.md).

## What works where

| | Markdown | Word | Google Docs |
| --- | :---: | :---: | :---: |
| Licensed, credited images | yes | yes | yes |
| Tables as numbered figures, CSV or Excel | yes | yes | yes |
| Pull quotes, covers, carousels | yes | yes | yes |
| Check before publishing, undo, batches | yes | yes | yes |
| A copy to publish from | yes | yes | no |

## Known limits

- **Google Docs:** you add alt text by hand; Google doesn't take it from Draftsman. Bullets nested under numbers come out numbered. Second tabs, and replacing a pasted picture of a table, are untried on a real Doc.
- **Word:** close the file before Draftsman edits it. Edits aren't tracked changes.
- **Apps:** only Claude Code has recorded runs with a real model, on Word and Google Docs. Nobody has recorded one in VS Code with Copilot, Claude Desktop, Cursor (Grok Build), Gemini CLI, Grok or Codex. ChatGPT can't start a local server.
- **Table Sheets** can be viewed by anyone with the link, and undo doesn't delete them.
- **Windows:** Google sign-in doesn't work yet, so no Google Docs and no Sheets. Image keys go in environment variables.
- **Publishing:** Draftsman never publishes. What Substack, WordPress and Medium keep when you paste hasn't been checked.
- **Side panel in Word:** not online yet.

## Short forms

**npm** (127 characters; npm states no limit, but [cut one at 255](https://blog.npmjs.org/post/153186129005/zero-one-infinity-readmes) in 2016):

> Takes a markdown, Word or Google Docs draft to a publish-ready post, driven by your AI app. A local MCP server; calls no model.

**VS Code listing** (the image-spot keystroke; [VS Code's manifest page](https://code.visualstudio.com/api/references/extension-manifest) states no limit, [Open VSX allows 2,048](https://github.com/eclipse/openvsx/blob/master/server/src/main/java/org/eclipse/openvsx/ExtensionValidator.java)):

> One keystroke marks where an image goes in a markdown draft. Draftsman fills the spot later with a licensed, credited image.

**GitHub release** ([125,000 at most](https://github.com/intuit/auto/issues/2418), from GitHub's own error message):

> Draftsman 1.0: licensed images, table figures, pull quotes and carousels for markdown, Word and Google Docs drafts, from the AI app you already use. Install steps and known limits are in docs/release-notes-1.0.md.
