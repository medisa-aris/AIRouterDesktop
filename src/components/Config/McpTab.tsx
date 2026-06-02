import React, { useEffect, useState, useCallback } from 'react';
import Icon from '../Icons';
import McpTopology from './McpTopology';
import McpModal from './McpModal';
import type { McpServer, McpServerStatus, McpEvent } from '../../lib/types';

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
    showToast('✅ Server saved.');
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this MCP server?')) return;
    await window.llmApi?.deleteMcpServer?.(id);
    await loadData();
    showToast('✅ Server deleted.');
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
      showToast(`❌ Connection failed${res.error ? ': ' + res.error : ''}`);
      setStatusMap((prev) => ({ ...prev, [id]: 'error' }));
    }
  };

  // Export — uses native Electron save dialog when running in Electron,
  // falls back to browser download when running in dev/browser preview.
  const handleExport = async () => {
    if (window.llmApi?.exportMcpRegistry) {
      // Electron path
      const res = await window.llmApi.exportMcpRegistry();
      if (res.ok) showToast(`✅ Exported to ${res.filePath ?? 'file'}`);
      else if (res.error) showToast(`❌ Export failed: ${res.error}`);
      // ok:false with no error = user canceled the dialog — silently ignore
    } else {
      // Browser fallback — download via <a> tag
      const redacted = servers.map((s) => ({ ...s, authHeader: s.authHeader ? '[REDACTED]' : undefined, env: {} }));
      const blob = new Blob([JSON.stringify(redacted, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'mcp-registry.json'; a.click();
      URL.revokeObjectURL(url);
      showToast('✅ Exported mcp-registry.json');
    }
  };

  // Import — uses native Electron file picker when running in Electron,
  // falls back to browser <input type="file"> when running in dev/browser preview.
  const handleImport = async () => {
    if (window.llmApi?.importMcpRegistry) {
      // Electron path
      const res = await window.llmApi.importMcpRegistry();
      if (res.ok) {
        showToast(`✅ Added ${res.added} · Skipped ${res.skipped}`);
        await loadData();
      } else if (res.error !== undefined) {
        showToast(`❌ Import failed${res.error ? ': ' + res.error : ''}`);
      }
      // canceled returns ok:false but no error — silently ignore
    } else {
      // Browser fallback — <input type="file">
      const input = document.createElement('input');
      input.type = 'file'; input.accept = '.json,application/json';
      input.onchange = async () => {
        const file = input.files?.[0]; if (!file) return;
        try {
          const text = await file.text();
          const incoming = JSON.parse(text) as McpServer[];
          // Merge: add only servers not already present by name
          const existingNames = new Set(servers.map((s) => s.name));
          const toAdd = incoming.filter((s) => !existingNames.has(s.name));
          const skipped = incoming.length - toAdd.length;
          // In browser we can't persist — just update local state for preview
          if (toAdd.length > 0) setServers((prev) => [...prev, ...toAdd]);
          showToast(`✅ Added ${toAdd.length} · Skipped ${skipped} (preview only — save in Electron to persist)`);
        } catch {
          showToast('❌ Import failed: invalid JSON file');
        }
      };
      input.click();
    }
  };

  return (
    <div className="page-scroll" style={{ padding: '4px 0' }}>
      {/* Page header — matches app page-head style */}
      <div className="page-head" style={{ paddingBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h1 className="page-title" style={{ marginBottom: 4 }}>MCP Servers</h1>
            <p className="page-sub" style={{ marginBottom: 0 }}>
              Register Model Context Protocol servers to give AI models access to external tools.
              The <strong>topology diagram</strong> below shows live connection status — click{' '}
              <em>Hide / Show Topology</em> to toggle it.
              Enable MCP globally in <strong>General → MCP Integration</strong>.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flex: '0 0 auto', paddingTop: 4 }}>
            <button className="btn subtle" onClick={handleImport}>Import</button>
            <button className="btn subtle" onClick={handleExport}>Export</button>
            <button className="btn accent" onClick={() => setEditTarget('new')}>+ Add Server</button>
          </div>
        </div>
      </div>

      <div style={{ padding: '0 28px' }}>

      {/* Toast notification */}
      {toast && (() => {
        const isSuccess = toast.startsWith('✅');
        const isError   = toast.startsWith('❌');
        const bg    = isSuccess ? 'color-mix(in oklch, #107c41 10%, var(--card))'
                    : isError   ? 'color-mix(in oklch, var(--critical, #c42b1c) 10%, var(--card))'
                    :             'var(--card)';
        const border = isSuccess ? '#107c4133'
                     : isError   ? 'var(--critical, #c42b1c)33'
                     :             'var(--divider)';
        const color  = isSuccess ? '#107c41'
                     : isError   ? 'var(--critical, #c42b1c)'
                     :             'var(--text-secondary)';
        return (
          <div style={{ padding: '9px 14px', borderRadius: 7, marginBottom: 14, fontSize: 13, background: bg, border: `1px solid ${border}`, color }}>
            {toast}
          </div>
        );
      })()}

      {/* Topology viz */}
      <div style={{ marginBottom: 16 }}>
        <button
          className="btn subtle"
          style={{ fontSize: 12, marginBottom: 8 }}
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? '▶ Show Topology' : '▼ Hide Topology'}
        </button>
        {!collapsed && (
          <div style={{ border: '1px solid var(--divider)', borderRadius: 8, padding: 12, background: 'var(--mica-tint, var(--card))' }}>
            <McpTopology servers={servers} statusMap={statusMap} />
          </div>
        )}
      </div>

      {/* Server registry — mirrors AI Config → Model registry table style */}
      {servers.length === 0 ? (
        <div style={{ color: 'var(--text-tertiary)', fontSize: 13, textAlign: 'center', padding: '32px 0' }}>
          No MCP servers registered yet. Click "+ Add Server" to get started.
        </div>
      ) : (
        <div className="registry">
          {/* Header */}
          <div className="reg-head" style={{ gridTemplateColumns: '2fr 1.8fr 0.7fr 1fr 0.5fr 0.9fr' }}>
            <span>Server</span>
            <span>Description</span>
            <span>Transport</span>
            <span>Status</span>
            <span>Enabled</span>
            <span>Actions</span>
          </div>

          {/* Rows */}
          {servers.map((s) => {
            const status = statusMap[s.id] ?? 'disconnected';
            const statusColor =
              status === 'connected'  ? '#22c55e' :
              status === 'connecting' ? '#f59e0b' :
              status === 'error'      ? 'var(--critical)' : 'var(--text-tertiary)';
            const transportColor = s.transport === 'stdio' ? 'var(--m-ollama, #75AC4F)' : 'var(--accent)';
            return (
              <div
                key={s.id}
                className="reg-row"
                style={{ gridTemplateColumns: '2fr 1.8fr 0.7fr 1fr 0.5fr 0.9fr' }}
              >
                {/* Server name with transport-colored dot */}
                <span className="reg-name">
                  <span className="mdot" style={{ background: transportColor }} />
                  {s.name}
                </span>

                {/* Description */}
                <span
                  className="reg-prov"
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  title={s.description}
                >
                  {s.description || '—'}
                </span>

                {/* Transport badge */}
                <span>
                  <span className="pill" style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {s.transport}
                  </span>
                </span>

                {/* Status with colored dot */}
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor, flexShrink: 0 }} />
                  <span style={{ color: status === 'error' ? 'var(--critical)' : 'var(--text-secondary)' }}>
                    {status}
                  </span>
                </span>

                {/* Enable/disable toggle */}
                <span>
                  <div
                    className={'toggle' + (s.enabledGlobal ? ' on' : '')}
                    onClick={() => handleToggleGlobal(s)}
                    role="switch"
                    aria-checked={s.enabledGlobal}
                    title={s.enabledGlobal ? 'Disable globally' : 'Enable globally'}
                  />
                </span>

                {/* Actions */}
                <span className="reg-actions">
                  <button
                    className="reg-btn"
                    title="Edit server"
                    onClick={() => setEditTarget(s)}
                  >
                    <Icon name="edit" size={13} />
                  </button>
                  <button
                    className="reg-btn"
                    title="Test connection"
                    onClick={() => handleTest(s.id)}
                  >
                    <Icon name="plug" size={13} />
                  </button>
                  <button
                    className="reg-btn del"
                    title="Delete server"
                    onClick={() => handleDelete(s.id)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {editTarget !== null && (
        <McpModal
          server={editTarget === 'new' ? undefined : editTarget}
          onSave={handleSaved}
          onClose={() => setEditTarget(null)}
        />
      )}

      </div>{/* /padding wrapper */}
    </div>
  );
};

export default McpTab;
