import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';

export function createHttpTransport(
  url: string,
  authHeader?: string,
): SSEClientTransport {
  // Do NOT log authHeader — it is a secret.
  const headers: Record<string, string> = authHeader
    ? { Authorization: authHeader }
    : {};
  return new SSEClientTransport(new URL(url), { requestInit: { headers } });
}
