import React, { useState, useEffect, useRef, useCallback } from 'react';
import Icon from '../Icons';
import type { Workspace, WorkspaceFile, McpServer, McpServerStatus, McpEvent } from '../../lib/types';
import '../../styles/workspace.css';

interface WorkspaceViewProps {
  activeWorkspace: Workspace | null;
  onSetActiveWorkspace: (ws: Workspace | null) => void;
}

function SectionBadge({ dirty, saved }: { dirty: boolean; saved: boolean }) {
  if (saved) return (
    <span className="pill success section-badge">
      <Icon name="check" size={11} /> Saved
    </span>
  );
  if (dirty) return (
    <span className="pill caution section-badge">
      <Icon name="warn" size={11} /> Modified
    </span>
  );
  return null;
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <div className={'toggle' + (on ? ' on' : '')} onClick={onClick} role="switch" aria-checked={on} />;
}

// ── File Viewer Modal ──────────────────────────────────────────────────────────
function FileViewerModal({ file, onClose }: { file: WorkspaceFile; onClose: () => void }) {
  return (
    <div className="model-form-overlay" onClick={onClose}>
      <div
        className="model-form-card"
        style={{ maxWidth: 720, maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="model-form-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="pill" style={{ fontSize: 10, height: 18, padding: '0 6px' }}>
              {file.extension.toUpperCase()}
            </span>
            <span>{file.filename}</span>
          </div>
          <button className="btn subtle btn-icon" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <div className="model-form-body" style={{ overflowY: 'auto', flex: 1 }}>
          <pre style={{
            margin: 0, fontFamily: 'var(--mono)', fontSize: 12.5, lineHeight: 1.6,
            color: 'var(--text-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          }}>
            {file.content}
          </pre>
        </div>
        <div style={{ padding: '10px 20px', borderTop: '1px solid var(--divider)', fontSize: 11, color: 'var(--text-tertiary)' }}>
          {file.content.length.toLocaleString()} chars · converted to Markdown
        </div>
      </div>
    </div>
  );
}

const ACCEPTED_EXTENSIONS = '.md,.txt,.csv';
const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB

// ── WorkspaceView ──────────────────────────────────────────────────────────────
const WorkspaceView: React.FC<WorkspaceViewProps> = ({ activeWorkspace, onSetActiveWorkspace }) => {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWs, setSelectedWs] = useState<Workspace | null>(activeWorkspace);

  // Memory state
  const [memoryContent, setMemoryContent] = useState('');
  const [savedMemory, setSavedMemory] = useState('');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');

  // Files state
  const [wsFiles, setWsFiles] = useState<WorkspaceFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [viewingFile, setViewingFile] = useState<WorkspaceFile | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // MCP state
  const [mcpServers, setMcpServers]         = useState<McpServer[]>([]);
  const [mcpStatusMap, setMcpStatusMap]     = useState<Record<string, McpServerStatus>>({});
  const [mcpWsState, setMcpWsState]         = useState<Record<string, boolean>>({});

  // New workspace creation state
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [newName, setNewName] = useState('');

  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDirty = memoryContent !== savedMemory;

  // Load workspaces list
  const refreshWorkspaces = useCallback(() => {
    window.llmApi?.listWorkspaces().then(setWorkspaces).catch(() => {});
  }, []);

  const refreshFiles = useCallback((wsId: string) => {
    window.llmApi?.listWorkspaceFiles(wsId).then(setWsFiles).catch(() => { setWsFiles([]); });
  }, []);

  useEffect(() => { refreshWorkspaces(); }, [refreshWorkspaces]);

  // Sync selected workspace when active changes from outside
  useEffect(() => { setSelectedWs(activeWorkspace); }, [activeWorkspace]);

  // Load MCP registry on mount + subscribe to status events
  useEffect(() => {
    if (!window.llmApi?.getMcpRegistry) return;
    window.llmApi.getMcpRegistry().then(setMcpServers).catch(() => {});
    window.llmApi.listMcpStatus().then((statuses) => {
      const map: Record<string, McpServerStatus> = {};
      for (const s of statuses) map[s.id] = s.status;
      setMcpStatusMap(map);
    }).catch(() => {});
    const unsub = window.llmApi?.onMcpEvent?.((e: McpEvent) => {
      if (e.type === 'status-change' && e.status) {
        setMcpStatusMap((prev) => ({ ...prev, [e.serverId]: e.status! }));
      }
    });
    return unsub ?? undefined;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Load memory + files + MCP state when selected workspace changes
  useEffect(() => {
    if (!selectedWs) {
      setMemoryContent(''); setSavedMemory(''); setWsFiles([]); setMcpWsState({});
      return;
    }
    window.llmApi?.getWorkspaceMemory(selectedWs.path).then(content => {
      setMemoryContent(content); setSavedMemory(content);
    }).catch(() => { setMemoryContent(''); setSavedMemory(''); });
    refreshFiles(selectedWs.id);
    window.llmApi?.getWorkspaceMcpState?.(selectedWs.id).then(setMcpWsState).catch(() => {});
  }, [selectedWs?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (savedTimer.current) clearTimeout(savedTimer.current); }, []);

  const handleSelectWorkspace = (ws: Workspace) => {
    setSelectedWs(ws); setSaveStatus('idle'); setUploadError('');
  };
  const handleActivate   = (ws: Workspace) => onSetActiveWorkspace(ws);
  const handleDeactivate = () => onSetActiveWorkspace(null);

  const handleDelete = async (ws: Workspace) => {
    if (!window.llmApi) return;
    if (!window.confirm(`Delete workspace "${ws.name}"?\n\nThis removes it from the list but does not delete the folder or its files.`)) return;
    await window.llmApi.deleteWorkspace(ws.id);
    if (activeWorkspace?.id === ws.id) onSetActiveWorkspace(null);
    if (selectedWs?.id === ws.id) setSelectedWs(null);
    refreshWorkspaces();
  };

  const handlePickFolder = async () => {
    if (!window.llmApi) return;
    const p = await window.llmApi.pickFolder();
    if (!p) return;
    const suggested = p.split(/[\\/]/).pop() ?? 'New Workspace';
    setNewPath(p); setNewName(suggested); setCreating(true);
  };

  const handleCreateConfirm = async () => {
    if (!newPath || !newName.trim() || !window.llmApi) return;
    const ws = await window.llmApi.createWorkspace(newName.trim(), newPath);
    refreshWorkspaces(); setCreating(false); setNewPath(''); setNewName('');
    setSelectedWs(ws); onSetActiveWorkspace(ws);
  };

  const handleSaveMemory = async () => {
    if (!selectedWs || !window.llmApi || !isDirty) return;
    setSaveStatus('saving'); setSaveError('');
    try {
      await window.llmApi.setWorkspaceMemory(selectedWs.path, memoryContent);
      setSavedMemory(memoryContent); setSaveStatus('success');
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSaveStatus('idle'), 3000);
    } catch (err) {
      setSaveStatus('error'); setSaveError((err as Error).message || 'Failed to save memory.');
    }
  };

  // ── File upload ──────────────────────────────────────────────────────────────
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedWs || !window.llmApi) return;
    e.target.value = ''; // reset so same file can be re-uploaded

    setUploadError('');

    // Validate size
    if (file.size > MAX_FILE_SIZE) {
      setUploadError(`File is too large (max 25 MB). "${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB.`);
      return;
    }

    // Validate extension
    const ext = file.name.split('.').pop()?.toLowerCase() as 'md' | 'txt' | 'csv' | undefined;
    if (!ext || !['md', 'txt', 'csv'].includes(ext)) {
      setUploadError('Only .md, .txt, and .csv files are supported.');
      return;
    }

    setUploading(true);
    try {
      const rawText = await file.text();
      const result = await window.llmApi.uploadWorkspaceFile(selectedWs.id, file.name, rawText, ext);
      if (result.ok) {
        refreshFiles(selectedWs.id);
      } else {
        setUploadError(result.error ?? 'Upload failed.');
      }
    } catch (err) {
      setUploadError((err as Error).message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleFile = async (f: WorkspaceFile) => {
    if (!window.llmApi) return;
    await window.llmApi.toggleWorkspaceFile(f.id, !f.enabled).catch(() => {});
    setWsFiles(prev => prev.map(x => x.id === f.id ? { ...x, enabled: !x.enabled } : x));
  };

  const handleDeleteFile = async (f: WorkspaceFile) => {
    if (!window.llmApi) return;
    if (!window.confirm(`Delete "${f.filename}" from workspace files? This cannot be undone.`)) return;
    await window.llmApi.deleteWorkspaceFile(f.id).catch(() => {});
    setWsFiles(prev => prev.filter(x => x.id !== f.id));
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Workspace</h1>
        <p className="page-sub">Organize conversations by project folder. Workspace memory is injected as context into every AI request.</p>
      </div>

      {/* File viewer modal */}
      {viewingFile && <FileViewerModal file={viewingFile} onClose={() => setViewingFile(null)} />}

      <div className="ws-body">
        {/* ── Left panel: workspace list ── */}
        <div className="ws-list-panel">
          <div className="ws-list-header">
            {!creating ? (
              <button className="btn accent" style={{ width: '100%', justifyContent: 'center', fontSize: 13, height: 30 }}
                onClick={handlePickFolder}>
                <Icon name="plus" size={14} /> New workspace
              </button>
            ) : (
              <div className="ws-create-form">
                <div className="ws-create-path">{newPath}</div>
                <input
                  className="input"
                  placeholder="Workspace name…"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleCreateConfirm(); if (e.key === 'Escape') setCreating(false); }}
                  autoFocus
                />
                <div className="ws-create-actions">
                  <button className="btn accent" style={{ flex: 1 }} onClick={handleCreateConfirm} disabled={!newName.trim()}>
                    Create
                  </button>
                  <button className="btn subtle" onClick={() => setCreating(false)}>
                    <Icon name="x" size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="ws-list-scroll">
            {workspaces.length === 0 && (
              <div className="ws-empty-list">No workspaces yet. Create one to get started.</div>
            )}
            {workspaces.map(ws => (
              <button
                key={ws.id}
                className={'ws-item' + (selectedWs?.id === ws.id ? ' selected' : '') + (activeWorkspace?.id === ws.id ? ' active-ws' : '')}
                onClick={() => handleSelectWorkspace(ws)}
              >
                <Icon name="folder" size={15} style={{ flex: '0 0 auto', color: activeWorkspace?.id === ws.id ? 'var(--accent)' : 'var(--text-secondary)' }} />
                <div className="ws-item-main">
                  <div className="ws-item-name">{ws.name}</div>
                  <div className="ws-item-path">{ws.path}</div>
                </div>
                {activeWorkspace?.id === ws.id && (
                  <span className="pill success" style={{ fontSize: 10, height: 18, padding: '0 6px' }}>Active</span>
                )}
                <span className="ws-item-actions" onClick={e => e.stopPropagation()}>
                  <button className="ws-del-btn" title="Remove workspace" onClick={() => handleDelete(ws)}>
                    <Icon name="trash" size={12} />
                  </button>
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* ── Right panel ── */}
        <div className="ws-right-panel">
          {!selectedWs ? (
            <div className="ws-empty">
              <Icon name="folder" size={48} style={{ opacity: 0.2 }} />
              <span>Select a workspace to edit its memory</span>
            </div>
          ) : (
            <>
              <div className="ws-right-scroll">
                {/* Workspace header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{selectedWs.name}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', fontFamily: 'var(--mono)', marginTop: 3 }}>
                      {selectedWs.path}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {activeWorkspace?.id === selectedWs.id ? (
                      <button className="btn subtle" style={{ fontSize: 12, color: 'var(--text-secondary)' }} onClick={handleDeactivate}>
                        Deactivate
                      </button>
                    ) : (
                      <button className="btn accent" style={{ fontSize: 12 }} onClick={() => handleActivate(selectedWs)}>
                        <Icon name="bolt" size={13} /> Set active
                      </button>
                    )}
                  </div>
                </div>

                {/* ── Workspace memory ── */}
                <div className="group-label" style={{ margin: '20px 0 4px' }}>
                  Workspace memory
                  <SectionBadge dirty={isDirty} saved={saveStatus === 'success'} />
                </div>
                <div className="ws-memory-desc">
                  <Icon name="info" size={13} style={{ color: 'var(--accent)', flex: '0 0 auto', marginRight: 6, verticalAlign: 'middle' }} />
                  This text is injected as a system prompt before every AI request in this workspace.
                </div>
                <textarea
                  className="ws-memory-input input"
                  value={memoryContent}
                  onChange={e => setMemoryContent(e.target.value)}
                  placeholder={`# ${selectedWs.name}\n\n## Project overview\n...\n\n## Key conventions\n...`}
                />
                <div className="ws-memory-footer">
                  <span>{memoryContent.length.toLocaleString()} chars · {memoryContent.trim().split(/\s+/).filter(Boolean).length.toLocaleString()} words</span>
                  <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                    Stored at {selectedWs.path}/.llm-router/memory.md
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <button
                    className={'btn' + (isDirty ? ' accent' : '')}
                    onClick={handleSaveMemory}
                    disabled={!isDirty || saveStatus === 'saving'}
                  >
                    {saveStatus === 'saving'
                      ? <><span className="spinner" style={{ width: 13, height: 13 }} /> Saving…</>
                      : <><Icon name="check" size={14} /> Save memory</>}
                  </button>
                </div>
                {saveStatus === 'error' && (
                  <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--critical)' }}>
                    <Icon name="warn" size={13} /> {saveError || 'Save failed.'}
                  </p>
                )}

                {/* ── Files memory ── */}
                <div className="group-label" style={{ margin: '24px 0 4px' }}>
                  Files memory
                </div>
                <div className="ws-memory-desc">
                  <Icon name="attach" size={13} style={{ color: 'var(--accent)', flex: '0 0 auto', marginRight: 6, verticalAlign: 'middle' }} />
                  Upload .md, .txt, or .csv files (max 25 MB each). Toggle files on to include their content in every AI request.
                  CSV files are automatically converted to Markdown tables.
                </div>

                {/* Upload button */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_EXTENSIONS}
                  style={{ display: 'none' }}
                  onChange={handleFileSelect}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <button
                    className="btn accent"
                    style={{ fontSize: 12 }}
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading
                      ? <><span className="spinner" style={{ width: 12, height: 12 }} /> Uploading…</>
                      : <><Icon name="plus" size={13} /> Upload file</>}
                  </button>
                  <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                    .md · .txt · .csv · max 25 MB
                  </span>
                </div>
                {uploadError && (
                  <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--critical)' }}>
                    ⚠ {uploadError}
                  </p>
                )}

                {/* Files list */}
                {wsFiles.length === 0 ? (
                  <div style={{
                    padding: '20px', textAlign: 'center', fontSize: 13,
                    color: 'var(--text-tertiary)', border: '1px dashed var(--card-stroke)',
                    borderRadius: 10,
                  }}>
                    No files uploaded yet. Upload a file to include its content as context.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {wsFiles.map(f => (
                      <div key={f.id} style={{
                        display: 'flex', alignItems: 'center', gap: 10,
                        padding: '10px 14px',
                        background: 'var(--card)', border: '1px solid var(--card-stroke)',
                        borderRadius: 8,
                        opacity: f.enabled ? 1 : 0.6,
                        transition: 'opacity .15s',
                      }}>
                        {/* Extension badge */}
                        <span className="pill" style={{
                          fontSize: 9.5, height: 18, padding: '0 6px', flex: '0 0 auto',
                          fontWeight: 700, letterSpacing: '.03em',
                          background: f.extension === 'csv' ? 'color-mix(in oklch, #2ecc71 15%, transparent)'
                            : f.extension === 'md' ? 'color-mix(in oklch, var(--accent) 12%, transparent)'
                            : 'color-mix(in oklch, var(--text-secondary) 12%, transparent)',
                        }}>
                          {f.extension.toUpperCase()}
                        </span>

                        {/* Filename */}
                        <span style={{ flex: 1, fontSize: 13, fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {f.filename}
                        </span>

                        {/* Content size */}
                        <span style={{ fontSize: 11, color: 'var(--text-tertiary)', flex: '0 0 auto' }}>
                          {f.content.length > 1000
                            ? `${(f.content.length / 1000).toFixed(1)}k chars`
                            : `${f.content.length} chars`}
                        </span>

                        {/* Actions */}
                        <button
                          className="btn subtle btn-icon"
                          title="View file content"
                          style={{ flex: '0 0 auto' }}
                          onClick={() => setViewingFile(f)}
                        >
                          <Icon name="vision" size={13} />
                        </button>
                        <button
                          className="btn subtle btn-icon"
                          title="Delete file"
                          style={{ flex: '0 0 auto', color: 'var(--text-tertiary)' }}
                          onClick={() => handleDeleteFile(f)}
                        >
                          <Icon name="trash" size={13} />
                        </button>

                        {/* Include toggle */}
                        <Toggle on={f.enabled} onClick={() => handleToggleFile(f)} />
                      </div>
                    ))}
                  </div>
                )}

                {wsFiles.filter(f => f.enabled).length > 0 && (
                  <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
                    <Icon name="check" size={12} style={{ color: 'var(--success)', marginRight: 4 }} />
                    {wsFiles.filter(f => f.enabled).length} file{wsFiles.filter(f => f.enabled).length !== 1 ? 's' : ''} will be included in every AI request.
                  </div>
                )}

                {/* ── MCP Servers ── */}
                {mcpServers.length > 0 && (
                  <>
                    <div className="group-label" style={{ margin: '24px 0 4px' }}>
                      MCP Servers
                    </div>
                    <div className="ws-memory-desc">
                      <Icon name="route" size={13} style={{ color: 'var(--accent)', flex: '0 0 auto', marginRight: 6, verticalAlign: 'middle' }} />
                      Toggle which MCP servers are enabled by default for conversations in this workspace.
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                      {mcpServers.map((s) => {
                        const enabled = mcpWsState[s.id] ?? false;
                        const status = mcpStatusMap[s.id] ?? 'disconnected';
                        const statusColor =
                          status === 'connected'  ? '#22c55e' :
                          status === 'connecting' ? '#f59e0b' :
                          status === 'error'      ? '#ef4444' : '#94a3b8';
                        return (
                          <div key={s.id} style={{
                            display: 'flex', alignItems: 'center', gap: 10,
                            padding: '10px 14px',
                            background: 'var(--card)', border: '1px solid var(--card-stroke)',
                            borderRadius: 8,
                            opacity: enabled ? 1 : 0.65,
                            transition: 'opacity .15s',
                          }}>
                            <span style={{ width: 8, height: 8, borderRadius: '50%', background: statusColor, flexShrink: 0 }} />
                            <div style={{ flex: 1, overflow: 'hidden' }}>
                              <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {s.name}
                              </div>
                              {s.description && (
                                <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {s.description}
                                </div>
                              )}
                            </div>
                            <span className="pill" style={{ fontSize: 10, textTransform: 'uppercase' }}>{s.transport}</span>
                            <Toggle
                              on={enabled}
                              onClick={async () => {
                                if (!selectedWs || !window.llmApi) return;
                                const next = !enabled;
                                setMcpWsState((prev) => ({ ...prev, [s.id]: next }));
                                await window.llmApi?.setWorkspaceMcpEnabled?.(selectedWs.id, s.id, next).catch(() => {
                                  setMcpWsState((prev) => ({ ...prev, [s.id]: enabled }));
                                });
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* Bottom spacer */}
                <div style={{ height: 32 }} />
              </div>

              {/* Save bar — only shown when memory is dirty */}
              {isDirty && (
                <div className="save-bar">
                  <div className="save-bar-left">
                    {saveStatus === 'error' && (
                      <span className="save-msg save-msg-error">
                        <Icon name="warn" size={14} /> {saveError || 'Save failed.'}
                      </span>
                    )}
                  </div>
                  <button
                    className="btn accent"
                    onClick={handleSaveMemory}
                    disabled={saveStatus === 'saving'}
                  >
                    {saveStatus === 'saving'
                      ? <><span className="spinner" style={{ width: 13, height: 13 }} /> Saving…</>
                      : <><Icon name="check" size={14} /> Save memory</>}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default WorkspaceView;
