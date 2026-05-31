import React, { useState, useEffect, useRef } from 'react';
import Icon from '../Icons';
import ModelForm from './ModelForm';
import ClassifierModal from './ClassifierModal';
import RulesModal from './RulesModal';
import type { AppSettings, ModelDef, RoutingRule } from '../../lib/types';

interface AiConfigTabProps {
  models: ModelDef[];
  refreshModels: () => void;
  onUsageReset?: () => void;
}

interface Connection {
  api: string;
  provider: string;
  color: string;
  providerKey: string;
  key: string;
  status: 'connected' | 'disconnected';
  models: number;
}

function buildConnections(modelList: ModelDef[]): Connection[] {
  const providers: Record<string, { api: string; provider: string; color: string; count: number }> = {};
  for (const m of modelList) {
    if (!providers[m.providerKey]) {
      providers[m.providerKey] = { api: m.api, provider: m.provider, color: m.color, count: 0 };
    }
    providers[m.providerKey].count++;
  }
  return Object.entries(providers).map(([providerKey, p]) => ({
    api: p.api,
    provider: p.provider,
    color: p.color,
    providerKey,
    key: '',
    status: 'disconnected',
    models: p.count,
  }));
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <div className={'toggle' + (on ? ' on' : '')} onClick={onClick} role="switch" aria-checked={on} />;
}

function SectionBadge({ dirty, saved }: { dirty: boolean; saved: boolean }) {
  if (saved) return (
    <span className="pill success section-badge">
      <Icon name="check" size={11} />Saved
    </span>
  );
  if (dirty) return (
    <span className="pill caution section-badge">
      <Icon name="warn" size={11} />Modified
    </span>
  );
  return null;
}

