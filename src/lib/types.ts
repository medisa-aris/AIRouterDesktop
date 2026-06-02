export type LLMProviderType = string;

export const BUILTIN_MODEL_IDS = [
  'claude-opus-4.5',
  'claude-sonnet-4.5',
  'gpt-5',
  'gpt-5-mini',
  'kimi-k2',
] as const;

export type ChatRole = 'user' | 'assistant';

export interface ModelDef {
  id: string;
  name: string;
  short: string;
  provider: string;       // display: "Anthropic" | "OpenAI" | "Moonshot AI" | custom
  providerKey: string;    // routing key: "claude" | "openai" | "kimi"
  apiModelId: string;     // value sent in the API request body
  api: string;            // display name: "Claude API"
  color: string;
  inPrice: number;
  outPrice: number;
  ctx: number;
  tps: number;
  ttft: number;
  tier: string;
  strengths: string[];
  speed: number;
  quality: number;
  cost: number;
  builtin: boolean;
}

export interface ChatMessage {
  role: ChatRole;
  text: string;
  model?: LLMProviderType;
  category?: string;
  tokensIn?: number;
  tokensOut?: number;
  cost?: number;
  ttft?: number;
  conf?: number;
}

export interface RankedModel {
  id: LLMProviderType;
  score: number;
  conf: number;
  reasons: string[];
}

export interface RouterSignals {
  task: string;
  cost: number;
  speed: number;
  context: number;
  quality: number;
}

export interface ConnectorDecision {
  needsConnector: boolean;
  connector?: 'webcrawler';
  query?: string;
  confidence: number;
  reasons: string[];
}

export interface RoutingDecision {
  category: string;
  catIcon: string;
  signals: RouterSignals;
  ranked: RankedModel[];
  connectorCheck?: ConnectorDecision;
  mcpCheck?: McpDecision;
}

export interface TokenUsage {
  modelId: LLMProviderType;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  conversationId: string;
  timestamp: number;
}

export interface UsageRecord extends TokenUsage {
  id: string;
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  lastModel?: LLMProviderType | null;
  lastCategory?: string | null;
}

export interface StoredMessage {
  id: string;
  role: ChatRole;
  content: string;
  modelId: LLMProviderType | null;
  category: string | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  createdAt?: number;
}

export interface Workspace {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  lastOpenedAt: number;
}

export interface WorkspaceFile {
  id: string;
  workspaceId: string;
  filename: string;
  extension: 'md' | 'txt' | 'csv';
  content: string;       // stored as converted MD
  enabled: boolean;      // include in every prompt
  createdAt: number;
}

/** A tool exposed by an MCP server, bundled into a StreamRequest */
export interface McpToolDef {
  serverId: string;
  serverName: string;
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface StreamRequest {
  id: string;
  conversationId: string;
  userMessageId?: string;
  modelId: LLMProviderType;
  messages: Array<{ role: ChatRole; content: string }>;
  systemPrompt?: string;
  maxTokens?: number;
  workspaceId?: string;
  /** MCP tool definitions to expose to the model this turn */
  mcpTools?: McpToolDef[];
}

export interface AppSettings {
  autoRoute: boolean;
  decisionEngine: 'classifier' | 'rules' | 'hybrid';
  fallbackEnabled: boolean;
  fallbackChain: string[];
  monthlyBudgetUsd: number;
  alertThresholdPct: number;
  enabledModels: Record<string, boolean>;
  accent: string;
  dark: boolean;
  chatLayout: 'conversation' | 'inspector' | 'compact';
  routeViz: 'pipeline' | 'decision' | 'timeline';
  ollamaEndpoint: string;
  dataCrawlerEnabled: boolean;
  searchProvider: 'brave' | 'bing' | 'google' | 'serpapi';
  crawlSummaryTokenBudget: number;
  classifierModelId: string;
  routingRules: RoutingRule[];
  mcpEnabled: boolean;
  mcpSelection: 'auto' | 'manual' | 'hybrid';
}

// ── Routing rule types ───────────────────────────────────────────────────────

export type RuleField =
  | 'category'      // classify() category string
  | 'messageLength' // char count
  | 'hasCode'       // boolean keyword detection
  | 'hasUrl'        // boolean URL detection
  | 'tier'          // model tier: 'Frontier'|'Balanced'|'Fast'|'Long-context'
  | 'speed'         // 1–5
  | 'quality'       // 1–5
  | 'cost';         // 1–5 (5 = cheapest)

export type RuleOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains';

export interface RuleCondition {
  field: RuleField;
  operator: RuleOp;
  value: string | number;
}

export interface RoutingRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;       // lower = evaluated first
  conditions: RuleCondition[];
  targetModelId: string;
}

