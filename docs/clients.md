# Draftsman in Gemini CLI and Grok

Draftsman is a plain stdio MCP server, so any app that runs local MCP servers can use it. Gemini CLI and xAI's `grok` CLI both do, but each sends Draftsman's tools on to its own model, and each model takes only some of JSON Schema. This page lists what their docs say, checked on 2026-12-20. [test/portability.test.ts](../test/portability.test.ts) checks every Draftsman tool against it, so a tool that would break in either app fails the tests.

Neither app has been run against Draftsman by hand yet. The setup steps are in the README under [Gemini CLI](../README.md#gemini-cli) and [Grok](../README.md#grok).

## Gemini CLI

From [MCP servers with Gemini CLI](https://geminicli.com/docs/tools/mcp-server/):

- Before sending a tool to Gemini, the CLI removes `$schema`, strips `additionalProperties`, and removes `default` inside `anyOf` (for Vertex AI). It does this in nested schemas too. The page names no other keyword.
- Every tool gets the name `mcp_{serverName}_{toolName}`. Characters other than letters, digits, `_`, `-`, `.` and `:` become underscores, and a name over 63 characters is cut in the middle. With the server named `draftsman`, a tool name over 49 characters would be cut.
- Server names should have no underscore, because the CLI splits the full name at the first underscore after `mcp_`.
- Local servers show as connected only in a folder you trust (`gemini trust`). Tool calls ask first unless the server has `"trust": true` or you allowed the tool.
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

## What the test checks

For every tool `tools/list` returns over stdio:

- The name matches `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`, has no `__`, doesn't start with `_`, and `mcp_draftsman_<name>` fits in 63 characters.
- The description isn't empty.
- `inputSchema.type` is `"object"`.
- Every schema, nested ones too, has one plain `type`, uses only the Gemini fields above (`$schema` only at the root, since Gemini CLI removes it), and none of `$ref`, `$defs`, `definitions`, `oneOf`, `allOf`, `not`, `if`, `then`, `else`, `patternProperties`, `const` or `prefixItems`.
- Arrays have one `items` schema, `enum` is only on strings, every property name is one Gemini takes, and `required` names only real properties.

A failure prints the tool's name and the JSON path, for example `find_slots inputSchema.properties.path: has no type`.

The test also checks that the Gemini CLI and Grok setup in the README starts the server with the same command and arguments as [mcp.json](../mcp.json), apart from the version pin.
