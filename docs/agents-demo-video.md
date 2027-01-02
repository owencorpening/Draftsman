# The agents demo video

A short video that shows Draftsman isn't tied to one AI: the same demo article taken through the same jobs by Claude Code, then by Gemini CLI. About 50 seconds, made from two screen recordings. It's for the 1.0 release page, the README and LinkedIn.

## What must never be on screen

- **A key,** or a terminal where you typed or looked one up. Use a new terminal window.
- **Your email address.** The start scripts tell both apps to hide it. Check both in the rehearsal (step 4) before you trust that.
- **Your name in a path, other chats, or your own files.** The demo is in `/var/tmp/draftsman-demo`, outside your home folder. Close every other window: Spectacle records the whole screen, with the panel and its clock.
- **Notifications.** Turn on Do Not Disturb.

## The steps

On your Linux computer, with Spectacle. The times are estimates: nobody has recorded this yet. About an hour in all.

### 1. Install Gemini CLI and sign in (5 minutes, once)

```sh
npm install -g @google/gemini-cli && gemini
```

Pick **Sign in with Google** (free with a personal account), finish in the browser, then type `/quit`.

### 2. Set up the two folders (5 minutes)

```sh
cd ~/dev/Draftsman && git checkout main && git pull && npm ci && npm run build && bash scripts/setup-agents-demo.sh
```

Every check should say yes or found. Without a Pixabay key, pictures come from Wikimedia Commons, which is fine.

It makes `/var/tmp/draftsman-demo/agents`, with the demo article as `post.md` for each app, and `claude.sh` and `gemini.sh`, which start each app there with Draftsman and nothing else of yours. Run it again for a fresh start: the folder before it is moved aside, as `agents-old-` and the date and time. None of your own settings change.

### 3. Make the text large (1 minute)

Open a new terminal window and maximize it. In kitty, press **Ctrl+Shift+=** three times.

### 4. Rehearse (10 minutes)

1. Run `/var/tmp/draftsman-demo/agents/claude.sh`. Trust the folder. Check that your email isn't on screen and that `/mcp` lists Draftsman. Type `/exit`.
2. Run `/var/tmp/draftsman-demo/agents/gemini.sh`. Check the same, then type `/quit`.

### 5. Clip A: Claude Code (10 minutes)

1. Run `/var/tmp/draftsman-demo/agents/claude.sh`
2. Press **Win+Alt+R** to start Spectacle's screen recording. Wait 2 seconds.
3. Paste this prompt and press Enter:

   ```text
   Use Draftsman on post.md. Fill every image spot with a licensed image that fits it, make both tables into figures with short captions, style the blockquote as a pull quote, renumber the figures, then run review_article and tell me what it found.
   ```

4. Allow each Draftsman tool when asked. Choosing the option that stops it asking again for Draftsman's tools keeps the clip shorter.
5. When it reports what `review_article` found, wait 3 seconds, then press **Win+Alt+R** again to stop.
6. Move the recording into place, within 10 minutes:

   ```sh
   mkdir -p ~/Videos/draftsman-agents && mv "$(find ~/Videos -maxdepth 2 -name 'Screencast_*.webm' -mmin -10 | sort | tail -1)" ~/Videos/draftsman-agents/A-claude.webm
   ```

   If it says `cannot stat ''`, there is no new recording: look in Spectacle for where it was saved.

### 6. Clip B: Gemini CLI (10 minutes)

1. Run `/var/tmp/draftsman-demo/agents/gemini.sh`
2. **Win+Alt+R**, wait 2 seconds, paste the same prompt, press Enter.
3. Allow each Draftsman tool when asked; Gemini CLI also offers to allow all of the server's tools.
4. When it reports what `review_article` found, wait 3 seconds and press **Win+Alt+R**.
5. Move it into place, within 10 minutes:

   ```sh
   mv "$(find ~/Videos -maxdepth 2 -name 'Screencast_*.webm' -mmin -10 | sort | tail -1)" ~/Videos/draftsman-agents/B-gemini.webm
   ```

### 7. Make the video (10 minutes)

```sh
cd ~/dev/Draftsman && bash scripts/render-agents-demo.sh ~/Videos/draftsman-agents/A-claude.webm ~/Videos/draftsman-agents/B-gemini.webm
```

It prints where the two files are: `~/Videos/draftsman-agents/out/agents-demo.mp4` (1920x1080) and `agents-demo-square.mp4` (1080x1080, for LinkedIn). Running it again replaces them. Watch both, once only for what must never be on screen.

**Use the cut only if both reviews came back clean.** The end card says "Same tools. Same review." If one didn't, record that app again, or put something true in `END_TITLE`.

If a clip starts or ends with something you don't want, cut it: `A_IN=4 A_OUT=290` keeps clip A from 4 seconds to 290 seconds, and `B_IN`, `B_OUT` do the same for clip B. If the terminal text is too small in the square cut, keep just the left half of the screen there: `SQUARE_CROP=1920:2160:0:0` for a 4K screen. Put them before `bash`:

```sh
cd ~/dev/Draftsman && A_IN=4 SQUARE_CROP=1920:2160:0:0 bash scripts/render-agents-demo.sh ~/Videos/draftsman-agents/A-claude.webm ~/Videos/draftsman-agents/B-gemini.webm
```

### 8. Write down the two runs (5 minutes)

Add a row for each app to the results table in [manual-client-checks.md](manual-client-checks.md): the recordings are those checks. If Gemini CLI finished every job, take it out of the list of untried apps in [release-notes-1.0.md](release-notes-1.0.md).

### 9. On release day (5 minutes)

Attach `agents-demo.mp4` to the 1.0 GitHub release, not to the repo, and link it from the README's Install section and [works-with.md](works-with.md).

### 10. Clean up

Delete `/var/tmp/draftsman-demo/agents` and any `agents-old-` folder beside it. Each app also keeps its own record of the chats: Claude Code in `~/.claude/projects`, and that you trust the folder in `~/.claude.json`; Gemini CLI in `~/.gemini/tmp`.

## What it shows

| Time | On screen | Made from |
| :--- | :--- | :--- |
| 0:00 | Title card: "One article. Two AI apps." / "Draftsman works in the AI app you use" | the render script |
| 0:03 | Card: "Claude Code" / "places the demo article" | the render script |
| 0:05 | Clip A, sped up to about 20 seconds, labelled with the speed: the prompt pasted, Draftsman's tools called, images placed, tables and the pull quote rendered, the review coming back with nothing to fix | your recording |
| 0:25 | Card: "Gemini CLI" / "places the same article" | the render script |
| 0:26 | Clip B, the same in Gemini CLI | your recording |
| 0:46 | End card: "Same tools. Same review." / "github.com/owencorpening/Draftsman" | the render script |

The two apps may pick different images or word the captions differently; that's their models choosing, and it's fine to show.

`scripts/render-agents-demo.sh --self-test` renders two made-up clips and checks the size, frame rate, length and that there's no sound.