const AiConfigTab: React.FC<AiConfigTabProps> = ({ models, refreshModels, onUsageReset }) => {
  // ── Connection state ──────────────────────────────────────────────────────
  const [conns, setConns]           = useState<Connection[]>(() => buildConnections(models));
  const [keyInputs, setKeyInputs]   = useState<Record<string, string>>({});
  const [testing, setTesting]       = useState<Record<string, boolean>>({});
  const [connErrors, setConnErrors] = useState<Record<string, string>>({});
  const [ollamaUrl, setOllamaUrl]   = useState('http://localhost:11434');

  // Keep connections in sync when models prop updates
  useEffect(() => {
    const fresh = buildConnections(models);
    setConns(prev => fresh.map(f => {
      const existing = prev.find(p => p.providerKey === f.providerKey);
      return existing ? { ...f, key: existing.key, status: existing.status } : f;
    }));
  }, [models]);

  // ── Routing strategy state ────────────────────────────────────────────────
  const [brain, setBrain]               = useState<AppSettings['decisionEngine']>('hybrid');
  const [autoRoute, setAutoRoute]       = useState(true);
  const [showFallback, setShowFallback] = useState(true);
  const [fallbackChain, setFallbackChain] = useState<string[]>([
    'gpt-5', 'claude-sonnet-4.5', 'gpt-5-mini',
  ]);
  const [fbDropdownOpen, setFbDropdownOpen] = useState(false);
  const [classifierModelId, setClassifierModelId] = useState('claude-sonnet-4.5');
  const [routingRules, setRoutingRules]           = useState<import('../../lib/types').RoutingRule[]>([]);
  const [classifierModalOpen, setClassifierModalOpen] = useState(false);
  const [rulesModalOpen, setRulesModalOpen]           = useState(false);

  // ── Model registry state ──────────────────────────────────────────────────
  const [enabled, setEnabled] = useState<Record<string, boolean>>(
    Object.fromEntries(models.map((m) => [m.id, m.id !== 'kimi-k2']))
  );

  // ── Model form modal ──────────────────────────────────────────────────────
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [formModel, setFormModel] = useState<ModelDef | undefined>(undefined);

  // ── Spend & quota state ───────────────────────────────────────────────────
  const [monthlyCap, setMonthlyCap]       = useState(200);
  const [alertThreshold, setAlertThreshold] = useState(80);

  // ── Save lifecycle ────────────────────────────────────────────────────────
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [saveError, setSaveError]   = useState('');
  const [sectionSaved, setSectionSaved] = useState({ routing: false, registry: false, quota: false });

  const initialSettings = useRef<Partial<AppSettings> | null>(null);
  const routingSavedTimer  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const registrySavedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quotaSavedTimer    = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Load from DB on mount ─────────────────────────────────────────────────
  useEffect(() => {
    if (!window.llmApi) return;
    window.llmApi.getApiKeys().then((keys) => {
      setConns((prev) => prev.map((c) => ({
        ...c,
        key: keys[c.providerKey] ?? '',
        status: keys[c.providerKey] ? 'connected' : 'disconnected',
      })));
    }).catch(() => {});

    window.llmApi.getSettings().then((s) => {
      setAutoRoute(s.autoRoute);
      setBrain(s.decisionEngine);
      setShowFallback(s.fallbackEnabled);
      setFallbackChain(s.fallbackChain);
      setEnabled(s.enabledModels as Record<string, boolean>);
      setMonthlyCap(s.monthlyBudgetUsd);
      setAlertThreshold(s.alertThresholdPct);
      if (s.ollamaEndpoint) setOllamaUrl(s.ollamaEndpoint);
      if (s.classifierModelId) setClassifierModelId(s.classifierModelId);
      if (s.routingRules) setRoutingRules(s.routingRules);
      initialSettings.current = {
        autoRoute: s.autoRoute,
        decisionEngine: s.decisionEngine,
        fallbackEnabled: s.fallbackEnabled,
        fallbackChain: s.fallbackChain,
        enabledModels: s.enabledModels,
        monthlyBudgetUsd: s.monthlyBudgetUsd,
        alertThresholdPct: s.alertThresholdPct,
        classifierModelId: s.classifierModelId,
        routingRules: s.routingRules,
      };
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    if (routingSavedTimer.current)  clearTimeout(routingSavedTimer.current);
    if (registrySavedTimer.current) clearTimeout(registrySavedTimer.current);
    if (quotaSavedTimer.current)    clearTimeout(quotaSavedTimer.current);
  }, []);

  useEffect(() => {
    if (!fbDropdownOpen) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.fb-add-wrap')) setFbDropdownOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [fbDropdownOpen]);

  // ── Dirty tracking ────────────────────────────────────────────────────────
  const init = initialSettings.current;
  const routingDirty = init
    ? autoRoute !== init.autoRoute ||
      brain !== init.decisionEngine ||
      showFallback !== init.fallbackEnabled ||
      JSON.stringify(fallbackChain) !== JSON.stringify(init.fallbackChain) ||
      classifierModelId !== (init.classifierModelId ?? '') ||
      JSON.stringify(routingRules) !== JSON.stringify(init.routingRules ?? [])
    : false;
  const registryDirty = init
    ? models.some((m) => enabled[m.id] !== (init.enabledModels as Record<string, boolean>)[m.id])
    : false;
  const quotaDirty = init
    ? monthlyCap !== init.monthlyBudgetUsd || alertThreshold !== init.alertThresholdPct
    : false;
  const isDirty = routingDirty || registryDirty || quotaDirty;

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!isDirty || !window.llmApi) return;
    setSaveStatus('saving');
    setSaveError('');
    const wasRouting = routingDirty, wasRegistry = registryDirty, wasQuota = quotaDirty;
    try {
      await window.llmApi.setSettings({
        autoRoute,
        decisionEngine: brain,
        fallbackEnabled: showFallback,
        fallbackChain,
        enabledModels: enabled,
        monthlyBudgetUsd: monthlyCap,
        alertThresholdPct: alertThreshold,
        classifierModelId,
        routingRules,
      });
      initialSettings.current = {
        autoRoute, decisionEngine: brain, fallbackEnabled: showFallback,
        fallbackChain: [...fallbackChain],
        enabledModels: { ...enabled },
        monthlyBudgetUsd: monthlyCap, alertThresholdPct: alertThreshold,
        classifierModelId,
        routingRules: [...routingRules],
      };
      setSaveStatus('success');
      setSectionSaved({ routing: wasRouting, registry: wasRegistry, quota: wasQuota });
      const scheduleFlash = (
        key: keyof typeof sectionSaved,
        timerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>,
      ) => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setSectionSaved((s) => ({ ...s, [key]: false })), 3000);
      };
      if (wasRouting)  scheduleFlash('routing',  routingSavedTimer);
      if (wasRegistry) scheduleFlash('registry', registrySavedTimer);
      if (wasQuota)    scheduleFlash('quota',    quotaSavedTimer);
      setTimeout(() => setSaveStatus('idle'), 2000);
    } catch (err) {
      setSaveStatus('error');
      setSaveError((err as Error).message || 'Failed to save settings.');
    }
  };

  // ── API key connect/disconnect ─────────────────────────────────────────────
  const connectKey = async (providerKey: string) => {
    const isOllama = providerKey === 'ollama';
    const newKey = isOllama ? 'ollama' : (keyInputs[providerKey] ?? '').trim();
    if (!newKey || !window.llmApi) return;
    setConnErrors((e) => ({ ...e, [providerKey]: '' }));
    setTesting((t) => ({ ...t, [providerKey]: true }));
    try {
      // Persist Ollama endpoint before testing so main process reads the new value
      if (isOllama) {
        await window.llmApi.setSettings({ ollamaEndpoint: ollamaUrl.trim() || 'http://localhost:11434' });
      }
      const result = await window.llmApi.testConnection(providerKey, newKey);
      if (result.ok) {
        if (!isOllama) await window.llmApi.setApiKey(providerKey, newKey);
        const masked = isOllama
          ? (ollamaUrl.trim().replace(/^https?:\/\//, '') || 'localhost:11434')
          : newKey.slice(0, 8) + '•'.repeat(Math.max(0, newKey.length - 8));
        setConns((prev) => prev.map((c) =>
          c.providerKey === providerKey ? { ...c, key: masked, status: 'connected' } : c
        ));
        setKeyInputs((prev) => ({ ...prev, [providerKey]: '' }));
      } else {
        setConnErrors((e) => ({ ...e, [providerKey]: result.error ?? 'Connection failed' }));
      }
    } catch (err) {
      setConnErrors((e) => ({ ...e, [providerKey]: (err as Error).message }));
    } finally {
      setTesting((t) => ({ ...t, [providerKey]: false }));
    }
  };

  const disconnectKey = async (providerKey: string) => {
    if (!window.llmApi) return;
    await window.llmApi.setApiKey(providerKey, '');
    setConns((prev) => prev.map((c) =>
      c.providerKey === providerKey ? { ...c, key: '', status: 'disconnected' } : c
    ));
    setConnErrors((e) => ({ ...e, [providerKey]: '' }));
  };

  const brains: { id: AppSettings['decisionEngine']; label: string; desc: string }[] = [
    { id: 'classifier', label: 'Classifier model',            desc: 'A small model reads each prompt and predicts the best target.' },
    { id: 'rules',      label: 'Rule-based',                  desc: 'Match keywords & length thresholds to a fixed routing table.' },
    { id: 'hybrid',     label: 'Rules + classifier fallback', desc: 'Your rules fire first; the classifier decides anything left over.' },
  ];

  const fallbackCandidates = models.filter((m) => !fallbackChain.includes(m.id));

  // ── Delete model ──────────────────────────────────────────────────────────
  const handleDeleteModel = async (m: ModelDef) => {
    if (!window.llmApi) return;
    if (!window.confirm(`Delete model "${m.name}"? This cannot be undone. Historical usage records will be preserved.`)) return;
    const result = await window.llmApi.deleteModel(m.id);
    if (result.ok) {
      refreshModels();
    } else {
      window.alert(result.error ?? 'Delete failed.');
    }
  };

  return (
    <>
      {/* Model form modal */}
      {formMode && (
        <ModelForm
          mode={formMode}
          model={formModel}
          onClose={() => { setFormMode(null); setFormModel(undefined); }}
          onSaved={() => {
            setFormMode(null);
            setFormModel(undefined);
            refreshModels();
          }}
        />
      )}

      {/* Classifier model modal */}
      {classifierModalOpen && (
        <ClassifierModal
          models={models}
          configuredKeys={Object.fromEntries(conns.map(c => [c.providerKey, c.key]))}
          enabledModels={enabled}
          selectedId={classifierModelId}
          onSave={(id) => { setClassifierModelId(id); setClassifierModalOpen(false); }}
          onClose={() => setClassifierModalOpen(false)}
        />
      )}

      {/* Rules editor modal */}
      {rulesModalOpen && (
        <RulesModal
          models={models}
          configuredKeys={Object.fromEntries(conns.map(c => [c.providerKey, c.key]))}
          enabledModels={enabled}
          rules={routingRules}
          onSave={(rules) => { setRoutingRules(rules); setRulesModalOpen(false); }}
          onClose={() => setRulesModalOpen(false)}
        />
      )}

      <div className="page-scroll">

        {/* ── API connections ──────────────────────────────────────────────── */}
        <div className="group-label">API connections</div>
        {conns.map((c) => {
          const isConnected = c.status === 'connected';
          const isTesting   = !!testing[c.providerKey];
          const inputVal    = keyInputs[c.providerKey] ?? '';
          const hasNewKey   = inputVal.trim().length > 0;
          const errMsg      = connErrors[c.providerKey];
          const isOllama    = c.providerKey === 'ollama';
          return (
            <div className="setting-row" key={c.api}
              style={{ flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 }}>
              <span className="mdot" style={{ background: c.color, width: 12, height: 12, marginTop: 3 }} />
              <div className="setting-main">
                <div className="setting-title">{c.api}</div>
                <div className="setting-desc">{c.provider} · {c.models} model{c.models !== 1 ? 's' : ''} available{isOllama ? ' · Local endpoint, no API key needed' : ''}</div>
              </div>
              <div className="conn-key">
                {isOllama ? (
                  <input
                    className="input"
                    style={{ width: 220, fontFamily: 'var(--mono)', fontSize: 12 }}
                    type="text"
                    placeholder="http://localhost:11434"
                    value={ollamaUrl}
                    onChange={(e) => {
                      setOllamaUrl(e.target.value);
                      if (errMsg) setConnErrors((err) => ({ ...err, [c.providerKey]: '' }));
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') connectKey(c.providerKey); }}
                    disabled={isTesting}
                  />
                ) : (
                  <input
                    className="input"
                    style={{ width: 220, fontFamily: isConnected ? 'var(--mono)' : undefined, fontSize: isConnected ? 12 : undefined }}
                    type="password"
                    placeholder={isConnected ? 'Replace key…' : 'Paste API key…'}
                    value={inputVal}
                    onChange={(e) => {
                      setKeyInputs((p) => ({ ...p, [c.providerKey]: e.target.value }));
                      if (errMsg) setConnErrors((err) => ({ ...err, [c.providerKey]: '' }));
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') connectKey(c.providerKey); }}
                    disabled={isTesting}
                  />
                )}
                {isConnected && !hasNewKey && !isOllama ? (
                  <button className="btn subtle btn-icon" title="Disconnect"
                    onClick={() => disconnectKey(c.providerKey)}
                    style={{ color: 'var(--text-tertiary)' }}>
                    <Icon name="x" size={14} />
                  </button>
                ) : (
                  <button className="btn accent" onClick={() => connectKey(c.providerKey)}
                    disabled={(!hasNewKey && !isOllama) || isTesting}>
                    {isTesting ? (
                      <><span className="spinner" style={{ width: 12, height: 12 }} /> Testing…</>
                    ) : isConnected && hasNewKey ? 'Update' : (
                      <><Icon name="plug" size={14} /> {isOllama ? 'Test Connection' : 'Connect'}</>
                    )}
                  </button>
                )}
              </div>
              {isTesting ? (
                <span className="pill"><span className="spinner" style={{ width: 10, height: 10 }} /></span>
              ) : isConnected ? (
                <span className="pill success"><span className="dot" />Connected</span>
              ) : (
                <span className="pill"><span className="dot" />Not connected</span>
              )}
              {errMsg && (
                <p style={{ width: '100%', margin: 0, fontSize: 12, color: 'var(--critical)', lineHeight: 1.4 }}>
                  ⚠ {errMsg}
                </p>
              )}
            </div>
          );
        })}

        {/* ── Routing strategy ─────────────────────────────────────────────── */}
        <div className="group-label">
          Routing strategy
          <SectionBadge dirty={routingDirty} saved={sectionSaved.routing} />
        </div>

        <div className="setting-row">
          <span className="setting-icon"><Icon name="spark" /></span>
          <div className="setting-main">
            <div className="setting-title">Auto-route every message</div>
            <div className="setting-desc">When off, you pick the model manually for each conversation.</div>
          </div>
          <Toggle on={autoRoute} onClick={() => setAutoRoute((v) => !v)} />
        </div>

        <div className="setting-row" style={{
          flexDirection: 'column', alignItems: 'stretch', gap: 0, padding: 0,
          opacity: autoRoute ? 1 : 0.5, pointerEvents: autoRoute ? 'auto' : 'none',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 16px' }}>
            <span className="setting-icon"><Icon name="brain" /></span>
            <div className="setting-main">
              <div className="setting-title">Decision engine</div>
              <div className="setting-desc">How Phase 1 chooses which model serves a request.</div>
            </div>
          </div>
          <div className="radio-stack">
            {brains.map((b) => {
              const isSelected        = brain === b.id;
              const showClassifierBtn = isSelected && (b.id === 'classifier' || b.id === 'hybrid');
              const showRulesBtn      = isSelected && (b.id === 'rules'      || b.id === 'hybrid');
              const classifierModel   = models.find(m => m.id === classifierModelId);
              const activeRulesCount  = routingRules.filter(r => r.enabled).length;

              return (
                <React.Fragment key={b.id}>
                  {/* Radio button — never contains other interactive elements */}
                  <button className={'radio-row' + (isSelected ? ' sel' : '')}
                    onClick={() => setBrain(b.id)}>
                    <span className="radio-dot" />
                    <div>
                      <div className="setting-title">{b.label}</div>
                      <div className="setting-desc">{b.desc}</div>
                    </div>
                  </button>

                  {/* Configure strip — rendered OUTSIDE the button to avoid nested <button> */}
                  {isSelected && (showClassifierBtn || showRulesBtn) && (
                    <div style={{
                      display: 'flex', flexWrap: 'wrap', gap: 6,
                      padding: '8px 12px 10px 34px',
                      marginTop: -6,
                      background: 'color-mix(in oklch, var(--accent) 4%, var(--card))',
                      borderRadius: '0 0 8px 8px',
                      border: '1px solid color-mix(in oklch, var(--accent) 22%, transparent)',
                      borderTop: 'none',
                    }}>
                      {showClassifierBtn && (
                        <>
                          <button
                            className="btn accent"
                            style={{ fontSize: 11, padding: '3px 10px', height: 24 }}
                            onClick={() => setClassifierModalOpen(true)}
                          >
                            Configure classifier →
                          </button>
                          {classifierModel && (
                            <span className="pill accent" style={{ fontSize: 11, height: 24, display: 'flex', alignItems: 'center', gap: 5 }}>
                              <span className="mdot" style={{ background: classifierModel.color, width: 7, height: 7 }} />
                              {classifierModel.short}
                            </span>
                          )}
                        </>
                      )}
                      {showRulesBtn && (
                        <>
                          <button
                            className="btn accent"
                            style={{ fontSize: 11, padding: '3px 10px', height: 24 }}
                            onClick={() => setRulesModalOpen(true)}
                          >
                            Configure rules →
                          </button>
                          <span className="pill" style={{ fontSize: 11, height: 24, display: 'flex', alignItems: 'center' }}>
                            {activeRulesCount} rule{activeRulesCount !== 1 ? 's' : ''}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        <div className="setting-row">
          <span className="setting-icon"><Icon name="flag" /></span>
          <div className="setting-main">
            <div className="setting-title">Fallback chain</div>
            <div className="setting-desc">If the chosen model errors or hits a rate limit, retry down this order.</div>
          </div>
          <Toggle on={showFallback} onClick={() => setShowFallback((v) => !v)} />
        </div>

        {showFallback && (
          <div className="fallback-chain fade-in">
            {fallbackChain.length === 0 && (
              <span style={{ fontSize: 12, color: 'var(--text-tertiary)', fontStyle: 'italic' }}>
                No fallback models — add one below.
              </span>
            )}
            {fallbackChain.map((id, i) => {
              const m = models.find(x => x.id === id);
              return (
                <React.Fragment key={id}>
                  {i > 0 && <Icon name="chevronR" size={14} style={{ color: 'var(--text-tertiary)' }} />}
                  <span className="fb-node">
                    <span className="mdot" style={{ background: m?.color ?? 'var(--text-tertiary)' }} />
                    {m?.short ?? id}
                    <button
                      className="fb-remove"
                      onClick={() => setFallbackChain((p) => p.filter((x) => x !== id))}
                      title={`Remove ${m?.short ?? id}`}
                    >
                      <Icon name="x" size={11} />
                    </button>
                  </span>
                </React.Fragment>
              );
            })}
            {fallbackCandidates.length > 0 && (
              <div className="fb-add-wrap">
                <button
                  className="btn subtle fb-add-btn"
                  onClick={() => setFbDropdownOpen((v) => !v)}
                  title="Add model to fallback chain"
                >
                  <Icon name="plus" size={13} />
                </button>
                {fbDropdownOpen && (
                  <div className="fb-dropdown fade-in">
                    {fallbackCandidates.map((m) => (
                      <button key={m.id} className="fb-dd-item"
                        onClick={() => {
                          setFallbackChain((p) => [...p, m.id]);
                          setFbDropdownOpen(false);
                        }}>
                        <span className="mdot" style={{ background: m.color }} />
                        {m.short}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── Model registry ────────────────────────────────────────────────── */}
        <div className="group-label" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          Model registry
          <SectionBadge dirty={registryDirty} saved={sectionSaved.registry} />
          <button
            className="btn accent"
            style={{ marginLeft: 'auto', height: 28, fontSize: 12 }}
            onClick={() => { setFormMode('create'); setFormModel(undefined); }}
          >
            <Icon name="plus" size={13} /> New
          </button>
        </div>
        <div className="registry">
          <div className="reg-head">
            <span>Model</span>
            <span>Provider</span>
            <span>Tier</span>
            <span>Input / Output</span>
            <span>Context</span>
            <span>Enabled</span>
            <span>Actions</span>
          </div>
          {models.map((m) => (
            <div className="reg-row" key={m.id}>
              <span className="reg-name">
                <span className="mdot" style={{ background: m.color }} />
                {m.name}
              </span>
              <span className="reg-prov">{m.provider}</span>
              <span><span className="pill">{m.tier}</span></span>
              <span className="reg-price">
                ${m.inPrice.toFixed(2)} / ${m.outPrice.toFixed(2)}
                <span className="reg-unit">per 1M tok</span>
              </span>
              <span className="reg-ctx">{m.ctx >= 1000 ? (m.ctx / 1000).toFixed(0) + 'K' : m.ctx}</span>
              <span>
                <Toggle
                  on={!!enabled[m.id]}
                  onClick={() => setEnabled((e) => ({ ...e, [m.id]: !e[m.id] }))}
                />
              </span>
              <span className="reg-actions">
                <button
                  className="reg-btn"
                  title="Edit model"
                  onClick={() => { setFormMode('edit'); setFormModel(m); }}
                >
                  <Icon name="edit" size={13} />
                </button>
                <button
                  className={'reg-btn del' + (m.builtin ? ' disabled' : '')}
                  title={m.builtin ? 'Built-in models can be disabled, not deleted' : `Delete ${m.name}`}
                  disabled={m.builtin}
                  onClick={() => !m.builtin && handleDeleteModel(m)}
                >
                  <Icon name="trash" size={13} />
                </button>
              </span>
            </div>
          ))}
        </div>

        {/* ── Spend & quota ─────────────────────────────────────────────────── */}
        <div className="group-label">
          Spend &amp; quota
          <SectionBadge dirty={quotaDirty} saved={sectionSaved.quota} />
        </div>

        <div className="setting-row">
          <span className="setting-icon"><Icon name="dollar" /></span>
          <div className="setting-main">
            <div className="setting-title">Monthly budget cap</div>
            <div className="setting-desc">Routing prefers cheaper models as you approach the cap; hard-stops at 100%.</div>
          </div>
          <div className="cap-input">
            <span>$</span>
            <input
              className="input"
              style={{ width: 80, textAlign: 'right' }}
              type="number"
              min={0}
              value={monthlyCap}
              onChange={(e) => setMonthlyCap(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="setting-row">
          <span className="setting-icon"><Icon name="warn" /></span>
          <div className="setting-main">
            <div className="setting-title">Alert threshold</div>
            <div className="setting-desc">Notify me when month-to-date spend crosses this share of the cap.</div>
          </div>
          <div className="cap-input">
            <input
              className="input"
              style={{ width: 64, textAlign: 'right' }}
              type="number"
              min={1}
              max={100}
              value={alertThreshold}
              onChange={(e) => setAlertThreshold(Number(e.target.value))}
            />
            <span>%</span>
          </div>
        </div>

        <div className="setting-row">
          <span className="setting-icon"><Icon name="trash" /></span>
          <div className="setting-main">
            <div className="setting-title">Reset usage data</div>
            <div className="setting-desc">Clear all token and cost records for the current month. Conversations are not affected.</div>
          </div>
          <button
            className="btn"
            style={{ color: 'var(--critical)' }}
            onClick={async () => {
              if (!window.confirm('Delete all usage records for this month?\nConversations will not be affected.')) return;
              if (!window.llmApi) return;
              const { deletedCount } = await window.llmApi.resetUsage();
              window.alert(`Deleted ${deletedCount} usage record(s).`);
              onUsageReset?.();
            }}
          >
            Reset
          </button>
        </div>

      </div>

      {/* ── Save bar ─────────────────────────────────────────────────────────── */}
      <div className="save-bar">
        <div className="save-bar-left">
          {saveStatus === 'error' && (
            <span className="save-msg save-msg-error">
              <Icon name="warn" size={14} />{saveError || 'Save failed. Please try again.'}
            </span>
          )}
          {saveStatus === 'success' && (
            <span className="save-msg save-msg-ok">
              <Icon name="check" size={14} />Settings saved
            </span>
          )}
        </div>
        <button
          className={'btn' + (isDirty ? ' accent' : '')}
          onClick={handleSave}
          disabled={!isDirty || saveStatus === 'saving'}
        >
          {saveStatus === 'saving' ? (
            <><span className="spinner" style={{ width: 13, height: 13 }} />Saving…</>
          ) : (
            <><Icon name="check" size={14} />Save changes</>
          )}
        </button>
      </div>
    </>
  );
};

export default AiConfigTab;
