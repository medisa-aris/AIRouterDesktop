import React, { useState, useEffect, useRef } from 'react';
import Icon from '../Icons';
import type { ConnectorConfig, ModelDef } from '../../lib/types';

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <div className={'toggle' + (on ? ' on' : '')} onClick={onClick} role="switch" aria-checked={on} />;
}

interface ConnectorMeta {
  key: keyof ConnectorConfig;
  label: string;
  icon: string;
  risk: string;
  platform?: string;
}

const CONNECTOR_META: ConnectorMeta[] = [
  {
    key: 'file',
    label: 'File access',
    icon: 'attach',
    risk: 'Can read and write files on your system. Write and delete operations require explicit approval each time.',
  },
  {
    key: 'powershell',
    label: 'PowerShell',
    icon: 'code',
    risk: 'Runs PowerShell commands locally. Every execution requires your approval. Scoped to the active workspace by default.',
    platform: 'Windows',
  },
  {
    key: 'bash',
    label: 'Bash / WSL',
    icon: 'code',
    risk: 'Runs Bash commands via WSL or Git Bash. Every execution requires your approval.',
    platform: 'Requires WSL or Git Bash',
  },
  {
    key: 'html',
    label: 'HTML preview',
    icon: 'vision',
    risk: 'Renders HTML in a sandboxed window with no network access or Node.js. Read-only — no approval needed.',
  },
  {
    key: 'python',
    label: 'Python',
    icon: 'code',
    risk: 'Executes Python scripts locally. Every execution requires your approval. Requires Python 3 on PATH.',
    platform: 'Requires Python 3',
  },
  {
    key: 'webcrawler',
    label: 'Web Crawler',
    icon: 'route',
    risk: 'Queries a search API and fetches public web pages for context. Requires a search engine API key. No local execution — read-only network access.',
  },
];

const DEFAULT_CONFIG: ConnectorConfig = {
  file:       { enabled: false },
  powershell: { enabled: false },
  bash:       { enabled: false },
  html:       { enabled: false },
  python:     { enabled: false },
  webcrawler: { enabled: false },
};

const SEARCH_PROVIDERS = [
  { id: 'brave',   label: 'Brave Search' },
  { id: 'bing',    label: 'Bing' },
  { id: 'google',  label: 'Google PSE' },
  { id: 'serpapi', label: 'SerpAPI' },
] as const;

