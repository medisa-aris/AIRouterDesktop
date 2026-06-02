import { MODEL_LIST } from './models';
import type { ModelDef } from './types';
import type { LLMProviderType, RankedModel, RoutingDecision, RouterSignals, ConnectorDecision, RoutingRule, RuleCondition } from './types';

export function classify(text: string, availableModels?: ModelDef[]): RoutingDecision {
  const t = (text || '').toLowerCase();
  const len = (text || '').length;
  const has = (arr: string[]) => arr.some((w) => t.includes(w));

  let category = 'General chat';
  let catIcon = 'chat';

  if (has(['code', 'function', 'bug', 'python', 'javascript', 'refactor', 'stack trace', 'compile', 'regex', 'api ', 'typescript', 'sql', 'rust', 'golang', 'c++', 'java', 'swift'])) {
    category = 'Code'; catIcon = 'code';
  } else if (has(['image', 'photo', 'screenshot', 'diagram', 'picture', 'chart in'])) {
    category = 'Vision'; catIcon = 'vision';
  } else if (has(['summar', 'summarize', 'this document', 'transcript', 'whole file', 'entire', 'long', 'pages', 'report attached']) || len > 600) {
    category = 'Long-context'; catIcon = 'layers';
  } else if (has(['prove', 'step by step', 'reason', 'analy', 'strategy', 'trade-off', 'why', 'design a', 'plan', 'architecture'])) {
    category = 'Reasoning'; catIcon = 'brain';
  } else if (has(['write', 'draft', 'email', 'poem', 'rewrite', 'tone', 'blog', 'caption', 'story'])) {
    category = 'Writing'; catIcon = 'text';
  } else if (len < 80) {
    category = 'Quick chat'; catIcon = 'bolt';
  }

  const longCtx = Math.min(1, len / 1200) + (category === 'Long-context' ? 0.5 : 0);
  const signals: RouterSignals = {
    task: category,
    cost: category === 'Quick chat' || category === 'General chat' ? 0.85 : 0.4,
    speed: category === 'Quick chat' ? 0.9 : category === 'Reasoning' || category === 'Code' ? 0.3 : 0.55,
    context: Math.min(1, longCtx),
    quality: category === 'Reasoning' || category === 'Code' ? 0.9 : category === 'Vision' ? 0.75 : 0.45,
  };

  const fitMap: Record<string, string[]> = {
    'Code': ['code'],
    'Reasoning': ['reasoning'],
    'Vision': ['vision'],
    'Writing': ['writing'],
    'Long-context': ['long-context'],
    'Quick chat': ['chat'],
    'General chat': ['chat', 'writing'],
  };

  const candidates = availableModels ?? MODEL_LIST;

  if (candidates.length === 0) {
    return { category, catIcon, signals, ranked: [] };
  }

  const rankedRaw: RankedModel[] = candidates.map((m) => {
    let score = 0;
    const reasons: string[] = [];

    const wants = fitMap[category] || ['chat'];
    if (wants.some((w) => m.strengths.includes(w))) {
      score += 34;
      reasons.push(`strong at ${wants[0]}`);
    }

    score += (m.quality / 5) * signals.quality * 26;
    if (signals.quality > 0.7 && m.quality >= 5) reasons.push('frontier quality');

    score += (m.speed / 5) * signals.speed * 20;
    if (signals.speed > 0.8 && m.speed >= 5) reasons.push('lowest latency');

    score += (m.cost / 5) * signals.cost * 22;
    if (signals.cost > 0.8 && m.cost >= 5) reasons.push('most economical');

    if (signals.context > 0.55) {
      score += m.ctx >= 256000 ? 18 : m.ctx >= 200000 ? 8 : 0;
      if (m.ctx >= 256000) reasons.push('256K+ context');
    }

    return { id: m.id as LLMProviderType, score: Math.round(score), conf: 0, reasons };
  }).sort((a, b) => b.score - a.score);

  const top = rankedRaw[0].score || 1;
  rankedRaw.forEach((r) => { r.conf = Math.max(8, Math.round((r.score / top) * 100)); });

  return { category, catIcon, signals, ranked: rankedRaw };
}

// ── Phase-1.5 Connector Decision ───────────────────────────────────────────────
const URL_RE = /\bhttps?:\/\/|\bwww\.|[a-z0-9-]+\.(com|org|net|io|gov|edu)\b/i;

/**
 * Pure, deterministic: decides whether a message needs a connector (e.g. web crawler).
 * Called after classify() and attached to RoutingDecision.connectorCheck.
 */
