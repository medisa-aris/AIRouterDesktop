import React, { useState, useRef, useEffect, useCallback } from 'react';
import Icon from '../Icons';
import { MODELS } from '../../lib/models';
import { classify, decideConnectors } from '../../lib/router';
import { decideMcp } from '../../lib/mcp';
import type { AppSettings, Conversation, RoutingDecision, StoredMessage } from '../../lib/types';

interface RouteVizViewProps {
  t: Pick<AppSettings, 'routeViz'>;
}

const RV_PRESETS = [
  'Refactor this Python function and add type hints',
  'Summarize this 60-page deposition transcript',
  "What's the capital of Portugal?",
  'Draft a launch announcement email, upbeat tone',
  'Explain the trade-offs between B-trees and LSM-trees step by step',
];

const STAGES = [
  { key: 'ingest',     label: 'Ingest' },
  { key: 'analyze',   label: 'Analyze' },
  { key: 'score',     label: 'Score models' },
  { key: 'connector', label: 'Connector check' },
  { key: 'mcp',       label: 'MCP select' },
  { key: 'dispatch',  label: 'Dispatch' },
  { key: 'respond',   label: 'Respond' },
];

interface TokenData {
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

interface VizProps {
  trace: RoutingDecision;
  stage: number;
  activeText: string;
  tokenData: TokenData | null;
}

function fmtRelTime(ts: number): string {
  const diff = Date.now() - ts * 1000;
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  return Math.floor(diff / 86400000) + 'd ago';
}

/* ── Pipeline variant ─────────────────────────────────────────────────────── */
const PipelineViz: React.FC<VizProps> = ({ trace, stage, activeText, tokenData }) => {
  const top = trace.ranked[0];
  const nodeState = (i: number) => (stage > i + 1 ? 'done' : stage === i + 1 ? 'active' : 'idle');
  return (
    <div className="pipeline">
      <div className="pl-track">
        <div className="pl-phase">
          <div className="pl-phase-tag">Phase 1 · Decide</div>
          <div className="pl-row">
            <div
              className={'pl-node ingest ' + nodeState(-1)}
              title="Raw user message enters the router — text is tokenized and classified"
            >
              <Icon name="chat" size={18} />
              <span>Request</span>
              <em>{activeText.length} chars</em>
            </div>
            <div className={'pl-link ' + (stage > 1 ? 'on' : '')} />
            <div
              className={'pl-node ' + nodeState(0)}
              title="Keyword & length heuristics detect task type (Code, Reasoning, Writing…)"
            >
              <Icon name={trace.catIcon} size={18} />
              <span>Classify</span>
              <em>{stage > 1 ? trace.category : '…'}</em>
            </div>
            <div className={'pl-link ' + (stage > 2 ? 'on' : '')} />
            <div
              className={'pl-node ' + nodeState(1)}
              title="Each candidate model is scored against cost / speed / quality / context signals"
            >
              <Icon name="target" size={18} />
              <span>Score</span>
              <em>{stage > 2 ? `${top.conf}% · ${trace.ranked.length} models` : '…'}</em>
            </div>
            <div className={'pl-link ' + (stage > 3 ? 'on' : '')} />
            <div
              className={'pl-node ' + nodeState(2)}
              title="Checks whether the message needs a connector (e.g. web crawler for live data)"
            >
              <Icon name="layers" size={18} />
              <span>Connector</span>
              <em>
                {stage > 3
                  ? (trace.connectorCheck?.needsConnector
                      ? `web · ${trace.connectorCheck.confidence}%`
                      : 'none')
                  : '…'}
              </em>
            </div>
            <div className={'pl-link ' + (stage > 4 ? 'on' : '')} />
            <div
              className={'pl-node ' + nodeState(3)}
              title="Selects relevant MCP servers for this message based on tool/keyword matching"
            >
              <Icon name="route" size={18} />
              <span>MCP</span>
              <em>
                {stage > 4
                  ? (trace.mcpCheck && trace.mcpCheck.selectedServers.length > 0
                      ? `${trace.mcpCheck.selectedServers.length} server(s)`
                      : 'none')
                  : '…'}
              </em>
            </div>
          </div>
        </div>

        <div className={'pl-gate ' + (stage > 5 ? 'on' : '')}>
          <Icon name="route" size={16} /> route
        </div>

        <div className="pl-phase">
          <div className="pl-phase-tag">Phase 2 · Serve</div>
          <div className="pl-row">
            <div
              className={'pl-node ' + nodeState(4)}
              title={`Routed to ${MODELS[top.id].short} via ${MODELS[top.id].api} — ${MODELS[top.id].tier} tier`}
            >
              <span className="mdot" style={{ background: MODELS[top.id].color, width: 12, height: 12 }} />
              <span>{MODELS[top.id].short}</span>
              <em>{MODELS[top.id].api}</em>
            </div>
            <div className={'pl-link ' + (stage > 6 ? 'on' : '')} />
            <div
              className={'pl-node respond ' + nodeState(5)}
              title="Model response streams back to the client — tokens counted, cost computed"
            >
              <Icon name="check" size={18} />
              <span>Response</span>
              {stage > 6 && tokenData && (
                <em>{tokenData.tokensIn + tokenData.tokensOut} tok · ${tokenData.costUsd.toFixed(5)}</em>
              )}
              {stage > 6 && !tokenData && (
                <em>~{Math.round(activeText.length / 4)} tok est.</em>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="pl-cands">
        {trace.ranked.map((r, i) => (
          <div
            key={r.id}
            className={'pl-cand' + (i === 0 ? ' win' : '') + (stage > 2 ? ' shown' : '')}
            style={{ transitionDelay: (i * 50) + 'ms' }}
          >
            <span className="mdot" style={{ background: MODELS[r.id].color }} />
            <span className="plc-name">{MODELS[r.id].short}</span>
            <div className="plc-bar">
              <span style={{ width: (stage > 2 ? r.conf : 0) + '%', background: MODELS[r.id].color }} />
            </div>
            <span className="plc-conf">{stage > 2 ? r.conf + '%' : ''}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ── Decision tree variant ────────────────────────────────────────────────── */
const DecisionViz: React.FC<VizProps> = ({ trace, stage }) => {
  const top = trace.ranked[0];
  const n = trace.ranked.length;
  return (
    <div className="decision">
      <svg className="dec-svg" viewBox="0 0 560 420" preserveAspectRatio="xMidYMid meet">
        {trace.ranked.map((r, i) => {
          const y = 40 + (i * (340 / (n - 1)));
          const win = i === 0;
          const lit = stage > 3 && win;
          return (
            <path key={r.id} d={`M150,210 C250,210 250,${y} 360,${y}`} fill="none"
              stroke={lit ? MODELS[r.id].color : 'var(--divider)'}
              strokeWidth={lit ? 3 : 1.5}
              strokeDasharray={lit ? '0' : '4 4'}
              opacity={stage > 2 ? (win ? 1 : 0.5) : 0.25}
              style={{ transition: 'all .4s' }} />
          );
        })}
      </svg>
      <div className="dec-center" style={{ borderColor: stage > 0 ? 'var(--accent)' : 'var(--card-stroke)' }}
        title="Classifier scores each prompt and maps it to a task category">
        <Icon name={trace.catIcon} size={22} style={{ color: 'var(--accent)' }} />
        <div className="dec-cat">{stage > 1 ? trace.category : 'analyzing…'}</div>
        <div className="dec-sub">classifier</div>
      </div>
      <div className="dec-nodes">
        {trace.ranked.map((r, i) => {
          const y = 40 + (i * (340 / (n - 1)));
          const win = i === 0 && stage > 3;
          return (
            <div key={r.id} className={'dec-node' + (win ? ' win' : '')}
              style={{ top: (y / 420 * 100) + '%' }}
              title={`${MODELS[r.id].short} — ${MODELS[r.id].tier} tier, ${r.conf}% confidence`}>
              <span className="mdot" style={{ background: MODELS[r.id].color }} />
              <span className="dn-name">{MODELS[r.id].short}</span>
              <span className="dn-conf">{stage > 2 ? r.conf + '%' : '—'}</span>
              {win && <span className="dn-flag">routed</span>}
            </div>
          );
        })}
      </div>
      {/* Keep top unused but referenced for lint */}
      {top && null}
    </div>
  );
};

/* ── Timeline variant ─────────────────────────────────────────────────────── */
const TimelineViz: React.FC<VizProps> = ({ trace, stage, tokenData }) => {
  const top = trace.ranked[0];
  const m = MODELS[top.id];
  const events = [
    { t: '+0ms',   ph: 1, title: 'Request received', desc: `${trace.signals.task} intent suspected`,
      tip: 'User message arrives at the router — length and content are inspected' },
    { t: '+12ms',  ph: 1, title: 'Classified',        desc: `Category → ${trace.category}`,
      tip: 'Keyword and length heuristics assign a task category to the prompt' },
    { t: '+34ms',  ph: 1, title: 'Signals extracted', desc: `cost ${Math.round(trace.signals.cost * 100)} · speed ${Math.round(trace.signals.speed * 100)} · ctx ${Math.round(trace.signals.context * 100)}`,
      tip: 'Four signals (cost, speed, context, quality) are normalized 0–100 from the classified category' },
    { t: '+41ms',  ph: 1, title: 'Models scored',     desc: `${trace.ranked.length} candidates · top ${top.conf}%`,
      tip: 'Each model is ranked by weighted dot-product of signals against its profile strengths' },
    { t: '+48ms',  ph: 2, title: 'Routed',             desc: `${m.short} via ${m.api}`,
      tip: `${m.short} selected — ${top.reasons.join(', ') || 'best overall fit'}` },
    { t: `+${(m.ttft * 1000).toFixed(0)}ms`, ph: 2, title: 'First token',
      desc: tokenData
        ? `${tokenData.tokensIn + tokenData.tokensOut} tok · $${tokenData.costUsd.toFixed(5)}`
        : `streaming at ~${m.tps} tok/s`,
      tip: `Model streams at ~${m.tps} tok/s — TTFT target ${(m.ttft * 1000).toFixed(0)}ms` },
  ];
  return (
    <div className="timeline">
      {events.map((e, i) => (
        <div key={i} className={'tl-row' + (stage > i ? ' on' : '')} style={{ transitionDelay: (i * 40) + 'ms' }}>
          <div className="tl-time">{e.t}</div>
          <div className={'tl-dot ph' + e.ph} />
          <div className="tl-card" title={e.tip}>
            <div className="tl-title">
              {e.title}
              <span className={'tl-phase ph' + e.ph}>Phase {e.ph}</span>
            </div>
            <div className="tl-desc">{e.desc}</div>
          </div>
        </div>
      ))}
    </div>
  );
};

/* ── Main view ────────────────────────────────────────────────────────────── */
const RouteVizView: React.FC<RouteVizViewProps> = ({ t }) => {
  const variant = t.routeViz ?? 'pipeline';

  // ── Sample request state ─────────────────────────────────────────────────
  const [sampleOpen, setSampleOpen] = useState(true);
  const [promptIdx, setPromptIdx] = useState(0);
  const [activeText, setActiveText] = useState(RV_PRESETS[0]);

  // ── Session history state ────────────────────────────────────────────────
  const [sessionOpen, setSessionOpen] = useState(true);
  const [sessions, setSessions] = useState<Conversation[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [allSessionMessages, setAllSessionMessages] = useState<StoredMessage[]>([]);
  const [sessionMessages, setSessionMessages] = useState<StoredMessage[]>([]);
  const [selectedMsgText, setSelectedMsgText] = useState<string | null>(null);
  const [tokenData, setTokenData] = useState<TokenData | null>(null);

  // ── Animation state ──────────────────────────────────────────────────────
  const [stage, setStage] = useState(STAGES.length);
  const [running, setRunning] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const traceBase = classify(activeText);
  const trace: RoutingDecision = {
    ...traceBase,
    connectorCheck: decideConnectors(activeText, traceBase),
    mcpCheck: decideMcp(activeText, [], {}, {}),
  };

  // ── Load sessions on mount ───────────────────────────────────────────────
  useEffect(() => {
    window.llmApi?.listConversations().then(setSessions).catch(() => {});
  }, []);

  // ── Load messages when session changes ───────────────────────────────────
  useEffect(() => {
    if (!selectedSessionId) {
      setAllSessionMessages([]);
      setSessionMessages([]);
      return;
    }
    window.llmApi?.getMessages(selectedSessionId).then(msgs => {
      setAllSessionMessages(msgs as StoredMessage[]);
      const userMsgs = [...msgs]
        .filter(m => m.role === 'user')
        .sort((a, b) => ((b as StoredMessage).createdAt ?? 0) - ((a as StoredMessage).createdAt ?? 0))
        .slice(0, 5) as StoredMessage[];
      setSessionMessages(userMsgs);
    }).catch(() => {});
  }, [selectedSessionId]);

  // ── Cleanup timers on unmount ────────────────────────────────────────────
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // ── Run animation ────────────────────────────────────────────────────────
  const run = useCallback((idx?: number, customText?: string) => {
    timers.current.forEach(clearTimeout);
    timers.current = [];

    if (customText != null) {
      setActiveText(customText);
      setPromptIdx(-1);
    } else if (idx != null) {
      setActiveText(RV_PRESETS[idx]);
      setPromptIdx(idx);
      setSelectedMsgText(null);
      setTokenData(null);
    }

    setRunning(true);
    setStage(0);
    STAGES.forEach((_, i) => {
      timers.current.push(setTimeout(() => setStage(i + 1), 520 * (i + 1)));
    });
    timers.current.push(setTimeout(() => setRunning(false), 520 * (STAGES.length + 1)));
  }, []);

  // ── Handle session message selection ────────────────────────────────────
  const handleMsgSelect = useCallback((msg: StoredMessage) => {
    setSelectedMsgText(msg.content);
    // Find assistant reply immediately after this user message
    const idx = allSessionMessages.findIndex(m => m.id === msg.id);
    const next = idx >= 0 ? allSessionMessages[idx + 1] : undefined;
    setTokenData(
      next && next.role === 'assistant' && next.tokensIn
        ? { tokensIn: next.tokensIn, tokensOut: next.tokensOut, costUsd: next.costUsd }
        : null
    );
    run(undefined, msg.content);
  }, [allSessionMessages, run]);

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Route process</h1>
        <p className="page-sub">Watch a request move through Phase 1 (decide the model) and Phase 2 (serve the response).</p>
      </div>

      <div className="page-scroll">
        {/* Controls card */}
        <div className="rv-controls card card-pad">

          {/* ── Sample request (collapsible) ── */}
          <div className="rv-section-header" onClick={() => setSampleOpen(v => !v)}>
            <span className="rv-ctl-label">Sample request</span>
            <Icon name="chevron" size={14} style={{
              transform: sampleOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
              transition: 'transform .2s',
              color: 'var(--text-tertiary)',
            }} />
          </div>
          {sampleOpen && (
            <div className="rv-prompts">
              {RV_PRESETS.map((p, i) => (
                <button
                  key={i}
                  className={'chip' + (promptIdx === i ? ' chip-sel' : '')}
                  onClick={() => { setSelectedMsgText(null); setTokenData(null); run(i); }}
                >
                  {p}
                </button>
              ))}
            </div>
          )}

          <div className="divider" style={{ margin: '14px 0' }} />

          {/* ── Session history (collapsible) ── */}
          <div className="rv-section-header" onClick={() => setSessionOpen(v => !v)}>
            <span className="rv-ctl-label">From saved session</span>
            <Icon name="chevron" size={14} style={{
              transform: sessionOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
              transition: 'transform .2s',
              color: 'var(--text-tertiary)',
            }} />
          </div>
          {sessionOpen && (
            <div className="rv-session-body">
              <select
                className="input rv-session-select"
                value={selectedSessionId ?? ''}
                onChange={e => setSelectedSessionId(e.target.value || null)}
              >
                <option value="">— choose a session —</option>
                {sessions.map(s => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>

              {selectedSessionId && sessionMessages.length > 0 && (
                <table className="rv-msg-table">
                  <thead>
                    <tr>
                      <th>Message</th>
                      <th style={{ width: 80 }}>Sent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessionMessages.map(m => (
                      <tr
                        key={m.id}
                        className={'rv-msg-row' + (selectedMsgText === m.content ? ' sel' : '')}
                        onClick={() => handleMsgSelect(m)}
                      >
                        <td className="rv-msg-text">
                          {m.content.slice(0, 80)}{m.content.length > 80 ? '…' : ''}
                        </td>
                        <td className="rv-msg-time">{fmtRelTime(m.createdAt ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {selectedSessionId && sessionMessages.length === 0 && (
                <div className="rv-msg-empty">No user messages in this session.</div>
              )}
            </div>
          )}
        </div>

        {/* Visualization canvas */}
        <div className="rv-canvas card">
          {variant === 'pipeline' && (
            <PipelineViz trace={trace} stage={stage} activeText={activeText} tokenData={tokenData} />
          )}
          {variant === 'decision' && (
            <DecisionViz trace={trace} stage={stage} activeText={activeText} tokenData={tokenData} />
          )}
          {variant === 'timeline' && (
            <TimelineViz trace={trace} stage={stage} activeText={activeText} tokenData={tokenData} />
          )}
        </div>

        {/* Why explanation */}
        <div className="rv-why">
          <Icon name="info" size={14} style={{ color: 'var(--accent)', flex: '0 0 auto', marginTop: 1 }} />
          <span>
            Routed to <strong>{MODELS[trace.ranked[0].id].short}</strong> because it's{' '}
            {trace.ranked[0].reasons.join(', ') || 'the best overall fit'} for a{' '}
            <strong>{trace.category}</strong> request.
          </span>
        </div>
      </div>

      {/* ── Bottom bar: stage dots + replay button ── */}
      <div className="rv-bottom-bar">
        <div className="rvbb-left">
          <div className="rv-stage-dots">
            {STAGES.map((s, i) => (
              <div
                key={s.key}
                className={'sd' + (stage > i ? ' done' : '') + (stage === i + 1 ? ' active' : '')}
              >
                <span className="sd-dot" />{s.label}
              </div>
            ))}
          </div>
        </div>
        <button className="btn accent" onClick={() => run()} disabled={running}>
          <Icon
            name={running ? 'refresh' : 'bolt'}
            size={15}
            style={running ? { animation: 'spin .7s linear infinite' } : undefined}
          />
          {running ? 'Routing…' : 'Replay routing'}
        </button>
      </div>
    </div>
  );
};

export default RouteVizView;
