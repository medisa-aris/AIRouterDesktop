import { readSSE, registerStream, cleanupStream, type OnChunk } from './base';
import type { StreamRequest } from '../../src/lib/types.js';

const BASE_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';

const MODEL_MAP: Record<string, string> = {
  'claude-opus-4.5':   'claude-opus-4-5',
  'claude-sonnet-4.5': 'claude-sonnet-4-5',
};

/** Convert a message array that may include native Claude tool messages. */
function toClaudeMessages(messages: Array<{ role: string; content: unknown }>): unknown[] {
  return messages.map(m => ({
    role: m.role === 'tool_result' ? 'user' : m.role,
    content: m.content,
  }));
}

export async function streamClaude(
  apiKey: string,
  req: StreamRequest & { _claudeMessages?: unknown[]; _apiModelId?: string },
  onChunk: OnChunk,
): Promise<void> {
  const ac = registerStream(req.id);
  // _apiModelId (set by main.ts from the model registry) takes priority over MODEL_MAP
  const modelName = req._apiModelId ?? MODEL_MAP[req.modelId] ?? 'claude-sonnet-4-5';

  // Build tools array from MCP tool definitions
  const tools = (req.mcpTools ?? []).map(t => ({
    name: t.name,
    description: t.description ?? `Tool from ${t.serverName}`,
    input_schema: (t.inputSchema as object | undefined) ?? { type: 'object', properties: {} },
  }));

  // Use pre-formatted messages for tool-loop iterations, otherwise convert normally
  const messages = req._claudeMessages
    ? req._claudeMessages
    : req.messages.map(m => ({ role: m.role, content: m.content }));

  const body: Record<string, unknown> = {
    model:      modelName,
    max_tokens: req.maxTokens ?? 4096,
    stream:     true,
    system:     req.systemPrompt,
    messages,
  };
  if (tools.length > 0) body.tools = tools;

  let response: Response;
  try {
    response = await fetch(BASE_URL, {
      method:  'POST',
      headers: {
        'Content-Type':    'application/json',
        'x-api-key':       apiKey,
        'anthropic-version': API_VERSION,
      },
      body:   JSON.stringify(body),
      signal: ac.signal,
    });
  } catch (err) {
    cleanupStream(req.id);
    if ((err as Error).name === 'AbortError') return;
    onChunk({ error: (err as Error).message });
    return;
  }

  if (!response.ok) {
    const text = await response.text();
    cleanupStream(req.id);
    onChunk({ error: `Claude API ${response.status}: ${text}` });
    return;
  }

  let tokensIn   = 0;
  let tokensOut  = 0;
  let stopReason = 'end_turn';

  // State for accumulating a tool_use block
  let currentToolBlock: { id: string; name: string; jsonBuf: string } | null = null;

  try {
    for await (const line of readSSE(response, ac.signal)) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (!data || data === '[DONE]') continue;

      let evt: Record<string, unknown>;
      try { evt = JSON.parse(data); } catch { continue; }

      const type = evt.type as string;

      if (type === 'content_block_start') {
        const block = evt.content_block as Record<string, unknown> | undefined;
        if (block?.type === 'tool_use') {
          currentToolBlock = {
            id:      block.id as string,
            name:    block.name as string,
            jsonBuf: '',
          };
        }
      } else if (type === 'content_block_delta') {
        const delta = evt.delta as Record<string, unknown> | undefined;
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          onChunk({ token: delta.text });
        } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          if (currentToolBlock) currentToolBlock.jsonBuf += delta.partial_json;
        }
      } else if (type === 'content_block_stop') {
        if (currentToolBlock) {
          let input: Record<string, unknown> = {};
          try { input = JSON.parse(currentToolBlock.jsonBuf || '{}'); } catch { /* bad json */ }
          onChunk({ toolCall: { id: currentToolBlock.id, name: currentToolBlock.name, input } });
          currentToolBlock = null;
        }
      } else if (type === 'message_start') {
        const msg   = evt.message as Record<string, unknown> | undefined;
        const usage = msg?.usage as Record<string, unknown> | undefined;
        if (usage?.input_tokens) tokensIn = usage.input_tokens as number;
      } else if (type === 'message_delta') {
        const delta = evt.delta as Record<string, unknown> | undefined;
        if (delta?.stop_reason) stopReason = delta.stop_reason as string;
        const usage = evt.usage as Record<string, unknown> | undefined;
        if (usage?.output_tokens) tokensOut = usage.output_tokens as number;
      } else if (type === 'message_stop') {
        onChunk({ done: true, tokensIn, tokensOut, stopReason });
      } else if (type === 'error') {
        const err = evt.error as Record<string, unknown> | undefined;
        onChunk({ error: String(err?.message ?? 'Unknown Claude error') });
      }
    }
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      onChunk({ error: (err as Error).message });
    }
  } finally {
    cleanupStream(req.id);
  }
}
