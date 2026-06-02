import React, { useState, useRef, useEffect, useCallback } from 'react';
import Icon from '../Icons';
import MDText from './MDText';
import ModelTag from './ModelTag';
import RoutingTrace from './RoutingTrace';
import { classify, decideConnectors, evaluateRules } from '../../lib/router';
import { decideMcp, McpContext } from '../../lib/mcp';
import { MODEL_SEEDS } from '../../lib/models';
import { ConnectorContext } from '../../lib/ConnectorContext';
import type {
  ChatMessage, StreamPhase, RoutingDecision, LLMProviderType,
  AppSettings, Conversation, StoredMessage, ChatRole, Workspace, ModelDef,
  ConnectorConfig, ConnectorResult, WorkspaceFile, McpServer, McpServerStatus, McpEvent,
} from '../../lib/types';

interface ChatViewProps {
  t: Pick<AppSettings, 'chatLayout'>;
  models: ModelDef[];
  conversationId: string;
  onNewConversation: () => void;
  onSelectConversation: (id: string) => void;
  activeWorkspace?: Workspace | null;
  onSetActiveWorkspace?: (ws: Workspace | null) => void;
  visible?: boolean;
}

function modelById(models: ModelDef[], id: string): ModelDef | undefined {
  return models.find(m => m.id === id);
}

function calcCostDyn(models: ModelDef[], modelId: string, tokIn: number, tokOut: number): number {
  const m = modelById(models, modelId);
  if (!m) return 0;
  return (tokIn * m.inPrice + tokOut * m.outPrice) / 1_000_000;
}

function fmtCost(c: number | undefined): string {
  if (c == null) return '—';
  if (c < 0.001) return '$' + c.toFixed(5);
  if (c < 1) return '$' + c.toFixed(4);
  return '$' + c.toFixed(3);
}

function fmtRelTime(ts: number): string {
  const diff = Date.now() - ts * 1000;
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  return Math.floor(diff / 86400000) + 'd ago';
}

// 270° arc gauge rendered as SVG
function SignalGauge({ label, value }: { label: string; value: number }) {
  const r = 28;
  const circ = 2 * Math.PI * r;
  const trackLen = circ * 0.75;
  const fillLen = (value / 100) * trackLen;
  // Rotate so the gap is at the bottom (start at 135°)
  return (
    <div className="gauge-cell">
      <svg width="72" height="72" viewBox="0 0 72 72">
        {/* Track */}
        <circle cx="36" cy="36" r={r} fill="none"
          stroke="var(--control-fill-tertiary)" strokeWidth="6"
          strokeDasharray={`${trackLen} ${circ}`}
          strokeLinecap="round"
          transform="rotate(135 36 36)" />
        {/* Fill */}
        <circle cx="36" cy="36" r={r} fill="none"
          stroke="var(--accent)" strokeWidth="6"
          strokeDasharray={`${fillLen} ${circ}`}
          strokeLinecap="round"
          transform="rotate(135 36 36)"
          style={{ transition: 'stroke-dasharray .5s cubic-bezier(.2,.8,.2,1)' }} />
        <text x="36" y="41" textAnchor="middle"
          fontSize="14" fontWeight="700"
          fill="var(--text-primary)" fontFamily="var(--font)">{value}</text>
      </svg>
      <div className="gauge-label">{label}</div>
    </div>
  );
}

const GAUGE_SIGNALS = [
  { key: 'cost',    label: 'Cost budget' },
  { key: 'speed',   label: 'Latency need' },
  { key: 'context', label: 'Context len.' },
  { key: 'quality', label: 'Quality tier' },
] as const;

