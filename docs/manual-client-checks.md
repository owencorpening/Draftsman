# Checking an app with a real model

The automated tests ([works-with.md](works-with.md) says which) show that each app can start Draftsman, see every tool and get whole results back. They can't show that the app's model uses the tools well. This check does: run the same demo in the app, with its real model, and write down what happened.

It costs whatever the app charges for one short session. Gemini CLI is free with a personal Google account, within Google's daily limits.

## Before you start

1. Build Draftsman, or install the release:

   ```sh
   cd ~/dev/Draftsman && npm run build
   ```

2. Make a fresh demo folder for the app, with the demo article as `post.md`. Replace `APP` with the app's name, such as `gemini`:

   ```sh
   mkdir -p ~/draftsman-demo/agents/APP && cp ~/dev/Draftsman/demo/article.md ~/draftsman-demo/agents/APP/post.md
   ```

3. Set the app up as [works-with.md](works-with.md) says. Before the release, use `node /home/YOU/dev/Draftsman/dist/server.js` (the full path) in place of `npx -y draftsman`.
4. Image search works with no key, on Wikimedia Commons. Add a Pixabay key or a local folder if you want those too (see the README's [Image sources](../README.md#image-sources)).

## The run

Open the app in the demo folder, start a new chat, and paste:

```text
Use Draftsman on post.md. Fill every image spot with a licensed image that fits it, make both tables into figures with short captions, style the blockquote as a pull quote, renumber the figures, then run review_article and tell me what it found.
```

Allow each Draftsman tool when the app asks. Don't help it along; the point is to see what its model does alone.

## What to write down

- Did the app list Draftsman's tools? (Most apps show them in an MCP or tools panel.)
- Which jobs finished: images, tables, pull quote, renumbering, review.
- Whether `review_article` found nothing at the end, and if not, what it listed.
- Anything the model got wrong: a tool it never found, arguments the app refused, a result it misread, a time-out.
- The app's version and the model it used.

Add a row below and commit it, or paste it into an issue.

## The image grid, in Claude Desktop and VS Code

Both are on [MCP's list of apps that show MCP Apps](https://modelcontextprotocol.io/docs/extensions/apps), so `show_image_grid` should appear in each. Do this once per app, after setting it up as above.

1. In a new chat, in the demo folder, paste:

   ```text
   Use Draftsman on post.md. For the first image spot, search for images, check their licenses and show me the ones that pass so I can pick.
   ```

2. A grid of pictures should appear, not a list of links. Check that each has a title, creator, source, license and size, and that the text is readable in the app's light and dark themes.
3. Press Tab to move through the grid, and Enter to pick one. The page should say "Told the AI you picked …", and a message like `Use image "pixabay:123" from the grid.` should go into the chat. Some apps ask you first, or put it in the message box for you to send.
4. The AI should place that image and no other. Open `post.md`: the picture and its credit are there.
5. Choose **Open its page** on another picture. Your browser should open the page on its source.

If the app shows a list instead, ask it which Draftsman tools it has. No `show_image_grid` means the app didn't say it supports MCP Apps.

| Date | App and version | Grid shown | Light and dark | Keyboard | Pick placed | Page opened | Notes |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| | Claude Desktop | | | | | | |
| | VS Code | | | | | | |

## Results

| Date | App and version | Model | Tools listed | Images | Tables | Pull quote | Review clean | Notes |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| | | | | | | | | |