const GeneralTab: React.FC = () => {
  const [config, setConfig] = useState<ConnectorConfig>(DEFAULT_CONFIG);
  const [saving, setSaving] = useState<Partial<Record<keyof ConnectorConfig, boolean>>>({});
  const [saved, setSaved] = useState<Partial<Record<keyof ConnectorConfig, boolean>>>({});

  // ── Classifier / routing model state ─────────────────────────────────────────
  const [classifierModelId, setClassifierModelId] = useState('claude-sonnet-4.5');
  const [availableModels, setAvailableModels]     = useState<ModelDef[]>([]);

  // ── MCP state ────────────────────────────────────────────────────────────────
  const [mcpEnabled, setMcpEnabled] = useState(false);

  // ── Data Crawler state ──────────────────────────────────────────────────────
  const [crawlerEnabled, setCrawlerEnabled]       = useState(false);
  const [searchProvider, setSearchProvider]       = useState<'brave'|'bing'|'google'|'serpapi'>('brave');
  const [tokenBudget, setTokenBudget]             = useState(1500);
  const [searchKeyInput, setSearchKeyInput]       = useState('');
  const [searchKeyMasked, setSearchKeyMasked]     = useState('');
  const [keyStatus, setKeyStatus]                 = useState<'idle'|'testing'|'ok'|'error'>('idle');
  const [keyError, setKeyError]                   = useState('');
  const [crawlerSaved, setCrawlerSaved]           = useState(false);
  const crawlerSavedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!window.llmApi) return;
    window.llmApi.getConnectorConfig().then(setConfig).catch(() => {});
    window.llmApi.listModels().then(setAvailableModels).catch(() => {});
    window.llmApi.getSettings().then(s => {
      setCrawlerEnabled(s.dataCrawlerEnabled ?? false);
      setMcpEnabled(s.mcpEnabled ?? false);
      if (s.classifierModelId) setClassifierModelId(s.classifierModelId);
      setSearchProvider((s.searchProvider as typeof searchProvider) ?? 'brave');
      setTokenBudget(s.crawlSummaryTokenBudget ?? 1500);
    }).catch(() => {});
    window.llmApi.getApiKeys().then(keys => {
      if (keys['search-engine']) setSearchKeyMasked(keys['search-engine']);
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (crawlerSavedTimer.current) clearTimeout(crawlerSavedTimer.current); }, []);

  const handleToggle = async (key: keyof ConnectorConfig) => {
    if (!window.llmApi) return;
    const newEnabled = !config[key].enabled;
    const patch = { [key]: { ...config[key], enabled: newEnabled } } as Partial<ConnectorConfig>;

    setConfig(prev => ({ ...prev, [key]: { ...prev[key], enabled: newEnabled } }));
    setSaving(s => ({ ...s, [key]: true }));

    try {
      await window.llmApi.setConnectorConfig(patch);
      setSaved(s => ({ ...s, [key]: true }));
      setTimeout(() => setSaved(s => ({ ...s, [key]: false })), 2000);
    } catch {
      // revert on error
      setConfig(prev => ({ ...prev, [key]: { ...prev[key], enabled: !newEnabled } }));
    } finally {
      setSaving(s => ({ ...s, [key]: false }));
    }
  };

  const handleClassifierModelChange = async (id: string) => {
    if (!window.llmApi) return;
    setClassifierModelId(id);
    await window.llmApi.setSettings({ classifierModelId: id }).catch(() => {});
  };

  const handleMcpEnableToggle = async () => {
    if (!window.llmApi) return;
    const next = !mcpEnabled;
    setMcpEnabled(next);
    await window.llmApi.setSettings({ mcpEnabled: next }).catch(() => {});
  };

  const handleCrawlerEnableToggle = async () => {
    if (!window.llmApi) return;
    const next = !crawlerEnabled;
    setCrawlerEnabled(next);
    await window.llmApi.setSettings({ dataCrawlerEnabled: next }).catch(() => {});
  };

  const handleSaveCrawlerSettings = async () => {
    if (!window.llmApi) return;
    await window.llmApi.setSettings({ searchProvider, crawlSummaryTokenBudget: tokenBudget }).catch(() => {});
    if (crawlerSavedTimer.current) clearTimeout(crawlerSavedTimer.current);
    setCrawlerSaved(true);
    crawlerSavedTimer.current = setTimeout(() => setCrawlerSaved(false), 2000);
  };

  const handleTestSearchKey = async () => {
    if (!window.llmApi || !searchKeyInput.trim()) return;
    setKeyStatus('testing');
    setKeyError('');
    try {
      const result = await window.llmApi.testConnection('search-engine', searchKeyInput.trim());
      if (result.ok) {
        await window.llmApi.setApiKey('search-engine', searchKeyInput.trim());
        const masked = searchKeyInput.trim().slice(0, 8) + '•'.repeat(Math.max(0, searchKeyInput.length - 8));
        setSearchKeyMasked(masked);
        setSearchKeyInput('');
        setKeyStatus('ok');
        setTimeout(() => setKeyStatus('idle'), 3000);
      } else {
        setKeyStatus('error');
        setKeyError(result.error ?? 'Connection failed');
      }
    } catch (e: unknown) {
      setKeyStatus('error');
      setKeyError(e instanceof Error ? e.message : 'Connection failed');
    }
  };

  return (
    <div className="page-scroll">
      <div className="group-label" style={{ marginTop: 0 }}>
        Connector permissions
      </div>
      <p style={{ padding: '0 24px', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5 }}>
        Standard connectors give AI models controlled access to local resources. All connectors are <strong>disabled by default</strong>. Destructive operations (file writes, shell commands) always require your explicit approval before execution.
      </p>

      {CONNECTOR_META.map((c) => (
        <div className="setting-row" key={c.key} style={{ alignItems: 'flex-start', gap: 12 }}>
          <span className="setting-icon" style={{ marginTop: 2 }}>
            <Icon name={c.icon} />
          </span>
          <div className="setting-main">
            <div className="setting-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {c.label}
              {c.platform && (
                <span className="pill" style={{ fontSize: 10, height: 18, padding: '0 7px' }}>
                  {c.platform}
                </span>
              )}
              {saved[c.key] && (
                <span className="pill success" style={{ fontSize: 10, height: 18 }}>
                  <Icon name="check" size={10} /> Saved
                </span>
              )}
            </div>
            <div className="setting-desc conn-risk-desc">{c.risk}</div>
          </div>
          {saving[c.key]
            ? <span className="spinner" style={{ width: 18, height: 18, flex: '0 0 auto', marginTop: 4 }} />
            : (
              <Toggle
                on={config[c.key]?.enabled ?? false}
                onClick={() => handleToggle(c.key)}
              />
            )
          }
        </div>
      ))}

      {/* ── Data Crawler ─────────────────────────────────────────────────────── */}
      <div className="group-label" style={{ marginTop: 24 }}>
        Data Crawler
        {crawlerSaved && (
          <span className="pill success" style={{ fontSize: 10, height: 18, marginLeft: 8 }}>
            <Icon name="check" size={10} /> Saved
          </span>
        )}
      </div>
      <p style={{ padding: '0 24px', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5 }}>
        When enabled, the router automatically searches the web for context when your message
        needs up-to-date information. Results are summarized and injected into the model request.
      </p>

      {/* Enable toggle */}
      <div className="setting-row" style={{ alignItems: 'center' }}>
        <span className="setting-icon"><Icon name="route" /></span>
        <div className="setting-main">
          <div className="setting-title">Enable Data Crawler</div>
          <div className="setting-desc">Automatically fetch web context for time-sensitive queries. Requires a search API key and the Web Crawler connector to be enabled above.</div>
        </div>
        <Toggle on={crawlerEnabled} onClick={handleCrawlerEnableToggle} />
      </div>

      {/* Search provider */}
      <div className="setting-row" style={{ alignItems: 'center' }}>
        <span className="setting-icon"><Icon name="brain" /></span>
        <div className="setting-main">
          <div className="setting-title">Search engine</div>
          <div className="setting-desc">Provider used for web search queries (~5 calls per message, 10 results each).</div>
        </div>
        <select
          className="input"
          style={{ width: 140, fontSize: 13 }}
          value={searchProvider}
          onChange={e => setSearchProvider(e.target.value as typeof searchProvider)}
        >
          {SEARCH_PROVIDERS.map(p => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </div>

      {/* Search API key */}
      <div className="setting-row" style={{ flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 }}>
        <span className="setting-icon" style={{ marginTop: 2 }}><Icon name="plug" /></span>
        <div className="setting-main">
          <div className="setting-title">Search API key</div>
          <div className="setting-desc">Stored encrypted. Leave blank to keep the existing key.</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            className="input"
            style={{ width: 220, fontFamily: searchKeyMasked && !searchKeyInput ? 'var(--mono)' : undefined, fontSize: 12 }}
            type="password"
            placeholder={searchKeyMasked ? 'Replace key…' : 'Paste API key…'}
            value={searchKeyInput}
            onChange={e => { setSearchKeyInput(e.target.value); setKeyStatus('idle'); setKeyError(''); }}
            onKeyDown={e => { if (e.key === 'Enter') handleTestSearchKey(); }}
            disabled={keyStatus === 'testing'}
          />
          <button
            className="btn accent"
            onClick={handleTestSearchKey}
            disabled={!searchKeyInput.trim() || keyStatus === 'testing'}
          >
            {keyStatus === 'testing'
              ? <><span className="spinner" style={{ width: 12, height: 12 }} /> Testing…</>
              : <><Icon name="plug" size={14} /> Save key</>
            }
          </button>
        </div>
        {keyStatus === 'ok' && <span className="pill success" style={{ width: '100%' }}><Icon name="check" size={11} /> Connected</span>}
        {keyStatus === 'error' && <p style={{ width: '100%', margin: 0, fontSize: 12, color: 'var(--critical)' }}>⚠ {keyError}</p>}
        {searchKeyMasked && keyStatus === 'idle' && (
          <span className="pill" style={{ width: '100%', fontSize: 11 }}>Key saved: {searchKeyMasked}</span>
        )}
      </div>

      {/* Crawl summary token budget */}
      <div className="setting-row" style={{ alignItems: 'center' }}>
        <span className="setting-icon"><Icon name="layers" /></span>
        <div className="setting-main">
          <div className="setting-title">Crawl summary token budget</div>
          <div className="setting-desc">Maximum tokens for the merged crawl summary injected into the model context (<em>summarizeparam</em>). Range: 200–8000.</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            className="input"
            style={{ width: 80, textAlign: 'right' }}
            type="number"
            min={200}
            max={8000}
            step={100}
            value={tokenBudget}
            onChange={e => setTokenBudget(Math.min(8000, Math.max(200, Number(e.target.value))))}
          />
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>tokens</span>
        </div>
      </div>

      {/* Save crawler settings (provider + budget) */}
      <div style={{ padding: '8px 24px 24px', display: 'flex', justifyContent: 'flex-end' }}>
        <button className="btn accent" onClick={handleSaveCrawlerSettings}>
          Save crawler settings
        </button>
      </div>

      {/* ── AI Routing classifier model ──────────────────────────────────────── */}
      <div className="group-label" style={{ marginTop: 24 }}>
        AI Routing — Classifier Model
      </div>
      <div className="setting-row" style={{ alignItems: 'flex-start', gap: 12 }}>
        <span className="setting-icon" style={{ marginTop: 2 }}>
          <Icon name="route" />
        </span>
        <div className="setting-main">
          <div className="setting-title">Classifier model</div>
          <div className="setting-desc">
            The model used to analyse each message and decide which LLM to route it to.
            Choose a capable model — it runs once per message (usually &lt; 1 s).
            This also sets the model used when Decision Engine is set to <strong>Hybrid</strong> or <strong>Classifier</strong>.
          </div>
        </div>
        <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center' }}>
          <select
            className="input"
            style={{ fontSize: 13, height: 32, minWidth: 200 }}
            value={classifierModelId}
            onChange={(e) => handleClassifierModelChange(e.target.value)}
          >
            {availableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}  ({m.providerKey})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ── MCP Integration ───────────────────────────────────────────────────── */}
      <div className="group-label" style={{ marginTop: 24 }}>
        MCP Integration
      </div>
      <div className="setting-row" style={{ alignItems: 'flex-start', gap: 12 }}>
        <span className="setting-icon" style={{ marginTop: 2 }}>
          <Icon name="route" />
        </span>
        <div className="setting-main">
          <div className="setting-title">Enable MCP (Model Context Protocol)</div>
          <div className="setting-desc">
            Allow AI models to invoke tools exposed by configured MCP servers.
            Disabled by default. Configure servers in the <strong>MCP</strong> tab.
          </div>
        </div>
        <Toggle on={mcpEnabled} onClick={handleMcpEnableToggle} />
      </div>
    </div>
  );
};

export default GeneralTab;
