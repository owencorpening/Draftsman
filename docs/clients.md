# Draftsman in apps other than Claude

Draftsman is a plain stdio MCP server, so any app that runs local MCP servers can use it. Each app sends Draftsman's tools on to a model, and each model takes only some of JSON Schema. This page lists what each app's own docs say, checked on 2026-12-20, for Gemini CLI, Grok, Codex, ChatGPT, GitHub Copilot in VS Code and Cursor. [test/portability.test.ts](../test/portability.test.ts) checks every Draftsman tool against all of it, so a tool that would break in any of them fails the tests.

None of these apps has been run against Draftsman with a real model yet; the only recorded runs in [demo/runs/](../demo/runs/) are in Claude Code. [works-with.md](works-with.md) has the setup for each app and a table of how far each is checked, and [manual-client-checks.md](manual-client-checks.md) is the check with a real model.

The [last section](#how-each-app-runs-a-session) lists what the apps' docs say about running a session (tool names, time limits, results), which [test/clients.test.ts](../test/clients.test.ts) follows.

## Gemini CLI

From [MCP servers with Gemini CLI](https://geminicli.com/docs/tools/mcp-server/):

- Before sending a tool to Gemini, the CLI removes `$schema`, strips `additionalProperties`, and removes `default` inside `anyOf` (for Vertex AI). It does this in nested schemas too. The page names no other keyword.
- Every tool gets the name `mcp_{serverName}_{toolName}`. Characters other than letters, digits, `_`, `-`, `.` and `:` become underscores, and a name over 63 characters is cut in the middle. With the server named `draftsman`, a tool name over 49 characters would be cut.
- Server names should have no underscore, because the CLI splits the full name at the first underscore after `mcp_`.
- Local servers show as connected only in a folder you trust (it asks the first time you start `gemini` there). Tool calls ask first unless the server has `"trust": true` or you allowed the tool.
- The page doesn't say whether the CLI sends a tool's schema as `parameters` or `parametersJsonSchema`, so the test holds every tool to the stricter `parameters` rules below.

From Google's [FunctionDeclaration reference](https://docs.cloud.google.com/vertex-ai/docs/reference/rest/v1beta1/FunctionDeclaration):

- A function name must start with a letter or an underscore, then use a-z, A-Z, 0-9, underscores, dots, colons and dashes, 64 characters at most.
- `parameters` is an OpenAPI 3.0 Parameter Object. Parameter names must start with a letter or an underscore and use only a-z, A-Z, 0-9 or underscores, 64 characters at most.
- `parametersJsonSchema` takes JSON Schema, "mutually exclusive with parameters". The page doesn't list which JSON Schema keywords it takes.

From Google's [Schema reference](https://docs.cloud.google.com/vertex-ai/docs/reference/rest/v1beta1/Schema), the only fields a `parameters` schema has: `type`, `format`, `title`, `description`, `nullable`, `default`, `items`, `minItems`, `maxItems`, `enum`, `properties`, `propertyOrdering`, `required`, `minProperties`, `maxProperties`, `minimum`, `maximum`, `minLength`, `maxLength`, `pattern`, `example`, `anyOf`, `additionalProperties`, `ref`, `defs`.

- `type` is one value (STRING, NUMBER, INTEGER, BOOLEAN, ARRAY, OBJECT, NULL), not a list like `["string", "null"]`.
- There is no `oneOf`, `allOf`, `not`, `if`/`then`/`else`, `const`, `patternProperties`, `prefixItems`, `$ref` or `$defs`. Google's `ref` and `defs` are its own fields, not JSON Schema's, so the test doesn't allow them either.
- `enum` is described for strings.

## Grok

From xAI's [MCP servers](https://docs.grok.com/build/features/mcp-servers.md) page and the [`grok` user guide](https://raw.githubusercontent.com/xai-org/grok-build/main/crates/codegen/xai-grok-pager/docs/user-guide/07-mcp-servers.md):

- `grok mcp add <name> -- <command>` adds a local stdio server; everything after `--` is the server command. Servers live in `~/.grok/config.toml` (or `.grok/config.toml` in a project) under `[mcp_servers.<name>]`, with `command`, `args` and optional `env`.
- Tools are named `<server>__<tool>`, with two underscores. Tool names may use only ASCII letters, digits, `_` and `-`. A name with a second `__`, or with `___`, is skipped, so a tool name must not contain `__` or start with `_`. Server names start with a letter or underscore, then letters, digits, `_` and `-`. The full name can be 256 characters.

From xAI's [function calling](https://docs.grok.com/developers/tools/function-calling.md) and [structured outputs](https://docs.grok.com/developers/model-capabilities/text/structured-outputs.md) pages ("Tool schemas follow the same JSON Schema support rules"):

- The root of `parameters` must be an object, or an `anyOf`/`oneOf` whose branches are all objects. Anything else, or a nullable root, is rejected with a 400.
- `items` as an array (a tuple) is rejected with a 400; use one `items` schema.
- Grok enforces far more than Gemini takes (`oneOf`, `allOf`, `$ref`, `$defs`, `const`, `patternProperties` and more), and accepts `not`, `if`/`then`/`else`, `multipleOf` and `uniqueItems` without enforcing them. So a schema that suits Gemini suits Grok.
- The docs say nothing about a length limit or allowed characters for a function's `name` sent to the API, beyond the MCP naming rules above.

## Codex and OpenAI's models

From [Codex: Model Context Protocol](https://developers.openai.com/codex/mcp):

- `codex mcp add <server-name> -- <stdio server-command>` adds a local stdio server. Servers live in `~/.codex/config.toml` under `[mcp_servers.<server-name>]`, with `command` (required), `args` and `env`.
- The page says nothing about server name rules, how Codex names or shortens MCP tools, or tool schemas. Codex sends tools to OpenAI's models, so the OpenAI rules below apply.

From OpenAI's [function calling guide](https://developers.openai.com/api/docs/guides/function-calling) and its [supported schemas](https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas), and the `FunctionDefinition.name` doc comment in OpenAI's own [openai npm package](https://app.unpkg.com/openai@4.79.0/files/src/resources/shared.ts):

- A function name "Must be a-z, A-Z, 0-9, or contain underscores and dashes, with a maximum length of 64."
- `parameters` is JSON Schema. In strict mode only a subset is taken: every object needs `additionalProperties: false` and every property listed in `required`. The Responses API tries to make a schema strict when you leave `strict` out and falls back to non-strict if it can't, so Draftsman's optional parameters still work; they just aren't enforced strictly.
- The subset has no `allOf`, `not`, `dependentRequired`, `dependentSchemas` or `if`/`then`/`else`. The root must be an object and must not use `anyOf`. `$ref` and `$defs` are allowed (Gemini still rules them out).
- Limits: up to 5,000 object properties, 10 levels of nesting and 1,000 enum values in all. The guide suggests fewer than 20 tools at the start of a turn, as "a soft suggestion".

## ChatGPT

From [ChatGPT developer mode](https://developers.openai.com/api/docs/guides/developer-mode):

- ChatGPT connects to an MCP server by URL; "Supported MCP protocols: SSE and streaming HTTP." It can't start a local command itself, and Draftsman serves only stdio.
- [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) is OpenAI's documented way to reach a server "on a developer machine": its `tunnel-client` can run a stdio command and forward ChatGPT's (or Codex's) calls to it. Setting one up needs an OpenAI Platform organization role ("Tunnels Read + Manage"), and using it in ChatGPT is "subject to workspace permissions". Not tried with Draftsman.
- Tools without the `readOnlyHint` annotation are treated as write actions. Draftsman sets it on the tools that only read.
- The schemas reach OpenAI's models, so the rules above apply.

## GitHub Copilot in VS Code

From VS Code's [Use tools with agents](https://code.visualstudio.com/docs/agents/run/tools) and [MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration):

- The Local harness takes at most 128 tools per request, across all servers: past that, the request fails with "Cannot have more than 128 tools per request." The page states no limit for the newer Copilot harness, and says the Local harness will be removed in February 2027.
- Local servers are set up with `command` and `args` (and `type: "stdio"`). The newer Copilot setup reads `mcpServers` from a workspace `.mcp.json`, which Draftsman ships.
- The pages set no rules on tool names or schemas. Copilot sends tools to whichever model you pick (OpenAI, Anthropic, Google and others), so the OpenAI and Gemini rules here cover it.
- SPEC.md asks for a recorded run of every job in VS Code with Copilot. There isn't one in the repo yet: [demo/runs/](../demo/runs/) has only Claude Code runs.

## Cursor

Cursor is an AI code editor built on VS Code. In December 2026 it was renamed Grok Build, and Cursor's MCP docs now redirect to [Grok Build's MCP page](https://docs.grok.com/build/agents-window/mcp.md):

- Servers go in `.cursor/mcp.json` in a project, or `~/.cursor/mcp.json`, under `mcpServers`, with `type: "stdio"`, `command`, `args` and `env`. It asks before using a tool unless you allow it.
- The page states no limit on the number of tools, no rules on tool names and no schema rules. Cursor's forum has reported a 40-tool cap across all servers in the past ([Tools limited to 40 total](https://forum.cursor.com/t/tools-limited-to-40-total/67976)), so the test keeps Draftsman at 40 tools or fewer. Draftsman has 27, and 28 in an app that shows the image grid.

## What the test checks

For every tool `tools/list` returns over stdio:

- The name matches `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$` (inside both Gemini's and OpenAI's rules), has no `__`, doesn't start with `_`, and `mcp_draftsman_<name>` fits in 63 characters.
- The description isn't empty.
- `inputSchema.type` is `"object"`, with no `anyOf` at the root.
- Every schema, nested ones too, has one plain `type`, uses only the Gemini fields above (`$schema` only at the root, since Gemini CLI removes it), and none of `$ref`, `$defs`, `definitions`, `oneOf`, `allOf`, `not`, `if`, `then`, `else`, `patternProperties`, `const`, `prefixItems`, `dependentRequired` or `dependentSchemas`, and nothing is nested deeper than 10 levels.
- Arrays have one `items` schema, `enum` is only on strings, every property name is one Gemini takes, and `required` names only real properties.

Across tools: there are 40 or fewer.

A failure prints the tool's name and the JSON path, for example `find_slots inputSchema.properties.path: has no type`.

The test also checks that the Gemini CLI, Grok and Codex setup in the README starts the server with the same command and arguments as [mcp.json](../mcp.json), apart from the version pin.

## How each app runs a session

Checked on 2026-12-21. [test/clients.test.ts](../test/clients.test.ts) drives a scripted session through each app's profile in [test/clients/profiles.ts](../test/clients/profiles.ts), which follows this list. Where a doc is silent, the profile uses the tool's own name and schema unchanged.

- **Claude Code** ([MCP docs](https://code.claude.com/docs/en/mcp)): a plugin's tools are named `mcp__plugin_<plugin>_<server>__<tool>`, with any character outside letters, digits, `_` and `-` made `_`; Draftsman's are `mcp__plugin_draftsman_draftsman__<tool>`. A full name over 128 characters can make a tool unavailable in a cloud session. "If a server needs more than 30 seconds to start, raise `MCP_TIMEOUT`." `claude mcp list` connects to each server and shows `✔ Connected` or `✘ Failed to connect`, which `scripts/check-clients.sh` uses.
- **Claude Desktop** ([Connect to local MCP servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers)): macOS and Windows only. Servers go in `claude_desktop_config.json` under `mcpServers`, opened from Settings, Developer, Edit Config.
- **Gemini CLI** ([MCP servers](https://geminicli.com/docs/tools/mcp-server/)): it waits 60 seconds for the handshake, 10 seconds for the tool list and 10 minutes for a tool call by default. It passes the model a result's content blocks, text merged into one part; its docs don't mention `structuredContent`, so every Draftsman result also carries its whole JSON as text. `gemini mcp list` tests a stdio server, and shows it as connected, only in a trusted folder.
- **Codex** ([Codex: MCP](https://learn.chatgpt.com/docs/extend/mcp.md?surface=cli)): `startup_timeout_sec` defaults to 10 and `tool_timeout_sec` to 60. The docs say `codex mcp list` shows configured servers; they don't say it connects to them. `tools.<tool>.output_token_limit` can cap one tool's output.
- **GitHub Copilot in VS Code** ([MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)): VS Code's own `.vscode/mcp.json` lists servers under `servers`, with `type: "stdio"`, `command`, `args` and `env`; Copilot's `.mcp.json` uses `mcpServers`. The page doesn't say how tools are named.
- **Every app**: Draftsman answers an app that opens with any protocol version from 2024-10-07 to 2026-07-28, and every result but `list_setup`'s carries the same JSON in its text as in `structuredContent`. `list_setup` answers in sentences, written for the model to read.
