import React, { useState } from 'react';
import type { McpServer, McpTransport } from '../../lib/types';

interface Props {
  server?: McpServer;
  onSave: (server: McpServer) => void;
  onClose: () => void;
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
  const [error, setError]             = useState<string | null>(null);
  const [testResult, setTestResult]   = useState<string | null>(null);
  const [testing, setTesting]         = useState(false);

  const validate = (): string | null => {
    if (!name.trim()) return 'Name is required.';
    if (transport === 'stdio' && !command.trim()) return 'Command is required for stdio transport.';
    if (transport === 'http' && !url.trim()) return 'URL is required for http transport.';
    return null;
  };

  const handleSave = async () => {
    const err = validate();
    if (err) { setError(err); return; }
    setSaving(true);
    setError(null);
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
    const res = await window.llmApi.saveMcpServer(built);
    setSaving(false);
    if (res.ok) {
      onSave(built);
    } else {
      setError(res.error ?? 'Failed to save server.');
    }
  };

  const handleTest = async () => {
    if (!server?.id) { setTestResult('Save the server first, then test.'); return; }
    setTesting(true);
    setTestResult(null);
    const res = await window.llmApi.testMcpServer(server.id);
    setTesting(false);
    if (res.ok) {
      setTestResult(`✅ Connected — ${res.toolCount ?? 0} tool(s) discovered.`);
    } else {
      setTestResult(`❌ ${res.error ?? 'Connection failed'}`);
    }
  };

  return (
    <div className="model-form-overlay" onClick={onClose}>
      <div className="model-form-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="model-form-head">
          <h2>{isNew ? 'Add MCP Server' : 'Edit MCP Server'}</h2>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>

        <div className="model-form-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Name */}
          <label className="field-label">
            Name <span style={{ color: 'var(--danger, #e53e3e)' }}>*</span>
            <input
              className="field-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Filesystem MCP"
            />
          </label>

          {/* Description */}
          <label className="field-label">
            Description
            <input
              className="field-input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What does this server provide?"
            />
          </label>

          {/* Transport */}
          <div className="field-label">
            Transport
            <div style={{ display: 'flex', gap: 16, marginTop: 6 }}>
              {(['stdio', 'http'] as McpTransport[]).map((t) => (
                <label key={t} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input type="radio" name="transport" value={t} checked={transport === t}
                    onChange={() => setTransport(t)} />
                  {t === 'stdio' ? 'stdio (local process)' : 'HTTP / SSE (remote)'}
                </label>
              ))}
            </div>
          </div>

          {/* stdio fields */}
          {transport === 'stdio' && (<>
            <label className="field-label">
              Command <span style={{ color: 'var(--danger, #e53e3e)' }}>*</span>
              <input
                className="field-input"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="e.g. npx @modelcontextprotocol/server-filesystem"
              />
            </label>
            <label className="field-label">
              Args <span style={{ opacity: 0.5, fontWeight: 400 }}>(space-separated)</span>
              <input
                className="field-input"
                value={argsRaw}
                onChange={(e) => setArgsRaw(e.target.value)}
                placeholder="e.g. /home/user/docs"
              />
            </label>
            <label className="field-label">
              Env <span style={{ opacity: 0.5, fontWeight: 400 }}>(KEY=VALUE lines)</span>
              <textarea
                className="field-input"
                rows={3}
                value={envRaw}
                onChange={(e) => setEnvRaw(e.target.value)}
                placeholder={'API_KEY=abc123\nDEBUG=1'}
                style={{ resize: 'vertical' }}
              />
            </label>
          </>)}

          {/* http fields */}
          {transport === 'http' && (<>
            <label className="field-label">
              URL <span style={{ color: 'var(--danger, #e53e3e)' }}>*</span>
              <input
                className="field-input"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://mcp.example.com/sse"
              />
            </label>
            <label className="field-label">
              Auth Header <span style={{ opacity: 0.5, fontWeight: 400 }}>(optional)</span>
              <input
                className="field-input"
                type="password"
                value={authHeader}
                onChange={(e) => setAuthHeader(e.target.value)}
                placeholder="Bearer sk-..."
              />
            </label>
          </>)}

          {/* Enable globally */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              className={'toggle' + (enabledGlobal ? ' on' : '')}
              onClick={() => setEnabledGlobal((v) => !v)}
              role="switch"
              aria-checked={enabledGlobal}
            />
            <span style={{ fontSize: 13 }}>Enable globally</span>
          </div>

          {error && <p style={{ color: 'var(--danger, #e53e3e)', fontSize: 13, margin: 0 }}>{error}</p>}
          {testResult && <p style={{ fontSize: 13, margin: 0 }}>{testResult}</p>}
        </div>

        <div className="model-form-foot" style={{ display: 'flex', gap: 8 }}>
          {!isNew && (
            <button className="btn-secondary" onClick={handleTest} disabled={testing}>
              {testing ? 'Testing…' : 'Test Connection'}
            </button>
          )}
          <div style={{ flex: 1 }} />
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : isNew ? 'Add Server' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default McpModal;
