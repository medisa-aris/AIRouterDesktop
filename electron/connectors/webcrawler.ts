import { getApiKeyRaw, getAllSettings, providerForModel } from '../db';
import { summarizeBatch } from '../summarize';
import type { ConnectorResult, ConnectorSettings } from '../../src/lib/types';

export const DESTRUCTIVE_ACTIONS = new Set<string>(); // read-only — no approval dialog

// ── SSRF guard ────────────────────────────────────────────────────────────────
const PRIVATE_IP_RE = new RegExp(
  '^(localhost|127\\.\\d+\\.\\d+\\.\\d+|0\\.0\\.0\\.0' +
  '|10\\.\\d+\\.\\d+\\.\\d+' +
  '|172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+' +
  '|192\\.168\\.\\d+\\.\\d+' +
  '|169\\.254\\.\\d+\\.\\d+' +
  '|::1|\\[::1\\]|fe80:' +
  '|.*\\.local)$',
  'i',
);

function isSafeUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (PRIVATE_IP_RE.test(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

// ── HTML → plain text ─────────────────────────────────────────────────────────
function extractText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(nav|header|footer|aside|menu)[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ── Search provider ───────────────────────────────────────────────────────────
interface SearchResult { url: string; title: string }

async function searchBrave(query: string, apiKey: string, maxUrls: number): Promise<SearchResult[]> {
  const results: SearchResult[] = [];
  const perPage = 10;
  let offset = 0;
  while (results.length < maxUrls) {
    const need = Math.min(perPage, maxUrls - results.length);
    try {
      const res = await fetch(
        `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${need}&offset=${offset}`,
        {
          headers: { 'X-Subscription-Token': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        },
      );
      if (res.status === 429) break; // rate limited — use what we have
      if (!res.ok) break;
      const body = await res.json() as { web?: { results?: { url: string; title?: string }[] } };
      const items = body?.web?.results ?? [];
      if (items.length === 0) break;
      for (const item of items) results.push({ url: item.url, title: item.title ?? '' });
      if (items.length < need) break;
      offset += need;
    } catch {
      break;
    }
    if (results.length >= maxUrls) break;
  }
  return results.slice(0, maxUrls);
}

async function searchBing(query: string, apiKey: string, maxUrls: number): Promise<SearchResult[]> {
  const results: SearchResult[] = [];
  const perPage = 10;
  let offset = 0;
  while (results.length < maxUrls) {
    const need = Math.min(perPage, maxUrls - results.length);
    try {
      const res = await fetch(
        `https://api.bing.microsoft.com/v7.0/search?q=${encodeURIComponent(query)}&count=${need}&offset=${offset}`,
        { headers: { 'Ocp-Apim-Subscription-Key': apiKey }, signal: AbortSignal.timeout(10000) },
      );
      if (!res.ok) break;
      const body = await res.json() as { webPages?: { value?: { url: string; name?: string }[] } };
      const items = body?.webPages?.value ?? [];
      if (items.length === 0) break;
      for (const item of items) results.push({ url: item.url, title: item.name ?? '' });
      if (items.length < need) break;
      offset += need;
    } catch {
      break;
    }
  }
  return results.slice(0, maxUrls);
}

async function searchGoogle(query: string, apiKey: string, maxUrls: number, cx = ''): Promise<SearchResult[]> {
  const results: SearchResult[] = [];
  const perPage = 10;
  let start = 1;
  while (results.length < maxUrls) {
    try {
      const res = await fetch(
        `https://www.googleapis.com/customsearch/v1?q=${encodeURIComponent(query)}&num=${perPage}&start=${start}&key=${apiKey}&cx=${cx}`,
        { signal: AbortSignal.timeout(10000) },
      );
      if (!res.ok) break;
      const body = await res.json() as { items?: { link: string; title?: string }[] };
      const items = body?.items ?? [];
      if (items.length === 0) break;
      for (const item of items) results.push({ url: item.link, title: item.title ?? '' });
      if (items.length < perPage) break;
      start += perPage;
    } catch {
      break;
    }
  }
  return results.slice(0, maxUrls);
}

async function searchSerpApi(query: string, apiKey: string, maxUrls: number): Promise<SearchResult[]> {
  const results: SearchResult[] = [];
  const perPage = 10;
  let start = 0;
  while (results.length < maxUrls) {
    try {
      const res = await fetch(
        `https://serpapi.com/search?q=${encodeURIComponent(query)}&num=${perPage}&start=${start}&api_key=${apiKey}&engine=google`,
        { signal: AbortSignal.timeout(10000) },
      );
      if (!res.ok) break;
      const body = await res.json() as { organic_results?: { link: string; title?: string }[] };
      const items = body?.organic_results ?? [];
      if (items.length === 0) break;
      for (const item of items) results.push({ url: item.link, title: item.title ?? '' });
      if (items.length < perPage) break;
      start += perPage;
    } catch {
      break;
    }
  }
  return results.slice(0, maxUrls);
}

type CrawlStatus = 'ok' | 'js_required' | 'blocked' | 'timeout' | 'non_html' | 'ssrf_blocked';

interface FetchResult {
  url: string;
  status: CrawlStatus;
  text?: string;
}

async function fetchPage(url: string, timeoutMs: number): Promise<FetchResult> {
  if (!isSafeUrl(url)) return { url, status: 'ssrf_blocked' };
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LLMRouter/1.0)' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401 || res.status === 403 || res.status === 429)
      return { url, status: 'blocked' };
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('text/html') && !ct.includes('text/plain') && !ct.includes('application/xhtml'))
      return { url, status: 'non_html' };
    const html = await res.text();
    const text = extractText(html);
    if (text.length < 200 && (html.match(/<script/gi)?.length ?? 0) >= 3)
      return { url, status: 'js_required' };
    return { url, status: 'ok', text: text.slice(0, 6000) }; // cap per page
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('timeout') || msg.includes('abort')) return { url, status: 'timeout' };
    return { url, status: 'timeout' };
  }
}

