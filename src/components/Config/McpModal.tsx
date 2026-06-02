import React, { useState } from 'react';
import Icon from '../Icons';
import type { McpServer, McpTransport } from '../../lib/types';

interface Props {
  server?: McpServer;
  onSave: (server: McpServer) => void;
  onClose: () => void;
}

function Field({ label, error, children, hint }: {
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mf-field">
      <div className="mf-label">{label}</div>
      {children}
      {hint && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 3 }}>{hint}</div>}
      {error && <div className="mf-error">{error}</div>}
    </div>
  );
}

function parseArgs(raw: string): string[] {
  return raw.split(/\s+/).filter(Boolean);
}

function parseEnv(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) {
      result[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  }
  return result;
}

function envToString(env: Record<string, string>): string {
  return Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n');
}

const McpModal: React.FC<Props> = ({ server, onSave, onClose }) => {
  const isNew = !server;
  const [name, setName]               = useState(server?.name ?? '');
  const [description, setDescription] = useState(server?.description ?? '');
  const [transport, setTransport]     = useState<McpTransport>(server?.transport ?? 'stdio');
  const [command, setCommand]         = useState(server?.command ?? '');
  const [argsRaw, setArgsRaw]         = useState((server?.args ?? []).join(' '));
  const [envRaw, setEnvRaw]           = useState(envToString(server?.env ?? {}));
  const [url, setUrl]                 = useState(server?.url ?? '');
  const [authHeader, setAuthHeader]   = useState(server?.authHeader ?? '');
  const [enabledGlobal, setEnabledGlobal] = useState(server?.enabledGlobal ?? true);
  const [saving, setSaving]           = useState(false);
  const [errors, setErrors]           = useState<Record<string, string>>({});
  const [testResult, setTestResult]   = useState<string | null>(null);
  const [testing, setTesting]         = useState(false);

  const validate = (): boolean => {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Name is required.';
    if (transport === 'stdio' && !command.trim()) errs.command = 'Command is required for stdio transport.';
    if (transport === 'http' && !url.trim()) errs.url = 'URL is required for http transport.';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSave = async () => {
    if (!validate()) return;
    setSaving(true);
    const now = Math.floor(Date.now() / 1000);
    const built: McpServer = {
      id:            server?.id ?? crypto.randomUUID(),
      name:          name.trim(),
      description:   description.trim(),
      transport,
      command:       transport === 'stdio' ? command.trim() : undefined,
      args:          transport === 'stdio' ? parseArgs(argsRaw) : [],
      env:           transport === 'stdio' ? parseEnv(envRaw) : {},
      url:           transport === 'http' ? url.trim() : undefined,
      authHeader:    transport === 'http' && authHeader.trim() ? authHeader.trim() : undefined,
      enabledGlobal,
      toolsCache:    server?.toolsCache ?? [],
      createdAt:     server?.createdAt ?? now,
      updatedAt:     now,
    };
    const res = await window.llmApi?.saveMcpServer?.(built) ?? { ok: true };
    setSaving(false);
    if (res.ok !== false) {
      onSave(built);
    } else {
      setErrors({ _general: res.error ?? 'Failed to save server.' });
    }
  };

  const handleTest = async () => {
    if (!server?.id) { setTestResult('Save the server first, then test.'); return; }
    setTesting(true);
    setTestResult(null);
    const res = await window.llmApi?.testMcpServer?.(server.id) ?? { ok: false, error: 'Not available in browser' };
    setTesting(false);
    setTestResult(res.ok ? `✅ Connected — ${res.toolCount ?? 0} tool(s) discovered.` : `❌ ${res.error ?? 'Connection failed'}`);
  };

  return (
    <div className="model-form-overlay" onClick={onClose}>
      <div className="model-form-card" style={{ maxWidth: 540, width: '90vw' }} onClick={(e) => e.stopPropagation()}>

        {/* Header */}
        <div className="model-form-head">
          <span>{isNew ? 'Add MCP Server' : `Edit — ${server.name}`}</span>
          <button className="btn subtle btn-icon" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="model-form-body">

          {errors._general && (
            <div style={{ padding: '8px 12px', background: 'var(--critical-bg, #fff0f0)', color: 'var(--critical, #c42b1c)', borderRadius: 6, fontSize: 13 }}>
              {errors._general}
            </div>
          )}

          {/* Name + Description row */}
          <Field label="Name *" error={errors.name}>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Filesystem MCP"
              autoFocus
            />
          </Field>

          <Field label="Description">
            <input
              className="input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What does this server provide?"
            />
          </Field>

          {/* Transport selector */}
          <div className="mf-field">
            <div className="mf-label">Transport</div>
            <div style={{ display: 'flex', gap: 20, marginTop: 4 }}>
              {(['stdio', 'http'] as McpTransport[]).map((t) => (
                <label key={t} style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 13.5 }}>
                  <input
                    type="radio"
                    name="mcp-transport"
                    value={t}
                    checked={transport === t}
                    onChange={() => setTransport(t)}
                    style={{ accentColor: 'var(--accent)', width: 15, height: 15 }}
                  />
                  {t === 'stdio' ? 'stdio  (local process)' : 'HTTP / SSE  (remote URL)'}
                </label>
              ))}
            </div>
          </div>

          {/* stdio-specific fields */}
          {transport === 'stdio' && (
            <>
              <Field label="Command *" error={errors.command}
                hint="Full command to launch the server, e.g. npx @modelcontextprotocol/server-filesystem">
                <input
                  className="input"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="npx @modelcontextprotocol/server-filesystem"
                />
              </Field>

              <Field label="Args" hint="Space-separated arguments passed after the command">
                <input
                  className="input"
                  value={argsRaw}
                  onChange={(e) => setArgsRaw(e.target.value)}
                  placeholder="/home/user/docs  /home/user/projects"
                />
              </Field>

              <Field label="Environment variables" hint="One KEY=VALUE per line. Values are stored locally and never logged.">
                <textarea
                  className="input"
                  rows={3}
                  value={envRaw}
                  onChange={(e) => setEnvRaw(e.target.value)}
                  placeholder={'API_KEY=abc123\nDEBUG=1'}
                />
              </Field>
            </>
          )}

          {/* HTTP-specific fields */}
          {transport === 'http' && (
            <>
              <Field label="URL *" error={errors.url}>
                <input
                  className="input"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://mcp.example.com/sse"
                />
              </Field>

              <Field label="Authorization header" hint="Optional. Value sent as the Authorization header. Stored locally, never exported.">
                <input
                  className="input"
                  type="password"
                  value={authHeader}
                  onChange={(e) => setAuthHeader(e.target.value)}
                  placeholder="Bearer sk-..."
                />
              </Field>
            </>
          )}

          {/* Enable globally */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 2 }}>
            <div
              className={'toggle' + (enabledGlobal ? ' on' : '')}
              onClick={() => setEnabledGlobal((v) => !v)}
              role="switch"
              aria-checked={enabledGlobal}
            />
            <span style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>Enable globally</span>
            <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>— tools available to all conversations</span>
          </div>

          {/* Test result */}
          {testResult && (
            <div style={{
              padding: '8px 12px', borderRadius: 6, fontSize: 13,
              background: testResult.startsWith('✅') ? 'var(--success-bg, #f0fff4)' : 'var(--critical-bg, #fff0f0)',
              color: testResult.startsWith('✅') ? 'var(--success, #107c41)' : 'var(--critical, #c42b1c)',
            }}>
              {testResult}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="model-form-foot">
          {!isNew && (
            <button className="btn subtle" onClick={handleTest} disabled={testing} style={{ marginRight: 'auto' }}>
              {testing ? 'Testing…' : 'Test connection'}
            </button>
          )}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn accent" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : isNew ? 'Add Server' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default McpModal;