const ChatView: React.FC<ChatViewProps> = ({
  t,
  models,
  conversationId,
  onNewConversation,
  onSelectConversation,
  activeWorkspace = null,
  onSetActiveWorkspace,
  visible = true,
}) => {
  // ── Core chat state ─────────────────────────────────────────────────────────
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [configuredKeys, setConfiguredKeys] = useState<Record<string, string>>({});
  const [input, setInput] = useState('');
  const [phase, setPhase] = useState<StreamPhase>('idle');
  const [trace, setTrace] = useState<RoutingDecision | null>(null);
  const [stream, setStream] = useState('');
  const [liveTok, setLiveTok] = useState(0);
  const [liveCost, setLiveCost] = useState(0);
  const [showInspector, setShowInspector] = useState(true);
  const [connectorConfig, setConnectorConfig] = useState<ConnectorConfig | null>(null);
  // Workspace selector modal
  const [showWsModal, setShowWsModal] = useState(false);
  const [wsList, setWsList] = useState<Workspace[]>([]);
  // Memory injection toggle (per-session, not persisted)
  const [injectMemory, setInjectMemory] = useState(true);
  // Last injected memory preview (shown in inspector)
  const [lastMemorySnippet, setLastMemorySnippet] = useState<string | null>(null);
  // Attach files panel
  const [attachPanelOpen, setAttachPanelOpen]     = useState(false);
  const [wsFiles, setWsFiles]                     = useState<WorkspaceFile[]>([]);
  const [attachUploading, setAttachUploading]     = useState(false);
  const [attachUploadError, setAttachUploadError] = useState('');
  const attachPanelRef   = useRef<HTMLDivElement>(null);
  const attachFileInputRef = useRef<HTMLInputElement>(null);
  // MCP per-conversation
  const [mcpPopoverOpen, setMcpPopoverOpen]           = useState(false);
  const [mcpServers, setMcpServers]                   = useState<McpServer[]>([]);
  const [mcpStatusMap, setMcpStatusMap]               = useState<Record<string, McpServerStatus>>({});
  const [mcpWorkspaceState, setMcpWorkspaceState]     = useState<Record<string, boolean>>({});
  const [mcpConvOverride, setMcpConvOverride]         = useState<Record<string, boolean>>({});
  const mcpPopoverRef = useRef<HTMLDivElement>(null);
  // Auto-summarize state
  const [summaryLoadingIdx, setSummaryLoadingIdx] = useState<number | null>(null);
  const [summarySuccessIdx, setSummarySuccessIdx] = useState<number | null>(null);
  const [summaryDupeIdx, setSummaryDupeIdx] = useState<number | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  // ── UI visibility & sizing ──────────────────────────────────────────────────
  const [showConvList, setShowConvList] = useState(
    () => localStorage.getItem('showConvList') !== 'false'
  );
  const [convWidth, setConvWidth] = useState(() => {
    const saved = localStorage.getItem('convWidth');
    return saved ? parseInt(saved, 10) : 200;
  });
  const convWidthRef = useRef(convWidth);
  convWidthRef.current = convWidth;

  // ── Rename / delete state ───────────────────────────────────────────────────
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');

  // ── App settings ────────────────────────────────────────────────────────────
  const [settings, setSettings] = useState<Partial<AppSettings>>({});
  const [manualModel, setManualModel] = useState<LLMProviderType | null>(null);

  // ── Budget tracking ─────────────────────────────────────────────────────────
  const [monthlySpend, setMonthlySpend] = useState(0);

  // ── Refs ────────────────────────────────────────────────────────────────────
  const scrollRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cleanupRef = useRef<Array<() => void>>([]);
  const streamTextRef = useRef('');
  const activeStreamIdRef = useRef<string | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // ── Load on mount and whenever the chat view becomes visible ────────────────
  // Settings must be re-fetched each time the user navigates back from Config,
  // otherwise stale enabledModels would include models the user just disabled.
  useEffect(() => {
    if (!visible || !window.llmApi) return;
    window.llmApi.getApiKeys().then(setConfiguredKeys).catch(() => {});
    window.llmApi.getSettings().then(setSettings).catch(() => {});
    window.llmApi.getConnectorConfig().then(setConnectorConfig).catch(() => {});
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshBudget = useCallback(() => {
    if (!window.llmApi) return;
    window.llmApi.getUsage().then((records) => {
      setMonthlySpend(records.reduce((s, r) => s + r.costUsd, 0));
    }).catch(() => {});
  }, []);

  useEffect(() => { refreshBudget(); }, [refreshBudget]);

  // ── Workspace files: reload when active workspace changes ───────────────────
  useEffect(() => {
    if (!activeWorkspace?.id || !window.llmApi) { setWsFiles([]); return; }
    window.llmApi.listWorkspaceFiles(activeWorkspace.id).then(setWsFiles).catch(() => setWsFiles([]));
    setAttachPanelOpen(false); // close panel on workspace switch
  }, [activeWorkspace?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close attach panel on click outside
  useEffect(() => {
    if (!attachPanelOpen) return;
    const handler = (e: MouseEvent) => {
      if (attachPanelRef.current && !attachPanelRef.current.contains(e.target as Node)) {
        setAttachPanelOpen(false);
        setAttachUploadError('');
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [attachPanelOpen]);

  // Load MCP registry on mount + keep it fresh via event subscription.
  // ChatView stays always-mounted so the registry may have changed since
  // first load (e.g. user added a server in Config → MCP then came back).
  const refreshMcpRegistry = useCallback(() => {
    if (!window.llmApi?.getMcpRegistry) return;
    window.llmApi.getMcpRegistry().then(setMcpServers).catch(() => {});
  }, []);

  useEffect(() => {
    if (!window.llmApi?.getMcpRegistry) return;
    // Initial load
    refreshMcpRegistry();
    window.llmApi.listMcpStatus().then((statuses) => {
      const map: Record<string, McpServerStatus> = {};
      for (const s of statuses) map[s.id] = s.status;
      setMcpStatusMap(map);
    }).catch(() => {});

    const unsub = window.llmApi?.onMcpEvent?.((e: McpEvent) => {
      if (e.type === 'status-change' && e.status) {
        setMcpStatusMap((prev) => ({ ...prev, [e.serverId]: e.status! }));
        // Re-fetch the full registry whenever a new status-change arrives.
        // This handles the case where the user adds a server in Config while
        // Chat is already mounted — the connection attempt fires a status-change
        // which triggers a registry refresh so the server appears in the popover.
        setMcpServers((prev) => {
          const isNewServer = !prev.some((s) => s.id === e.serverId);
          if (isNewServer) {
            window.llmApi?.getMcpRegistry?.().then(setMcpServers).catch(() => {});
          }
          return prev;
        });
      }
    });
    return unsub ?? undefined;
  }, [refreshMcpRegistry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload workspace MCP state when active workspace changes
  useEffect(() => {
    if (!activeWorkspace?.id || !window.llmApi?.getWorkspaceMcpState) { setMcpWorkspaceState({}); return; }
    window.llmApi.getWorkspaceMcpState(activeWorkspace.id).then(setMcpWorkspaceState).catch(() => {});
    setMcpConvOverride({});
    setMcpPopoverOpen(false);
  }, [activeWorkspace?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close MCP popover on click outside
  useEffect(() => {
    if (!mcpPopoverOpen) return;
    const handler = (e: MouseEvent) => {
      if (mcpPopoverRef.current && !mcpPopoverRef.current.contains(e.target as Node)) {
        setMcpPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [mcpPopoverOpen]);

  // ── Load messages when conversationId changes ───────────────────────────────
  useEffect(() => {
    setMessages([]);
    setTrace(null);
    setStream('');
    setPhase('idle');
    streamTextRef.current = '';
    activeStreamIdRef.current = null;
    if (!window.llmApi) return;
    window.llmApi.getMessages(conversationId).then((stored: StoredMessage[]) => {
      setMessages(stored.map(m => ({
        role: m.role as ChatRole,
        text: m.content,
        model: m.modelId ?? undefined,
        category: m.category ?? undefined,
        tokensIn: m.tokensIn,
        tokensOut: m.tokensOut,
        cost: m.costUsd,
      })));
    }).catch(() => {});
  }, [conversationId]);

  const refreshConversations = useCallback(() => {
    if (!window.llmApi) return;
    window.llmApi.listConversations(activeWorkspace?.id ?? undefined).then(setConversations).catch(() => {});
  }, [activeWorkspace?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    refreshConversations();
  }, [conversationId, refreshConversations, activeWorkspace?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-refresh sidebar when proxy completes a request
  useEffect(() => {
    if (!window.llmApi?.onProxyEvent) return;
    return window.llmApi.onProxyEvent((e) => {
      if (e.type === 'done') setTimeout(() => refreshConversations(), 400);
    });
  }, [refreshConversations]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, stream, phase]);

  useEffect(() => () => {
    timersRef.current.forEach(clearTimeout);
    cleanupRef.current.forEach((fn) => fn());
  }, []);

  // ── Available models (filtered by configured keys + enabledModels setting) ────
  const configuredProviderKeys = new Set(
    Object.entries(configuredKeys)
      .filter(([, v]) => v !== '')
      .map(([k]) => k)
  );

  const availableModels: ModelDef[] = models
    .filter(m => configuredProviderKeys.has(m.providerKey))
    .filter(m => settings.enabledModels ? settings.enabledModels[m.id] !== false : true);

  // Effective model for manual routing: explicit pick or first available
  const effectiveManualModel: string | null = manualModel ?? (availableModels[0]?.id ?? null);

  // ── Budget ──────────────────────────────────────────────────────────────────
  const budgetCap = settings.monthlyBudgetUsd ?? 200;
  const alertPct  = settings.alertThresholdPct ?? 80;
  const spendPct  = budgetCap > 0 ? (monthlySpend / budgetCap) * 100 : 0;
  const showAlert = spendPct >= alertPct && spendPct < 100;
  const showHard  = spendPct >= 100;

  // ── Session totals ──────────────────────────────────────────────────────────
  const sessionTokens = messages.reduce((s, m) => s + (m.tokensIn ?? 0) + (m.tokensOut ?? 0), 0);
  const sessionCost   = messages.reduce((s, m) => s + (m.cost ?? 0), 0);

  // ── Cancel active stream ────────────────────────────────────────────────────
  const cancelActiveStream = useCallback(() => {
    timersRef.current.forEach(clearTimeout);
    cleanupRef.current.forEach((fn) => fn());
    timersRef.current = [];
    cleanupRef.current = [];
    if (activeStreamIdRef.current && window.llmApi) {
      window.llmApi.cancelStream(activeStreamIdRef.current);
    }
    activeStreamIdRef.current = null;
    streamTextRef.current = '';
    setPhase('idle');
    setStream('');
  }, []);

  // ── Attach file handlers ────────────────────────────────────────────────────
  const handleAttachFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeWorkspace || !window.llmApi) return;
    e.target.value = '';
    setAttachUploadError('');
    const MAX_SIZE = 25 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      setAttachUploadError(`"${file.name}" exceeds the 25 MB limit.`);
      return;
    }
    const ext = file.name.split('.').pop()?.toLowerCase() as 'md' | 'txt' | 'csv' | undefined;
    if (!ext || !['md', 'txt', 'csv'].includes(ext)) {
      setAttachUploadError('Only .md, .txt, and .csv files are supported.');
      return;
    }
    setAttachUploading(true);
    try {
      const rawText = await file.text();
      const result = await window.llmApi.uploadWorkspaceFile(activeWorkspace.id, file.name, rawText, ext);
      if (result.ok && result.file) {
        setWsFiles(prev => [...prev, result.file!]);
      } else {
        setAttachUploadError(result.error ?? 'Upload failed.');
      }
    } catch (err) {
      setAttachUploadError((err as Error).message || 'Upload failed.');
    } finally {
      setAttachUploading(false);
    }
  }, [activeWorkspace]);

  const handleAttachToggle = useCallback(async (f: WorkspaceFile) => {
    if (!window.llmApi) return;
    await window.llmApi.toggleWorkspaceFile(f.id, !f.enabled).catch(() => {});
    setWsFiles(prev => prev.map(x => x.id === f.id ? { ...x, enabled: !x.enabled } : x));
  }, []);

  const handleAttachDelete = useCallback(async (f: WorkspaceFile) => {
    if (!window.llmApi) return;
    await window.llmApi.deleteWorkspaceFile(f.id).catch(() => {});
    setWsFiles(prev => prev.filter(x => x.id !== f.id));
  }, []);

  // ── Send ────────────────────────────────────────────────────────────────────
  const send = useCallback(async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q || phase !== 'idle' || showHard) return;

    cancelActiveStream();
    setInput('');
    setMessages((m) => [...m, { role: 'user', text: q }]);

    // Determine routing decision
    let tr: RoutingDecision;
    const activeModels = availableModels.length > 0 ? availableModels : undefined;

    if (settings.autoRoute === false && effectiveManualModel) {
      tr = {
        category: 'Manual', catIcon: 'target',
        signals: { task: 'Manual', cost: 0.5, speed: 0.5, context: 0.5, quality: 0.5 },
        ranked: [{ id: effectiveManualModel, score: 100, conf: 100, reasons: ['manually selected'] }],
      };
    } else {
      const engine = settings.decisionEngine ?? 'hybrid';

      if (engine === 'rules') {
        // Pure rule-based: fall back to empty ranked if no rule matches
        const rulesResult = evaluateRules(q, settings.routingRules ?? [], activeModels);
        tr = rulesResult ?? { ...classify(q, activeModels), ranked: [] };
        if (!rulesResult) {
          // No rule matched — inform user
          setMessages(m => [...m, { role: 'assistant', text: '⚠️ No routing rule matched this message. Add a matching rule in Configuration → AI config → Routing Strategy, or switch to Hybrid mode.' }]);
          setPhase('idle');
          setTrace(null);
          return;
        }
      } else if (engine === 'classifier' && settings.classifierModelId && window.llmApi) {
        // LLM-based classifier
        setPhase('classifying');
        const candidates = (activeModels ?? []).map(m => ({ id: m.id, name: m.name, strengths: m.strengths }));
        let classifiedId: string | null = null;
        try {
          classifiedId = await window.llmApi.classifyRoute(q, settings.classifierModelId, candidates);
        } catch { /* fall through to classify() */ }

        if (classifiedId) {
          const base = classify(q, activeModels);
          const isFirst = { id: classifiedId as import('../../lib/types').LLMProviderType, score: 100, conf: 95, reasons: ['classifier selected'] };
          const rest = base.ranked.filter(r => r.id !== classifiedId);
          tr = { ...base, ranked: [isFirst, ...rest] };
        } else {
          tr = classify(q, activeModels); // fallback
        }
      } else if (engine === 'hybrid') {
        // Rules first, then classifier (or heuristic)
        const rulesResult = evaluateRules(q, settings.routingRules ?? [], activeModels);
        if (rulesResult) {
          tr = rulesResult;
        } else if (settings.classifierModelId && window.llmApi) {
          const candidates = (activeModels ?? []).map(m => ({ id: m.id, name: m.name, strengths: m.strengths }));
          let classifiedId: string | null = null;
          try {
            classifiedId = await window.llmApi.classifyRoute(q, settings.classifierModelId, candidates);
          } catch { /* fall through */ }
          if (classifiedId) {
            const base = classify(q, activeModels);
            const isFirst = { id: classifiedId as import('../../lib/types').LLMProviderType, score: 100, conf: 95, reasons: ['classifier selected'] };
            const rest = base.ranked.filter(r => r.id !== classifiedId);
            tr = { ...base, ranked: [isFirst, ...rest] };
          } else {
            tr = classify(q, activeModels);
          }
        } else {
          tr = classify(q, activeModels);
        }
      } else {
        // Default: heuristic classifier
        tr = classify(q, activeModels);
      }
    }

    setTrace(tr);
    streamTextRef.current = '';
    setStream('');
    setLiveTok(0);
    setLiveCost(0);
    setPhase('classifying');

    if (tr.ranked.length === 0) {
      setMessages((m) => [...m, {
        role: 'assistant',
        text: '⚠️ No models available. Please configure at least one API key in Configuration.',
      }]);
      setPhase('idle');
      setTrace(null);
      return;
    }

    const top = tr.ranked[0];
    const model = modelById(models, top.id) ?? MODEL_SEEDS.find(m => m.id === top.id) ?? models[0];

    // Load workspace memory + active files before dispatching
    let systemPrompt: string | undefined;
    if (activeWorkspace?.path && injectMemory && window.llmApi) {
      try {
        const memory = await window.llmApi.getWorkspaceMemory(activeWorkspace.path);
        if (memory.trim()) {
          systemPrompt = `You are working within the "${activeWorkspace.name}" workspace.\n\n## Workspace Memory\n${memory}`;
          setLastMemorySnippet(memory.slice(0, 120) + (memory.length > 120 ? '…' : ''));
        } else {
          setLastMemorySnippet(null);
        }
      } catch { setLastMemorySnippet(null); }

      // Append enabled workspace files to systemPrompt
      try {
        const files = await window.llmApi.listWorkspaceFiles(activeWorkspace.id);
        const active = files.filter(f => f.enabled);
        if (active.length > 0) {
          const filesSection = active
            .map(f => `### ${f.filename}\n${f.content}`)
            .join('\n\n---\n\n');
          systemPrompt = (systemPrompt ?? `You are working within the "${activeWorkspace.name}" workspace.`)
            + `\n\n## Workspace Files\n${filesSection}`;
        }
      } catch { /* non-fatal */ }
    } else {
      setLastMemorySnippet(null);
    }

    // Phase 1.5: connector decision
    const connectorCheck = decideConnectors(q, tr);
    tr = { ...tr, connectorCheck };

    // Phase 1.6: MCP server selection
    const mcpCheck = decideMcp(q, mcpServers, mcpWorkspaceState, mcpConvOverride);
    tr = { ...tr, mcpCheck };
    setTrace({ ...tr });

    if (
      connectorCheck.needsConnector &&
      connectorCheck.connector === 'webcrawler' &&
      settings.dataCrawlerEnabled &&
      window.llmApi
    ) {
      setPhase('crawling');
      try {
        const result = await window.llmApi.connectorRun({
          connector: 'webcrawler',
          action: 'crawl',
          params: { query: connectorCheck.query ?? q, maxUrls: 50 },
          workspacePath: activeWorkspace?.path,
        });
        if (result.ok && result.output) {
          const crawlSection = `\n\n## Retrieved Web Context\n${result.output}`;
          systemPrompt = (systemPrompt ?? '') + crawlSection;
          // Persist crawl summary to workspace memory
          if (activeWorkspace?.path && window.llmApi) {
            try {
              const existing = await window.llmApi.getWorkspaceMemory(activeWorkspace.path);
              const ts = new Date().toISOString();
              const block = `\n\n## Web Crawl (${ts})\n${result.output}`;
              await window.llmApi.setWorkspaceMemory(activeWorkspace.path, existing + block);
            } catch { /* non-fatal */ }
          }
        }
      } catch { /* degrade gracefully — chat continues without web context */ }
    }

    if (window.llmApi) {
      const streamId = crypto.randomUUID();
      const userMessageId = crypto.randomUUID();
      activeStreamIdRef.current = streamId;

      timersRef.current.push(setTimeout(() => setPhase('routing'), 900));
      timersRef.current.push(setTimeout(() => {
        setPhase('streaming');

        const offToken = window.llmApi.onToken((id, token) => {
          if (id !== streamId) return;
          streamTextRef.current += token;
          setStream((s) => s + token);
          setLiveTok((tok) => tok + 1);
          setLiveCost((c) => c + (model.outPrice / 1_000_000));
          // When tokens arrive after a tool call, restore streaming phase
          // so the bubble stays visible (tool-calling phase hides the bubble)
          setPhase((p) => (p === 'tool-calling' ? 'streaming' : p));
        });

        // Tool-call event: model is invoking an MCP tool
        const offToolCall = window.llmApi.onToolCall?.((id, tool) => {
          if (id !== streamId) return;
          // Append a visible notice to the stream — keep in streaming phase
          // so the bubble stays on screen while the tool executes
          const notice = `\n\n🔧 Calling **${tool.toolName}** via ${tool.serverName}…\n\n`;
          streamTextRef.current += notice;
          setStream((s) => s + notice);
          // Set tool-calling phase only for the indicator; bubble shows for both phases
          setPhase('tool-calling');
        });

        const offEnd = window.llmApi.onStreamEnd((id, usage) => {
          if (id !== streamId) return;
          offToken(); offToolCall?.(); offEnd(); offErr();
          activeStreamIdRef.current = null;

          const finalText = streamTextRef.current;
          streamTextRef.current = '';

          const finalCost = calcCostDyn(models, top.id, usage.tokensIn, usage.tokensOut);
          setMessages((m) => [...m, {
            role: 'assistant' as ChatRole,
            model: top.id,
            category: tr.category,
            text: finalText,
            tokensIn: usage.tokensIn,
            tokensOut: usage.tokensOut,
            cost: finalCost,
            ttft: model.ttft,
            conf: top.conf,
          }]);
          setPhase('idle');
          setStream('');
          refreshConversations();
          refreshBudget();
        });

        const offErr = window.llmApi.onStreamError((id, err) => {
          if (id !== streamId) return;
          offToken(); offToolCall?.(); offEnd(); offErr();
          activeStreamIdRef.current = null;
          streamTextRef.current = '';
          setMessages((m) => [...m, { role: 'assistant' as ChatRole, text: `⚠️ ${err}` }]);
          setPhase('idle');
          setStream('');
        });

        cleanupRef.current = [offToken, offEnd, offErr, ...(offToolCall ? [offToolCall] : [])];

        const historyMessages = [...messages, { role: 'user' as ChatRole, text: q }].map(m => ({
          role: m.role,
          content: m.text,
        }));

        // Build MCP tool definitions from enabled servers
        const mcpTools = settings.mcpEnabled
          ? mcpServers
              .filter((s) => {
                const isEnabled = mcpConvOverride[s.id] ?? mcpWorkspaceState[s.id] ?? s.enabledGlobal;
                return isEnabled && s.enabledGlobal && (s.toolsCache?.length ?? 0) > 0;
              })
              .flatMap((s) =>
                (s.toolsCache ?? []).map((t) => ({
                  serverId:    s.id,
                  serverName:  s.name,
                  name:        t.name,
                  description: t.description,
                  inputSchema: t.inputSchema,
                }))
              )
          : [];

        window.llmApi.streamChat({
          id: streamId,
          conversationId,
          userMessageId,
          modelId: top.id,
          messages: historyMessages,
          maxTokens: 2048,
          systemPrompt,
          workspaceId: activeWorkspace?.id,
          mcpTools: mcpTools.length > 0 ? mcpTools : undefined,
        });
      }, 1700));

    } else {
      // Browser preview / simulated mode
      const fakeReplies: Record<string, string> = {
        'Code': "Here's a clean implementation:\n\n```python\ndef solve(data):\n    return sorted(set(data))\n```\n\nIt dedupes and sorts in one pass — O(n log n).",
        'Long-context': 'Summary: Sections 3 & 7 carry the most risk — auto-renewal and uncapped indemnity. Want me to draft redlines?',
        'Writing': 'Here\'s a draft:\n\nSubject: Out of office\n\nThanks for your note — I\'m away until Monday. For urgent matters, please reach Sam.',
        'Reasoning': "Let's reason through it. Three viable approaches; weighing cost and accuracy, the middle option wins.",
        'Quick chat': `${model.short} here. Short answer: yes, and here's the key detail.`,
        'General chat': "Good question. A few directions worth considering — happy to go deeper.",
        'Vision': "The image shows an upward-trending line chart with a mid-section dip. Want me to estimate the scale?",
        'Manual': `${model.short} responding. Here's my answer to your request.`,
      };
      const reply = fakeReplies[tr.category] ?? fakeReplies['General chat'];

      timersRef.current.push(setTimeout(() => setPhase('routing'), 900));
      timersRef.current.push(setTimeout(() => {
        setPhase('streaming');
        let i = 0;
        const tokIn = Math.max(8, Math.round(q.length / 4));
        const step = () => {
          i += Math.max(2, Math.round(model.tps / 18));
          const slice = reply.slice(0, i);
          setStream(slice);
          const tokOut = Math.round(slice.length / 4);
          setLiveTok(tokIn + tokOut);
          setLiveCost(calcCostDyn(models, top.id, tokIn, tokOut));
          if (i < reply.length) {
            timersRef.current.push(setTimeout(step, 26));
          } else {
            const tokOutF = Math.round(reply.length / 4);
            setMessages((m) => [...m, {
              role: 'assistant' as ChatRole,
              model: top.id,
              category: tr.category,
              text: reply,
              tokensIn: tokIn,
              tokensOut: tokOutF,
              cost: calcCostDyn(models, top.id, tokIn, tokOutF),
              ttft: model.ttft,
              conf: top.conf,
            }]);
            setPhase('idle');
            setStream('');
          }
        };
        step();
      }, 1700));
    }
  }, [input, phase, messages, configuredKeys, conversationId, refreshConversations, cancelActiveStream,
      settings, effectiveManualModel, availableModels, showHard, refreshBudget, models]);

  // ── Rename handlers ─────────────────────────────────────────────────────────
  const startRename = (id: string, title: string) => {
    setRenamingId(id);
    setRenameVal(title);
  };

  const commitRename = async (id: string) => {
    const title = renameVal.trim();
    if (title && window.llmApi) {
      await window.llmApi.renameConversation(id, title);
      refreshConversations();
    }
    setRenamingId(null);
  };

  const handleDelete = async (id: string) => {
    if (!window.llmApi) return;
    if (!window.confirm('Delete this conversation? This cannot be undone.')) return;
    await window.llmApi.deleteConversation(id);
    refreshConversations();
    if (id === conversationId) onNewConversation();
  };

  // ── Copy a message to the clipboard ─────────────────────────────────────────
  const handleCopyMessage = async (text: string, idx: number) => {
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(c => (c === idx ? null : c)), 1500);
  };

  // ── Edit prompt & regenerate (ChatGPT-style) ────────────────────────────────
  // Loads the user prompt that produced this response back into the composer and
  // drops that turn onward — both in-memory and in the persisted DB.
  const handleEditFromResponse = (assistantIdx: number) => {
    if (phase !== 'idle') return;
    const userIdx = assistantIdx - 1;
    if (userIdx < 0 || messages[userIdx]?.role !== 'user') return;
    const prompt = messages[userIdx].text;
    window.llmApi?.truncateMessages(conversationId, userIdx).catch(() => {});
    setMessages(m => m.slice(0, userIdx));
    setInput(prompt);
    setTrace(null);
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  // ── Auto-summarize to workspace memory ──────────────────────────────────────
  const handleSummarizeToMemory = useCallback(async (msgIdx: number) => {
    if (!activeWorkspace || !window.llmApi) return;

    const startIdx = Math.max(0, msgIdx - 4);
    const endIdx = msgIdx;

    setSummaryLoadingIdx(msgIdx);
    try {
      const existing = await window.llmApi.getWorkspaceMemory(activeWorkspace.path);

      // Deduplicate: parse existing auto-summary headers to check if this range is already covered
      // Header pattern: ## Auto-summary (yyyy-mm-ddThh:mi:ss, from message X to Y)
      const rangeRegex = /## Auto-summary \([^,]+, from message (\d+) to (\d+)\)/g;
      let m: RegExpExecArray | null;
      while ((m = rangeRegex.exec(existing)) !== null) {
        const from0 = parseInt(m[1]) - 1; // convert stored 1-based to 0-based
        const to0   = parseInt(m[2]) - 1;
        if (from0 <= startIdx && to0 >= endIdx) {
          // This range is already fully covered — don't duplicate
          setSummaryDupeIdx(msgIdx);
          setTimeout(() => setSummaryDupeIdx(null), 3000);
          return;
        }
      }

      const slice = messages.slice(startIdx, endIdx + 1);
      const convoText = slice
        .map((m2, si) => {
          const isLast = si === slice.length - 1;
          // Include the full text of the final assistant answer; truncate context messages
          const text = isLast ? m2.text : m2.text.slice(0, 400);
          return `${m2.role === 'user' ? 'User' : 'Assistant'}: ${text}`;
        })
        .join('\n\n');
      const prompt = `Summarize this conversation excerpt in 2-3 concise sentences, capturing key facts and context for a workspace memory:\n\n${convoText}`;

      const topModel = availableModels[0];
      if (!topModel) return;
      const summary = await window.llmApi.summarizeText(prompt, topModel.id);
      if (!summary) return;

      // ISO datetime + 1-based message range as "id"
      const isoTs = new Date().toISOString().slice(0, 19);  // yyyy-mm-ddThh:mi:ss
      const header = `## Auto-summary (${isoTs}, from message ${startIdx + 1} to ${endIdx + 1})`;

      const updated = existing.trim()
        ? `${existing.trim()}\n\n${header}\n${summary}`
        : `${header}\n${summary}`;

      await window.llmApi.setWorkspaceMemory(activeWorkspace.path, updated);
      setSummarySuccessIdx(msgIdx);
      setTimeout(() => setSummarySuccessIdx(null), 3000);
    } catch { /* silent */ } finally {
      setSummaryLoadingIdx(null);
    }
  }, [activeWorkspace, messages, availableModels]);

  // ── Conv sidebar resize ─────────────────────────────────────────────────────
  const handleSidebarResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = convWidthRef.current;
    const onMove = (ev: PointerEvent) => {
      const w = Math.max(140, Math.min(320, startW + ev.clientX - startX));
      setConvWidth(w);
    };
    const onUp = () => {
      localStorage.setItem('convWidth', String(convWidthRef.current));
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  };

  const compact = t.chatLayout === 'compact';

  // ── Connector context value ─────────────────────────────────────────────────
  const enabledConnectors = new Set<string>(
    connectorConfig
      ? (Object.keys(connectorConfig) as Array<keyof ConnectorConfig>)
          .filter(k => connectorConfig[k].enabled)
      : []
  );

  const handleRunCode = useCallback(async (
    connector: string,
    action: string,
    params: Record<string, unknown>,
  ): Promise<ConnectorResult> => {
    if (!window.llmApi) return { ok: false, error: 'Not running in Electron' };
    return window.llmApi.connectorRun({
      connector: connector as 'file' | 'powershell' | 'bash' | 'html' | 'python',
      action,
      params,
      workspacePath: activeWorkspace?.path,
    });
  }, [activeWorkspace?.path]);

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <McpContext.Provider value={{
      servers: mcpServers,
      statusMap: mcpStatusMap,
      workspaceState: mcpWorkspaceState,
      conversationOverride: mcpConvOverride,
      setConversationOverride: (id, enabled) => setMcpConvOverride((prev) => ({ ...prev, [id]: enabled })),
    }}>
    <ConnectorContext.Provider value={{
      enabledConnectors,
      workspacePath: activeWorkspace?.path,
      onRunCode: handleRunCode,
    }}>
    <div className="page">
      {/* Workspace selector modal */}
      {showWsModal && (
        <div className="ws-modal-overlay" onClick={() => setShowWsModal(false)}>
          <div className="ws-modal" onClick={e => e.stopPropagation()}>
            <div className="ws-modal-head">
              <span>Select workspace</span>
              <button className="btn subtle btn-icon" onClick={() => setShowWsModal(false)}>
                <Icon name="x" size={14} />
              </button>
            </div>
            <div className="ws-modal-list">
              {onSetActiveWorkspace && (
                <button className={'ws-modal-item' + (!activeWorkspace ? ' ws-modal-active' : '')}
                  onClick={() => { onSetActiveWorkspace(null); setShowWsModal(false); }}>
                  <Icon name="x" size={13} style={{ color: 'var(--text-tertiary)' }} />
                  <div><div className="ws-modal-name">No workspace</div></div>
                  {!activeWorkspace && <Icon name="check" size={13} style={{ color: 'var(--success)' }} />}
                </button>
              )}
              {wsList.length === 0 && (
                <div className="ws-modal-empty">No workspaces yet. Create one in the Workspace page (Ctrl+Shift+W).</div>
              )}
              {wsList.map(ws => (
                <button key={ws.id}
                  className={'ws-modal-item' + (activeWorkspace?.id === ws.id ? ' ws-modal-active' : '')}
                  onClick={() => { onSetActiveWorkspace?.(ws); setShowWsModal(false); }}>
                  <Icon name="folder" size={13} style={{ flex: '0 0 auto', color: 'var(--text-secondary)' }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="ws-modal-name">{ws.name}</div>
                    <div className="ws-modal-path">{ws.path}</div>
                  </div>
                  {activeWorkspace?.id === ws.id && <Icon name="check" size={13} style={{ color: 'var(--success)', flex: '0 0 auto' }} />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Top bar */}
      <div className="chat-topbar">
        <div className="ct-left">
          <button
            className="btn subtle btn-icon"
            title={showConvList ? 'Hide conversations' : 'Show conversations'}
            onClick={() => {
              const v = !showConvList;
              setShowConvList(v);
              localStorage.setItem('showConvList', String(v));
            }}
            style={{ color: showConvList ? 'var(--accent)' : undefined }}
          >
            <Icon name="history" size={15} />
          </button>
          <h2 className="ct-title">
            {conversations.find(c => c.id === conversationId)?.title ?? 'New conversation'}
          </h2>
          <span className="pill accent">
            {settings.autoRoute === false
              ? <><Icon name="target" size={12} /> Manual</>
              : <><Icon name="spark" size={12} /> Auto-route</>
            }
          </span>
          <button
            className="ws-pill"
            title={activeWorkspace ? `Workspace: ${activeWorkspace.name} — click to change` : 'No workspace — click to select'}
            onClick={() => {
              window.llmApi?.listWorkspaces().then(setWsList).catch(() => {});
              setShowWsModal(true);
            }}
          >
            <Icon name="folder" size={11} />
            {activeWorkspace ? activeWorkspace.name : 'No workspace'}
          </button>
        </div>
        <div className="ct-right">
          <button
            className={'btn subtle btn-icon' + (showInspector ? ' inspector-btn-active' : '')}
            title={showInspector ? 'Hide routing inspector' : 'Show routing inspector'}
            onClick={() => setShowInspector(v => !v)}
            style={{ color: showInspector ? 'var(--accent)' : undefined }}
          >
            <Icon name="route" size={15} />
          </button>
          {phase !== 'idle' && (
            <button
              className="btn subtle"
              style={{ fontSize: 12, height: 28 }}
              onClick={cancelActiveStream}
            >
              Cancel
            </button>
          )}
          <span className="ct-hint">
            {messages.some(m => m.cost != null)
              ? `${sessionTokens.toLocaleString()} tok · ${fmtCost(sessionCost)}`
              : settings.autoRoute === false
                ? 'Manual model selection'
                : 'Router picks the model per message'}
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="chat-body layout-inspector">
        {/* Conversation sidebar */}
        {showConvList && (
          <aside
            className="conv-sidebar"
            style={{ '--conv-w': convWidth + 'px' } as React.CSSProperties}
          >
            <button className="btn accent conv-new-btn" onClick={onNewConversation}>
              <Icon name="plus" size={14} /> New chat
            </button>
            <div className="conv-list">
              {conversations.length === 0 && (
                <div className="conv-empty">No saved conversations yet. Start chatting!</div>
              )}
              {conversations.map(c => {
                const isProxy = c.title.startsWith('[Proxy]');
                // Strip "[Proxy] " prefix for display; keep original for tooltip
                const displayTitle = isProxy ? c.title.replace(/^\[Proxy\]\s*/, '') : c.title;
                return (
                <button
                  key={c.id}
                  className={'conv-item' + (c.id === conversationId ? ' active' : '') + (isProxy ? ' conv-item-proxy' : '')}
                  onClick={() => {
                    if (renamingId === c.id) return;
                    onSelectConversation(c.id);
                  }}
                  title={c.title}
                >
                  <Icon name={isProxy ? 'proxy' : 'chat'} size={12} style={{ flex: '0 0 auto', color: isProxy ? 'var(--accent)' : undefined }} />

                  {renamingId === c.id ? (
                    <input
                      className="conv-rename-input"
                      value={renameVal}
                      onChange={e => setRenameVal(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') commitRename(c.id);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      onBlur={() => commitRename(c.id)}
                      onClick={e => e.stopPropagation()}
                      autoFocus
                    />
                  ) : (
                    <span className="conv-title">{displayTitle}</span>
                  )}

                  <span className="conv-time">{fmtRelTime(c.updatedAt)}</span>

                  {c.lastModel && modelById(models, c.lastModel) && (
                    <span
                      className="conv-route-dot"
                      style={{ background: modelById(models, c.lastModel)?.color ?? 'var(--text-tertiary)' }}
                      title={`${modelById(models, c.lastModel)?.short ?? c.lastModel} · ${c.lastCategory ?? ''}`}
                    />
                  )}

                  <span className="conv-actions" onClick={e => e.stopPropagation()}>
                    <button
                      className="conv-action-btn"
                      title="Rename"
                      onClick={() => startRename(c.id, c.title)}
                    >
                      <Icon name="edit" size={11} />
                    </button>
                    <button
                      className="conv-action-btn del"
                      title="Delete"
                      onClick={() => handleDelete(c.id)}
                    >
                      <Icon name="trash" size={11} />
                    </button>
                  </span>
                </button>
                );
              })}
            </div>
            <div className="sidebar-resize-handle" onPointerDown={handleSidebarResizePointerDown} />
          </aside>
        )}

        {/* Main chat column */}
        <div className="chat-col">
          <div className="chat-scroll scroll" ref={scrollRef}>
            <div className={'chat-stream' + (compact ? ' compact' : '')}>
              {messages.length === 0 && phase === 'idle' && (
                <div style={{ textAlign: 'center', color: 'var(--text-tertiary)', paddingTop: 60, fontSize: 14 }}>
                  <Icon name="chat" size={36} style={{ opacity: 0.3, display: 'block', margin: '0 auto 12px' }} />
                  Start a new conversation
                </div>
              )}

              {messages.map((msg, i) => (
                <div key={i} className={'msg ' + msg.role}>
                  {msg.role === 'assistant' && (
                    <div className="msg-head">
                      {msg.model && <ModelTag id={msg.model} size="lg" />}
                      {msg.category && (
                        <span className="msg-cat">
                          <Icon name="filter" size={11} /> {msg.category}
                        </span>
                      )}
                      {msg.cost != null && (
                        <span className="msg-cost">
                          {fmtCost(msg.cost)} · {(msg.tokensIn ?? 0) + (msg.tokensOut ?? 0)} tok
                        </span>
                      )}
                      <button
                        className={'msg-action-btn' + (copiedIdx === i ? ' copied' : '')}
                        title="Copy message"
                        onClick={() => handleCopyMessage(msg.text, i)}
                      >
                        <Icon name={copiedIdx === i ? 'check' : 'copy'} size={11} />
                      </button>
                      {messages[i - 1]?.role === 'user' && (
                        <button
                          className="msg-action-btn"
                          title="Edit prompt & regenerate"
                          disabled={phase !== 'idle'}
                          onClick={() => handleEditFromResponse(i)}
                        >
                          <Icon name="edit" size={11} />
                        </button>
                      )}
                      {activeWorkspace && (
                        <button
                          className={
                            'msg-summarize-btn' +
                            (summarySuccessIdx === i ? ' success' : '') +
                            (summaryDupeIdx === i ? ' dupe' : '')
                          }
                          title={
                            summaryDupeIdx === i
                              ? 'Already in workspace memory'
                              : 'Summarize last 5 messages → add to workspace memory'
                          }
                          disabled={summaryLoadingIdx !== null || phase !== 'idle'}
                          onClick={() => handleSummarizeToMemory(i)}
                        >
                          {summaryLoadingIdx === i
                            ? <span className="spinner" style={{ width: 11, height: 11 }} />
                            : summarySuccessIdx === i
                              ? <Icon name="check" size={11} />
                              : summaryDupeIdx === i
                                ? <Icon name="warn" size={11} />
                                : <Icon name="brain" size={11} />}
                        </button>
                      )}
                    </div>
                  )}
                  <div className={'bubble ' + msg.role}>
                    <MDText text={msg.text} />
                  </div>
                </div>
              ))}

              {/* Live processing */}
              {phase !== 'idle' && (
                <div className="msg assistant">
                  {(phase === 'classifying' || phase === 'routing') && trace && (
                    <RoutingTrace trace={trace} phase={phase} />
                  )}
                  {(phase === 'streaming' || phase === 'tool-calling') && trace && (
                    <>
                      <div className="msg-head">
                        <ModelTag id={trace.ranked[0].id} size="lg" />
                        <span className="msg-cat">
                          <Icon name="filter" size={11} /> {trace.category}
                        </span>
                        {phase === 'tool-calling' && (
                          <span className="msg-cat" style={{ color: 'var(--accent)' }}>
                            <Icon name="plug" size={11} /> using tool
                          </span>
                        )}
                        <span className="msg-cost live">
                          {fmtCost(liveCost)} · {liveTok} tok
                        </span>
                      </div>
                      <div className="bubble assistant">
                        <MDText text={stream} />
                        <span className="caret" />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Budget warning banners */}
          {showHard && (
            <div className="budget-banner error">
              <Icon name="warn" size={14} />
              Monthly budget cap reached ({fmtCost(monthlySpend)} / ${budgetCap}). Sending is blocked.
            </div>
          )}
          {showAlert && !showHard && (
            <div className="budget-banner warn">
              <Icon name="warn" size={14} />
              {spendPct.toFixed(0)}% of monthly budget used ({fmtCost(monthlySpend)} / ${budgetCap}).
            </div>
          )}

          {/* Manual model picker */}
          {settings.autoRoute === false && availableModels.length > 0 && (
            <div className="model-picker-row">
              <span className="mpr-label">Model:</span>
              {availableModels.map(m => (
                <button
                  key={m.id}
                  className={'mpr-btn' + (effectiveManualModel === m.id ? ' sel' : '')}
                  onClick={() => setManualModel(m.id)}
                >
                  <span className="mdot" style={{ background: m.color }} />
                  {m.short}
                </button>
              ))}
            </div>
          )}

          {/* Composer */}
          <div className="composer-wrap" style={{ position: 'relative' }}>

            {/* ── Attach files panel ── */}
            {attachPanelOpen && activeWorkspace && (
              <div ref={attachPanelRef} className="attach-panel">
                <div className="attach-panel-head">
                  <span>Workspace files — {activeWorkspace.name}</span>
                  <button className="btn subtle btn-icon" onClick={() => { setAttachPanelOpen(false); setAttachUploadError(''); }}>
                    <Icon name="x" size={13} />
                  </button>
                </div>
                <div className="attach-panel-body">
                  {/* Hidden file input */}
                  <input
                    ref={attachFileInputRef}
                    type="file"
                    accept=".md,.txt,.csv"
                    style={{ display: 'none' }}
                    onChange={handleAttachFileSelect}
                  />

                  {/* Upload button */}
                  <button
                    className="btn subtle"
                    style={{ fontSize: 12, width: '100%', justifyContent: 'center', height: 32 }}
                    disabled={attachUploading}
                    onClick={() => attachFileInputRef.current?.click()}
                  >
                    {attachUploading
                      ? <><span className="spinner" style={{ width: 11, height: 11 }} /> Uploading…</>
                      : <><Icon name="plus" size={13} /> Upload file<span style={{ color: 'var(--text-tertiary)', marginLeft: 6 }}>.md · .txt · .csv · max 25 MB</span></>}
                  </button>
                  {attachUploadError && (
                    <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--critical)' }}>⚠ {attachUploadError}</p>
                  )}

                  {/* File list */}
                  {wsFiles.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-tertiary)', textAlign: 'center', padding: '14px 0' }}>
                      No files yet. Upload a file to include it as context.
                    </div>
                  ) : wsFiles.map(f => (
                    <div key={f.id} className="attach-file-row" style={{ opacity: f.enabled ? 1 : 0.55 }}>
                      <span className="pill" style={{
                        fontSize: 9, height: 16, padding: '0 5px', fontWeight: 700, flex: '0 0 auto',
                        background: f.extension === 'csv' ? 'color-mix(in oklch, #2ecc71 15%, transparent)'
                          : f.extension === 'md' ? 'color-mix(in oklch, var(--accent) 12%, transparent)'
                          : 'color-mix(in oklch, var(--text-secondary) 12%, transparent)',
                      }}>
                        {f.extension.toUpperCase()}
                      </span>
                      <span style={{ flex: 1, fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {f.filename}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--text-tertiary)', flex: '0 0 auto' }}>
                        {f.content.length > 999 ? `${(f.content.length / 1000).toFixed(1)}k` : f.content.length}c
                      </span>
                      <button className="btn subtle btn-icon" style={{ flex: '0 0 auto', color: 'var(--text-tertiary)' }}
                        onClick={() => handleAttachDelete(f)}>
                        <Icon name="trash" size={12} />
                      </button>
                      <div
                        className={'toggle' + (f.enabled ? ' on' : '')}
                        onClick={() => handleAttachToggle(f)}
                        role="switch"
                        aria-checked={f.enabled}
                        style={{ flex: '0 0 auto' }}
                      />
                    </div>
                  ))}
                </div>

                {wsFiles.filter(f => f.enabled).length > 0 && (
                  <div style={{ padding: '6px 12px 8px', fontSize: 11, color: 'var(--success)', borderTop: '1px solid var(--divider)' }}>
                    ✓ {wsFiles.filter(f => f.enabled).length} file{wsFiles.filter(f => f.enabled).length !== 1 ? 's' : ''} included in every request
                  </div>
                )}
              </div>
            )}

            <div className="composer">
              {/* Attach button — gray+disabled when no workspace, accent when workspace active */}
              <div style={{ position: 'relative', flex: '0 0 auto' }}>
                <button
                  className={'btn icon' + (activeWorkspace ? (attachPanelOpen ? ' accent' : ' accent') : ' subtle')}
                  title={activeWorkspace ? 'Attach workspace files' : 'Select a workspace to attach files'}
                  disabled={!activeWorkspace}
                  onClick={() => { setAttachPanelOpen(v => !v); setAttachUploadError(''); }}
                >
                  <Icon name="attach" />
                </button>
                {/* Badge: number of enabled files */}
                {activeWorkspace && wsFiles.filter(f => f.enabled).length > 0 && (
                  <span style={{
                    position: 'absolute', top: 2, right: 2,
                    minWidth: 14, height: 14, borderRadius: 7,
                    background: 'var(--success)', border: '1.5px solid var(--card)',
                    fontSize: 8.5, fontWeight: 700, color: '#fff',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    lineHeight: 1, padding: '0 2px',
                    pointerEvents: 'none',
                  }}>
                    {wsFiles.filter(f => f.enabled).length}
                  </span>
                )}
              </div>

              {/* MCP ⚡ button — blue when ≥1 server selected; badge shows count */}
              {(() => {
                const mcpCount = mcpServers.filter((s) =>
                  mcpConvOverride[s.id] ?? mcpWorkspaceState[s.id] ?? s.enabledGlobal
                ).length;
                const mcpActive = mcpCount > 0;
                return (
              <div style={{ position: 'relative', flex: '0 0 auto' }}>
                  <button
                    className={'btn icon' + (mcpActive || mcpPopoverOpen ? ' accent' : ' subtle')}
                    title={mcpActive ? `${mcpCount} MCP server(s) active` : 'MCP servers for this conversation'}
                    onClick={() => setMcpPopoverOpen((v) => !v)}
                    style={{ fontSize: 13 }}
                  >
                    ⚡
                  </button>
                  {/* Badge — white bg + accent text when button is blue so it stays visible */}
                  {mcpCount > 0 && (
                    <span style={{
                      position: 'absolute', top: 2, right: 2,
                      minWidth: 14, height: 14, borderRadius: 7,
                      background: mcpActive ? '#fff' : 'var(--accent)',
                      border: '1.5px solid var(--card)',
                      fontSize: 8.5, fontWeight: 700,
                      color: mcpActive ? 'var(--accent)' : '#fff',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      lineHeight: 1, padding: '0 2px',
                      pointerEvents: 'none',
                    }}>{mcpCount}</span>
                  )}
                  {/* MCP popover */}
                  {mcpPopoverOpen && (
                    <div ref={mcpPopoverRef} className="attach-panel" style={{ bottom: '100%', top: 'auto', marginBottom: 8, minWidth: 240, maxHeight: 320, overflowY: 'auto' }}>
                      <div className="attach-panel-head">
                        <span>MCP Servers</span>
                        <button className="btn subtle btn-icon" onClick={() => setMcpPopoverOpen(false)}>
                          <Icon name="x" size={13} />
                        </button>
                      </div>
                      <div className="attach-panel-body" style={{ padding: '4px 0' }}>
                        {mcpServers.length === 0 && (
                          <p style={{ padding: '10px 14px', fontSize: 12, color: 'var(--text-tertiary)', margin: 0 }}>
                            No MCP servers configured. Add them in Configuration → MCP.
                          </p>
                        )}
                        {mcpServers.map((s) => {
                          const enabled = mcpConvOverride[s.id] ?? mcpWorkspaceState[s.id] ?? s.enabledGlobal;
                          const status = mcpStatusMap[s.id] ?? 'disconnected';
                          const statusColor = status === 'connected' ? '#22c55e' : status === 'error' ? '#ef4444' : '#94a3b8';
                          return (
                            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px' }}>
                              <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor, flexShrink: 0 }} />
                              <span style={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {s.name}
                              </span>
                              <div
                                className={'toggle' + (enabled ? ' on' : '')}
                                style={{ transform: 'scale(0.8)' }}
                                role="switch"
                                aria-checked={enabled}
                                onClick={() => setMcpConvOverride((prev) => ({ ...prev, [s.id]: !enabled }))}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
              })()}

              <textarea
                ref={composerRef}
                className="composer-input"
                rows={1}
                placeholder={
                  showHard
                    ? 'Budget cap reached — sending disabled'
                    : settings.autoRoute === false && effectiveManualModel
                      ? `Message ${modelById(models, effectiveManualModel)?.short ?? 'model'}…`
                      : 'Message AI Router — it\'ll pick the best model…'
                }
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                disabled={showHard}
              />
              <button
                className="btn accent"
                disabled={!input.trim() || phase !== 'idle' || showHard}
                onClick={() => send()}
              >
                <Icon name="send" size={15} /> Send
              </button>
            </div>
          </div>
        </div>

        {/* Routing inspector */}
        {showInspector && (
          <aside className="inspector">
            <div className="insp-head">
              <Icon name="route" size={15} />
              <span>Routing inspector</span>
              {activeWorkspace && (
                <button
                  className={'btn subtle btn-icon' + (injectMemory ? ' inspector-btn-active' : '')}
                  title={injectMemory ? 'Memory injection ON — click to disable' : 'Memory injection OFF — click to enable'}
                  onClick={() => setInjectMemory(v => !v)}
                  style={{ marginLeft: 'auto', color: injectMemory ? 'var(--accent)' : 'var(--text-tertiary)' }}
                >
                  <Icon name="brain" size={14} />
                </button>
              )}
            </div>
            {!trace ? (
              <div className="insp-empty">
                Send a message to see how the router scores each model in real time.
              </div>
            ) : (
              <div className="insp-body">
                {/* Memory injection status */}
                {activeWorkspace && (
                  <div className={'insp-memory-badge' + (injectMemory && lastMemorySnippet ? '' : ' insp-memory-off')}>
                    <Icon name="brain" size={12} style={{ flex: '0 0 auto' }} />
                    {injectMemory && lastMemorySnippet ? (
                      <>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <strong>{activeWorkspace.name}</strong> memory injected
                        </span>
                        <span className="pill success" style={{ fontSize: 10, height: 18 }}>on</span>
                      </>
                    ) : injectMemory ? (
                      <span style={{ color: 'var(--text-tertiary)' }}>No memory in {activeWorkspace.name}</span>
                    ) : (
                      <>
                        <span style={{ color: 'var(--text-tertiary)', flex: 1 }}>Memory injection disabled</span>
                        <span className="pill" style={{ fontSize: 10, height: 18 }}>off</span>
                      </>
                    )}
                  </div>
                )}
                <div className="insp-sec-label">Phase 1 · Request signals</div>
                <div className="insp-cat">
                  <Icon name={trace.catIcon} size={15} />
                  <span>{trace.category}</span>
                </div>

                {/* Signal gauges */}
                <div className="gauge-grid">
                  {GAUGE_SIGNALS.map(({ key, label }) => {
                    const raw = trace.signals[key as keyof typeof trace.signals];
                    const val = Math.round((typeof raw === 'number' ? raw : 0) * 100);
                    return <SignalGauge key={key} label={label} value={val} />;
                  })}
                </div>

                <div className="insp-sec-label" style={{ marginTop: 18 }}>
                  Phase 2 · Model scores
                </div>
                <div className="rank-list">
                  {/* Only show models that have a key AND are enabled */}
                  {trace.ranked.map((r, i) => {
                    const mDef = modelById(models, r.id);
                    if (!mDef) return null;
                    const hasKey = !!(configuredKeys[mDef.providerKey] && configuredKeys[mDef.providerKey] !== '');
                    const isEnabledInSettings = settings.enabledModels
                      ? settings.enabledModels[r.id] !== false
                      : true;
                    // Skip models with no key or disabled — keep list clean
                    if (!hasKey || !isEnabledInSettings) return null;
                    const isWinner = i === 0 && r.conf > 0;
                    return (
                      <div key={r.id} className={'rank' + (isWinner ? ' win' : '')}>
                        <span className="mdot" style={{ background: mDef.color }} />
                        <div className="rank-main">
                          <div className="rank-name">
                            {mDef.short}
                            {isWinner && <span className="rank-badge">routed</span>}
                          </div>
                          <div className="rank-bar">
                            <span style={{ width: r.conf + '%', background: mDef.color }} />
                          </div>
                        </div>
                        <span className="rank-conf">{r.conf > 0 ? r.conf + '%' : '—'}</span>
                      </div>
                    );
                  })}
                </div>

              </div>
            )}
          </aside>
        )}
      </div>
    </div>
    </ConnectorContext.Provider>
    </McpContext.Provider>
  );
};

export default ChatView;
