export interface ToolCallChunk {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface SSEChunk {
  token?: string;
  done?: boolean;
  tokensIn?: number;
  tokensOut?: number;
  error?: string;
  /** Emitted when the model wants to call an MCP tool */
  toolCall?: ToolCallChunk;
  /** 'end_turn' | 'tool_use' | 'tool_calls' | 'stop' */
  stopReason?: string;
}

export type OnChunk = (chunk: SSEChunk) => void;

// Active AbortControllers keyed by stream ID
const controllers = new Map<string, AbortController>();

export function registerStream(id: string): AbortController {
  const ac = new AbortController();
  controllers.set(id, ac);
  return ac;
}

export function cancelStream(id: string): void {
  controllers.get(id)?.abort();
  controllers.delete(id);
}

export function cleanupStream(id: string): void {
  controllers.delete(id);
}

export async function* readSSE(
  response: Response,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      if (signal.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        yield line;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
