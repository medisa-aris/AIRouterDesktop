import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../Icons';
import type { ProxyEndpoint, ProxyDialect, Workspace } from '../../lib/types';

interface Props {
  workspaces: Workspace[];
}

const DIALECT_DEFAULTS: Record<ProxyDialect, { port: number; label: string }> = {
  openai:    { port: 8080,  label: 'OpenAI' },
  anthropic: { port: 8081,  label: 'Anthropic' },
  ollama:    { port: 11434, label: 'Ollama' },
  kimi:      { port: 8082,  label: 'Kimi' },
};

const Toggle: React.FC<{ on: boolean; onClick: () => void }> = ({ on, onClick }) => (
  <div
    className={'toggle' + (on ? ' on' : '')}
    onClick={onClick}
    style={{ cursor: 'pointer', flexShrink: 0 }}
  />
);

interface FormState {
  id: string;
  name: string;
  dialect: ProxyDialect;
  port: string;
  workspaceId: string;
  sessionTtlMin: string;
  useAuth: boolean;
}

const EMPTY_FORM = (): FormState => ({
  id: crypto.randomUUID(),
  name: '',
  dialect: 'openai',
  port: String(DIALECT_DEFAULTS.openai.port),
  workspaceId: '',
  sessionTtlMin: '30',
  useAuth: false,
});

