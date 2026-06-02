import React, { useState, useEffect, useRef, useCallback } from 'react';
import Icon from '../Icons';
import type { ProxyEvent, ProxyMonthlyUsage } from '../../lib/types';

type MonitorTab = 'live' | 'analytics';
type DateRange = 'month' | '3months' | '6months';

// ── Helpers ────────────────────────────────────────────────────────────────

function providerFromModel(modelId = ''): string {
  if (modelId.startsWith('claude')) return 'claude';
  if (modelId.startsWith('gpt'))    return 'openai';
  if (modelId.startsWith('kimi') || modelId.startsWith('moonshot')) return 'kimi';
  if (modelId.startsWith('ollama') || modelId.startsWith('llama') || modelId.startsWith('mistral')) return 'ollama';
  return 'openai';
}

function fmtMs(ms?: number): string {
  if (ms === undefined) return '';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function fmtCost(usd?: number): string {
  if (!usd) return '';
  return usd < 0.001 ? '<$0.001' : `$${usd.toFixed(4)}`;
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ── Stage track ────────────────────────────────────────────────────────────

const STAGES = ['received', 'routing', 'streaming', 'done'] as const;

const StageTrack: React.FC<{ type: ProxyEvent['type'] }> = ({ type }) => {
  const reached = STAGES.indexOf(type as typeof STAGES[number]);
  return (
    <div className="proxy-stage-track">
      {STAGES.map((s, i) => (
        <React.Fragment key={s}>
          <span className={`proxy-stage${i < reached ? ' complete' : i === reached ? ' active' : ''}`}>
            {s}
          </span>
          {i < STAGES.length - 1 && <span className="proxy-stage-sep">›</span>}
        </React.Fragment>
      ))}
    </div>
  );
};

// ── Detail modal ───────────────────────────────────────────────────────────

const DIALECT_ENDPOINTS: Record<string, string> = {
  openai:    'POST /v1/chat/completions',
  anthropic: 'POST /v1/messages',
  ollama:    'POST /api/chat',
  kimi:      'POST /v1/chat/completions',
};

const PROVIDER_LABELS: Record<string, string> = {
  claude: 'Anthropic Claude',
  openai: 'OpenAI',
  kimi:   'Moonshot AI (Kimi)',
  ollama: 'Ollama (local)',
};

const EventDetailModal: React.FC<{ event: ProxyEvent; onClose: () => void }> = ({ event: e, onClose }) => {
  const provider = providerFromModel(e.selectedModel);
  const reached  = STAGES.indexOf(e.type as typeof STAGES[number]);

  const metricRow = (label: string, value: string | undefined, accent?: boolean) =>
    value ? (
      <div className="pdm-metric-row">
        <span className="pdm-metric-label">{label}</span>
        <span className="pdm-metric-value" style={accent ? { color: 'var(--accent)', fontWeight: 600 } : undefined}>
          {value}
        </span>
      </div>
    ) : null;

  return (
    <div className="pdm-overlay" onClick={e2 => { if (e2.target === e2.currentTarget) onClose(); }}>
      <div className="pdm-card">
        {/* Header */}
        <div className="pdm-header">
          <div className="pdm-header-left">
            <span className={`pdm-status-badge status-${e.type}`}>{e.type}</span>
            <span className="pdm-id">#{e.id.slice(0, 8)}</span>
          </div>
          <button className="pdm-close" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>

        {/* Stage timeline */}
        <div className="pdm-stages">
          {STAGES.map((s, i) => (
            <React.Fragment key={s}>
              <div className={`pdm-stage-node${i < reached ? ' complete' : i === reached ? ' active' : ''}`}>
                <div className="pdm-stage-dot" />
                <span className="pdm-stage-name">{s}</span>
              </div>
              {i < STAGES.length - 1 && (
                <div className={`pdm-stage-line${i < reached ? ' complete' : ''}`} />
              )}
            </React.Fragment>
          ))}
        </div>

        <div className="pdm-body">
          {/* Request section */}
          <div className="pdm-section">
            <div className="pdm-section-title">
              <Icon name="plug" size={13} /> Request
            </div>
            <div className="pdm-metrics">
              {metricRow('Dialect Format', e.dialect ? `${e.dialect.toUpperCase()} — ${DIALECT_ENDPOINTS[e.dialect] ?? ''}` : undefined)}
              {metricRow('Source', e.sourceLabel)}
              {metricRow('Session ID', e.sessionId ? e.sessionId.slice(0, 16) + '…' : undefined)}
              {metricRow('Time', new Date(e.timestamp).toLocaleString())}
            </div>
          </div>

          {/* Routing section */}
          {(e.selectedModel || e.routingReason) && (
            <div className="pdm-section">
              <div className="pdm-section-title">
                <Icon name="route" size={13} /> Routing Decision
              </div>
              <div className="pdm-metrics">
                {e.selectedModel && (
                  <div className="pdm-metric-row">
                    <span className="pdm-metric-label">Selected Model</span>
                    <span className="pdm-metric-value">
                      <span className={`proxy-event-model ${provider}`} style={{ marginRight: 6 }}>
                        {e.selectedModel}
                      </span>
                      <span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>
                        {PROVIDER_LABELS[provider] ?? provider}
                      </span>
                    </span>
                  </div>
                )}
                {metricRow('Routing Reason', e.routingReason)}
              </div>
            </div>
          )}

          {/* Metrics section */}
          {(e.tokensIn !== undefined || e.latencyMs !== undefined || e.costUsd !== undefined) && (
            <div className="pdm-section">
              <div className="pdm-section-title">
                <Icon name="gauge" size={13} /> Metrics
              </div>
              <div className="pdm-metrics">
                {e.tokensIn !== undefined && (
                  <>
                    {metricRow('Input Tokens',  String(e.tokensIn))}
                    {metricRow('Output Tokens', String(e.tokensOut ?? 0))}
                    {metricRow('Total Tokens',  String((e.tokensIn ?? 0) + (e.tokensOut ?? 0)))}
                  </>
                )}
                {e.costUsd !== undefined && e.costUsd > 0 &&
                  metricRow('Estimated Cost', `$${e.costUsd.toFixed(6)}`, true)}
                {e.latencyMs !== undefined &&
                  metricRow('Total Latency', fmtMs(e.latencyMs), true)}
              </div>
            </div>
          )}

          {/* Error section */}
          {e.error && (
            <div className="pdm-section pdm-section-error">
              <div className="pdm-section-title">
                <Icon name="warn" size={13} /> Error
              </div>
              <div className="pdm-error-msg">{e.error}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ── Live event card ────────────────────────────────────────────────────────

const EventCard: React.FC<{ event: ProxyEvent; onClick: () => void }> = ({ event: e, onClick }) => {
  const provider = providerFromModel(e.selectedModel);
  return (
    <div
      className={`proxy-event-card status-${e.type} proxy-event-card-clickable`}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') onClick(); }}
    >
      <span className="proxy-event-status" />
      <div className="proxy-event-body">
        <div className="proxy-event-top">
          <span className="proxy-event-label">{e.dialect} · {e.sourceLabel}</span>
          {e.selectedModel && (
            <span className={`proxy-event-model ${provider}`}>{e.selectedModel}</span>
          )}
        </div>
        <StageTrack type={e.type} />
        <div className="proxy-event-meta">
          {e.routingReason && <span className="proxy-event-reason">{e.routingReason}</span>}
          {e.tokensIn !== undefined && <span>↑{e.tokensIn} ↓{e.tokensOut} tok</span>}
          {e.costUsd !== undefined && e.costUsd > 0 && <span>{fmtCost(e.costUsd)}</span>}
          {e.latencyMs !== undefined && <span>{fmtMs(e.latencyMs)}</span>}
          {e.error && <span style={{ color: 'var(--critical)' }}>{e.error.slice(0, 80)}</span>}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
        <span className="proxy-event-time">{fmtTime(e.timestamp)}</span>
        <span style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>click for details</span>
      </div>
    </div>
  );
};

// ── SVG Charts ─────────────────────────────────────────────────────────────

const PROVIDER_COLORS: Record<string, string> = {
  claude: '#C76B3F',
  openai: '#10A37F',
  kimi:   '#6B5BD2',
  ollama: '#75AC4F',
};

function BarChart({ data }: { data: ProxyMonthlyUsage[] }) {
  if (!data.length) return null;

  // Group by month, stacked by provider
  const months = [...new Set(data.map(r => r.month))].sort().slice(-6);
  const providers = [...new Set(data.map(r => providerFromModel(r.modelId)))];
  const byMonth: Record<string, Record<string, number>> = {};
  for (const m of months) byMonth[m] = {};
  for (const r of data) {
    const p = providerFromModel(r.modelId);
    if (byMonth[r.month]) byMonth[r.month][p] = (byMonth[r.month][p] ?? 0) + r.costUsd;
  }

  const maxCost = Math.max(...months.map(m => Object.values(byMonth[m]).reduce((a, b) => a + b, 0)));
  if (!maxCost) return <div className="proxy-analytics-empty">No cost data yet.</div>;

  const W = 420, H = 160, PAD = 32, BAR_W = Math.min(40, (W - PAD * 2) / months.length - 6);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
      {/* Y gridlines */}
      {[0.25, 0.5, 0.75, 1].map(f => (
        <line key={f} x1={PAD} x2={W - PAD} y1={H - PAD - f * (H - PAD * 1.4)} y2={H - PAD - f * (H - PAD * 1.4)}
          stroke="var(--divider)" strokeWidth={1} />
      ))}
      {/* Bars */}
      {months.map((m, mi) => {
        const x = PAD + mi * ((W - PAD * 2) / months.length) + ((W - PAD * 2) / months.length - BAR_W) / 2;
        let yOff = 0;
        return (
          <g key={m}>
            {providers.map(p => {
              const cost = byMonth[m][p] ?? 0;
              const barH = (cost / maxCost) * (H - PAD * 1.4);
              const y = H - PAD - yOff - barH;
              yOff += barH;
              if (!cost) return null;
              return (
                <rect key={p} x={x} y={y} width={BAR_W} height={barH}
                  fill={PROVIDER_COLORS[p] ?? '#aaa'} rx={2}
                  style={{ transition: 'height .6s ease, y .6s ease' }}>
                  <title>{p}: ${cost.toFixed(4)}</title>
                </rect>
              );
            })}
            <text x={x + BAR_W / 2} y={H - 6} textAnchor="middle" fontSize={9} fill="var(--text-tertiary)">
              {m.slice(5)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function DonutChart({ data }: { data: ProxyMonthlyUsage[] }) {
  if (!data.length) return null;
  const byProvider: Record<string, number> = {};
  for (const r of data) {
    const p = providerFromModel(r.modelId);
    byProvider[p] = (byProvider[p] ?? 0) + r.requestCount;
  }
  const total = Object.values(byProvider).reduce((a, b) => a + b, 0);
  if (!total) return null;

  const CX = 60, CY = 60, R = 44, STROKE = 14;
  const circ = 2 * Math.PI * R;
  let offset = 0;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <svg viewBox="0 0 120 120" width={100} height={100} style={{ flexShrink: 0 }}>
        <circle cx={CX} cy={CY} r={R} fill="none" stroke="var(--control-fill-tertiary)" strokeWidth={STROKE} />
        {Object.entries(byProvider).map(([p, count]) => {
          const frac = count / total;
          const dashArr = frac * circ;
          const el = (
            <circle key={p} cx={CX} cy={CY} r={R} fill="none"
              stroke={PROVIDER_COLORS[p] ?? '#aaa'}
              strokeWidth={STROKE}
              strokeDasharray={`${dashArr} ${circ}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
              transform={`rotate(-90 ${CX} ${CY})`}
              style={{ transition: 'stroke-dasharray .8s ease' }}>
              <title>{p}: {count}</title>
            </circle>
          );
          offset += dashArr;
          return el;
        })}
        <text x={CX} y={CY + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--text-primary)">
          {total}
        </text>
        <text x={CX} y={CY + 15} textAnchor="middle" fontSize={8} fill="var(--text-tertiary)">reqs</text>
      </svg>
      <div className="proxy-legend">
        {Object.entries(byProvider).map(([p, count]) => (
          <div key={p} className="proxy-legend-item">
            <span className="proxy-legend-dot" style={{ background: PROVIDER_COLORS[p] ?? '#aaa' }} />
            {p} · {count}
          </div>
        ))}
      </div>
    </div>
  );
}

function TokenAreaChart({ data }: { data: ProxyMonthlyUsage[] }) {
  if (!data.length) return null;
  const byDay: Record<string, number> = {};
  // We only have monthly data; show per-model bar for this month
  const thisMonth = new Date().toISOString().slice(0, 7);
  const monthly = data.filter(r => r.month === thisMonth);
  if (!monthly.length) return <div style={{ color: 'var(--text-tertiary)', fontSize: 12, padding: '20px 0', textAlign: 'center' }}>No data for current month.</div>;

  const maxTok = Math.max(...monthly.map(r => r.tokensIn + r.tokensOut));
  const W = 420, H = 120, PAD = 28;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
      {monthly.map((r, i) => {
        const tok = r.tokensIn + r.tokensOut;
        const barH = maxTok ? (tok / maxTok) * (H - PAD * 1.2) : 0;
        const barW = Math.max(4, (W - PAD * 2) / monthly.length - 4);
        const x = PAD + i * ((W - PAD * 2) / monthly.length);
        const p = providerFromModel(r.modelId);
        return (
          <g key={r.modelId + r.month}>
            <rect x={x} y={H - PAD - barH} width={barW} height={barH}
              fill={PROVIDER_COLORS[p] ?? '#aaa'} rx={2} opacity={0.85}>
              <title>{r.modelId}: {(tok / 1000).toFixed(1)}K tokens</title>
            </rect>
            <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize={8} fill="var(--text-tertiary)">
              {r.modelId.split('-').slice(-1)[0]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ── Main component ─────────────────────────────────────────────────────────

const ProxyMonitorView: React.FC = () => {
  const [tab, setTab] = useState<MonitorTab>('live');
  const [events, setEvents] = useState<ProxyEvent[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<ProxyEvent | null>(null);
  const [usage, setUsage] = useState<ProxyMonthlyUsage[]>([]);
  const [dateRange, setDateRange] = useState<DateRange>('month');
  const [providerFilter, setProviderFilter] = useState<string[]>([]);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);

  // Subscribe to live proxy events
  useEffect(() => {
    if (!window.llmApi?.onProxyEvent) return;
    const unsub = window.llmApi.onProxyEvent((e) => {
      setEvents(prev => {
        const idx = prev.findIndex(x => x.id === e.id);
        if (idx >= 0) {
          // Update in-place (event progressing through stages)
          const next = [...prev];
          next[idx] = e;
          return next;
        }
        // New event — prepend and cap at 100
        return [e, ...prev].slice(0, 100);
      });
      // Keep modal in sync when the selected event advances (e.g. streaming → done)
      setSelectedEvent(prev => prev?.id === e.id ? e : prev);
    });
    return unsub;
  }, []);

  const loadUsage = useCallback(async () => {
    if (!window.llmApi?.getProxyMonthlyUsage) return;
    setLoadingUsage(true);
    try {
      const data = await window.llmApi.getProxyMonthlyUsage();
      setUsage(data);
    } catch (err) {
      console.error('[ProxyMonitor] Failed to load usage:', err);
    }
    setLoadingUsage(false);
  }, []);

  useEffect(() => {
    if (tab === 'analytics') loadUsage();
  }, [tab, loadUsage]);

  // Filter usage by date range and provider
  const filteredUsage = usage.filter(r => {
    const now = new Date();
    const monthsBack = dateRange === 'month' ? 1 : dateRange === '3months' ? 3 : 6;
    const cutoff = new Date(now.getFullYear(), now.getMonth() - monthsBack + 1, 1)
      .toISOString().slice(0, 7);
    if (r.month < cutoff) return false;
    if (providerFilter.length && !providerFilter.includes(providerFromModel(r.modelId))) return false;
    return true;
  });

  const allProviders = [...new Set(usage.map(r => providerFromModel(r.modelId)))];

  const totalCost = filteredUsage.reduce((s, r) => s + r.costUsd, 0);
  const totalReqs = filteredUsage.reduce((s, r) => s + r.requestCount, 0);
  const totalTok  = filteredUsage.reduce((s, r) => s + r.tokensIn + r.tokensOut, 0);

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Proxy Monitor</h1>
        <p className="page-sub">Real-time traffic and usage analytics for the local AI proxy.</p>
      </div>

      <div className="page-scroll" style={{ padding: '0 24px 32px' }}>
        <div className="proxy-monitor-tabs">
          <button className={`proxy-monitor-tab${tab === 'live' ? ' active' : ''}`} onClick={() => setTab('live')}>
            Live Feed
          </button>
          <button className={`proxy-monitor-tab${tab === 'analytics' ? ' active' : ''}`} onClick={() => setTab('analytics')}>
            Analytics
          </button>
        </div>

        {/* ── Live Feed ──────────────────────────────────────────────────── */}
        {tab === 'live' && (
          <div>
            {events.length === 0 ? (
              <div className="proxy-live-empty">
                <div className="proxy-live-pulse">
                  <Icon name="plug" size={20} style={{ color: 'var(--accent)' }} />
                </div>
                <span>Waiting for proxy traffic…</span>
                <span style={{ fontSize: 12 }}>
                  Enable the proxy in Configuration → AI Proxy, then send a request.
                </span>
              </div>
            ) : (
              <div className="proxy-live-feed" ref={feedRef}>
                {events.length >= 100 && (
                  <div style={{
                    padding: '6px 12px', fontSize: 12, textAlign: 'center',
                    color: 'var(--text-tertiary)',
                    borderBottom: '1px solid var(--divider)',
                  }}>
                    Showing latest 100 events — older entries have been trimmed.
                  </div>
                )}
                {events.map(e => (
                  <EventCard
                    key={e.id}
                    event={e}
                    onClick={() => setSelectedEvent(e)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Analytics ─────────────────────────────────────────────────── */}
        {tab === 'analytics' && (
          <div className="proxy-analytics">
            {loadingUsage && (
              <div style={{ padding: '32px 0', textAlign: 'center', fontSize: 13, color: 'var(--text-tertiary)' }}>
                <span className="spinner" style={{ width: 14, height: 14, display: 'inline-block', marginRight: 8 }} />
                Loading analytics…
              </div>
            )}
            {/* Filter bar */}
            <div className="proxy-filter-bar">
              <span className="proxy-filter-label">Period:</span>
              {(['month', '3months', '6months'] as DateRange[]).map(r => (
                <button key={r}
                  className={`proxy-filter-btn${dateRange === r ? ' active' : ''}`}
                  onClick={() => setDateRange(r)}>
                  {r === 'month' ? 'This Month' : r === '3months' ? '3 Months' : '6 Months'}
                </button>
              ))}
              {allProviders.length > 1 && (
                <>
                  <span className="proxy-filter-label" style={{ marginLeft: 12 }}>Provider:</span>
                  {allProviders.map(p => (
                    <button key={p}
                      className={`proxy-filter-btn${providerFilter.includes(p) ? ' active' : ''}`}
                      onClick={() => setProviderFilter(f =>
                        f.includes(p) ? f.filter(x => x !== p) : [...f, p]
                      )}>
                      {p}
                    </button>
                  ))}
                </>
              )}
              <button className="proxy-filter-btn" style={{ marginLeft: 'auto' }} onClick={loadUsage}>
                <Icon name="refresh" size={12} />
              </button>
            </div>

            {/* KPI row */}
            {filteredUsage.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12 }}>
                {[
                  { label: 'Total Cost', value: `$${totalCost.toFixed(4)}`, icon: 'dollar' },
                  { label: 'Requests',   value: String(totalReqs),          icon: 'bolt' },
                  { label: 'Tokens',     value: totalTok > 1000 ? `${(totalTok/1000).toFixed(1)}K` : String(totalTok), icon: 'layers' },
                ].map(k => (
                  <div key={k.label} className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Icon name={k.icon} size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                    <div>
                      <div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{k.value}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{k.label}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {loadingUsage && (
              <div style={{ color: 'var(--text-tertiary)', fontSize: 13, padding: '16px 0' }}>Loading…</div>
            )}

            {!loadingUsage && filteredUsage.length === 0 && (
              <div className="proxy-analytics-empty" style={{ padding: '48px 0' }}>
                <Icon name="gauge" size={32} style={{ color: 'var(--text-disabled)' }} />
                <span>No proxy usage data for the selected period.</span>
                <span style={{ fontSize: 12 }}>Send requests via the proxy to see analytics here.</span>
              </div>
            )}

            {!loadingUsage && filteredUsage.length > 0 && (
              <div className="proxy-chart-grid">
                <div className="proxy-chart-card">
                  <div className="proxy-chart-title">Monthly Cost by Provider</div>
                  <div className="proxy-chart-wrap">
                    <BarChart data={filteredUsage} />
                  </div>
                  <div className="proxy-legend">
                    {Object.entries(PROVIDER_COLORS).filter(([p]) => filteredUsage.some(r => providerFromModel(r.modelId) === p)).map(([p, c]) => (
                      <div key={p} className="proxy-legend-item">
                        <span className="proxy-legend-dot" style={{ background: c }} />
                        {p}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="proxy-chart-card">
                  <div className="proxy-chart-title">Request Split by Provider</div>
                  <div className="proxy-chart-wrap">
                    <DonutChart data={filteredUsage} />
                  </div>
                </div>

                <div className="proxy-chart-card full">
                  <div className="proxy-chart-title">Token Volume — Current Month by Model</div>
                  <div className="proxy-chart-wrap">
                    <TokenAreaChart data={filteredUsage} />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Detail modal */}
      {selectedEvent && (
        <EventDetailModal
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
        />
      )}
    </div>
  );
};

export default ProxyMonitorView;
