# Recording the walkthroughs

Each getting-started guide ends with a video script: [VS Code](getting-started/vscode.md#video-script), [Word](getting-started/word.md#video-script) and [Google Docs](getting-started/google-docs.md#video-script). This page is how to record them so they look clean and show nothing private.

## When to record

- **VS Code:** once Draftsman is released, so the install shown on screen is the real one.
- **Word:** once a release with Word support is out.
- **Google Docs:** only after Docs support is switched on in a release. Check every scene against the real thing first; the script was written ahead of it.

## Tools and settings

- **Recorder:** [OBS Studio](https://obsproject.com) is free on Linux, Mac and Windows and records straight to mp4. On a Mac, the built-in screen recorder (**Shift+Cmd+5**) works too.
- **Size:** 1920 by 1080, 30 frames a second. Record the whole screen or one window at that size, not a stretched smaller window.
- **Readable text:** zoom VS Code in two steps (**View > Appearance > Zoom In**) or set the editor font to 18. Zoom Word and the browser to 125 to 150 percent.
- **Quiet screen:** turn on Do Not Disturb, close mail and chat apps, hide the desktop's notifications and use a browser profile with no other tabs or bookmarks showing.
- **Sound:** a headset or USB mic, in a quiet room. It's fine to record the screen first and the narration after, then put them together.
- **Pace:** record each scene on its own and join them. Leave a second of stillness at the start and end of each scene for clean cuts. Aim for 2 to 3 minutes in all.

## What must never be on screen

- Your Pixabay key, your keychain, or a terminal where you typed or looked one up. Add the key and sign in to Google before you start recording.
- Your own email, other Docs or files in Drive, or file paths that show your name. Use the demo folder and the demo article only.
- Chat history from other work. Start a new chat for each recording.

## Where the videos go

- **Not in the repo.** Videos are large, and every clone would download them.
- **Attach them to the GitHub release** they show, as `draftsman-vscode-getting-started.mp4`, `draftsman-word-getting-started.mp4` and `draftsman-google-docs-getting-started.mp4`. GitHub allows files up to 2 GB per release asset.
- Then add a "Watch the walkthrough" link near the top of each guide, pointing at its file on the release.
- A small still from each video (a PNG under 500 KB) can go in `docs/media/` to show beside the link.

## Set up a clean demo environment

Paste this into Claude Code on the computer you'll record on. It sets up fresh demo folders and checks what the recording needs, without showing or changing any key.

```text
Set up a clean environment for recording the Draftsman walkthrough videos. Don't print, copy or log any key, token or secret at any point, and don't install anything or change system settings without asking me first.

1. Make a fresh folder ~/draftsman-demo with three subfolders: vscode, word and google-docs. If ~/draftsman-demo already exists, move it to ~/draftsman-demo-old-<today's date> instead of deleting it.
2. Copy demo/article.md from the Draftsman repo into vscode/, and demo/article.docx into word/ and google-docs/. Take them from my local Draftsman clone if I have one (ask me where it is if you can't find it), otherwise download them from https://github.com/owencorpening/Draftsman/tree/main/demo.
3. In vscode/ and word/, run git init and commit the article, so the demo starts from a clean commit.
4. In vscode/, add .vscode/settings.json for a readable recording: editor font size 18, minimap off, breadcrumbs off, no startup editor, markdown preview font size 18.
5. Write ~/draftsman-demo/open-vscode.sh that starts VS Code in a separate profile named "Draftsman demo" (code --profile "Draftsman demo" ~/draftsman-demo/vscode), with DRAFTSMAN_CACHE_DIR set to ~/draftsman-demo/.cache, so the demo's undo history and image cache stay apart from my real ones. Make it executable.
6. Check, and report each as yes or no:
   - Node is 22.12 or later.
   - Chrome or Edge is installed, and where.
   - A Pixabay key is set up: DRAFTSMAN_PIXABAY_KEY is set, or the keychain has service "draftsman", account "pixabay". Check only that it exists; send the lookup's output to /dev/null.
   - A Google sign-in is stored: the keychain has service "draftsman", account "google". Same rule, existence only.
   - Whether the draftsman package is on npm yet (npm view draftsman version). If it isn't, say the recording should wait for the release, and don't set up a workaround.
7. Tell me what's left for me to do by hand before recording, such as installing the Draftsman plugin in the "Draftsman demo" profile, and stop. Don't start a recording.
```
