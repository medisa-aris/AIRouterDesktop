import React, { useState, useEffect } from 'react';
import Icon from '../Icons';
import { MODEL_LIST } from '../../lib/models';
import type { LLMProviderType, UsageRecord } from '../../lib/types';

const DEFAULT_BUDGET = 200;
const DEFAULT_ALERT = 80;

interface ModelStats {
  id: LLMProviderType;
  name: string;
  short: string;
  api: string;
  color: string;
  tier: string;
  tps: number;
  ttft: number;
  inPrice: number;
  outPrice: number;
  req: number;
  tin: number;
  tout: number;
  spend: number;
  costPerReq: number;
  tok: number;
  share: number;
}

function computeStats(records: UsageRecord[]): { rows: ModelStats[]; totalReq: number; totalSpend: number; totalTok: number } {
  const agg: Record<string, { req: number; tin: number; tout: number }> = {};
  for (const r of records) {
    if (!agg[r.modelId]) agg[r.modelId] = { req: 0, tin: 0, tout: 0 };
    agg[r.modelId].req++;
    agg[r.modelId].tin += r.tokensIn;
    agg[r.modelId].tout += r.tokensOut;
  }

  const rows: ModelStats[] = MODEL_LIST.map((m) => {
    const u = agg[m.id] ?? { req: 0, tin: 0, tout: 0 };
    const spend = (u.tin * m.inPrice + u.tout * m.outPrice) / 1e6;
    return {
      ...m, ...u, spend,
      costPerReq: u.req > 0 ? spend / u.req : 0,
      tok: u.tin + u.tout,
      share: 0,
    };
  });

  const totalReq = rows.reduce((s, r) => s + r.req, 0);
  const totalSpend = rows.reduce((s, r) => s + r.spend, 0);
  const totalTok = rows.reduce((s, r) => s + r.tok, 0);
  rows.forEach((r) => { r.share = totalReq > 0 ? r.req / totalReq : 0; });
  rows.sort((a, b) => b.spend - a.spend);

  return { rows, totalReq, totalSpend, totalTok };
}

// Compute 28 one-minute buckets of total tokens for a given model.
// r.timestamp is Unix seconds (SQLite strftime('%s','now') default).
function computeMinuteBuckets(records: UsageRecord[], modelId: LLMProviderType, windowMins = 28): number[] {
  const nowSec = Math.floor(Date.now() / 1000);
  const buckets = new Array<number>(windowMins).fill(0);
  for (const r of records) {
    if (r.modelId !== modelId) continue;
    const ageSec = nowSec - r.timestamp;
    if (ageSec < 0 || ageSec >= windowMins * 60) continue;
    const idx = windowMins - 1 - Math.floor(ageSec / 60);
    buckets[idx] += r.tokensIn + r.tokensOut;
  }
  return buckets;
}

function useCountUp(target: number, dur = 900): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf: number;
    let start: number | null = null;
    let done = false;
    const tick = (ts: number) => {
      if (!start) start = ts;
      const p = Math.min(1, (ts - start) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      setV(target * e);
      if (p < 1) raf = requestAnimationFrame(tick); else done = true;
    };
    raf = requestAnimationFrame(tick);
    const fallback = setTimeout(() => { if (!done) setV(target); }, dur + 120);
    return () => { cancelAnimationFrame(raf); clearTimeout(fallback); };
  }, [target, dur]);
  return v;
}

function fmtNum(n: number): string {
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return Math.round(n).toString();
}

// Real throughput bars based on actual DB data
const RealThroughput: React.FC<{ buckets: number[]; color: string }> = ({ buckets, color }) => {
  const maxVal = Math.max(...buckets, 1);
  return (
    <div className="spark">
      {buckets.map((v, i) => (
        <span key={i} style={{
          height: Math.max(2, (v / maxVal) * 100) + '%',
          background: color,
          opacity: 0.35 + (i / buckets.length) * 0.65,
        }} />
      ))}
    </div>
  );
};

