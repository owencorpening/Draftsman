// How each MCP app shows Draftsman's tools to its model, as far as the app's
// own docs say. test/clients.test.ts drives a scripted session through each
// profile. docs/clients.md has the sources; where a doc is silent, the
// profile says so and uses the tool's own name and schema unchanged.

type Schema = Record<string, unknown>;

export interface ClientProfile {
  /** Short id used in test names. */
  id: string;
  /** The app, as people call it. */
  name: string;
  /** The name the model sees and calls, for a tool of a server named `server`. */
  callName(server: string, tool: string): string;
  /** The longest call name the app or its model takes, if a doc says. */
  maxCallName?: number;
  /** The input schema the model sees, after the app's own rewriting. */
  view(schema: Schema): Schema;
  /** Seconds the app waits by default for the server to start, if a doc says. */
  startupSeconds?: number;
  /** Seconds the app waits by default for tools/list, if a doc says. */
  discoverySeconds?: number;
  /** Seconds the app waits by default for one tool call, if a doc says. */
  toolSeconds?: number;
  /** The app passes the model only a result's content blocks, not structuredContent (a doc says so). */
  textOnly?: boolean;
  /** The app shows MCP Apps pages, so it's also offered show_image_grid. */
  apps?: boolean;
}

const clone = (s: Schema): Schema => JSON.parse(JSON.stringify(s)) as Schema;

/**
 * Gemini CLI, before sending a tool to Gemini: removes `$schema`, strips
 * `additionalProperties`, and removes `default` inside `anyOf`, in nested
 * schemas too (geminicli.com, MCP servers page).
 */
export function geminiView(schema: Schema): Schema {
  const walk = (node: unknown, inAnyOf: boolean): unknown => {
    if (Array.isArray(node)) return node.map((n) => walk(n, inAnyOf));
    if (typeof node !== 'object' || node === null) return node;
    const out: Schema = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === '$schema' || k === 'additionalProperties') continue;
      if (k === 'default' && inAnyOf) continue;
      out[k] = k === 'anyOf' ? walk(v, true) : k === 'properties' ? Object.fromEntries(Object.entries(v as Schema).map(([p, s]) => [p, walk(s, false)])) : walk(v, false);
    }
    return out;
  };
  return walk(clone(schema), false) as Schema;
}

/** Gemini CLI: characters other than letters, digits, _, -, . and : become underscores. */
const geminiSafe = (s: string) => s.replace(/[^a-zA-Z0-9_.:-]/g, '_');
/** Claude Code: any character outside A-Z, a-z, 0-9, _ and - becomes _. */
const claudeSafe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

export const PROFILES: ClientProfile[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    // Installed as the draftsman plugin (README), whose server key is also
    // draftsman: mcp__plugin_<plugin>_<server>__<tool>. A tool name over 128
    // characters can make a tool unavailable in a cloud session.
    callName: (server, tool) => claudeSafe(`mcp__plugin_draftsman_${server}__${tool}`),
    maxCallName: 128,
    view: clone,
    // "If a server needs more than 30 seconds to start, raise MCP_TIMEOUT."
    startupSeconds: 30,
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    // mcp_{serverName}_{toolName}; a name over 63 characters is cut in the middle.
    callName: (server, tool) => geminiSafe(`mcp_${server}_${tool}`),
    maxCallName: 63,
    view: geminiView,
    // Handshake 60 s, discovery 10 s, a tool call 10 minutes.
    startupSeconds: 60,
    discoverySeconds: 10,
    toolSeconds: 600,
    // It merges a result's text blocks into one functionResponse part; its
    // docs don't mention structuredContent.
    textOnly: true,
  },
  {
    id: 'grok',
    name: 'Grok (`grok` CLI)',
    // <server>__<tool>; the full name can be 256 characters.
    callName: (server, tool) => `${server}__${tool}`,
    maxCallName: 256,
    view: clone,
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    // Codex's docs don't say how it names MCP tools; OpenAI's models take
    // names of 64 characters at most.
    callName: (_server, tool) => tool,
    maxCallName: 64,
    view: clone,
    // startup_timeout_sec defaults to 10, tool_timeout_sec to 60.
    startupSeconds: 10,
    toolSeconds: 60,
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot in VS Code',
    // VS Code's docs don't say how it names MCP tools.
    callName: (_server, tool) => tool,
    view: clone,
  },
  {
    id: 'cursor',
    name: 'Cursor (Grok Build)',
    // The docs state no naming or schema rules.
    callName: (_server, tool) => tool,
    view: clone,
  },
];

// Claude Desktop and VS Code both show MCP Apps (modelcontextprotocol.io,
// extension support). A stand-in for them: neither's docs give the
// capabilities it sends, so this uses the MCP Apps spec's own.
export const MCP_APPS_PROFILE: ClientProfile = {
  id: 'mcp-apps',
  name: 'an app with MCP Apps',
  callName: (_server, tool) => tool,
  view: clone,
  apps: true,
};
