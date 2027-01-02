# Getting started: Draftsman with Google Docs

> **Status: in 1.0 (Jan 12).** Google Docs support is built and in version 1.0. Every job runs on a Doc you pick in Google's file picker, and a recorded run on a real Doc, checked against Google, is done. Draftsman isn't released yet, so the install steps below work from the Jan 12 release.

Draftsman takes a draft to a publish-ready post: licensed, credited images, tables turned into figures, styled pull quotes, figures kept in order, weak lists fixed, a carousel and a check before you publish. With Google Docs, you keep writing in Docs, and your AI app has Draftsman do that work on the Doc.

There's no Docs add-on. Draftsman runs on your computer, and the AI app you already use drives it: VS Code with GitHub Copilot in agent mode, or Claude Code. Draftsman has no AI of its own.

## What you need

- **A Google account** with the Doc you want to work on.
- **Linux or macOS.** On Windows, signing in works in Draftsman's tests, but nobody has signed in to Google there yet ([#162](https://github.com/owencorpening/Draftsman/issues/162)). If it doesn't work for you, download the Doc as a Word file and follow the [Word guide](word.md).
- **An AI app that runs local tools:** VS Code with GitHub Copilot (agent mode), or Claude Code. Other apps that run local MCP tools, such as Claude Desktop or Cursor, should work too but haven't been checked yet.
- **Node.js 22.12 or later**, from [nodejs.org](https://nodejs.org).
- **Chrome or Edge**, installed as usual, for drawing figures and pull quotes.
- **Optional: a free Pixabay key**, for stock photos, from [pixabay.com/api/docs](https://pixabay.com/api/docs/). Without it, image search uses Wikimedia Commons, which needs no key.

## Install

Follow these sections of the [VS Code guide](vscode.md):

1. [Install](vscode.md#install), in VS Code with Copilot or in Claude Code.
2. [Add a Pixabay key](vscode.md#add-a-pixabay-key-optional), if you want its stock photos too.
3. [Sign in to Google](vscode.md#sign-in-to-google-optional). For Docs this isn't optional: Draftsman needs it to open your Doc.

## What Draftsman can see in your Google account

Draftsman asks Google only to manage the files it creates or that you pick for it, nothing else in your Drive. So it never browses your Docs. You hand it each Doc by picking it in Google's own file picker, in your browser. A Doc you haven't picked is refused, with a message saying how to pick it.

## Picking a Doc

Ask your AI to work on your Doc. It calls Draftsman's `pick_google_doc` tool, which opens Google's sign-in and file picker in your browser. Sign in if asked, pick the Doc and click **Insert** (Google's name for the button; it only lets Draftsman open the Doc, nothing gets inserted), and go back to your AI app: it now has the Doc's link and title and passes the link to the other tools. The picker offers only Google Docs. Picking also signs you in, so you don't need to run `google-sign-in` first. Take your time: if you haven't picked within about 45 seconds, your AI is told to wait a little longer, and the same browser window stays open for up to 5 minutes.

If your AI app can't open a browser on your computer, run this in a terminal instead:

```sh
npx draftsman google-sign-in --pick
```

It opens the same picker, and when you've picked the Doc it prints the Doc's link. Paste that link into the chat.

**A Doc with tabs:** the picker picks a whole Doc, and the link it gives is the Doc's first tab. If your article is in another tab, open that tab in Docs, copy the address from your browser and give it to your AI, or tell it the tab's name. Draftsman works in one tab at a time and says which one it changed. Each tab has its own undo history, and its own folder inside the Doc's.

Pick a Doc again whenever you want Draftsman to open a different one. Once picked, a Doc stays open to Draftsman until you remove Draftsman's access in your Google account settings.

## Your first run

1. Make a Doc to try it on. The easiest way is the demo article: download [demo/article.docx](../../demo/article.docx), upload it to Google Drive, open it with Google Docs and choose **File > Save as Google Docs**. The new Doc is named "article", after the file: click the name at the top and change it to **Who Keeps the Water Running**, so you can find it in step 4.
2. Open a working folder in your AI app, for example a new `draftsman-demo` folder opened in VS Code. Draftsman keeps its records for the Doc there.
3. Ask: **Use Draftsman to get my Google Doc "Who Keeps the Water Running" ready to publish. Add photos and turn the tables into figures.**
4. Your browser opens Google's file picker. Pick the Doc, click **Insert**, and go back to your AI app.
5. The AI tells you what it found and works through it with you, asking before it places anything. Photos and table figures go in only when you ask, which is what the second sentence of your request is for. You pick a photo for each spot, and it turns the tables into numbered figures. It may ask what source to name under the tables; you can leave that out.
6. For a pull quote, ask: **Suggest pull quotes.** It shows a few, and you pick the ones to keep.

Then look at the Doc in your browser. Each picture is in place with its credit below it, and each table is now a picture with a "Figure" caption that links to a Google Sheet of its data.

Where things go:

- **In your Drive:** a "Draftsman images" folder holds each picture placed in the Doc, and each table's data is a Google Sheet of its own. Draftsman makes the folder the first time it places a picture.
- **In your working folder:** `.draftsman/gdocs/<document ID>/` keeps a copy of each picture (in its `images` folder), with the ID Google gave it in the Doc, a `.provenance.json` file per image recording where it came from and under what license, and the carousel slides and PDF if you ask for one.

## Writing for Draftsman in Docs

- **Mark an image spot** by typing a paragraph of its own like `![a lighthouse at dusk](draftsman:pending)`. The words in the square brackets describe the picture you want. Or ask your AI to suggest spots and mark the ones you agree to.
- **Tables** are ordinary Docs tables.
- **Quotes:** Docs has no quote style of its own, so pick a paragraph style you don't otherwise use, such as Heading 6, set your quotes in it, and tell Draftsman in `.draftsman/config.json` in your working folder:

  ```json
  { "google": { "quoteStyle": "Heading 6" } }
  ```

  Use the name Docs shows in its style menu: Title, Subtitle, or Heading 1 to Heading 6. Normal text can't be the quote style. Paragraphs in that style then count as quotes, so Draftsman can make one a pull quote, and a quote it writes goes in that style. Without the setting, nothing in a Doc counts as a quote, though you can still make a pull quote from any sentence in your text.
- **The summary** for a carousel is the section under a heading named "Summary", "Executive Summary" or "Key takeaways". Its bullets become slides.

## What each job does

- **Images:** finds candidates for each image spot, places the one you pick with its credit, and records its license. It never places an image whose license doesn't clearly allow commercial use and changes.
- **Tables:** turns each Docs table into a styled picture with a numbered caption, linked to a new Google Sheet of the data that anyone with the link can view.
- **Pull quotes:** suggests sentences that stand on their own, by your rules, and sets the ones you pick as pictures after their paragraph. A quote must be word for word from the Doc, or it's refused.
- **Figure numbers:** puts captions back in order after you add, move or delete a figure, and updates "Figure 3"-style references.
- **Lists:** flags bullet lists that read better as a table, an argument or a paragraph, and changes only the ones you accept.
- **Carousel:** builds slides and a PDF from the summary and the Doc's pictures.
- **Review:** lists what's left before you publish, and changes nothing.
- **Batch:** runs the jobs over several Docs, each picked in the file picker, after showing you a dry run first. Git has no copy of a Doc, so `undo_change` (or the Doc's own version history) is the way back.

## If you edit the Doc while Draftsman works

Each edit Draftsman makes is sent along with the version of the Doc it read. If the Doc changed in between, because you or someone sharing it typed in it, Google refuses the edit and nothing changes. Ask again and Draftsman reads the Doc fresh.

## Undo

Ask: **Undo the last Draftsman change.** Each change Draftsman makes to the Doc is one step it can reverse, and you can keep going back one at a time. Undo refuses if someone has since edited what Draftsman put there. The Doc's own **File > Version history** is another way back. Undoing a table figure can't delete its Google Sheet; remove that in Drive yourself.

## Known limits

These come from what Google's Docs interface allows. The test run against Google confirmed each one:

- **Alt text:** Google doesn't take alt text for a picture Draftsman inserts, so pictures arrive without it. After placing a picture, your AI tells you the alt text to add: right-click the picture in the Doc and choose **Alt text**.
- **Sharing:** to insert a picture, Google needs a link it can fetch, so Draftsman shares the picture's copy in the "Draftsman images" folder by link just long enough to insert it, then turns the link off. Google keeps its own copy, so the picture stays in the Doc. If turning the link off fails, the picture is still placed and your AI tells you which file is still shared, so you can turn it off in Drive.
- **Nested lists:** a list's levels come out all bulleted or all numbered, so a bullet nested under a numbered item reads back numbered.

## Help

- Something not working? [Troubleshooting](../troubleshooting.md) has the messages you may see and what to do.
- Still stuck, or a question? Open an issue at [github.com/owencorpening/Draftsman/issues](https://github.com/owencorpening/Draftsman/issues).
- Never post your Pixabay key or anything from your keychain in an issue or a chat.

## Video script

A 2 to 3 minute walkthrough of the first run with Google Docs. Record it from the clean demo setup in [Recording the walkthroughs](../recording.md), with the key and Google sign-in done off camera, and the last scene on release day. Google's picker lists your recent Docs and shows your email: use an account that holds only the demo Doc, or cut scene 3.

| # | Time | On screen | What to do | Narration |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:20 | The demo Doc open in the browser | Scroll through it. Pause on an image spot and on a table | "Here's a draft in Google Docs: spots waiting for pictures, two tables and a summary. I want it ready to publish without doing layout by hand." |
| 2 | 0:20–0:35 | VS Code with an empty working folder, chat in **Agent** mode | Type **Use Draftsman to get my Google Doc "Who Keeps the Water Running" ready to publish. Add photos and turn the tables into figures.** | "I ask the AI I already use. Draftsman gives it the tools; there's no add-on." |
| 3 | 0:35–0:50 | Google's file picker in the browser | Pick the Doc | "Draftsman only sees Docs I hand it, picked in Google's own picker." |
| 4 | 0:50–1:25 | Chat listing two or three photos for each spot, with licenses | Pick one for each spot and agree to the captions | "For each spot it finds photos that are free for commercial use and shows the license. I pick." |
| 5 | 1:25–1:45 | Chat | Let it turn both tables into figures. Type **Suggest pull quotes.** and pick one | "Tables become numbered figures, and it suggests pull quotes in the Doc's own words." |
| 6 | 1:45–2:20 | The Doc in the browser | Scroll to a placed picture and its credit, then to Figure 1. Click the figure's link to open its Google Sheet | "In the Doc, the pictures are in with credits, and each table is a figure that links to a sheet of its data." |
| 7 | 2:20–2:35 | The chat, then Drive's "Draftsman images" folder | Type **Is it ready to publish?** | "A last check finds anything missing. The pictures it placed are kept in one folder in my Drive." |
| 8 | 2:35–2:50 | The Doc's version history | Open **File > Version history** | "And the Doc's own history is always there if I want to go back." |
| 9 | 2:50–3:00 | The repo page on GitHub | Hold on the page | "Draftsman is free. Get it from the Draftsman repo on GitHub." |
