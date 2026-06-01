import type { AppSettings, ModelDef, RoutingRule, RuleCondition } from '../../src/lib/types.js';

function detectCategory(text: string): string {
  const t = text.toLowerCase();
  const codeKw = /```|`[^`]|\bfunction\b|\bclass\b|\bdef\b|\bimport\b|\bconst\b|\blet\b|\bvar\b|=>|\bfor\b.+\(|\bwhile\b.+\(/.test(text);
  if (codeKw) return 'Code';
  if (/\b(explain|analyze|analyse|why|reason|think|understand|compare|evaluate|assess|argument|logic)\b/.test(t)) return 'Reasoning';
  if (text.length > 3000) return 'Long-context';
  if (/\b(write|draft|essay|story|poem|creative|blog|article|summarize|summarise)\b/.test(t)) return 'Writing';
  return 'Quick chat';
}

function evalCondition(cond: RuleCondition, text: string, category: string): boolean {
  const { field, operator: op, value } = cond;
  let actual: string | number;

  switch (field) {
    case 'messageLength': actual = text.length; break;
    case 'hasCode':       actual = /```|`[^`]|\bfunction\b|\bclass\b|\bdef\b|\bimport\b/.test(text) ? 'true' : 'false'; break;
    case 'hasUrl':        actual = /https?:\/\/\S+/.test(text) ? 'true' : 'false'; break;
    case 'category':      actual = category; break;
    default:              return false;
  }

  switch (op) {
    case 'eq':       return String(actual) === String(value);
    case 'neq':      return String(actual) !== String(value);
    case 'gt':       return Number(actual) > Number(value);
    case 'gte':      return Number(actual) >= Number(value);
    case 'lt':       return Number(actual) < Number(value);
    case 'lte':      return Number(actual) <= Number(value);
    case 'contains': return String(actual).toLowerCase().includes(String(value).toLowerCase());
    default:         return false;
  }
}

function ruleMatches(rule: RoutingRule, text: string, category: string): boolean {
  return rule.conditions.every(c => evalCondition(c, text, category));
}

export function selectModelForProxy(
  messages: Array<{ role: string; content: string }>,
  settings: AppSettings,
  models: ModelDef[],
): { modelId: string; reason: string } {
  const lastUser = [...messages].reverse().find(m => m.role === 'user')?.content ?? '';
  const category = detectCategory(lastUser);
  const enabled = (id: string) => settings.enabledModels?.[id] !== false;

  // 1. Routing rules (sorted by priority ascending)
  const rules = [...(settings.routingRules ?? [])].sort((a, b) => a.priority - b.priority);
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (ruleMatches(rule, lastUser, category)) {
      const m = models.find(x => x.id === rule.targetModelId && enabled(x.id));
      if (m) return { modelId: m.id, reason: `Rule: ${rule.name}` };
    }
  }

  // 2. Fallback chain
  for (const id of (settings.fallbackChain ?? [])) {
    if (enabled(id) && models.find(x => x.id === id)) {
      return { modelId: id, reason: `Fallback: ${category}` };
    }
  }

  // 3. First enabled model
  const first = models.find(m => enabled(m.id));
  if (first) return { modelId: first.id, reason: 'First enabled model' };

  return { modelId: 'claude-sonnet-4.5', reason: 'Default fallback' };
}
