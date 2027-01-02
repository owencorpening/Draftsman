# Draftsman docs

Draftsman takes a draft to a publish-ready post, driven by the AI app you already use. Start with the guide for where you write.

| Guide | You write in | Status |
| --- | --- | --- |
| [VS Code](getting-started/vscode.md) | Markdown, in VS Code with Copilot or in Claude Code | In 1.0 (Jan 12) |
| [Microsoft Word](getting-started/word.md) | Word (`.docx`) | In 1.0 (Jan 12) |
| [The side panel in Word](getting-started/word-panel.md) | Word, with the panel beside the document | Built, not online yet |
| [Google Docs](getting-started/google-docs.md) | Google Docs | In 1.0 (Jan 12) |

Each guide to where you write covers what you need, installing, a first run on the demo article, what each job does, undo and where to get help. Each ends with a video script for a 2 to 3 minute walkthrough.

- [Recording the walkthroughs](recording.md): tools, what to keep off screen, where the videos go, and a script that sets up a clean demo.
- [Troubleshooting](troubleshooting.md): the messages you may see while setting up, what each means and what to do, and where the logs are.
- [Taking Draftsman out again](removing-draftsman.md): everything it leaves on your computer and in Google, how to remove it, and which files to keep.
- [Draftsman’s tools](tools.md): every tool, with what it does, what it needs, what it can change and an example.
- [Long articles](long-articles.md): what changes in a report of hundreds of pages, and how long each tool takes.
- [What Draftsman contacts](network.md): every address, when, what is sent and what switches it on.
- [What Substack, WordPress and Medium keep when you paste](paste-check.md): a check still to be done by hand, for the page `export_article` makes.
- [From the export to a draft by hand](../skills/handoff/by-hand.md): the steps for Substack, WordPress and Medium, from their help pages.
- [Files other people sent you](untrusted-files.md): what Draftsman refuses, the limits and why, and what it can't prevent.
- The [README](../README.md) is the full reference: styles, criteria, image sources, keys, Google Sheets and batches.
- [Works with](works-with.md): setup for Claude Code, Claude Desktop, Copilot, Cursor, Gemini CLI, Grok and Codex, and how far each is checked. [Checking an app with a real model](manual-client-checks.md) and [the agents demo video](agents-demo-video.md) go with it.
- [Release notes for 1.0](release-notes-1.0.md): what works where and the known limits, with the short forms for npm, VS Code and GitHub.
- [Release day](release-day.md): the steps for 1.0.0 in order, and what to do if it stops halfway. For the maintainer.
- [The Claude Desktop package](claude-desktop-package.md): building it and the steps to release it. Not released yet.
- [Apps other than Claude](clients.md): what Gemini CLI, Grok, Codex, ChatGPT, Copilot and Cursor reject in a tool's schema, and how the tests check Draftsman against it.
- [The mailbox](mailbox.md): the format of what the Word and Google Docs side panels will read and write in a document. Nothing uses it yet.
- [The document checks](document-checks.md): what blockiness, color drift, font drift, spacing, contrast and alt text count, for the side panels. [What they cover of WCAG](accessibility-coverage.md), next to Word's own checker.