const ProxyTab: React.FC<Props> = ({ workspaces }) => {
  const [globalEnabled, setGlobalEnabled] = useState(false);
  const [endpoints, setEndpoints] = useState<ProxyEndpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM());
  const [generatedToken, setGeneratedToken] = useState('');
  const [tokenHash, setTokenHash] = useState('');
  const [tokenCopied, setTokenCopied] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!window.llmApi?.getProxyConfig) { setLoading(false); return; }
    const cfg = await window.llmApi.getProxyConfig();
    setGlobalEnabled(cfg.enabled);
    setEndpoints(cfg.endpoints);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleToggleGlobal = async () => {
    if (toggling) return;
    setToggling(true);
    setError('');
    try {
      await window.llmApi.setProxyEnabled(!globalEnabled);
      setGlobalEnabled(v => !v);
    } catch (e) {
      setError(String(e));
    } finally {
      setToggling(false);
    }
  };

  const openForm = (ep?: ProxyEndpoint) => {
    setGeneratedToken('');
    setTokenHash('');
    setTokenCopied(false);
    if (ep) {
      setEditingId(ep.id);
      setForm({
        id: ep.id,
        name: ep.name,
        dialect: ep.dialect,
        port: String(ep.port),
        workspaceId: ep.workspaceId ?? '',
        sessionTtlMin: String(ep.sessionTtlMin),
        useAuth: !!ep.authTokenHash,
      });
    } else {
      setEditingId(null);
      setForm(EMPTY_FORM());
    }
    setShowForm(true);
  };

  const generateToken = async () => {
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
    setGeneratedToken(raw);
    // Hash via SubtleCrypto (renderer process has Web Crypto)
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    const hash = Array.from(new Uint8Array(buf))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
    setTokenHash(hash);
  };

  const copyToken = () => {
    navigator.clipboard.writeText(generatedToken);
    setTokenCopied(true);
    setTimeout(() => setTokenCopied(false), 2000);
  };

  const handleFormChange = (field: keyof FormState, value: string | boolean) => {
    setForm(f => {
      const next = { ...f, [field]: value };
      if (field === 'dialect') {
        next.port = String(DIALECT_DEFAULTS[value as ProxyDialect].port);
      }
      return next;
    });
    // Clear generated token when useAuth toggled off
    if (field === 'useAuth' && value === false) {
      setGeneratedToken('');
      setTokenHash('');
    }
  };

  const handleSave = async () => {
    const port = parseInt(form.port, 10);
    if (isNaN(port) || port < 1024 || port > 65535) {
      setError('Port must be between 1024 and 65535.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const ep: ProxyEndpoint = {
        id: form.id,
        name: form.name || `${DIALECT_DEFAULTS[form.dialect].label} :${port}`,
        dialect: form.dialect,
        port,
        enabled: true,
        authTokenHash: form.useAuth ? (tokenHash || undefined) : undefined,
        workspaceId: form.workspaceId || undefined,
        sessionTtlMin: parseInt(form.sessionTtlMin, 10) || 30,
      };
      const res = await window.llmApi.saveProxyEndpoint(ep);
      if (!res.ok) throw new Error(res.error ?? 'Save failed');
      await load();
      setShowForm(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await window.llmApi.deleteProxyEndpoint(id);
    await load();
  };

  if (loading) return <div className="page-scroll" style={{ padding: 24 }}><span className="text-tertiary">Loading…</span></div>;

  return (
    <div className="page-scroll" style={{ padding: '16px 24px 32px' }}>

      {/* Global toggle */}
      <div className="proxy-global-row setting-row">
        <span className="setting-icon"><Icon name="plug" size={18} /></span>
        <div className="setting-main">
          <div className="setting-title">Enable AI Proxy</div>
          <div className="setting-desc">
            Starts a local HTTP server so external tools can route through this app.
            Binds to <code>127.0.0.1</code> only.
          </div>
        </div>
        <div className={`proxy-status-dot${globalEnabled ? ' active' : ''}`} style={{ marginRight: 8 }} />
        <Toggle on={globalEnabled} onClick={handleToggleGlobal} />
      </div>

      {error && (
        <div style={{ color: 'var(--critical)', fontSize: 12, padding: '8px 12px', background: 'var(--critical-bg)', borderRadius: 6, marginTop: 8 }}>
          {error}
        </div>
      )}

      {/* Endpoint list */}
      <div style={{ marginTop: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>Endpoints</span>
          <button className="pill" onClick={() => openForm()} style={{ cursor: 'pointer', fontSize: 12, padding: '3px 12px' }}>
            + Add Endpoint
          </button>
        </div>

        {endpoints.length === 0 && (
          <div style={{ color: 'var(--text-tertiary)', fontSize: 13, padding: '20px 0', textAlign: 'center' }}>
            No endpoints configured. Add one to start proxying.
          </div>
        )}

        <div className="proxy-endpoint-list">
          {endpoints.map(ep => (
            <div key={ep.id} className="proxy-ep-card">
              <span className={`proxy-ep-badge ${ep.dialect}`}>
                {DIALECT_DEFAULTS[ep.dialect].label}
              </span>
              <div className="proxy-ep-info">
                <span className="proxy-ep-name">{ep.name}</span>
                <span className="proxy-ep-url">http://127.0.0.1:{ep.port}</span>
              </div>
              {ep.authTokenHash && (
                <Icon name="eye" size={13} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
              )}
              <div className="proxy-ep-actions">
                <button className="proxy-icon-btn" title="Edit" onClick={() => openForm(ep)}>
                  <Icon name="edit" size={14} />
                </button>
                <button className="proxy-icon-btn danger" title="Delete" onClick={() => handleDelete(ep.id)}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Usage hint */}
      {endpoints.length > 0 && (
        <div style={{ marginTop: 16, fontSize: 12, color: 'var(--text-tertiary)', lineHeight: 1.6 }}>
          <strong>Quick test:</strong>{' '}
          <code style={{ background: 'var(--control-fill-tertiary)', padding: '1px 5px', borderRadius: 3 }}>
            curl http://127.0.0.1:{endpoints[0].port}/health
          </code>
        </div>
      )}

      {/* Endpoint form modal */}
      {showForm && (
        <div className="proxy-form-overlay" onClick={e => { if (e.target === e.currentTarget) setShowForm(false); }}>
          <div className="proxy-form-card">
            <h3>{editingId ? 'Edit Endpoint' : 'Add Endpoint'}</h3>

            <div className="proxy-form-row">
              <label>Dialect</label>
              <select value={form.dialect} onChange={e => handleFormChange('dialect', e.target.value)}>
                <option value="openai">OpenAI  (POST /v1/chat/completions)</option>
                <option value="anthropic">Anthropic  (POST /v1/messages)</option>
                <option value="ollama">Ollama  (POST /api/chat)</option>
                <option value="kimi">Kimi / Moonshot  (POST /v1/chat/completions)</option>
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="proxy-form-row">
                <label>Port</label>
                <input type="number" min={1024} max={65535} value={form.port}
                  onChange={e => handleFormChange('port', e.target.value)} />
              </div>
              <div className="proxy-form-row">
                <label>Session TTL (min)</label>
                <input type="number" min={5} max={480} value={form.sessionTtlMin}
                  onChange={e => handleFormChange('sessionTtlMin', e.target.value)} />
              </div>
            </div>

            <div className="proxy-form-row">
              <label>Name / Description (optional)</label>
              <input value={form.name} placeholder={`${DIALECT_DEFAULTS[form.dialect].label} :${form.port}`}
                onChange={e => handleFormChange('name', e.target.value)} />
            </div>

            <div className="proxy-form-row">
              <label>Workspace Mapping (optional)</label>
              <select value={form.workspaceId} onChange={e => handleFormChange('workspaceId', e.target.value)}>
                <option value="">— None —</option>
                {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <span className="row-hint">Injects workspace memory and files into every request.</span>
            </div>

            {/* Auth token */}
            <div className="setting-row" style={{ gap: 12, alignItems: 'center' }}>
              <div className="setting-main">
                <div className="setting-title" style={{ fontSize: 13 }}>Require Bearer Token</div>
                <div className="setting-desc">Reject requests without a valid token.</div>
              </div>
              <Toggle on={form.useAuth} onClick={() => handleFormChange('useAuth', !form.useAuth)} />
            </div>

            {form.useAuth && (
              <div className="proxy-form-row">
                {!generatedToken ? (
                  <>
                    <label>Auth Token</label>
                    {editingId ? (
                      <button className="pill" style={{ cursor: 'pointer', fontSize: 12, padding: '3px 12px', width: 'fit-content' }}
                        onClick={generateToken}>
                        Regenerate Token
                      </button>
                    ) : (
                      <button className="pill" style={{ cursor: 'pointer', fontSize: 12, padding: '3px 12px', width: 'fit-content' }}
                        onClick={generateToken}>
                        Generate Token
                      </button>
                    )}
                    {editingId && (
                      <span className="row-hint">A token is already set. Regenerate to replace it.</span>
                    )}
                  </>
                ) : (
                  <>
                    <label style={{ color: 'var(--caution)' }}>
                      Copy this token — it won't be shown again
                    </label>
                    <div className="proxy-token-box">
                      {generatedToken}
                      <button className="proxy-token-copy" onClick={copyToken} title="Copy">
                        <Icon name={tokenCopied ? 'check' : 'copy'} size={13} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {error && (
              <div style={{ color: 'var(--critical)', fontSize: 12 }}>{error}</div>
            )}

            <div className="proxy-form-actions">
              <button className="pill" style={{ cursor: 'pointer' }} onClick={() => setShowForm(false)}>
                Cancel
              </button>
              <button
                className="pill success"
                style={{ cursor: 'pointer', background: 'var(--accent)', color: '#fff', borderColor: 'transparent' }}
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? 'Saving…' : 'Save Endpoint'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProxyTab;
