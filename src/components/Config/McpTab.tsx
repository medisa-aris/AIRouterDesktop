import React, { useEffect, useState, useCallback } from 'react';
import McpTopology from './McpTopology';
import McpModal from './McpModal';
import type { McpServer, McpServerStatus, McpEvent } from '../../lib/types';

function StatusDot({ status }: { status: McpServerStatus }) {
  const color =
    status === 'connected'  ? '#22c55e' :
    status === 'connecting' ? '#f59e0b' :
    status === 'error'      ? '#ef4444' : '#94a3b8';
  return (
    <span style={{
      display: 'inline-block', width: 8, height: 8,
      borderRadius: '50%', backgroundColor: color, marginRight: 6,
    }} />
  );
}

const McpTab: React.FC = () => {
  const [servers, setServers]     = useState<McpServer[]>([]);
  const [statusMap, setStatusMap] = useState<Record<string, McpServerStatus>>({});
  const [editTarget, setEditTarget] = useState<McpServer | 'new' | null>(null);
  const [toast, setToast]         = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const loadData = useCallback(async () => {
    if (!window.llmApi?.getMcpRegistry) return;
    const [reg, statuses] = await Promise.all([
      window.llmApi.getMcpRegistry(),
      window.llmApi.listMcpStatus(),
    ]);
    setServers(reg);
    const map: Record<string, McpServerStatus> = {};
    for (const s of statuses) map[s.id] = s.status;
    setStatusMap(map);
  }, []);

  useEffect(() => {
    loadData();
    const unsub = window.llmApi?.onMcpEvent?.((e: McpEvent) => {
      if (e.type === 'status-change' && e.status) {
        setStatusMap((prev) => ({ ...prev, [e.serverId]: e.status! }));
      }
    });
    return unsub ?? undefined;
  }, [loadData]);

  const handleSaved = async () => {
    setEditTarget(null);
    await loadData();
    showToast('Server saved.');
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this MCP server?')) return;
    await window.llmApi?.deleteMcpServer?.(id);
    await loadData();
    showToast('Server deleted.');
  };

  const handleToggleGlobal = async (server: McpServer) => {
    const updated: McpServer = { ...server, enabledGlobal: !server.enabledGlobal, updatedAt: Math.floor(Date.now() / 1000) };
    await window.llmApi?.saveMcpServer?.(updated);
    await loadData();
  };

  const handleTest = async (id: string) => {
    setStatusMap((prev) => ({ ...prev, [id]: 'connecting' }));
    const res = await window.llmApi?.testMcpServer?.(id) ?? { ok: false, error: 'Not available' };
    if (res.ok) {
      showToast(`✅ Connected — ${res.toolCount ?? 0} tool(s) discovered.`);
      setStatusMap((prev) => ({ ...prev, [id]: 'connected' }));
    } else {
      showToast(`❌ ${res.error ?? 'Connection failed'}`);
      setStatusMap((prev) => ({ ...prev, [id]: 'error' }));
    }
  };

  const handleExport = async () => {
    const res = await window.llmApi?.exportMcpRegistry?.() ?? { ok: false, error: 'Not available' };
    if (res.ok) showToast(`✅ Exported to ${res.filePath}`);
    else showToast(`❌ Export failed${res.error ? ': ' + res.error : ''}`);
  };

  const handleImport = async () => {
    const res = await window.llmApi?.importMcpRegistry?.() ?? { ok: false, added: 0, skipped: 0, error: 'Not available' };
    if (res.ok) {
      showToast(`✅ Added ${res.added} · Skipped ${res.skipped}`);
      await loadData();
    } else {
      showToast(`❌ Import failed${res.error ? ': ' + res.error : ''}`);
    }
  };

  return (
    <div className="tab-content" style={{ padding: '16px 24px' }}>
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <h2 style={{ margin: 0, flex: 1, fontSize: 16, fontWeight: 600 }}>MCP Servers</h2>
        <button className="btn-secondary" style={{ fontSize: 12 }} onClick={handleImport}>Import</button>
        <button className="btn-secondary" style={{ fontSize: 12 }} onClick={handleExport}>Export</button>
        <button className="btn-primary" style={{ fontSize: 12 }} onClick={() => setEditTarget('new')}>+ Add Server</button>
      </div>

      {toast && (
        <div style={{ padding: '8px 12px', borderRadius: 6, background: 'var(--surface-alt, #f0f0f0)', marginBottom: 12, fontSize: 13 }}>
          {toast}
        </div>
      )}

      {/* Topology viz */}
      <div style={{ marginBottom: 12 }}>
        <button
          className="btn-ghost"
          style={{ fontSize: 12, marginBottom: 6 }}
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? '▶ Show Topology' : '▼ Hide Topology'}
        </button>
        {!collapsed && (
          <div style={{ border: '1px solid var(--border, #e5e7eb)', borderRadius: 8, padding: 12, background: 'var(--surface, #fff)' }}>
            <McpTopology servers={servers} statusMap={statusMap} />
          </div>
        )}
      </div>

      {/* Server grid */}
      {servers.length === 0 ? (
        <p style={{ color: 'var(--text-sub, #6b7280)', fontSize: 14, textAlign: 'center', padding: '32px 0' }}>
          No MCP servers registered yet. Click "+ Add Server" to get started.
        </p>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border, #e5e7eb)', textAlign: 'left' }}>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Name</th>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Description</th>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Transport</th>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Status</th>
              <th style={{ padding: '6px 10px', fontWeight: 600 }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {servers.map((s) => {
              const status = statusMap[s.id] ?? (s.enabledGlobal ? 'disconnected' : 'disconnected');
              return (
                <tr key={s.id} style={{ borderBottom: '1px solid var(--border, #e5e7eb)' }}>
                  <td style={{ padding: '8px 10px', fontWeight: 500 }}>{s.name}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--text-sub, #6b7280)', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.description || '—'}
                  </td>
                  <td style={{ padding: '8px 10px' }}>
                    <span className="pill" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {s.transport}
                    </span>
                  </td>
                  <td style={{ padding: '8px 10px' }}>
                    <StatusDot status={status} />
                    {status}
                  </td>
                  <td style={{ padding: '8px 10px' }}>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <div
                        className={'toggle' + (s.enabledGlobal ? ' on' : '')}
                        onClick={() => handleToggleGlobal(s)}
                        role="switch"
                        aria-checked={s.enabledGlobal}
                        title={s.enabledGlobal ? 'Disable' : 'Enable'}
                        style={{ transform: 'scale(0.85)' }}
                      />
                      <button className="btn-ghost" style={{ fontSize: 11 }} onClick={() => setEditTarget(s)}>Edit</button>
                      <button className="btn-ghost" style={{ fontSize: 11 }} onClick={() => handleTest(s.id)}>Test</button>
                      <button className="btn-ghost" style={{ fontSize: 11, color: 'var(--danger, #e53e3e)' }} onClick={() => handleDelete(s.id)}>Delete</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {editTarget !== null && (
        <McpModal
          server={editTarget === 'new' ? undefined : editTarget}
          onSave={handleSaved}
          onClose={() => setEditTarget(null)}
        />
      )}
    </div>
  );
};

export default McpTab;
