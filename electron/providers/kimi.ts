import { streamOpenAI } from './openai';
import type { OnChunk } from './base';
import type { StreamRequest } from '../../src/lib/types';

const KIMI_BASE_URL = 'https://api.moonshot.cn/v1';

// Kimi model map: our internal ID → Moonshot API model name
const KIMI_MODEL_MAP: Record<string, string> = {
  'kimi-k2': 'moonshot-v1-32k',
};

export async function streamKimi(
  apiKey: string,
  req: StreamRequest,
  onChunk: OnChunk,
): Promise<void> {
  const modelName = KIMI_MODEL_MAP[req.modelId] ?? 'moonshot-v1-8k';
  return streamOpenAI(apiKey, req, onChunk, KIMI_BASE_URL, modelName);
}
