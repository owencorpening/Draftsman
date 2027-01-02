# Taking Draftsman out again

Everything Draftsman leaves on your computer and in your Google account, where it is, and how to remove it. Your articles stay as they are: nothing here changes them.

## First, what to keep

**Keep every `.provenance.json` file whose picture you have published.** Each one records where a picture came from, who made it, its license and when that was checked. It is your proof if someone asks, and it can't be made again: a source can change a license or take a page down.

They are beside the pictures, in the `images` folder next to each article. For a Google Doc they are in `.draftsman/gdocs/` in your working folder, so copy them out before you delete that folder. Keep the pictures with them: the record describes that exact file.

If you may still want to undo a change, do it before you start. The undo history goes with the cache.

## 1. Take back the Google permission

Only if you signed in to Google.

1. Open [your Google Account's third-party connections](https://myaccount.google.com/connections), choose **Draftsman** and remove its access. If you used a Google client of your own, it has that client's name. Google's help: [Manage links between your Google Account and apps](https://support.google.com/accounts/answer/13533235).
2. Remove the sign-in from your computer: it is the account `google` in the next step.

What Draftsman made in your Drive stays, and is yours:

- **A Google Sheet for each table figure.** Anyone with the link can view it, and a published article may link to it. Delete one in Drive when no article uses it.
- **The folder "Draftsman images",** with a copy of each picture put into a Google Doc. The Docs have their own copies, so you can delete the folder.

## 2. Remove the keys

Draftsman's keys are in your system keychain under the service `draftsman`, or on Windows in encrypted files. You have only the ones you added.

| Account | What it is |
| --- | --- |
| `google` | The Google sign-in |
| `google-client-secret` | The secret of a Google client of your own |
| `pixabay`, `pexels` | Image search keys |
| `openverse-client-id`, `openverse-client-secret` | Your Openverse registration |

**Linux.** This removes all of them:

```sh
secret-tool clear service draftsman
```

**macOS.** Once for each account you have:

```sh
security delete-generic-password -s draftsman -a google
```

**Windows.** Delete the folder `%LOCALAPPDATA%\draftsman-keys`, in PowerShell:

```powershell
Remove-Item -Recurse "$env:LOCALAPPDATA\draftsman-keys"
```

If you set environment variables instead, take out every one that starts with `DRAFTSMAN_`, where you set it: your shell's profile, Windows' environment variables or your AI app's settings. To end a key for good, delete it at the source too, such as your Pixabay account.

## 3. Take it out of your AI app

Take it out of each app you added it to, then restart the app.

| App | How |
| --- | --- |
| Claude Code, the plugin | `claude plugin uninstall draftsman@draftsman`, then `claude plugin marketplace remove draftsman`. A copy stays in `~/.claude/plugins/cache/draftsman`; delete that folder |
| Claude Code, the server alone | `claude mcp remove draftsman`, in the folder where you added it |
| Claude Desktop | **Settings** > **Developer** > **Edit Config**, and take out the `draftsman` entry. If you installed it as an extension: **Settings** > **Extensions**, and remove Draftsman there |
| VS Code with Copilot, the plugin | In the Agent Customizations editor, choose **Plugins**, open Draftsman's details and choose **Uninstall** ([VS Code's page](https://code.visualstudio.com/docs/agent-customization/agent-plugins)) |
| VS Code with Copilot, the server alone | Take the `draftsman` entry out of `.vscode/mcp.json` in your writing folder |
| Cursor (Grok Build) | Take the `draftsman` entry out of `.cursor/mcp.json` in your writing folder, or `~/.cursor/mcp.json` |
| Gemini CLI | `gemini mcp remove draftsman`, or take the entry out of `.gemini/settings.json` in your writing folder or `~/.gemini/settings.json` |
| Grok (`grok` CLI) | `grok mcp remove draftsman` |
| Codex CLI | `codex mcp remove draftsman` |
| ChatGPT, through a tunnel | Remove the connector in ChatGPT, and stop the tunnel |
| Any other app | Take out the server whose command is `npx -y draftsman` |

Permissions you gave its tools, such as "always allow", may stay in the app's settings. They do nothing without the server.

### The keystroke in VS Code

In the Extensions view, find **Draftsman: Mark Image Spot** and choose **Uninstall**, or run:

```sh
code --uninstall-extension owencorpening.draftsman-mark
```

Spots you marked and never filled stay in your drafts. Search for `draftsman:pending` to find them.

### The side panel in Word

- **Mac:** quit Word, then delete Draftsman's `manifest.xml` from `~/Library/Containers/com.microsoft.Word/Data/Documents/wef`.
- **Windows:** in Word, choose **File** > **Options** > **Trust Center** > **Trust Center Settings** > **Trusted Add-in Catalogs**, and remove the shared folder you added. Delete that folder if it was only for this.
- **Word on the web:** the panel is kept in that browser's data for the site, and goes when you clear it.

If its button stays, clear Office's cache. That takes out every add-in you added this way, not only this one: [Microsoft's steps](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/clear-cache).

