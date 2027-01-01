# The Claude Desktop package and the registry entry

A `.mcpb` file is a zip of a local MCP server that Claude Desktop installs on a double-click, with a form for its settings and no config file to edit. This page says what Draftsman's holds, how to build it, and the steps to release it. **It isn't released yet.**

Checked at the source on December 25, 2026:

- The package format: [MANIFEST.md](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md) and [CLI.md](https://github.com/modelcontextprotocol/mcpb/blob/main/CLI.md), tool version 2.1.2. The manifest uses version 0.3, the one the spec calls current; 0.4 only adds a Python server type.
- Claude Desktop: [Build a desktop extension with MCPB](https://claude.com/docs/connectors/building/mcpb). It includes Node.js on macOS and Windows. Anthropic's directory no longer accepts `.mcpb` files, so people get the file from a GitHub release.
- The registry: [package types](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/package-types.mdx), [its own requirements](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/server-json/official-registry-requirements.md) and [the publishing guide](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/quickstart.mdx). The schema is 2025-12-11. The registry calls itself a preview.

## Build it

```sh
npm run mcpb
```

It installs the dependencies, compiles, and writes two files to `mcpb-out/`, printing the package's path, size (about 5.6 MB, 20 MB installed) and SHA-256:

- `draftsman-<version>.mcpb`: the compiled server, `sources/`, `styles/`, `criteria/`, the production dependencies, and the licence of every dependency, and of each project built into one, in `THIRD-PARTY-LICENSES.txt`. When the build finds a built-in project it has no text for, it stops and names the file to add to `mcpb/bundled-licenses/`.
- `server.json`: the registry entry for exactly that file, with its hash.

What they say is in [mcpb/](../mcpb/). The version comes from `package.json` and the tool list from the server, so there is nothing to keep in step by hand.

A build on your computer has no built-in Google client, so Google sign-in doesn't work in it. The release workflow builds one that has it.

## What it asks for

| Setting | Needed | Kept secret |
| --- | --- | --- |
| Writing folder | Yes | No |
| Pixabay key | No | Yes |
| Openverse client ID | No | No |
| Openverse client secret | No | Yes |
| Pexels key | No | Yes |

The writing folder is needed because Claude Desktop doesn't start a server in the folder you write in. Draftsman gets it as `DRAFTSMAN_FOLDER`. If the folder is later moved or deleted, Draftsman doesn't start, and its log says which folder is missing. With no key, image search uses Wikimedia Commons.

Openverse, The Cleveland Museum of Art, The Metropolitan Museum of Art and Pexels are off until you turn them on in `.draftsman/config.json` (see [Image sources](../README.md#image-sources)); the form has no switch for that.

## With no Chrome or Edge

Draftsman installs, starts and lists all its tools. Finding and placing images, finding tables, saving a table as CSV or Excel, and numbering figures don't need a browser. Drawing a table, pull quote, cover or carousel does. It stops with "No Chrome or Edge found to render images with. Install Google Chrome or Microsoft Edge…" and the places it looked, and the article isn't changed.

A browser that is installed but doesn't start stops it too, with the reason.

Draftsman never downloads a browser. After Chrome or Edge is installed in its usual place, ask again: it looks each time. The message also mentions `DRAFTSMAN_BROWSER`, which the form doesn't have; a browser in an unusual place needs the [config file setup](works-with.md#claude-desktop) instead.

## Steps for Owen

### 1. Try it in Claude Desktop

Do this on macOS and on Windows, before the release if you can.

1. Run `npm run mcpb` and copy the `.mcpb` file to that computer.
2. Double-click it. Or open Claude Desktop's settings, find **Extensions**, then **Advanced settings**, then **Install Extension…**
3. Check the form: the five settings above, with keys hidden as you type. Choose a folder holding a copy of `demo/article.md` and leave the keys empty.
4. In a new chat, ask: `Use Draftsman to list the image spots in article.md.` Then ask it to turn the first table into a figure.
5. If Draftsman doesn't start, read `mcp-server-*.log` in `~/Library/Logs/Claude` (macOS) or `%LOCALAPPDATA%\Claude\logs` (Windows). Draftsman needs Node 22.12 or later. The docs don't say which version Claude Desktop includes, so check this first.
6. Remove the extension again if you use the config file setup, or you will have Draftsman twice.

### 2. Attach it to a release

After the version's tag has been pushed and the Release workflow has finished, take the file that the workflow built, not one of your own, because only that one has the Google client:

```sh
gh run list --workflow release.yml --limit 1
gh run download <run id> --name claude-desktop --dir mcpb-release
gh release create v<version> mcpb-release/draftsman-<version>.mcpb --title "Draftsman <version>"
```

If the GitHub release already exists, use `gh release upload v<version> mcpb-release/draftsman-<version>.mcpb`. Don't rename or replace the file afterward: the registry entry has its address and its hash.

Then add the download to the README, to [works-with.md](works-with.md#claude-desktop) and to the Word and Google Docs guides.

### 3. Submit the registry entry

Do this last. The registry checks that the npm package is published and that its `mcpName` matches the entry.

1. Install `mcp-publisher`, as [the publishing guide](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/quickstart.mdx) says.
2. In `mcpb-release/`, which holds the matching `server.json`:

   ```sh
   mcp-publisher validate
   mcp-publisher login github   # as owencorpening
   mcp-publisher publish
   ```

3. Check it: `curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.owencorpening/draftsman"`

## How it is tested

[test/mcpb.test.ts](../test/mcpb.test.ts) builds the package, unpacks it into a folder with a space in its name and starts it with the manifest's own command. It compares the tool list with the checkout's, and starts it again with Node refusing to read anything outside the package and the writing folder. It also covers empty settings, a typed key, a missing browser, the licences, and both published schemas (copies in `test/fixtures/schemas/`). CI runs it on Ubuntu and Windows. It has not been installed in Claude Desktop itself.
