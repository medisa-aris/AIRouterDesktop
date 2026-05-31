import { readSSE, registerStream, cleanupStream, type OnChunk } from './base';
import type { StreamRequest } from '../../src/lib/types';

// Map internal model IDs to OpenAI API model names
const MODEL_MAP: Record<string, string> = {
  'gpt-5': 'gpt-4o',           // use gpt-4o as stand-in until gpt-5 is GA
  'gpt-5-mini': 'gpt-4o-mini',
};

export async function streamOpenAI(
  apiKey: string,
  req: StreamRequest,
  onChunk: OnChunk,
  baseURL = 'https://api.openai.com/v1',
  modelOverride?: string,
): Promise<void> {
  const ac = registerStream(req.id);

  const modelName = modelOverride ?? MODEL_MAP[req.modelId] ?? 'gpt-4o-mini';

  const messages = [
    ...(req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : []),
    ...req.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const body = {
    model: modelName,
    max_tokens: req.maxTokens ?? 4096,
    stream: true,
    stream_options: { include_usage: true },
    messages,
  };

  let response: Response;
  try {
    response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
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
    onChunk({ error: `OpenAI API ${response.status}: ${text}` });
    return;
  }

  let tokensIn = 0;
  let tokensOut = 0;
  let doneEmitted = false;

  try {
    for await (const line of readSSE(response, ac.signal)) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (!data || data === '[DONE]') continue;

      let evt: Record<string, unknown>;
      try { evt = JSON.parse(data); } catch { continue; }

      const choices = evt.choices as Array<Record<string, unknown>> | undefined;
      if (choices?.length) {
        const delta = choices[0].delta as Record<string, unknown> | undefined;
        if (typeof delta?.content === 'string' && delta.content) {
          onChunk({ token: delta.content });
        }
      }

      // Usage chunk arrives as the final SSE message when stream_options.include_usage=true
      const usage = evt.usage as Record<string, unknown> | undefined;
      if (usage) {
        tokensIn = (usage.prompt_tokens as number) ?? tokensIn;
        tokensOut = (usage.completion_tokens as number) ?? tokensOut;
        doneEmitted = true;
        onChunk({ done: true, tokensIn, tokensOut });
      }
    }
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      onChunk({ error: (err as Error).message });
    }
  } finally {
    // Fallback: if the stream closed without emitting a usage chunk (rare), send done anyway
    // so the renderer doesn't hang waiting for stream-end.
    if (!doneEmitted && !ac.signal.aborted) {
      onChunk({ done: true, tokensIn, tokensOut });
    }
    cleanupStream(req.id);
  }
}
