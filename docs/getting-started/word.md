# Getting started: Draftsman with Microsoft Word

Draftsman takes a draft to a publish-ready post: licensed, credited images, tables turned into figures, styled pull quotes, figures kept in order, weak lists fixed, a carousel and a check before you publish. With Word, you keep writing in Word, and your AI app has Draftsman do that work on the `.docx` file itself.

You don't need a Word add-in. Draftsman runs on your computer, and the AI app you already use drives it: VS Code with GitHub Copilot in agent mode, or Claude Code. Draftsman has no AI of its own.

> **Status: in 1.0 (Jan 12).** Word support is built and in version 1.0. Draftsman isn't released yet, so the install steps below work from the Jan 12 release.

## What you need

- **Microsoft Word**, to write and to look at the result.
- **An AI app that runs local tools:** VS Code with GitHub Copilot (agent mode), or Claude Code. Version 1 is tested with these two. Other apps that run local MCP tools, such as Claude Desktop or Cursor, should work too but haven't been checked yet.
- **Node.js 22.12 or later**, from [nodejs.org](https://nodejs.org).
- **Chrome or Edge**, installed as usual, for drawing figures and pull quotes.
- **Optional: a free Pixabay key**, for stock photos, from [pixabay.com/api/docs](https://pixabay.com/api/docs/). Without it, image search uses Wikimedia Commons, which needs no key.
- **Optional: a Google account**, so each table figure links to a Google Sheet of its data.

## Install

Draftsman installs the same way for Word as for markdown. Follow these sections of the [VS Code guide](vscode.md):

1. [Install](vscode.md#install), in VS Code with Copilot or in Claude Code. You can skip the mark-a-spot keystroke; it works in markdown files only.
2. [Add a Pixabay key](vscode.md#add-a-pixabay-key-optional), if you want its stock photos too.
3. [Sign in to Google](vscode.md#sign-in-to-google-optional), if you want tables linked to sheets.

## Your first run

1. Make a new folder, for example `draftsman-demo`.
2. Download the demo article in Word form, [demo/article.docx](../../demo/article.docx), into it. On GitHub, open the file and use **Download raw file**.
3. Open `article.docx` in Word and have a look: three image spots, written as `![description](draftsman:pending)`, two tables, a quote and a summary.
4. **Close it in Word.** Draftsman won't edit a document that's open in Word, so your copy and its copy can't drift apart.
5. Open the same folder in your AI app. In VS Code, choose **File > Open Folder**. For Claude Code, start it in that folder.
6. Ask: **Use Draftsman to get article.docx ready to publish. Add photos and turn the tables into figures.**

The AI tells you what it found and works through it with you, asking before it places anything. Photos and table figures go in only when you ask, which is what the second sentence is for. You pick a photo for each spot, and it turns the tables into numbered figures. It may ask what source to name under the tables; you can leave that out.

For a pull quote, ask: **Suggest pull quotes.** It shows a few, and you pick the ones to keep.

When it's done, open `article.docx` in Word again. The pictures are in the document, each with its credit below it. The tables are now pictures with Word captions ("Figure 1", "Figure 2"), and with Google each one links to its sheet. Beside the document, an `images` folder keeps a copy of each picture and a `.provenance.json` file per image recording where it came from and under what license.

Ask for a carousel too: **Build a carousel from article.docx.** It shows you the slides first. Say yes, and you get `article-carousel.pdf`, portrait slides sized for LinkedIn, beside the document.

## Writing for Draftsman in Word

- **Mark an image spot** by typing a paragraph of its own like `![a lighthouse at dusk](draftsman:pending)`. The words in the square brackets describe the picture you want. Or ask your AI to suggest spots and mark the ones you agree to.
- **Tables** are ordinary Word tables.
- **Quotes** are paragraphs in Word's **Quote** or **Intense Quote** style. Draftsman can set those as styled pull-quote images.
- **The summary** for a carousel is the section under a heading named "Summary", "Executive Summary" or "Key takeaways". Its bullets become slides.

- **Files from other programs** work too: tried with files saved by LibreOffice 26.2, and with small files built the way Google Docs and pandoc build theirs; a real export from either, and Apple Pages, haven't been tried. A `.doc`, a `.docm`, a file with a password and Strict Open XML are refused, with how to save a copy that works.

## The side panel

An optional side panel in Word is built but not online yet, so you can't add it to Word yet. Nothing in this guide needs it. It shows how the open document reads and lists what your AI found, for you to go through there. See [Draftsman's side panel in Word](word-panel.md).

## What each job does

- **Images:** finds candidates for each image spot, places the one you pick with its credit and alt text, and records its license. It never places an image whose license doesn't clearly allow commercial use and changes.
- **Tables:** turns each Word table into a styled picture with a Word caption. Signed in to Google, the picture links to a new Google Sheet of the data that anyone with the link can view.
- **Pull quotes:** suggests sentences that stand on their own, by your rules, and sets the ones you pick as pictures after their paragraph. A quote must be word for word from the document, or it's refused.
- **Figure numbers:** puts captions back in order after you add, move or delete a figure, and updates "Figure 3"-style references. Captions Draftsman adds are Word caption fields, so Word can number them too.
- **Lists:** flags bullet lists that read better as a table, an argument or a paragraph, and changes only the ones you accept.
- **Carousel:** builds slides and a PDF from the summary and the document's pictures.
- **Review:** lists what's left before you publish, such as a missing credit or a table that isn't a figure yet, and changes nothing.
- **Batch:** runs the jobs over a whole folder of `.docx` files, after showing you a dry run first.

## Undo

Close the document in Word, then ask: **Undo the last Draftsman change.** Each change Draftsman makes to the document is one step it can reverse, and you can keep going back one at a time. Undo refuses if you've since edited what Draftsman put there.

Draftsman's edits aren't Word tracked changes; they're made directly. So before a big run, keep a copy of the document, or keep it somewhere with version history, such as OneDrive. Undoing a table figure can't delete its Google Sheet; remove that in Drive yourself.

## Make it yours

Styles, your own rules for pull quotes and lists, and image sources work the same as for markdown. See [Make it yours](vscode.md#make-it-yours) in the VS Code guide.

## Help

- Something not working? [Troubleshooting](../troubleshooting.md) has the messages you may see and what to do.
- Still stuck, or a question? Open an issue at [github.com/owencorpening/Draftsman/issues](https://github.com/owencorpening/Draftsman/issues).
- Never post your Pixabay key or anything from your keychain in an issue or a chat.

## Video script

A 2 to 3 minute walkthrough of the first run with Word and VS Code side by side. Record it from the clean demo setup in [Recording the walkthroughs](../recording.md), with the key and Google sign-in already done off camera. Record the last scene on release day.

| # | Time | On screen | What to do | Narration |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:20 | `article.docx` open in Word | Scroll through it. Pause on an image spot and on a table | "Here's a draft in Word: spots waiting for pictures, two tables and a summary. I want it ready to publish without leaving Word to do layout by hand." |
| 2 | 0:20–0:30 | Word | Close the document | "Draftsman works on the file itself, so first I close it." |
| 3 | 0:30–0:45 | VS Code with the same folder open, chat in **Agent** mode | Type **Use Draftsman to get article.docx ready to publish. Add photos and turn the tables into figures.** and press Enter | "Then I ask the AI I already use. Draftsman gives it the tools; there's no add-in." |
| 4 | 0:45–1:20 | Chat listing two or three photos for each spot, with licenses | Pick one for each spot and agree to the captions | "For each spot it finds photos that are free for commercial use and shows the license. I pick." |
| 5 | 1:20–1:40 | Chat | Let it turn both tables into figures. Type **Suggest pull quotes.** and pick one | "Tables become numbered figures, and it suggests pull quotes in the document's own words." |
| 6 | 1:40–2:15 | `article.docx` open in Word again | Scroll to a placed picture and its credit, then to Figure 1. Ctrl+click the figure to open its Google Sheet | "Back in Word: the pictures are in, with credits. The tables are figures with real Word captions, and each links to a sheet of its data." |
| 7 | 2:15–2:30 | VS Code chat | Type **Is it ready to publish?** | "A last check finds anything missing." |
| 8 | 2:30–2:45 | Chat showing the planned slides, then the carousel PDF | Type **Build a carousel from article.docx.** Say yes to the slides, cut the wait, and open the PDF | "And it builds a LinkedIn carousel from the summary." |
| 9 | 2:45–3:00 | The repo page on GitHub | Hold on the page | "Draftsman is free. Get it from the Draftsman repo on GitHub." |
