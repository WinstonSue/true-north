# Configure persistent plugins

English | [中文](dynamic-cordis.zh.md)

True North Desktop reads persistent plugin configuration from its reserved profile. The product does not expose Creator mode or model-facing plugin-management tools. Configure optional plugins directly in the profile patch.

## Connect an MCP server

Open **Settings → Open configuration file** and merge an MCP client entry into the existing `cordis.patch.yml`, preserving other settings. Use the [memory MCP guide](../../guide/mcp-memory.md) for the generic entry fields and the [MCP client reference](../../../../packages/mcp/mcp-client/README.md) for transport and connection failures.

Fully quit and reopen Desktop. Wait for the configured `mcp__<serverName>__<tool>` tools to appear, then ask the model to call the server's `ping` tool. A successful call verifies activation; a saved configuration alone does not.

Remove the entry from the same patch and restart Desktop to disconnect the server. Install external bundle packages only through the [Desktop-installed command](../../../../apps/desktop/README.md#bundled-command-runtime) against the existing `desktop` profile.
