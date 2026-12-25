# Claude Desktop package

- `manifest.json`: what Claude Desktop shows and asks when someone installs Draftsman from a `.mcpb` file.
- `server.json`: Draftsman's entry for the MCP registry.

Neither holds a version. `npm run mcpb` fills in the version from `package.json`, the tool list and the file's hash, and writes both results to `mcpb-out/`. See [docs/claude-desktop-package.md](../docs/claude-desktop-package.md).