A pack key is kept in the panel's own storage, under the name `draftsman-pack-key`. It goes with that cache, or with the browser's data. Keep the message your key came in.

## 4. Delete the cache

It holds saved search results (`search`), the plans of batches (`batches`) and the undo history (`changes`). The undo history has passages of your articles in it, as they were before each change.

| System | Place |
| --- | --- |
| Linux, macOS | `~/.cache/draftsman`, or `draftsman` in `$XDG_CACHE_HOME` if you set that |
| Windows | `%LOCALAPPDATA%\draftsman` |
| Any, if you set `DRAFTSMAN_CACHE_DIR` | The folder it names |

Linux and macOS:

```sh
rm -r ~/.cache/draftsman
```

Windows, in PowerShell:

```powershell
Remove-Item -Recurse "$env:LOCALAPPDATA\draftsman"
```

npm keeps its own copy of the program. List what `npx` has kept, then remove the line that names `draftsman` by the key in front of it:

```sh
npm cache npx ls
npm cache npx rm <key>
```

## 5. Files in your writing folders

**`.draftsman`**, in each folder your AI app worked in:

| File | What it is |
| --- | --- |
| `config.json` | Your settings |
| `brand.json` | Your brand: colors, fonts, spacing, captions |
| `criteria/` | Your own rules, if you wrote any |
| `gdocs/<document ID>/` | For each Google Doc: pictures, **their `.provenance.json` files**, a carousel, saved tables. Copy out what you keep |

To find them on Linux and macOS:

```sh
find ~ -type d -name .draftsman -prune 2>/dev/null
```

And on Windows, in PowerShell:

```powershell
Get-ChildItem $HOME -Recurse -Directory -Force -Filter .draftsman -ErrorAction SilentlyContinue
```

**Beside your articles.** These are your work, so look before you delete:

| File | What it is |
| --- | --- |
| `images/`, or the folder you set | Pictures, table figures, pull quotes and covers, each with its `.provenance.json`. Your article uses them |
| `<article>-carousel.md` and `.pdf` | A carousel |
| `.csv` and `.xlsx` files | Tables you asked to save |
| `<article>-export/` | A copy to publish from. Delete it once the post is out |

In your own picture folder, `find_original` may have written a license file, `<picture>.json`, beside a picture. Keep it: it says what the license is.

A file whose name has `.draftsman-` and a number in it and ends in `.tmp`, or ends in `.draftsman.lock`, is left from a write that was cut off. Delete it. Draftsman also takes it away the next time it changes that article.

**Inside Word files.** If you used the side panel, the file holds its notes and a copy of your brand, where readers don't see them. To take them out, in Word on Windows choose **File** > **Info** > **Check for Issues** > **Inspect Document**, tick **Custom XML Data** and remove what it finds. Other programs can keep data there too, so work on a copy.

## How sure this is

The list of places comes from the code, and a test (`test/removing-draftsman.test.ts`) fails when Draftsman starts to write somewhere this page doesn't name. On January 1, 2027, these were run on Linux, in a throwaway home folder: the `secret-tool`, `claude`, `codex`, `code`, `npm`, `rm` and `find` commands. The macOS and Windows commands, and the steps for Claude Desktop, Copilot, Cursor, Gemini CLI, Grok, Word and Google, come from the code or from each maker's own pages, and haven't been tried.
