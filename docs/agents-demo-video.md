# The agents demo video

A short video that shows Draftsman isn't tied to one AI: the same demo article taken through the same jobs by Claude Code, then by Gemini CLI. About 50 seconds, made from two screen recordings. It's for the 1.1 release page, the README and LinkedIn.

## What it shows

| Time | On screen | Made from |
| :--- | :--- | :--- |
| 0:00 | Title card: "One article. Two AI apps." / "Draftsman works with any MCP agent" | the render script |
| 0:03 | Card: "Claude Code" / "places the demo article" | the render script |
| 0:05 | Clip A, sped up to about 20 seconds, labelled "Claude Code · N× speed": the prompt pasted, Draftsman's tools called, images placed, tables and the pull quote rendered, the review coming back with nothing to fix | your recording |
| 0:25 | Card: "Gemini CLI" / "places the same article" | the render script |
| 0:26 | Clip B, the same in Gemini CLI | your recording |
| 0:46 | End card: "Same tools. Same review." / "github.com/owencorpening/Draftsman" | the render script |

The two apps may pick different images or word the captions differently; that's their models choosing, and it's fine to show. What the end card claims is that both used Draftsman's tools and both reviews came back clean. Use the cut only if they did; if one didn't, record that app again, or set `END_TITLE` to something true.

`scripts/render-agents-demo.sh` makes both cuts: `agents-demo.mp4` (1920x1080) and `agents-demo-square.mp4` (1080x1080, for LinkedIn). `--self-test` renders two made-up clips and checks the size, frame rate, length and that there's no sound.

## Your part

Two clips, about 5 minutes each, on your Linux computer, with Spectacle. Everything else is scripted. Follow [recording.md](recording.md)'s "What must never be on screen": no key, no other chats, no files of your own.

### Once, before recording

1. If Gemini CLI isn't installed, install it and sign in with your Google account (free with a personal account):

   ```sh
   npm install -g @google/gemini-cli && gemini
   ```

   Pick **Sign in with Google**, finish in the browser, then type `/quit`.

2. Build this branch and set up the two demo folders:

   ```sh
   cd ~/dev/Draftsman && git fetch && git checkout claude/project-thread-5pnt3r && npm ci && npm run build && bash scripts/setup-agents-demo.sh
   ```

   Every check it prints should say yes or found. It makes `~/draftsman-demo/agents/claude` and `~/draftsman-demo/agents/gemini`, each with the demo article as `post.md`.

3. Trust the Gemini folder, so Gemini CLI starts Draftsman there:

   ```sh
   cd ~/draftsman-demo/agents/gemini && gemini trust
   ```

4. Make the terminal's text large and maximize its window. In kitty, press **Ctrl+Shift+=** three times.

### Clip A: Claude Code

1. In the terminal: `cd ~/draftsman-demo/agents/claude && clear && claude`
2. Press **Win+Alt+R** to start Spectacle's full-screen recording. Wait 2 seconds.
3. Paste this prompt and press Enter:

   ```text
   Use Draftsman on post.md. Fill every image spot with a licensed image that fits it, make both tables into figures with short captions, style the blockquote as a pull quote, renumber the figures, then run review_article and tell me what it found.
   ```

4. Allow each Draftsman tool when asked. Choosing the option that stops it asking again for Draftsman's tools keeps the clip shorter.
5. When it reports what `review_article` found, wait 3 seconds, then stop the recording from Spectacle's icon in the panel.
6. Move the recording into place:

   ```sh
   mkdir -p ~/Videos/draftsman-agents && mv "$(ls -t ~/Videos/*.webm | head -1)" ~/Videos/draftsman-agents/A-claude.webm
   ```

### Clip B: Gemini CLI

The same steps, in the Gemini folder:

1. In the terminal: `cd ~/draftsman-demo/agents/gemini && clear && gemini`
2. **Win+Alt+R**, wait 2 seconds, paste the same prompt, press Enter.
3. Allow each Draftsman tool when asked; Gemini CLI also offers to allow all of the server's tools.
4. When it reports what `review_article` found, wait 3 seconds and stop.
5. Move it into place:

   ```sh
   mv "$(ls -t ~/Videos/*.webm | head -1)" ~/Videos/draftsman-agents/B-gemini.webm
   ```

### Make the video

```sh
cd ~/dev/Draftsman && bash scripts/render-agents-demo.sh ~/Videos/draftsman-agents/A-claude.webm ~/Videos/draftsman-agents/B-gemini.webm
```

It takes a few minutes and prints where the two files are: `~/Videos/draftsman-agents/out/agents-demo.mp4` and `agents-demo-square.mp4`. Watch both.

If a clip starts or ends with something you don't want, cut it: `A_IN=4 A_OUT=290` keeps clip A from 4 seconds to 290 seconds, and `B_IN`, `B_OUT` do the same for clip B. If the terminal text is too small in the square cut, keep just the left half of the screen there: `SQUARE_CROP=1920:2160:0:0` for a 4K screen. Put them before `bash`:

```sh
cd ~/dev/Draftsman && A_IN=4 SQUARE_CROP=1920:2160:0:0 bash scripts/render-agents-demo.sh ~/Videos/draftsman-agents/A-claude.webm ~/Videos/draftsman-agents/B-gemini.webm
```

## Where the video goes

Not in the repo. Attach `agents-demo.mp4` to the 1.1 GitHub release, as [recording.md](recording.md) says for the walkthroughs, and link it from the README's Install section and [works-with.md](works-with.md). Add a row for each app to the results table in [manual-client-checks.md](manual-client-checks.md): the recordings are those checks.
