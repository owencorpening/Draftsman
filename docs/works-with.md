# Works with

Draftsman is a local MCP server that talks over stdio, so it works in any AI app that can start a local MCP server. It calls no model itself: the app's own model decides which Draftsman tool to use, and Draftsman does the work on your files.

This page gives the setup for each app and says how far each one is checked. Every setup below starts the same command, `npx -y draftsman`, and a test (`test/clients.test.ts`) fails if any of them drifts from [mcp.json](../mcp.json).

## How each app is checked

| App | Tools pass its schema rules | Scripted session as that app | Connects from the real app | Checked with a real model |
| :--- | :---: | :---: | :---: | :---: |
| Claude Code | yes | yes | yes, in CI | yes ([demo/runs](../demo/runs/)) |
| Claude Desktop | yes | no profile of its own | no | not yet |
| GitHub Copilot in VS Code | yes | yes | no | not yet |
| Cursor (Grok Build) | yes | yes | no | not yet |
| Gemini CLI | yes | yes | yes, in CI | not yet |
| Grok (`grok` CLI) | yes | yes | no | not yet |
| Codex CLI | yes | yes | script ready (configuration only) | not yet |
| ChatGPT | yes | no | can't start a local server | not yet |

What each column means:

- **Tools pass its schema rules:** [test/portability.test.ts](../test/portability.test.ts) checks every tool's name and input schema against what each app's docs say it rejects or rewrites. [clients.md](clients.md) has the rules and the links.
- **Scripted session as that app:** [test/clients.test.ts](../test/clients.test.ts) starts Draftsman over stdio and takes the demo article through every job the way that app would: it renames each tool as the app does (for example `mcp_draftsman_find_slots` in Gemini CLI), rewrites each schema as the app does, checks every call against the schema the model was shown, reads each result the way the app passes it on, and stays inside the app's default time limits. Every app must end with the same finished article. It also checks that Draftsman answers apps that open with any MCP protocol version from 2024-10-07 to 2026-07-28. No key, account or network is used.
- **Connects from the real app:** [scripts/check-clients.sh](../scripts/check-clients.sh) (`npm run check-clients`) runs each installed app's own `mcp list` command against a build of Draftsman, in a throwaway home folder. CI runs it with Claude Code and Gemini CLI. No model runs.
- **Checked with a real model:** a person runs the demo in the app, as [manual-client-checks.md](manual-client-checks.md) says, and writes down what happened.

The scripted session can't show that a given model picks the right tool at the right time; only the last column can.

## Setup

Draftsman isn't on npm until its first release. Until then, use `node /path/to/Draftsman/dist/server.js` in place of `npx -y draftsman` after `npm run build` (see [Run from source](../README.md#run-from-source)).

You need Node 22.12 or later, and Chrome or Edge for rendering tables, pull quotes and carousels.

### Claude Code

The plugin brings the skills too:

```text
/plugin marketplace add owencorpening/Draftsman
/plugin install draftsman@draftsman
```

Or the server alone:

```sh
claude mcp add draftsman -- npx -y draftsman
```

`claude mcp list` should show `draftsman: ... ✔ Connected`.

### Claude Desktop

macOS and Windows only. In Claude Desktop, open **Settings**, then **Developer**, then **Edit Config**, and add:

```json
{
  "mcpServers": {
    "draftsman": {
      "command": "npx",
      "args": ["-y", "draftsman"]
    }
  }
}
```

Restart Claude Desktop. The skills in [skills/](../skills/) are plain markdown; give them to Claude as project instructions.

### GitHub Copilot in VS Code

The plugin brings the skills too: run **Chat: Install Plugin from Source** from the Command Palette and enter `https://github.com/owencorpening/Draftsman`.

Or the server alone, in `.vscode/mcp.json` in your writing folder (VS Code's own format uses `servers`, not `mcpServers`):

```json
{
  "servers": {
    "draftsman": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "draftsman"]
    }
  }
}
```

Use Copilot in agent mode.

### Cursor (Grok Build)

In `.cursor/mcp.json` in your writing folder, or `~/.cursor/mcp.json` for every folder:

```json
{
  "mcpServers": {
    "draftsman": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "draftsman"]
    }
  }
}
```

It asks before each tool call unless you allow the tool.

### Gemini CLI

In `.gemini/settings.json` in your writing folder, or `~/.gemini/settings.json` for every folder:

```json
{
  "mcpServers": {
    "draftsman": {
      "command": "npx",
      "args": ["-y", "draftsman"]
    }
  }
}
```

Gemini CLI starts a local server only in a folder you trust: start `gemini` in your writing folder once and choose **Trust folder**. `gemini mcp list` should then show Draftsman as connected. It asks before each tool call unless you allow the tool or the server. A personal Google account gets Gemini CLI free, within Google's daily limits.

### Grok (`grok` CLI)

```sh
grok mcp add draftsman -- npx -y draftsman
```

That adds a `[mcp_servers.draftsman]` entry to `~/.grok/config.toml`.

### Codex CLI

```sh
codex mcp add draftsman -- npx -y draftsman
```

Codex waits 10 seconds by default for a server to start, and the first `npx -y draftsman` downloads Draftsman before it starts. If Codex says the server timed out, give it longer in `~/.codex/config.toml`:

```toml
[mcp_servers.draftsman]
command = "npx"
args = ["-y", "draftsman"]
startup_timeout_sec = 30
```

### ChatGPT

ChatGPT can't start a local server; it connects to MCP servers by URL. See [ChatGPT](../README.md#chatgpt) in the README for OpenAI's tunnel, which hasn't been tried with Draftsman.

### Any other app

Add a local stdio server whose command is `npx` with the arguments `-y draftsman`, and give the app the skills in [skills/](../skills/) as instructions if it takes them. If the app limits how many tools it loads, Draftsman has 32.

## If an app misbehaves

[Troubleshooting](troubleshooting.md) has the messages you may see and what to do about each. For people working on Draftsman:

Run `npm run build && npm run check-clients` in your Draftsman clone. It tells you, for each app it finds installed, whether that app can start Draftsman at all, without touching your own settings. If it connects but the model doesn't use Draftsman well, write down what happened in [manual-client-checks.md](manual-client-checks.md)'s results table and open an issue.
