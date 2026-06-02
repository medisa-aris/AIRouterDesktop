import { contextBridge, ipcRenderer } from 'electron';
import type { LLMApi, StreamRequest, AppSettings, TokenUsage, Workspace, ModelDef, ConnectorConfig, ConnectorRequest, WorkspaceFile, ProxyEndpoint, ProxyEvent, McpServer, McpEvent, McpToolDef } from '../src/lib/types';

const api: LLMApi = {
  streamChat: (req: StreamRequest) => ipcRenderer.invoke('stream-chat', req),
  cancelStream: (id: string) => ipcRenderer.send('cancel-stream', id),

  getApiKeys: () => ipcRenderer.invoke('get-api-keys'),
  setApiKey: (provider: string, key: string) => ipcRenderer.invoke('set-api-key', provider, key),

  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (s: Partial<AppSettings>) => ipcRenderer.invoke('set-settings', s),

  getUsage: () => ipcRenderer.invoke('get-usage'),
  resetUsage: () => ipcRenderer.invoke('reset-usage'),

  listConversations: (workspaceId?: string | null) => ipcRenderer.invoke('list-conversations', workspaceId),
  getMessages: (conversationId: string) => ipcRenderer.invoke('get-messages', conversationId),
  renameConversation: (id: string, title: string) => ipcRenderer.invoke('rename-conversation', id, title),
  deleteConversation: (id: string) => ipcRenderer.invoke('delete-conversation', id),
  truncateMessages: (conversationId: string, keepCount: number) =>
    ipcRenderer.invoke('truncate-messages', conversationId, keepCount),
  listWorkspaces: (): Promise<Workspace[]> => ipcRenderer.invoke('list-workspaces'),
  createWorkspace: (name: string, path: string): Promise<Workspace> => ipcRenderer.invoke('create-workspace', name, path),
  deleteWorkspace: (id: string): Promise<void> => ipcRenderer.invoke('delete-workspace', id),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('pick-folder'),
  getActiveWorkspaceId: (): Promise<string | null> => ipcRenderer.invoke('get-active-workspace-id'),
  setActiveWorkspaceId: (id: string | null): Promise<void> => ipcRenderer.invoke('set-active-workspace-id', id),
  getWorkspaceMemory: (path: string): Promise<string> => ipcRenderer.invoke('get-workspace-memory', path),
  setWorkspaceMemory: (path: string, content: string): Promise<void> => ipcRenderer.invoke('set-workspace-memory', path, content),
  summarizeText: (text: string, modelId: string): Promise<string | null> => ipcRenderer.invoke('summarize-text', text, modelId),
  // Workspace files
  listWorkspaceFiles: (workspaceId: string): Promise<WorkspaceFile[]> => ipcRenderer.invoke('list-workspace-files', workspaceId),
  uploadWorkspaceFile: (workspaceId: string, filename: string, rawText: string, extension: 'md' | 'txt' | 'csv') => ipcRenderer.invoke('upload-workspace-file', workspaceId, filename, rawText, extension),
  toggleWorkspaceFile: (id: string, enabled: boolean): Promise<void> => ipcRenderer.invoke('toggle-workspace-file', id, enabled),
  deleteWorkspaceFile: (id: string): Promise<void> => ipcRenderer.invoke('delete-workspace-file', id),
  testConnection: (provider: string, key: string) =>
    ipcRenderer.invoke('test-connection', provider, key),
  // Model registry
  listModels: (): Promise<ModelDef[]> => ipcRenderer.invoke('list-models'),
  createModel: (m: Omit<ModelDef, 'builtin'>) => ipcRenderer.invoke('create-model', m),
  updateModel: (id: string, patch: Partial<ModelDef>) => ipcRenderer.invoke('update-model', id, patch),
  deleteModel: (id: string) => ipcRenderer.invoke('delete-model', id),
  // Connector config
  getConnectorConfig: (): Promise<ConnectorConfig> => ipcRenderer.invoke('get-connector-config'),
  setConnectorConfig: (patch: Partial<ConnectorConfig>) => ipcRenderer.invoke('set-connector-config', patch),
  // Connector runtime
  connectorRun: (req: ConnectorRequest) => ipcRenderer.invoke('connector-run', req),
  // Classifier-based routing
  classifyRoute: (
    text: string,
    classifierModelId: string,
    candidates: { id: string; name: string; strengths: string[] }[],
  ) => ipcRenderer.invoke('classify-route', text, classifierModelId, candidates),
  // AI rule generation
  generateRules: (
    description: string,
    modelId: string,
    availableModels: { id: string; name: string; strengths: string[] }[],
  ) => ipcRenderer.invoke('generate-rules', description, modelId, availableModels),

  onToken: (cb: (id: string, token: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, token: string) => cb(id, token);
    ipcRenderer.on('stream-token', handler);
    return () => ipcRenderer.removeListener('stream-token', handler);
  },

  onToolCall: (cb: (id: string, tool: { toolName: string; serverName: string }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, tool: { toolName: string; serverName: string }) => cb(id, tool);
    ipcRenderer.on('stream-tool-call', handler);
    return () => ipcRenderer.removeListener('stream-tool-call', handler);
  },

  onStreamEnd: (cb: (id: string, usage: TokenUsage) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, usage: TokenUsage) => cb(id, usage);
    ipcRenderer.on('stream-end', handler);
    return () => ipcRenderer.removeListener('stream-end', handler);
  },

  onStreamError: (cb: (id: string, err: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, err: string) => cb(id, err);
    ipcRenderer.on('stream-error', handler);
    return () => ipcRenderer.removeListener('stream-error', handler);
  },

  // Proxy Gateway
  getProxyConfig: () => ipcRenderer.invoke('proxy-get-config'),
  setProxyEnabled: (enabled: boolean) => ipcRenderer.invoke('proxy-set-enabled', enabled),
  saveProxyEndpoint: (ep: ProxyEndpoint) => ipcRenderer.invoke('proxy-save-endpoint', ep),
  deleteProxyEndpoint: (id: string) => ipcRenderer.invoke('proxy-delete-endpoint', id),
  getProxyLogs: (limit?: number) => ipcRenderer.invoke('proxy-get-logs', limit),
  getProxyMonthlyUsage: () => ipcRenderer.invoke('proxy-get-monthly-usage'),

  onProxyEvent: (cb: (event: ProxyEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, e: ProxyEvent) => cb(e);
    ipcRenderer.on('proxy-event', handler);
    return () => ipcRenderer.removeListener('proxy-event', handler);
  },

  // MCP registry CRUD
  getMcpRegistry: () => ipcRenderer.invoke('mcp-get-registry'),
  saveMcpServer: (server: McpServer) => ipcRenderer.invoke('mcp-save-server', server),
  deleteMcpServer: (id: string) => ipcRenderer.invoke('mcp-delete-server', id),
  testMcpServer: (id: string) => ipcRenderer.invoke('mcp-test-server', id),

  // MCP export / import
  exportMcpRegistry: () => ipcRenderer.invoke('mcp-export-registry'),
  importMcpRegistry: () => ipcRenderer.invoke('mcp-import-registry'),

  // MCP live status & tools
  listMcpStatus: () => ipcRenderer.invoke('mcp-list-status'),
  listMcpTools: (id: string) => ipcRenderer.invoke('mcp-list-tools', id),

  // MCP per-workspace enablement
  getWorkspaceMcpState: (workspaceId: string) =>
    ipcRenderer.invoke('mcp-get-workspace-state', workspaceId),
  setWorkspaceMcpEnabled: (workspaceId: string, mcpId: string, enabled: boolean) =>
    ipcRenderer.invoke('mcp-set-workspace-enabled', workspaceId, mcpId, enabled),

  // MCP runtime tool call
  mcpCallTool: (req: { serverId: string; tool: string; args: Record<string, unknown> }) =>
    ipcRenderer.invoke('mcp-call-tool', req),

  // MCP events (main → renderer)
  onMcpEvent: (cb: (e: McpEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, e: McpEvent) => cb(e);
    ipcRenderer.on('mcp-event', handler);
    return () => ipcRenderer.removeListener('mcp-event', handler);
  },
};

contextBridge.exposeInMainWorld('llmApi', api);

// Window controls
contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
});