export function decideConnectors(text: string, _decision: RoutingDecision): ConnectorDecision {
  const t = (text || '').toLowerCase();
  const has = (words: string[]) => words.some(w => t.includes(w));

  const timeSensitive = has([
    'latest', 'current', 'today', 'now', 'recent', 'this week', 'this month', 'this year',
    'news', 'price', 'stock', 'release', 'update', 'just announced', 'breaking',
  ]);
  const searchVerb = has([
    'search', 'look up', 'find online', 'google', 'browse', 'find out', 'check online',
    'search the web', 'look online', 'find information about',
  ]);
  const hasUrl = URL_RE.test(text);

  const needsConnector = timeSensitive || searchVerb || hasUrl;
  const reasons: string[] = [];
  if (timeSensitive) reasons.push('time-sensitive terms detected');
  if (searchVerb)    reasons.push('explicit web-search intent');
  if (hasUrl)        reasons.push('contains URL or domain');

  const confidence = Math.min(100,
    (timeSensitive ? 45 : 0) + (searchVerb ? 40 : 0) + (hasUrl ? 35 : 0),
  );

  if (needsConnector) {
    // Derive a clean search query: strip leading question words for better search results
    const query = text.trim()
      .replace(/^(what|who|when|where|why|how|can you|please|could you|i want to)\s+/i, '')
      .slice(0, 300);
    return { needsConnector: true, connector: 'webcrawler', query, confidence, reasons };
  }

  return { needsConnector: false, confidence: 100 - confidence, reasons: ['no web-data signal detected'] };
}

// ── Rule-based routing ─────────────────────────────────────────────────────────

const CODE_KEYWORDS = ['code', 'function', 'bug', 'python', 'javascript', 'refactor', 'stack trace', 'compile', 'regex', 'api ', 'typescript', 'sql', 'rust', 'golang', 'c++', 'java', 'swift'];

function matchesCondition(
  condition: RuleCondition,
  text: string,
  category: string,
  targetModel: ModelDef | undefined,
): boolean {
  const t = text.toLowerCase();
  const { field, operator, value } = condition;

  let actual: string | number | boolean;

  switch (field) {
    case 'category':
      actual = category;
      break;
    case 'messageLength':
      actual = text.length;
      break;
    case 'hasCode':
      actual = CODE_KEYWORDS.some(w => t.includes(w));
      break;
    case 'hasUrl':
      actual = URL_RE.test(text);
      break;
    case 'tier':
      actual = targetModel?.tier ?? '';
      break;
    case 'speed':
      actual = targetModel?.speed ?? 0;
      break;
    case 'quality':
      actual = targetModel?.quality ?? 0;
      break;
    case 'cost':
      actual = targetModel?.cost ?? 0;
      break;
    default:
      return false;
  }

  switch (operator) {
    case 'eq':  return actual == value; // eslint-disable-line eqeqeq
    case 'neq': return actual != value; // eslint-disable-line eqeqeq
    case 'gt':  return Number(actual) > Number(value);
    case 'gte': return Number(actual) >= Number(value);
    case 'lt':  return Number(actual) < Number(value);
    case 'lte': return Number(actual) <= Number(value);
    case 'contains':
      return String(actual).toLowerCase().includes(String(value).toLowerCase());
    default:
      return false;
  }
}

/**
 * Evaluate a list of RoutingRules against `text`.
 * Returns a RoutingDecision if a rule fires, null if no rule matches.
 * Rules are evaluated in ascending priority order; first match wins.
 */
export function evaluateRules(
  text: string,
  rules: RoutingRule[],
  availableModels?: ModelDef[],
): RoutingDecision | null {
  if (!rules || rules.length === 0) return null;

  const models = availableModels ?? MODEL_LIST;
  const baseDecision = classify(text, models);
  const category = baseDecision.category;

  const sorted = [...rules].filter(r => r.enabled).sort((a, b) => a.priority - b.priority);

  for (const rule of sorted) {
    const targetModel = models.find(m => m.id === rule.targetModelId);

    const matches = rule.conditions.every(cond =>
      matchesCondition(cond, text, category, targetModel),
    );

    // Only fire the rule if the target model is actually available (enabled + has API key)
    if (matches && targetModel) {
      // Build a RoutingDecision with the rule's target ranked first
      const ranked: RankedModel[] = [
        { id: rule.targetModelId as LLMProviderType, score: 100, conf: 100, reasons: [`rule: ${rule.name}`] },
        ...models
          .filter(m => m.id !== rule.targetModelId)
          .map(m => ({ id: m.id as LLMProviderType, score: 0, conf: 0, reasons: [] as string[] })),
      ];
      return { ...baseDecision, ranked };
    }
  }

  return null;
}
