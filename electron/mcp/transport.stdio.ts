import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export function createStdioTransport(
  command: string,
  args: string[],
  env: Record<string, string>,
): StdioClientTransport {
  // Merge inherited env so the spawned process has access to PATH etc.
  // Do NOT log env — it may contain secrets.
  return new StdioClientTransport({
    command,
    args,
    env: { ...process.env, ...env } as Record<string, string>,
  });
}
