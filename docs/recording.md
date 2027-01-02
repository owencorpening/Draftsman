# Recording the walkthroughs

Each getting-started guide ends with a video script: [VS Code](getting-started/vscode.md#video-script), [Word](getting-started/word.md#video-script) and [Google Docs](getting-started/google-docs.md#video-script). This page is how to record them, in the order you do it. The video with two AI apps has [a page of its own](agents-demo-video.md).

## What must never be on screen

- **A key, a token or your keychain,** or a terminal where you typed or looked one up. Steps 1 to 4 are done before you record.
- **Your email address.** Google shows it on its sign-in page, in the file picker and when the mouse is on your picture. VS Code shows your GitHub name in its Accounts menu.
- **Your own Docs and files.** Google's file picker lists your recent Docs, and Drive lists your folders. Record with a Google account that holds only the demo Doc, or cut those seconds.
- **File paths with your name.** The setup puts the demo in `/var/tmp/draftsman-demo`, outside your home folder. Open nothing else in VS Code.
- **Other work:** chats, notifications, browser tabs, bookmarks and the taskbar's windows. Start a new chat for each recording.

Look for these once more when you watch each video, before it goes anywhere.

## What you can record before the release

Everything but the last scene. The setup uses a build from your clone, installed the way the guides say, so the chat and the results are the same.

- **The last scene of each video,** the repo page on GitHub, waits for release day: until then the README says the install doesn't work. It is one still page, so record it once and use it in all three.
- **Word** needs a computer with Microsoft Word, which Linux doesn't have. On a Mac the steps below should work, but nobody has tried them there. On Windows the setup script doesn't, so there record it after the release, with the real install.

## The steps

The times are estimates: nobody has done all of this yet. Steps 1 to 4 take about 40 minutes, once. Each video then takes about 45.

### 1. Set up the demo folders (5 minutes)

```sh
cd ~/dev/Draftsman && git checkout main && git pull && npm ci && npm run build && bash scripts/setup-walkthroughs.sh
```

**It worked if** each check says yes, found or stored. What to do if not:

| Check | Do this |
| --- | --- |
| Pixabay key | Optional. [Add one](getting-started/vscode.md#add-a-pixabay-key-optional), or leave it: pictures then come from Wikimedia Commons |
| Google client ID for this build | A build from source has no Google client of its own. Put your client ID in the keychain: `secret-tool store --label="Draftsman client ID" service draftsman account google-client-id`. On a Mac, set `DRAFTSMAN_GOOGLE_CLIENT_ID` in the terminal you start VS Code from |
| Google sign-in | `/var/tmp/draftsman-demo/walkthroughs/server.sh google-sign-in` |
| Microsoft Word | See [above](#what-you-can-record-before-the-release) |

Everything is in `/var/tmp/draftsman-demo/walkthroughs`. Run the script again for a fresh start: the folder before it is moved aside, as `walkthroughs-old-` and the date and time. None of your own settings change.

### 2. Get VS Code ready (10 minutes)

```sh
/var/tmp/draftsman-demo/walkthroughs/open-vscode.sh vscode
```

This VS Code has its own settings, extensions and sign-in, so yours don't show.

1. Trust the folder when asked.
2. Sign in to GitHub for Copilot, from the chat panel.
3. Press **Ctrl+Shift+P**, run **Chat: Install Plugin from Source** and enter `/var/tmp/draftsman-demo/walkthroughs/plugin`.
4. Set the chat to **Agent**, open its tools list and check that Draftsman is there.

### 3. Choose the Google account (5 minutes)

Needed for Google Docs, and for the Sheets behind the tables in all three. Draftsman keeps one Google sign-in at a time, in your keychain.

- **An account with only the demo Doc** is the safe one: nothing private can show. Sign in to it with the command in step 1's table. Afterward, sign in again with your own.
- **Your own account** needs cuts in the Google Docs video: the whole of scene 3, and in scene 7 everything but the "Draftsman images" folder.

For the Google Docs video, upload `/var/tmp/draftsman-demo/walkthroughs/upload/article.docx` to that account's Drive and name the Doc as [the guide](getting-started/google-docs.md#your-first-run) says, in step 1. In a browser window of its own, with no other tabs and no bookmarks bar, zoom to 125 percent.

### 4. Rehearse once (20 minutes)

Go through the script of the video you record first, without recording. The apps ask their one-time questions now and not on camera: allow Draftsman's tools, and the folder. Note which pictures come up.

Then put the folders back, which keeps VS Code's answers and sign-in. Don't run step 1 again for this: it starts VS Code over too.

```sh
cd /var/tmp/draftsman-demo/walkthroughs && for d in vscode word; do git -C $d reset -q --hard && git -C $d clean -qfdx; done; rm -rf cache google-docs/.draftsman
```

If you rehearsed Google Docs, upload a fresh copy of the article too, and delete the old one.

### 5. Set up the recorder (5 minutes)

- **Recorder:** [OBS Studio](https://obsproject.com), free on Linux, Mac and Windows, records to mp4. On a Mac, **Shift+Cmd+5** works too.
- **Size:** 1920 by 1080, 30 frames a second.
- **Quiet:** turn on Do Not Disturb, and close mail and chat apps.
- **Sound:** a headset or USB mic. You can record the screen first and speak later.
- Record 10 seconds, play it and check that the text is easy to read.

### 6. Record each scene on its own (30 minutes a video)

Follow the table in the guide. Leave a second of stillness at both ends of each scene, and cut the waiting. If a scene fails, record only that one again: **Undo the last Draftsman change** takes the article back one step at a time.

1. **VS Code:** `open-vscode.sh vscode`, then [its script](getting-started/vscode.md#video-script), scenes 1 to 9.
2. **Google Docs:** `open-vscode.sh google-docs`, then [its script](getting-started/google-docs.md#video-script), scenes 1 to 8.
3. **Word,** on a computer that has it: `open-vscode.sh word`, then [its script](getting-started/word.md#video-script), scenes 1 to 8. Close the document in Word before you ask for anything.

### 7. Join and check (15 minutes a video)

Join the scenes to 2 to 3 minutes in all. Watch it once for the story and once only for [what must never be on screen](#what-must-never-be-on-screen).

### 8. On release day (15 minutes)

1. Record the repo page for 10 seconds, signed out of GitHub, and add it to the end of each video.
2. Attach the videos to the GitHub release as `draftsman-vscode-getting-started.mp4`, `draftsman-word-getting-started.mp4` and `draftsman-google-docs-getting-started.mp4`. Not in the repo: every clone would download them.
3. Add a "Watch the walkthrough" link near the top of each guide, pointing at its file on the release. A still (a PNG under 500 KB) can go in `docs/media/`.

### 9. Clean up (5 minutes)

Delete `/var/tmp/draftsman-demo` when the videos are done: the folders, VS Code's own data with its GitHub sign-in, and Draftsman's undo history for the demo. In Google Drive, delete the demo Doc, the "Draftsman images" folder and the Sheets the tables made. Anyone with the link can open those Sheets until then.
