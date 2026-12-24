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

## Results

| Date | App and version | Model | Tools listed | Images | Tables | Pull quote | Review clean | Notes |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| | | | | | | | | |
