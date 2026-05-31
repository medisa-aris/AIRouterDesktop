import { randomUUID } from 'crypto';
import { getApiKeyRaw, getAllSettings, providerForModel } from './db';
import { streamClaude } from './providers/claude';
import { streamOpenAI } from './providers/openai';
import { streamKimi } from './providers/kimi';
import { streamOllama } from './providers/ollama';
import type { StreamRequest } from '../src/lib/types';

export interface SummarizeBatchOpts {
  maxTokens?: number;
  system?: string;
}

/**
 * One-shot summarization using the configured provider for `modelId`.
 * Shared by the `summarize-text` IPC handler and the web-crawler connector
 * (which runs in the main process and cannot invoke renderer IPC).
 */
export async function summarizeBatch(
  text: string,
  modelId: string,
  opts: SummarizeBatchOpts = {},
): Promise<string | null> {
  const providerKey = providerForModel(modelId);
  const apiKey = providerKey === 'ollama' ? 'ollama' : getApiKeyRaw(providerKey);
  if (!apiKey) return null;

  const providers: Record<string, unknown> = {
    claude: streamClaude,
    openai: streamOpenAI,
    kimi: streamKimi,
    ollama: streamOllama,
  };
  const providerFn = providers[providerKey] as typeof streamClaude | undefined;
  if (!providerFn) return null;

  const boundFn =
    providerKey === 'ollama'
      ? (k: string, r: StreamRequest, cb: Parameters<typeof streamOllama>[2]) => {
          const settings = getAllSettings();
          const base = (settings.ollamaEndpoint || 'http://localhost:11434').replace(/\/$/, '');
          return streamOllama(k, r, cb, base);
        }
      : providerFn;

  const req: StreamRequest = {
    id: randomUUID(),
    conversationId: 'summary-' + randomUUID(),
    modelId,
    messages: [{ role: 'user', content: text }],
    systemPrompt: opts.system ?? 'You are a concise summarizer. Respond with 2-3 sentences only.',
    maxTokens: opts.maxTokens ?? 300,
  };

  let result = '';
  await new Promise<void>((resolve) => {
    (boundFn as typeof streamClaude)(apiKey, req, (chunk: { token?: string; done?: boolean; error?: string }) => {
      if (chunk.token) result += chunk.token;
      if (chunk.done || chunk.error) resolve();
    }).catch(() => resolve());
  });

  return result.trim() || null;
}