export type StreamPhase = 'idle' | 'classifying' | 'routing' | 'crawling' | 'tool-calling' | 'streaming' | 'done';

// ── Connector types ─────────────────────────────────────────────────────────

export interface ConnectorSettings {
  enabled: boolean;
  readOnly?: boolean;
  scopeToWorkspace?: boolean;
  timeoutMs?: number;
}

export type ConnectorName = 'file' | 'powershell' | 'bash' | 'html' | 'python' | 'webcrawler';

export type ConnectorConfig = Record<ConnectorName, ConnectorSettings>;

export interface ConnectorRequest {
  connector: ConnectorName;
  action: string;
  params: Record<string, unknown>;
  workspacePath?: string;
}

export interface ConnectorResult {
  ok: boolean;
  output?: string;
  truncated?: boolean;
  exitCode?: number;
  error?: string;
}

// ── IPC API surface ─────────────────────────────────────────────────────────

export interface LLMApi {
  streamChat: (req: StreamRequest) => Promise<void>;
  cancelStream: (id: string) => void;
  getApiKeys: () => Promise<Record<string, string>>;
  setApiKey: (provider: string, key: string) => Promise<void>;
  getSettings: () => Promise<AppSettings>;
  setSettings: (s: Partial<AppSettings>) => Promise<void>;
  getUsage: () => Promise<UsageRecord[]>;
  resetUsage: () => Promise<{ deletedCount: number }>;
  testConnection: (provider: string, key: string) => Promise<{ ok: boolean; error?: string }>;
  listConversations: (workspaceId?: string | null) => Promise<Conversation[]>;
  getMessages: (conversationId: string) => Promise<StoredMessage[]>;
  renameConversation: (id: string, title: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  truncateMessages: (conversationId: string, keepCount: number) => Promise<void>;
  listWorkspaces: () => Promise<Workspace[]>;
  createWorkspace: (name: string, path: string) => Promise<Workspace>;
  deleteWorkspace: (id: string) => Promise<void>;
  pickFolder: () => Promise<string | null>;
  getActiveWorkspaceId: () => Promise<string | null>;
  setActiveWorkspaceId: (id: string | null) => Promise<void>;
  getWorkspaceMemory: (path: string) => Promise<string>;
  setWorkspaceMemory: (path: string, content: string) => Promise<void>;
  summarizeText: (text: string, modelId: string) => Promise<string | null>;
  // Workspace files
  listWorkspaceFiles: (workspaceId: string) => Promise<WorkspaceFile[]>;
  uploadWorkspaceFile: (workspaceId: string, filename: string, rawText: string, extension: 'md' | 'txt' | 'csv') => Promise<{ ok: boolean; file?: WorkspaceFile; error?: string }>;
  toggleWorkspaceFile: (id: string, enabled: boolean) => Promise<void>;
  deleteWorkspaceFile: (id: string) => Promise<void>;
  // Model registry
  listModels: () => Promise<ModelDef[]>;
  createModel: (m: Omit<ModelDef, 'builtin'>) => Promise<{ ok: boolean; error?: string }>;
  updateModel: (id: string, patch: Partial<ModelDef>) => Promise<{ ok: boolean; error?: string }>;
  deleteModel: (id: string) => Promise<{ ok: boolean; error?: string }>;
  // Connector config
  getConnectorConfig: () => Promise<ConnectorConfig>;
  setConnectorConfig: (patch: Partial<ConnectorConfig>) => Promise<void>;
  // Connector runtime
  connectorRun: (req: ConnectorRequest) => Promise<ConnectorResult>;
  // Classifier-based routing
  classifyRoute: (
    text: string,
    classifierModelId: string,
    candidates: { id: string; name: string; strengths: string[] }[],
  ) => Promise<string | null>;
  // AI rule generation
  generateRules: (
    description: string,
    modelId: string,
    availableModels: { id: string; name: string; strengths: string[] }[],
  ) => Promise<{ ok: boolean; rules?: RoutingRule[]; error?: string }>;
  onToken: (cb: (id: string, token: string) => void) => () => void;
  onToolCall: (cb: (id: string, tool: { toolName: string; serverName: string }) => void) => () => void;
  onStreamEnd: (cb: (id: string, usage: TokenUsage) => void) => () => void;
  onStreamError: (cb: (id: string, err: string) => void) => () => void;
  // Proxy Gateway
  getProxyConfig: () => Promise<ProxyConfig>;
  setProxyEnabled: (enabled: boolean) => Promise<void>;
  saveProxyEndpoint: (ep: ProxyEndpoint) => Promise<{ ok: boolean; error?: string }>;
  deleteProxyEndpoint: (id: string) => Promise<void>;
  getProxyLogs: (limit?: number) => Promise<ProxyRequestLog[]>;
  getProxyMonthlyUsage: () => Promise<ProxyMonthlyUsage[]>;
  onProxyEvent: (cb: (event: ProxyEvent) => void) => () => void;
  // MCP registry CRUD
  getMcpRegistry: () => Promise<McpServer[]>;
  saveMcpServer: (server: McpServer) => Promise<{ ok: boolean; error?: string }>;
  deleteMcpServer: (id: string) => Promise<void>;
  testMcpServer: (id: string) => Promise<{ ok: boolean; toolCount?: number; error?: string }>;
  // MCP export / import
  exportMcpRegistry: () => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  importMcpRegistry: () => Promise<{ ok: boolean; added: number; skipped: number; error?: string }>;
  // MCP live status & tools
  listMcpStatus: () => Promise<Array<{ id: string; status: McpServerStatus; toolCount: number }>>;
  listMcpTools: (id: string) => Promise<McpToolInfo[]>;
  // MCP per-workspace enablement
  getWorkspaceMcpState: (workspaceId: string) => Promise<Record<string, boolean>>;
  setWorkspaceMcpEnabled: (workspaceId: string, mcpId: string, enabled: boolean) => Promise<void>;
  // MCP runtime tool call
  mcpCallTool: (req: { serverId: string; tool: string; args: Record<string, unknown> }) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
  // MCP events (main → renderer)
  onMcpEvent: (cb: (e: McpEvent) => void) => () => void;
}

// ── MCP types ───────────────────────────────────────────────────────────────

export type McpTransport = 'stdio' | 'http';
export type McpServerStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpServer {
  id: string;
  name: string;
  description: string;
  transport: McpTransport;
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  authHeader?: string;
  enabledGlobal: boolean;
  toolsCache: McpToolInfo[];
  createdAt: number;
  updatedAt: number;
}

export interface McpDecision {
  selectedServers: string[];
  confidence: number;
  reasons: string[];
}

export interface McpEvent {
  type: 'status-change' | 'tool-call' | 'tool-result' | 'error';
  serverId: string;
  status?: McpServerStatus;
  tool?: string;
  result?: unknown;
  error?: string;
  timestamp: number;
}

// ── Proxy Gateway types ─────────────────────────────────────────────────────

export type ProxyDialect = 'openai' | 'anthropic' | 'ollama' | 'kimi';

export interface ProxyEndpoint {
  id: string;
  name: string;
  dialect: ProxyDialect;
  port: number;
  enabled: boolean;
  authTokenHash?: string;   // SHA-256 hex stored; raw token never persisted
  workspaceId?: string;
  sessionTtlMin: number;
  createdAt?: number;
}

export interface ProxySession {
  id: string;
  compositeKey: string;
  endpointId: string;
  workspaceId?: string;
  conversationId?: string;
  createdAt: number;
  lastActiveAt: number;
}

export interface ProxyRequestLog {
  id: string;
  sessionId?: string;
  endpointId: string;
  dialect: string;
  sourceIpHash?: string;
  selectedModel?: string;
  routingReason?: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  httpStatus: number;
  errorCode?: string;
  createdAt: number;
}

export type ProxyEventType = 'received' | 'routing' | 'streaming' | 'done' | 'error';

export interface ProxyEvent {
  id: string;
  type: ProxyEventType;
  endpointId: string;
  dialect: string;
  sourceLabel: string;
  sessionId?: string;
  selectedModel?: string;
  routingReason?: string;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  latencyMs?: number;
  error?: string;
  timestamp: number;
}

export interface ProxyMonthlyUsage {
  modelId: string;
  month: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  requestCount: number;
}

export interface ProxyConfig {
  enabled: boolean;
  endpoints: ProxyEndpoint[];
}

declare global {
  interface Window {
    llmApi: LLMApi;
  }
}