const TokensView: React.FC<{ usageVersion?: number }> = ({ usageVersion = 0 }) => {
  const [records, setRecords] = useState<UsageRecord[]>([]);
  const [budget, setBudget] = useState(DEFAULT_BUDGET);
  const [alertThreshold, setAlertThreshold] = useState(DEFAULT_ALERT);

  // Initial load and on manual reset
  useEffect(() => {
    if (!window.llmApi) return;
    window.llmApi.getUsage().then(setRecords).catch(() => {});
    window.llmApi.getSettings().then(s => {
      setBudget(s.monthlyBudgetUsd);
      setAlertThreshold(s.alertThresholdPct);
    }).catch(() => {});
  }, [usageVersion]);

  // Auto-refresh records every minute so throughput bars stay current
  useEffect(() => {
    const id = setInterval(() => {
      window.llmApi?.getUsage().then(setRecords).catch(() => {});
    }, 60_000);
    return () => clearInterval(id);
  }, []);

  const { rows, totalReq, totalSpend, totalTok } = computeStats(records);
  const spendAnim = useCountUp(totalSpend);
  const tokAnim = useCountUp(totalTok);
  const pct = budget > 0 ? totalSpend / budget : 0;

  // Feature 2: active = models with at least one request this month
  const activeCount = rows.filter(r => r.req > 0).length;

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Token usage</h1>
        <p className="page-sub">Month-to-date processing and spend across every routed model.</p>
      </div>
      <div className="page-scroll">

        {/* ── KPI row ── */}
        <div className="kpi-row">

          {/* Feature 1: Spend vs quota with real alert threshold */}
          <div className="kpi card card-pad accent-kpi">
            <div className="kpi-top"><Icon name="dollar" size={15} /> Spend vs quota</div>
            <div className="kpi-big">
              ${spendAnim.toFixed(2)}<span className="kpi-of"> / ${budget}</span>
            </div>
            <div className="kpi-pct">{Math.round(pct * 100)}% used</div>
            <div className="budget-bar">
              <span
                style={{ width: (pct * 100) + '%' }}
                className={pct * 100 >= alertThreshold ? 'warn' : ''}
              />
              <i style={{ left: alertThreshold + '%' }} title={`Alert at ${alertThreshold}%`} />
            </div>
            <div className="kpi-foot">alert at {alertThreshold}%</div>
          </div>

          <div className="kpi card card-pad">
            <div className="kpi-top"><Icon name="filter" size={15} /> Avg cost / request</div>
            <div className="kpi-big">${totalReq > 0 ? (totalSpend / totalReq).toFixed(4) : '0.0000'}</div>
            <div className="kpi-foot">{totalReq.toLocaleString()} requests routed</div>
          </div>

          <div className="kpi card card-pad">
            <div className="kpi-top"><Icon name="layers" size={15} /> Tokens processed</div>
            <div className="kpi-big">{fmtNum(tokAnim)}</div>
            <div className="kpi-foot">in + out, all models</div>
          </div>

          {/* Feature 2: active / total routable */}
          <div className="kpi card card-pad">
            <div className="kpi-top"><Icon name="route" size={15} /> Active models</div>
            <div className="kpi-big">
              {activeCount}<span className="kpi-of"> / {MODEL_LIST.length}</span>
            </div>
            <div className="kpi-foot">
              {activeCount === 0
                ? 'No models used this month'
                : `${activeCount} model${activeCount > 1 ? 's' : ''} used this month`}
            </div>
          </div>
        </div>

        {/* ── Routing distribution ── */}
        <div className="group-label">Routing distribution</div>
        <div className="card card-pad">
          <div className="dist-bar">
            {[...rows].sort((a, b) => b.share - a.share).map((r) => (
              <div key={r.id} className="dist-seg"
                style={{ width: (r.share * 100) + '%', background: r.color }}
                title={`${r.short} · ${Math.round(r.share * 100)}%`}>
                {r.share > 0.08 && <span>{Math.round(r.share * 100)}%</span>}
              </div>
            ))}
          </div>
          <div className="dist-legend">
            {rows.map((r) => (
              <div key={r.id} className="dist-leg">
                <span className="mdot" style={{ background: r.color }} />
                {r.short}<em>{Math.round(r.share * 100)}%</em>
              </div>
            ))}
          </div>
        </div>

        {/* ── Per-model processing — Feature 3: real tokens/min ── */}
        <div className="group-label">Per-model processing</div>
        <div className="tok-grid">
          {rows.map((r) => {
            const buckets = computeMinuteBuckets(records, r.id);
            const totalWindowTok = buckets.reduce((s, v) => s + v, 0);
            const avgTokPerMin = Math.round(totalWindowTok / buckets.length);
            return (
              <div key={r.id} className="tok-card card">
                <div className="tk-head">
                  <span className="mdot" style={{ background: r.color, width: 12, height: 12 }} />
                  <div className="tk-name">{r.name}<span className="tk-api">{r.api}</span></div>
                  <span className="pill">{r.tier}</span>
                </div>
                <div className="tk-through">
                  <div className="tk-tps">
                    <strong>{fmtNum(avgTokPerMin)}</strong> tok/min
                    <span>· last 28 min window</span>
                  </div>
                  <RealThroughput buckets={buckets} color={r.color} />
                </div>
                <div className="tk-metrics">
                  <div className="tkm"><div className="tkm-v">{r.req.toLocaleString()}</div><div className="tkm-l">requests</div></div>
                  <div className="tkm"><div className="tkm-v">${r.costPerReq.toFixed(4)}</div><div className="tkm-l">avg / req</div></div>
                  <div className="tkm"><div className="tkm-v">${r.spend.toFixed(2)}</div><div className="tkm-l">spend MTD</div></div>
                </div>
                <div className="tk-io">
                  <div className="tk-io-row">
                    <span>Input</span>
                    <div className="tk-io-bar">
                      <span style={{ width: (r.tin / Math.max(1, r.tin + r.tout) * 100) + '%', background: r.color }} />
                    </div>
                    <span className="tk-io-n">{fmtNum(r.tin)}</span>
                  </div>
                  <div className="tk-io-row">
                    <span>Output</span>
                    <div className="tk-io-bar">
                      <span style={{ width: (r.tout / Math.max(1, r.tin + r.tout) * 100) + '%', background: r.color, opacity: 0.55 }} />
                    </div>
                    <span className="tk-io-n">{fmtNum(r.tout)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

      </div>
    </div>
  );
};

export default TokensView;
