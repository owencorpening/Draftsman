# Getting started: Draftsman in VS Code

Draftsman takes a markdown draft to a publish-ready post. You ask the AI in VS Code, and Draftsman does the layout work: it finds licensed, credited images, turns tables into figures, styles pull quotes, keeps figures numbered, fixes weak lists, builds a carousel and checks the post before you publish.

Draftsman has no AI of its own and no chat window. It's a set of tools the AI you already use can call, so it works with whichever model your AI app runs. This guide covers the two apps version 1 is tested with: **VS Code with GitHub Copilot in agent mode**, and **Claude Code**.

> **Status:** Draftsman isn't released yet. These steps work from the first release; until then, the install commands below won't find it.

## What you need

- **VS Code** with **GitHub Copilot** (agent mode), or **Claude Code**. Either one is enough.
- **Node.js 22.12 or later.** Draftsman runs on it. Get it from [nodejs.org](https://nodejs.org).
- **Chrome or Edge**, installed as usual. Draftsman uses it to draw figures and pull quotes. It downloads no browser of its own.
- **Optional: a free Pixabay key**, for stock photos. Sign up at [pixabay.com/api/docs](https://pixabay.com/api/docs/). Without it, image search uses Wikimedia Commons, which needs no key.
- **Optional: a Google account**, so each table figure links to a Google Sheet of its data. Without it you get the figure alone.

## Install

### VS Code with Copilot

1. Open the Command Palette (**Ctrl+Shift+P**, or **Cmd+Shift+P** on a Mac).
2. Run **Chat: Install Plugin from Source**.
3. Enter `https://github.com/owencorpening/Draftsman`.

### Claude Code

Type these two commands in Claude Code:

```text
/plugin marketplace add owencorpening/Draftsman
/plugin install draftsman@draftsman
```

### The mark-a-spot keystroke (optional)

Install **Draftsman: Mark Image Spot** from the VS Code Marketplace or Open VSX. Then **Ctrl+Alt+Shift+I** (**Cmd+Alt+Shift+I** on a Mac) in a markdown file, or a new file you haven't saved yet, asks for a few words about the picture you want and drops a placeholder, so you can keep writing and find the picture later. On Linux, VS Code uses the same keys to open its chat in agent mode; in a markdown file the extension takes them.

## Add a Pixabay key (optional)

Image search already works without one, on Wikimedia Commons. A Pixabay key adds its stock photos.

Draftsman reads the key from your system keychain or an environment variable. It never writes the key to a file, and you never paste it into the chat.

- **Mac:** in Terminal, run the line below. It asks for the key; paste it there.

  ```sh
  security add-generic-password -s draftsman -a pixabay -w
  ```

- **Linux:** in a terminal, run the line below and paste the key when asked. On Ubuntu, install `secret-tool` first with `sudo apt install libsecret-tools`.

  ```sh
  secret-tool store --label="Draftsman pixabay" service draftsman account pixabay
  ```

- **Windows:** run `npx draftsman save-key pixabay` in a terminal, paste the key and press Enter (it doesn't show), then restart VS Code.

## Sign in to Google (optional)

In a terminal, run:

```sh
npx draftsman google-sign-in
```

Your browser opens Google's consent page. Draftsman asks only to manage the files it creates, nothing else in your Drive. The sign-in is kept in your system keychain, or on Windows encrypted for your account. You can skip this and come back to it; tables still become figures without it.

## Your first run

1. Make a new folder, for example `draftsman-demo`.
2. Download the demo article, [demo/article.md](../../demo/article.md), into it. On GitHub, open the file and use **Download raw file**.
3. In VS Code, choose **File > Open Folder** and open that folder.
4. Open the chat. In Copilot, switch the chat to **Agent**. In Claude Code, just start typing.
5. Type: **Use Draftsman to get article.md ready to publish. Add photos and turn the tables into figures.**

The AI tells you what it found (three image spots and two tables to do) and works through it with you. Photos and table figures go in only when you ask, which is what the second sentence is for. It asks before it places anything:

- For each image spot it shows two or three photos that are free for commercial use, with their licenses. You pick one, and say whether you want a caption. It chooses them by title and tags, so open the links before you pick.
- It turns the two tables into numbered figures. It may ask what source to name under them; you can leave that out. Number the photos too, or the review at the end asks about them; you can leave them without.
- It ends with a review of anything still missing.

For a pull quote, ask: **Suggest pull quotes.** It shows a few, and you pick the ones to keep.

The first time, VS Code or Claude Code may ask whether Draftsman's tools may run. Allow them. The very first start also downloads Draftsman, so you need an internet connection and it takes a little longer.

When it's done, look in the folder. You'll find an `images` folder with each photo, the table figures and any pull quotes as pictures, and a `.provenance.json` file per image recording where it came from and under what license. The article now points at those images, with credits and alt text written in.

Ask for a carousel too: **Build a carousel from article.md.** It shows you the slides first. Say yes, and you get `article-carousel.pdf`, portrait slides sized for LinkedIn, and `article-carousel.md`, the deck you can edit and build again.

To publish it, ask: **Make a copy of article.md I can publish from.** You get a folder, `article-export`, with a web page to copy from and the images in order.

## What each job does

- **Images:** finds candidates for each `![description](draftsman:pending)` spot, places the one you pick with its credit and alt text, and records its license. It never places an image whose license doesn't clearly allow commercial use and changes.
- **Tables:** turns each markdown table into a styled image with a numbered caption. If you're signed in to Google, the image links to a new Google Sheet of the data that anyone with the link can view.
- **Pull quotes:** suggests sentences that stand on their own, by your rules, and sets the ones you pick as images. A quote must be word for word from the article, or it's refused.
- **Figure numbers:** puts captions back in order after you add, move or delete a figure, and updates "Figure 3"-style references.
- **Lists:** flags bullet lists that read better as a table, an argument or a paragraph, and changes only the ones you accept.
- **Carousel:** builds slides and a PDF from the article's summary section and its images.
- **Review:** lists what's left before you publish, such as a missing credit, a table that isn't a figure yet or a dead link, and changes nothing.
- **Batch:** runs the jobs over a whole folder, after showing you a dry run first.

## Undo

Ask: **Undo the last Draftsman change.** Each change Draftsman makes to your article is one step it can reverse, and you can keep going back one step at a time. Undoing a table figure can't delete its Google Sheet; remove that in Drive yourself.

If your folder is under git, your own commits are another way back.

## Make it yours

- **Look:** pick a style for colors and fonts, or copy the sample and make your own. See [Styles](../../README.md#styles).
- **Rules:** what makes a good pull quote, and when a list should be something else, live in plain text files you can edit. See [Criteria](../../README.md#criteria).
- **Image sources:** Wikimedia Commons and Pixabay are on by default, and Pixabay joins in once you add its key. Openverse, The Cleveland Museum of Art, The Metropolitan Museum of Art and a folder of your own pictures are there to turn on; Openverse allows a few searches a day until you add your own free registration. See [Image sources](../../README.md#image-sources).

## Help

- Something not working? [Troubleshooting](../troubleshooting.md) has the messages you may see and what to do.
- Still stuck, or a question? Open an issue at [github.com/owencorpening/Draftsman/issues](https://github.com/owencorpening/Draftsman/issues).
- Never post your Pixabay key or anything from your keychain in an issue or a chat.

## Video script

A 2 to 3 minute walkthrough of the first run in VS Code with Copilot. Record it from the clean demo setup in [Recording the walkthroughs](../recording.md), with the key and Google sign-in already done off camera, and the last scene on release day.

| # | Time | On screen | What to do | Narration |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:15 | The demo article open in VS Code, chat panel closed | Scroll slowly through the article | "This is a draft in markdown: three spots waiting for pictures, two tables and a summary. Draftsman gets it ready to publish, and I'll drive it with the AI already in VS Code." |
| 2 | 0:15–0:30 | The chat panel's tools list | Open the tools list and point at Draftsman's tools | "Draftsman is a plugin. It has no AI of its own; it gives my AI the tools to do the layout work." |
| 3 | 0:30–0:45 | Chat panel in **Agent** mode | Type **Use Draftsman to get article.md ready to publish. Add photos and turn the tables into figures.** and press Enter | "I just ask." |
| 4 | 0:45–1:20 | The chat listing two or three photos for each spot, with licenses | Pick one for each spot and agree to the captions. Show the image appear in the markdown preview | "For each spot it shows photos that are free for commercial use, with the license. I pick, and Draftsman places it with the credit and alt text." |
| 5 | 1:20–1:45 | The preview showing Figure 1 and Figure 2 | Scroll to the first table, now an image with a caption. Click it to open its Google Sheet | "Tables become numbered figures. Each one links to a Google Sheet of the data, so readers can still use the numbers." |
| 6 | 1:45–2:05 | Chat with pull quote suggestions | Type **Suggest pull quotes.** Pick one. Show the styled quote in the preview | "It suggests pull quotes by my own rules, and every quote has to be the article's exact words." |
| 7 | 2:05–2:20 | Chat showing the review result | Type **Is it ready to publish?** | "A last review checks credits, alt text, figure numbers and links." |
| 8 | 2:20–2:35 | Chat | Type **Undo the last Draftsman change.** Show the pull quote taken back out | "Every change is one step I can undo." |
| 9 | 2:35–2:50 | Chat showing the planned slides, then the carousel PDF | Type **Build a carousel from article.md.** Say yes to the slides, cut the wait, and open the PDF | "And from the summary it builds a LinkedIn carousel." |
| 10 | 2:50–3:00 | The repo page on GitHub | Hold on the page | "Draftsman is free. Get it from the Draftsman repo on GitHub." |

For Claude Code, the same script works: in scene 3, type the request in Claude Code instead of the Copilot chat, and in scene 2 show the `/plugin install` line.
