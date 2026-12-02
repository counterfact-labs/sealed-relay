/** Claude exports this root to plugin stdio servers, including through npx; the MCP check keeps npm advice for shell runs inside Claude Code. */
export function runningAsPlugin(env: Readonly<Record<string, string | undefined>> = process.env,
  args: readonly string[] = process.argv.slice(2)): boolean {
  return args[0] === "mcp" && !!env.CLAUDE_PLUGIN_ROOT?.trim();
}
