import { readSSE, registerStream, cleanupStream, type OnChunk } from './base';
import type { StreamRequest } from '../../src/lib/types';

const BASE_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';

// Map our internal model IDs to Anthropic API model names
const MODEL_MAP: Record<string, string> = {
  'claude-opus-4.5': 'claude-opus-4-5',
  'claude-sonnet-4.5': 'claude-sonnet-4-5',
};

export async function streamClaude(
  apiKey: string,
  req: StreamRequest,
  onChunk: OnChunk,
): Promise<void> {
  const ac = registerStream(req.id);

  const modelName = MODEL_MAP[req.modelId] ?? 'claude-sonnet-4-5';

  const body = {
    model: modelName,
    max_tokens: req.maxTokens ?? 4096,
    stream: true,
    system: req.systemPrompt,
    messages: req.messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
  };

  let response: Response;
  try {
    response = await fetch(BASE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': API_VERSION,
      },
      body: JSON.stringify(body),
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

  let tokensIn = 0;
  let tokensOut = 0;

  try {
    for await (const line of readSSE(response, ac.signal)) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (!data || data === '[DONE]') continue;

      let evt: Record<string, unknown>;
      try { evt = JSON.parse(data); } catch { continue; }

      const type = evt.type as string;

      if (type === 'content_block_delta') {
        const delta = evt.delta as Record<string, unknown> | undefined;
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          // Do NOT increment tokensOut here — SSE deltas are character chunks, not tokens.
          // The real output_tokens count arrives in the message_delta event below.
          onChunk({ token: delta.text });
        }
      } else if (type === 'message_start') {
        const msg = evt.message as Record<string, unknown> | undefined;
        const usage = msg?.usage as Record<string, unknown> | undefined;
        if (usage?.input_tokens) tokensIn = usage.input_tokens as number;
      } else if (type === 'message_delta') {
        const usage = evt.usage as Record<string, unknown> | undefined;
        if (usage?.output_tokens) tokensOut = usage.output_tokens as number;
      } else if (type === 'message_stop') {
        onChunk({ done: true, tokensIn, tokensOut });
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
