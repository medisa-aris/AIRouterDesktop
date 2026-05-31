import type { ModelDef } from './types';

export type { ModelDef };

// ── Mutable module-level store (seeded from DB via IPC) ─────────────────────

export let MODELS: Record<string, ModelDef> = {};
export let MODEL_LIST: ModelDef[] = [];

export function seedModels(models: ModelDef[]) {
  MODEL_LIST = models;
  MODELS = Object.fromEntries(models.map((m) => [m.id, m]));
}

// ── Built-in seed data ──────────────────────────────────────────────────────

export const MODEL_SEEDS: ModelDef[] = [
  {
    id: 'claude-opus-4.5', name: 'Claude Opus 4.5', short: 'Opus 4.5',
    provider: 'Anthropic', providerKey: 'claude', apiModelId: 'claude-opus-4-5',
    api: 'Claude API', color: 'var(--m-claude)',
    inPrice: 5.00, outPrice: 25.00, ctx: 200000, tps: 62, ttft: 1.9,
    tier: 'Frontier', strengths: ['reasoning', 'code', 'vision'],
    speed: 2, quality: 5, cost: 1, builtin: true,
  },
  {
    id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', short: 'Sonnet 4.5',
    provider: 'Anthropic', providerKey: 'claude', apiModelId: 'claude-sonnet-4-5',
    api: 'Claude API', color: 'var(--m-claude)',
    inPrice: 3.00, outPrice: 15.00, ctx: 200000, tps: 88, ttft: 0.9,
    tier: 'Balanced', strengths: ['code', 'writing', 'vision'],
    speed: 4, quality: 4, cost: 3, builtin: true,
  },
  {
    id: 'gpt-5', name: 'GPT-5', short: 'GPT-5',
    provider: 'OpenAI', providerKey: 'openai', apiModelId: 'gpt-5',
    api: 'ChatGPT API', color: 'var(--m-openai)',
    inPrice: 1.25, outPrice: 10.00, ctx: 400000, tps: 74, ttft: 1.2,
    tier: 'Frontier', strengths: ['reasoning', 'vision', 'writing'],
    speed: 3, quality: 5, cost: 3, builtin: true,
  },
  {
    id: 'gpt-5-mini', name: 'GPT-5 mini', short: 'GPT-5 mini',
    provider: 'OpenAI', providerKey: 'openai', apiModelId: 'gpt-5-mini',
    api: 'ChatGPT API', color: 'var(--m-openai)',
    inPrice: 0.25, outPrice: 2.00, ctx: 400000, tps: 142, ttft: 0.5,
    tier: 'Fast', strengths: ['chat', 'writing'],
    speed: 5, quality: 3, cost: 5, builtin: true,
  },
  {
    id: 'kimi-k2', name: 'Kimi K2', short: 'Kimi K2',
    provider: 'Moonshot AI', providerKey: 'kimi', apiModelId: 'moonshot-v1-32k',
    api: 'Kimi API', color: 'var(--m-kimi)',
    inPrice: 0.15, outPrice: 2.50, ctx: 256000, tps: 96, ttft: 0.8,
    tier: 'Long-context', strengths: ['long-context', 'chat', 'writing'],
    speed: 4, quality: 3, cost: 5, builtin: true,
  },
  {
    id: 'ollama-llama3.2', name: 'Llama 3.2 (3B)', short: 'Llama 3.2',
    provider: 'Ollama', providerKey: 'ollama', apiModelId: 'llama3.2',
    api: 'Ollama API', color: 'var(--m-ollama)',
    inPrice: 0, outPrice: 0, ctx: 128000, tps: 40, ttft: 0.3,
    tier: 'Fast', strengths: ['chat', 'reasoning'],
    speed: 5, quality: 3, cost: 5, builtin: true,
  },
  {
    id: 'ollama-llama3.1', name: 'Llama 3.1 (8B)', short: 'Llama 3.1',
    provider: 'Ollama', providerKey: 'ollama', apiModelId: 'llama3.1',
    api: 'Ollama API', color: 'var(--m-ollama)',
    inPrice: 0, outPrice: 0, ctx: 128000, tps: 30, ttft: 0.5,
    tier: 'Balanced', strengths: ['chat', 'code'],
    speed: 4, quality: 4, cost: 5, builtin: true,
  },
  {
    id: 'ollama-mistral', name: 'Mistral 7B', short: 'Mistral 7B',
    provider: 'Ollama', providerKey: 'ollama', apiModelId: 'mistral',
    api: 'Ollama API', color: 'var(--m-ollama)',
    inPrice: 0, outPrice: 0, ctx: 32000, tps: 35, ttft: 0.4,
    tier: 'Fast', strengths: ['chat', 'code'],
    speed: 5, quality: 3, cost: 5, builtin: true,
  },
  {
    id: 'ollama-codellama', name: 'Code Llama', short: 'CodeLlama',
    provider: 'Ollama', providerKey: 'ollama', apiModelId: 'codellama',
    api: 'Ollama API', color: 'var(--m-ollama)',
    inPrice: 0, outPrice: 0, ctx: 16000, tps: 30, ttft: 0.5,
    tier: 'Balanced', strengths: ['code'],
    speed: 4, quality: 4, cost: 5, builtin: true,
  },
];

// Initialize with seeds so pre-hydration code works
seedModels(MODEL_SEEDS);

// ── Cost helper ─────────────────────────────────────────────────────────────

export function calcCost(modelId: string, tokIn: number, tokOut: number): number {
  const m = MODELS[modelId];
  if (!m) return 0;
  return (tokIn * m.inPrice + tokOut * m.outPrice) / 1_000_000;
}

// ── Signal definitions ──────────────────────────────────────────────────────

export interface SignalDef {
  key: keyof { task: unknown; cost: unknown; speed: unknown; context: unknown; quality: unknown };
  label: string;
  icon: string;
}

export const SIGNALS: SignalDef[] = [
  { key: 'task', label: 'Task type', icon: 'brain' },
  { key: 'cost', label: 'Cost budget', icon: 'dollar' },
  { key: 'speed', label: 'Latency need', icon: 'bolt' },
  { key: 'context', label: 'Context length', icon: 'layers' },
  { key: 'quality', label: 'Quality tier', icon: 'target' },
];

// ── Seed chat (for route viz demo) ─────────────────────────────────────────

export const SEED_CHAT = [
  {
    role: 'user' as const,
    text: 'Refactor this Python function to be O(n) instead of O(n²) and add type hints.',
  },
  {
    role: 'assistant' as const,
    model: 'claude-opus-4.5',
    category: 'Code',
    text: "Here's an O(n) rewrite using a single pass with a hash map for lookups, plus full type hints:\n\n```python\ndef pair_sums(nums: list[int], target: int) -> list[tuple[int, int]]:\n    seen: dict[int, int] = {}\n    out: list[tuple[int, int]] = []\n    for i, n in enumerate(nums):\n        if (c := target - n) in seen:\n            out.append((seen[c], i))\n        seen[n] = i\n    return out\n```\n\nThe nested loop is gone — each element is visited once and complement lookups are amortized O(1).",
    tokensIn: 38, tokensOut: 142, cost: 0.00374, ttft: 1.8, conf: 96,
  },
  {
    role: 'user' as const,
    text: 'Thanks! Now give me a quick one-liner to reverse a string.',
  },
  {
    role: 'assistant' as const,
    model: 'gpt-5-mini',
    category: 'Quick chat',
    text: '`reversed_text = text[::-1]` — slicing with a step of -1 walks the string backwards.',
    tokensIn: 22, tokensOut: 28, cost: 0.000062, ttft: 0.4, conf: 91,
  },
];