// ── Concurrency helper ────────────────────────────────────────────────────────
async function fetchWithConcurrency(urls: string[], timeoutMs: number, concurrency = 8): Promise<FetchResult[]> {
  const results: FetchResult[] = [];
  let i = 0;
  async function next(): Promise<void> {
    if (i >= urls.length) return;
    const url = urls[i++];
    const r = await fetchPage(url, timeoutMs);
    results.push(r);
    return next();
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, next));
  return results;
}

// ── Main export ───────────────────────────────────────────────────────────────
export async function runWebCrawler(
  action: string,
  params: Record<string, unknown>,
  _workspacePath: string | undefined,
  cfg: ConnectorSettings,
): Promise<ConnectorResult> {
  if (action !== 'crawl') return { ok: false, error: `Unknown webcrawler action: ${action}` };

  const query = (params.query as string | undefined)?.trim();
  if (!query) return { ok: false, error: 'params.query is required' };

  const maxUrls = Math.min(50, Math.max(1, Number(params.maxUrls ?? 50)));
  const timeoutMs = cfg.timeoutMs ?? 15000;

  const settings = getAllSettings();
  const { searchProvider, crawlSummaryTokenBudget } = settings;
  const searchKey = getApiKeyRaw('search-engine');
  if (!searchKey) return { ok: false, error: 'No search engine API key configured. Add one in Configuration → General → Data Crawler.' };

  // 1. Search
  let searchResults: SearchResult[] = [];
  try {
    if (searchProvider === 'bing') {
      searchResults = await searchBing(query, searchKey, maxUrls);
    } else if (searchProvider === 'google') {
      searchResults = await searchGoogle(query, searchKey, maxUrls);
    } else if (searchProvider === 'serpapi') {
      searchResults = await searchSerpApi(query, searchKey, maxUrls);
    } else {
      searchResults = await searchBrave(query, searchKey, maxUrls);
    }
  } catch (e: unknown) {
    return { ok: false, error: `Search failed: ${e instanceof Error ? e.message : String(e)}` };
  }

  if (searchResults.length === 0) return { ok: false, error: 'Search returned no results.' };

  // 2. Fetch pages
  const urls = searchResults.map(r => r.url);
  const fetched = await fetchWithConcurrency(urls, timeoutMs);

  // 3. Categorize
  const ok = fetched.filter(r => r.status === 'ok');
  const counts: Record<string, number> = {};
  for (const r of fetched) {
    if (r.status !== 'ok') counts[r.status] = (counts[r.status] ?? 0) + 1;
  }

  const statsHeader =
    `Found ${searchResults.length} URLs · fetched ${ok.length} · skipped ${fetched.length - ok.length}` +
    (Object.keys(counts).length
      ? ` (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})`
      : '');

  if (ok.length === 0) {
    return { ok: true, output: statsHeader + '\n\nNo readable content could be retrieved from the search results.', truncated: false };
  }

  // 4. Determine which model to use for summarization (use the first available model)
  const allModels = (await import('../db').then(m => m.listModels)).call(null);
  const summaryModelId = (Array.isArray(allModels) && allModels.length > 0)
    ? (allModels[0] as { id: string }).id
    : 'claude-sonnet-4.5';

  // 5. Batch summarize (10 per batch)
  const batchSize = 10;
  const batches: string[][] = [];
  for (let i = 0; i < ok.length; i += batchSize) {
    batches.push(ok.slice(i, i + batchSize).map(r => r.text!));
  }

  const perBatchTokens = Math.max(100, Math.floor(crawlSummaryTokenBudget / batches.length));
  const perBatchMaxTokens = Math.min(perBatchTokens, 600);

  const batchSummaries: string[] = [];
  for (const batch of batches) {
    const combined = batch.map((t, i) => `[Page ${i + 1}]\n${t}`).join('\n\n---\n\n');
    const batchPrompt = `Summarize the following web pages in relation to the query "${query}". Be concise and focus on the most relevant information.\n\n${combined}`;
    const summary = await summarizeBatch(batchPrompt, summaryModelId, {
      maxTokens: perBatchMaxTokens,
      system: 'You are a research assistant. Summarize retrieved web content concisely and factually.',
    });
    if (summary) batchSummaries.push(summary);
  }

  // 6. Merge and enforce token budget
  let merged = batchSummaries.join('\n\n');
  const tokenEstimate = (s: string) => Math.ceil(s.length / 4);
  let truncated = false;
  if (tokenEstimate(merged) > crawlSummaryTokenBudget) {
    const charBudget = crawlSummaryTokenBudget * 4;
    merged = merged.slice(0, charBudget) + '\n\n[Summary truncated to token budget]';
    truncated = true;
  }

  return {
    ok: true,
    output: statsHeader + '\n\n' + merged,
    truncated,
  };
}
