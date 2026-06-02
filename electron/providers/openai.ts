import { readSSE, registerStream, cleanupStream, type OnChunk } from './base';
import type { StreamRequest } from '../../src/lib/types.js';

const MODEL_MAP: Record<string, string> = {
  'gpt-5':      'gpt-4o',
  'gpt-5-mini': 'gpt-4o-mini',
};

export async function streamOpenAI(
  apiKey: string,
  req: StreamRequest & { _openaiMessages?: unknown[] },
  onChunk: OnChunk,
  baseURL = 'https://api.openai.com/v1',
  modelOverride?: string,
): Promise<void> {
  const ac = registerStream(req.id);
  const modelName = modelOverride ?? MODEL_MAP[req.modelId] ?? 'gpt-4o-mini';

  // Build tools array from MCP tool definitions
  const tools = (req.mcpTools ?? []).map(t => ({
    type: 'function' as const,
    function: {
      name:        t.name,
      description: t.description ?? `Tool from ${t.serverName}`,
      parameters:  (t.inputSchema as object | undefined) ?? { type: 'object', properties: {} },
    },
  }));

  // Use pre-formatted messages for tool-loop iterations
  const messages: unknown[] = req._openaiMessages
    ? req._openaiMessages
    : [
        ...(req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : []),
        ...req.messages.map(m => ({ role: m.role, content: m.content })),
      ];

  const body: Record<string, unknown> = {
    model:          modelName,
    max_tokens:     req.maxTokens ?? 4096,
    stream:         true,
    stream_options: { include_usage: true },
    messages,
  };
  if (tools.length > 0) body.tools = tools;

  let response: Response;
  try {
    response = await fetch(`${baseURL}/chat/completions`, {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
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
    onChunk({ error: `OpenAI API ${response.status}: ${text}` });
    return;
  }

  let tokensIn    = 0;
  let tokensOut   = 0;
  let doneEmitted = false;
  let stopReason  = 'stop';

  // Accumulate streaming tool calls (multiple may arrive interleaved by index)
  const toolCallBufs: Map<number, { id: string; name: string; argsBuf: string }> = new Map();

  try {
    for await (const line of readSSE(response, ac.signal)) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (!data || data === '[DONE]') continue;

      let evt: Record<string, unknown>;
      try { evt = JSON.parse(data); } catch { continue; }

      const choices = evt.choices as Array<Record<string, unknown>> | undefined;
      if (choices?.length) {
        const choice = choices[0];
        const delta  = choice.delta as Record<string, unknown> | undefined;

        // Regular text token
        if (typeof delta?.content === 'string' && delta.content) {
          onChunk({ token: delta.content });
        }

        // Tool calls delta
        const tcDelta = delta?.tool_calls as Array<Record<string, unknown>> | undefined;
        if (tcDelta) {
          for (const tc of tcDelta) {
            const idx = tc.index as number;
            if (!toolCallBufs.has(idx)) {
              toolCallBufs.set(idx, { id: tc.id as string ?? '', name: '', argsBuf: '' });
            }
            const buf = toolCallBufs.get(idx)!;
            const fn  = tc.function as Record<string, unknown> | undefined;
            if (tc.id) buf.id = tc.id as string;
            if (fn?.name) buf.name    += fn.name as string;
            if (fn?.arguments) buf.argsBuf += fn.arguments as string;
          }
        }

        // Finish reason
        if (choice.finish_reason) {
          stopReason = choice.finish_reason as string;
        }
      }

      // Usage chunk (final SSE when include_usage=true)
      const usage = evt.usage as Record<string, unknown> | undefined;
      if (usage) {
        tokensIn  = (usage.prompt_tokens     as number) ?? tokensIn;
        tokensOut = (usage.completion_tokens as number) ?? tokensOut;

        // Emit accumulated tool calls before done
        for (const buf of toolCallBufs.values()) {
          let input: Record<string, unknown> = {};
          try { input = JSON.parse(buf.argsBuf || '{}'); } catch { /* bad json */ }
          onChunk({ toolCall: { id: buf.id, name: buf.name, input } });
        }

        doneEmitted = true;
        onChunk({ done: true, tokensIn, tokensOut, stopReason });
      }
    }
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      onChunk({ error: (err as Error).message });
    }
  } finally {
    if (!doneEmitted && !ac.signal.aborted) {
      // Emit any pending tool calls before the fallback done
      for (const buf of toolCallBufs.values()) {
        let input: Record<string, unknown> = {};
        try { input = JSON.parse(buf.argsBuf || '{}'); } catch { /* */ }
        onChunk({ toolCall: { id: buf.id, name: buf.name, input } });
      }
      onChunk({ done: true, tokensIn, tokensOut, stopReason });
    }
    cleanupStream(req.id);
  }
}
