# Troubleshooting

Find the message you got, in your AI app's chat or in the terminal. Your AI may put it in its own words: ask it for the exact message. If you aren't sure what is set up, ask it to **list the Draftsman setup**: it says which image sources, style and Google sign-in it found, without showing any key.

- [Draftsman doesn't start](#draftsman-doesnt-start)
- [Pictures, tables and quotes aren't drawn](#pictures-tables-and-quotes-arent-drawn)
- [It can't find the article, or works in the wrong folder](#it-cant-find-the-article-or-works-in-the-wrong-folder)
- [Image search finds nothing](#image-search-finds-nothing)
- [Google sign-in and Google Docs](#google-sign-in-and-google-docs)
- [Logs, and what to leave out before you share them](#logs-and-what-to-leave-out-before-you-share-them)

After you change a setting, a key or a program, restart your AI app: it starts Draftsman, and Draftsman reads its settings once.

## Draftsman doesn't start

### `npx` isn't found

```text
spawn npx ENOENT
```

Your AI app can't find Node's `npx`. Either Node isn't installed, or the app doesn't look where it is, which is common when Node came from a version manager such as nvm.

Check in a terminal, on any system:

```sh
node --version
npx --version
```

- **Both print a version:** put the full path to `npx` in the app's Draftsman settings, as `command`. `which npx` gives it on Linux and macOS, and `where npx` on Windows, where it's the line ending in `npx.cmd`.
- **Neither does:** install Node 22.12 or later from [nodejs.org](https://nodejs.org).

### Node is too old

```text
SyntaxError: The requested module 'node:zlib' does not provide an export named 'crc32'
```

Draftsman needs Node 22.12 or later, and this is how Node 18 puts it. Some Linux systems install an old one with `apt install nodejs`. Check with `node --version`, and install a newer one from [nodejs.org](https://nodejs.org).

### Nothing seems to happen in the terminal

```text
is running and waiting for an AI app, which normally starts it for you. Press Ctrl+C to stop.
```

That is Draftsman working. It has no window or prompt of its own: your AI app starts it and talks to it. Press Ctrl+C, and set up your app as in [Works with](works-with.md).

### The settings file is broken

```text
/home/you/posts/.draftsman/config.json is not valid JSON:
```

```text
/home/you/posts/.draftsman/config.json is not a valid Draftsman config:
```

```text
/home/you/posts/.draftsman/config.json: sources lists unknown source id(s): pixabey.
```

The message goes on to say what is wrong, and where. Correct that, or move the file away to go back to the defaults. A missing or extra comma is the most common cause of the first.

### The writing folder is gone

```text
The writing folder /home/you/old-posts (from DRAFTSMAN_FOLDER) isn't a folder on this computer. Choose another in Draftsman's settings.
```

The folder was moved, renamed or deleted after you chose it. Choose it again in your app's settings for Draftsman, or correct `DRAFTSMAN_FOLDER` where you set it.

## Pictures, tables and quotes aren't drawn

### No browser

```text
No Chrome or Edge found to render images with. Install Google Chrome or Microsoft Edge, or set DRAFTSMAN_BROWSER to the path of a Chrome or Edge executable.
```

Draftsman draws with the Chrome or Edge on your computer. It looked in the places listed under the message. Firefox and Safari don't work for this. Install [Chrome](https://www.google.com/chrome/) or [Edge](https://www.microsoft.com/edge), or, if you have one somewhere else, [set](#setting-a-variable) `DRAFTSMAN_BROWSER` to its program:

| System | For example |
| --- | --- |
| Linux | `/usr/bin/google-chrome` (`which google-chrome chromium` finds it) |
| macOS | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` |
| Windows | `C:\Program Files\Google\Chrome\Application\chrome.exe` |

### `DRAFTSMAN_BROWSER` is wrong

```text
DRAFTSMAN_BROWSER is set to /opt/chrome, and there is no file there. Correct it, or remove it and Draftsman looks for a browser itself.
```

On macOS, the program is inside the app, as in the table above; the `.app` itself isn't enough.

### The browser doesn't start

```text
The browser didn't start, so no picture was made:
```

The lines under it are the browser's own. Open that browser by hand once, and update or reinstall it if it doesn't open.

## It can't find the article, or works in the wrong folder

### The file does not exist

```text
/home/you/posts/artcle.md does not exist. Check the name, and that your AI app was opened in the folder that holds the article, or give the full path.
```

The message shows where Draftsman looked. If the folder is wrong, that is the folder your AI app started it in:

- **VS Code, Cursor:** use **File**, then **Open Folder**, and open the folder with your articles.
- **Claude Code, Codex, Gemini CLI, Grok:** quit, go to the folder with `cd`, and start the app there.
- **Claude Desktop:** it doesn't start Draftsman in your folder. Choose your writing folder in Draftsman's settings there. If you set it up by hand in the config file, add `"env": { "DRAFTSMAN_FOLDER": "/home/you/posts" }` beside `command`.

Your settings, in `.draftsman/config.json`, are read from that folder too, so settings that seem ignored are often the same problem.

### The article is outside the folder

```text
The article is outside the working folder (/home/you/posts), so nothing was written.
```

Exporting and saving tables write files only inside the folder your app was opened in. Open the app in the article's folder, or in one above it.

### The Word file is open

```text
article.docx is open in Word or LibreOffice (its lock file ~$ticle.docx is beside it). Close the document there and try again. Nothing was changed.
```

Close the document and ask again. If it isn't open anywhere, Word or LibreOffice may have crashed and left the lock file, whose full name is in the message: delete that one file.

## Image search finds nothing

### A missing key

```text
Pixabay needs an API key (get one at https://pixabay.com/api/docs/). Set the DRAFTSMAN_PIXABAY_KEY environment variable, or store it in the keychain under service "draftsman", account "pixabay".
```

On Windows it says another way to keep the key:

```text
Set the DRAFTSMAN_PIXABAY_KEY environment variable, or save it with `npx draftsman save-key pixabay` in a terminal.
```

Wikimedia Commons needs no key and is searched anyway. To add Pixabay, get its free key, then store it:

| System | How |
| --- | --- |
| Linux | `secret-tool store --label="Draftsman pixabay" service draftsman account pixabay`, then paste the key. On Ubuntu, `sudo apt install libsecret-tools` first. |
| macOS | `security add-generic-password -s draftsman -a pixabay -w`, then paste the key |
| Windows | `npx draftsman save-key pixabay`, then paste the key and press Enter; it doesn't show. It is kept encrypted for your Windows account. `npx draftsman remove-key pixabay` forgets it |

Don't paste the key into the chat or into `.draftsman/config.json`.

### A wrong key

```text
Pixabay answered 400: [ERROR 400] Invalid or missing API key. If it refused your key, copy the key again from https://pixabay.com/api/docs/ into DRAFTSMAN_PIXABAY_KEY or the keychain, then restart your AI app.
```

The words after the number are the source's own. If both the variable and the keychain hold a key, the variable is used.

### No connection

```text
Wikimedia Commons couldn't be reached: the host doesn't resolve (ENOTFOUND). Check your internet connection, then search again.
```

If your browser does get online, a company network or a firewall may be stopping `npx` and Node.

### A source that is off

```text
Not enabled or unknown source(s): openverse. Enabled: pixabay, wikimedia.
```

Turn it on in `.draftsman/config.json`, as the rest of the message says. [Image sources](../README.md#image-sources) lists them.

### The picture folder is gone

```text
The folder /home/you/old-pictures doesn't exist. Check the path with the user.
```

Tell your AI the folder your pictures are in now. It saves the new one.

## Google sign-in and Google Docs

You need Google only to link a table to a Google Sheet, or to work on a Google Doc.

### Not signed in

```text
Not signed in to Google. Run `npx draftsman google-sign-in` in a terminal once.
```

The command is the same on every system. Your browser opens Google's page; choose your account and say yes. Draftsman asks only for the files it makes and the ones you pick.

### On Windows

Signing in works in Draftsman's tests on Windows, but nobody has signed in to Google there yet ([#162](https://github.com/owencorpening/Draftsman/issues/162)). If it fails for you, please say so there.

The sign-in is kept in a file in `%LOCALAPPDATA%\draftsman-keys`, encrypted by Windows so that only your account on this computer can open it. `npx draftsman remove-key google` forgets it. After a new computer, or a Windows password that someone else reset, sign in again.

```text
Google sign-in doesn’t work on this computer, because Draftsman has nowhere safe to keep it. Windows PowerShell, which Draftsman uses to protect keys with Windows’ own encryption, is missing or blocked on this computer.
```

Some companies block PowerShell. Ask whoever manages the computer to allow it. Until then, everything else works. Tables still become images and can be saved as CSV or Excel. For a Google Doc, choose **File**, **Download**, **Microsoft Word (.docx)**, and work on that.

### Google isn't set up

```text
Google isn’t set up: this copy of Draftsman has no built-in Google client, and no OAuth client ID is set
```

You are running Draftsman from its source. The package from npm has the client built in; from source, you need [your own](../README.md#google-sheets-for-tables).

### The sign-in wasn't finished

```text
Google sign-in was not completed: access_denied. Draftsman needs a yes on Google’s page. Nothing was saved. Start the sign-in again, and finish it in the browser within 5 minutes.
```

```text
Timed out waiting for Google sign-in: nothing came back from the browser in time. Nothing was saved. Start the sign-in again, and finish it in the browser within 5 minutes.
```

Run the command again. If no browser opened, copy the address it prints into a browser on the same computer: Google sends the answer back to this computer, so a phone or another computer won't do.

### The sign-in can't be saved

On Linux:

```text
Could not save to the keychain: install secret-tool (on Ubuntu: sudo apt install libsecret-tools) and sign in again. If it is installed, unlock your keyring first.
```

On macOS:

```text
Could not save to the keychain. Unlock your login keychain in Keychain Access, then sign in again.
```

### The sign-in has expired

```text
Google sign-in has expired or was revoked. Run `npx draftsman google-sign-in` in a terminal again.
```

This happens after you remove Draftsman's access in your Google account, for example. Sign in again.

### It can't open the Doc

```text
it can only open a Google Doc you picked in Google's Picker.
```

A link in the chat isn't enough: Google shows Draftsman only the Docs you pick. Ask your AI to open a Google Doc, and pick it in the window that opens, signed in to the account that holds the Doc. If no window opens, run `npx draftsman google-sign-in --pick` in a terminal and give your AI the link it prints.

## Setting a variable

Settings such as `DRAFTSMAN_BROWSER` are environment variables. Restart your AI app afterward.

| System | How |
| --- | --- |
| Linux | Add `export DRAFTSMAN_BROWSER="/usr/bin/google-chrome"` to `~/.profile`, then sign out and in |
| macOS | Add `export DRAFTSMAN_BROWSER="/path/to/program"` to `~/.zprofile`, and start the app from a terminal. An app opened from the Dock doesn't read that file |
| Windows | In PowerShell: `setx DRAFTSMAN_BROWSER "C:\path\to\program.exe"`. Or **Edit environment variables for your account** in the Start menu |

Any app's own settings work too: add `"env": { "DRAFTSMAN_BROWSER": "/usr/bin/google-chrome" }` beside `command`, except for a key, which would then sit in a plain file.

## Logs, and what to leave out before you share them

Draftsman writes no log file and sends nothing to its maker. It prints its messages to its error output, and your AI app decides where they go:

| App | Where |
| --- | --- |
| Claude Desktop | Files named `mcp-server-*.log`, in `~/Library/Logs/Claude` (macOS) or `%LOCALAPPDATA%\Claude\logs` (Windows) |
| Claude Code | `/mcp` shows whether Draftsman connected. Start it with `claude --debug=mcp` and it writes a file to `~/.claude/debug/` |
| VS Code | Run **MCP: List Servers** from the Command Palette, choose Draftsman, then **Show Output** |
| Cursor (Grok Build) | The **Output** panel, then **MCP Logs** in its list |
| Any other | See the app's help for MCP server logs |

**Keys are never in what Draftsman prints.** An image source's key, your Google sign-in and the client secret are replaced by `REDACTED` in every message and result. Two things are outside its control: a key you typed into the chat or into a settings file yourself, and whatever your app adds to its own log.

Before you share a log, take out:

- your user name and folder names, in paths such as `/home/you/posts`
- article titles, search words and text you haven't published
- links to your Google Docs and Sheets
- any key or token you set in the app's settings. Search the log for the first few characters of each. If one has been shared, make a new key at the source and remove the old one.

Then [open an issue](https://github.com/owencorpening/Draftsman/issues) with the exact message, your system, your AI app, and what `npx draftsman --version` and `node --version` print. Issues are public.
