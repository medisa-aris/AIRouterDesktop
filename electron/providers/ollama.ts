import { streamOpenAI } from './openai';
import type { OnChunk } from './base';
import type { StreamRequest } from '../../src/lib/types';

export async function streamOllama(
  _apiKey: string,
  req: StreamRequest,
  onChunk: OnChunk,
  baseUrl = 'http://localhost:11434',
): Promise<void> {
  // Ollama ignores the Authorization header; pass a placeholder so the
  // OpenAI streaming function sends a valid (but irrelevant) Bearer token.
  const base = baseUrl.replace(/\/$/, '');
  return streamOpenAI('ollama', req, onChunk, `${base}/v1`);
}
