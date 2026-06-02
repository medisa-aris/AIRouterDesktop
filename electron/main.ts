import { app, BrowserWindow, ipcMain, shell, dialog } from 'electron';
import path from 'path';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { fileURLToPath } from 'url';
import { tmpdir } from 'os';

// Define __dirname for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import {
  initDb, getAllApiKeysMasked, setApiKey, getApiKeyRaw, getAllSettings, setSettings,
  appendUsage, getMonthlyUsage, resetUsage, saveConversationWithWorkspace,
  saveMessage, listConversations, getMessages, updateConversationTitle, deleteConversation,
  deleteMessagesFrom,
  listWorkspaces, createWorkspaceRecord, updateWorkspaceLastOpened, deleteWorkspaceRecord,
  providerForModel, calcModelCost,
  listModels, createModel, updateModel, deleteModel,
  getConnectorConfig, setConnectorConfig,
  listWorkspaceFiles, createWorkspaceFile, updateWorkspaceFileEnabled, deleteWorkspaceFile,
  listProxyEndpoints, saveProxyEndpoint, deleteProxyEndpoint,
  getProxyGlobalEnabled, setProxyGlobalEnabled,
  getProxyLogs, getProxyMonthlyUsage,
  getMcpRegistry, upsertMcpServer, deleteMcpServer, mergeImportMcp,
  getWorkspaceMcpState, setWorkspaceMcpEnabled,
} from './db';

import {
  connectServer, disconnectServer, connectAll, getStatus, listTools, callTool,
  testConnection as mcpTestConnection, setMcpEventEmitter, teardownAll,
} from './mcp/manager';

import {
  startEndpoint, stopEndpoint, stopAllEndpoints, setEventEmitter,
} from './proxy/server';

import type { ProxyEndpoint, ProxyEvent, McpServer, McpEvent, StreamRequest, McpToolDef } from '../src/lib/types';
import type { ToolCallChunk } from './providers/base';

import { runConnector } from './connectors/index';

import { streamClaude } from './providers/claude';
import { streamOpenAI } from './providers/openai';
import { streamKimi } from './providers/kimi';
import { streamOllama } from './providers/ollama';
import { cancelStream } from './providers/base';
import { summarizeBatch } from './summarize';

import type { TokenUsage, LLMProviderType, Workspace } from '../src/lib/types';

// ─────────────────────────────────────────────────────────────
// SAFETY / ENV
// ─────────────────────────────────────────────────────────────

const isDev = !app.isPackaged;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

// Use temp directory for cache to avoid permission errors
const cacheDir = path.join(tmpdir(), 'ai-router-cache');
app.setPath('cache', cacheDir);

app.on('before-quit', () => {
  cancelStream('all');
  stopAllEndpoints();
  teardownAll().catch(() => {});
});

// ─────────────────────────────────────────────────────────────
// USER DATA STORAGE (FIXED FOR PRODUCTION)
// ─────────────────────────────────────────────────────────────

// Workspace memory lives inside the workspace folder itself (relative names)
const WS_MEMORY_SUBDIR = '.llm-router';
const WS_MEMORY_FILE   = 'memory.md';

// ─────────────────────────────────────────────────────────────
// WINDOW
// ─────────────────────────────────────────────────────────────

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    backgroundColor: '#f3f3f3',
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// ─────────────────────────────────────────────────────────────
// APP LIFECYCLE
// ─────────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  initDb();
  createWindow();

  // Wire proxy event emitter so the server can push events to the renderer
  setEventEmitter((e: ProxyEvent) => {
    mainWindow?.webContents.send('proxy-event', e);
  });

  // Wire MCP event emitter
  setMcpEventEmitter((e: McpEvent) => {
    mainWindow?.webContents.send('mcp-event', e);
  });

  // Auto-connect enabled MCP servers on startup (requires mainWindow for stdio dialogs)
  if (mainWindow) {
    connectAll(getMcpRegistry(), mainWindow).catch(() => {});
  }

  // Auto-start proxy endpoints that were enabled before app closed
  if (getProxyGlobalEnabled()) {
    const endpoints = listProxyEndpoints().filter(ep => ep.enabled);
    for (const ep of endpoints) {
      startEndpoint(ep).catch(() => { /* port conflict — user will see error in UI */ });
    }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (!mainWindow) createWindow();
});

// ─────────────────────────────────────────────────────────────
// WINDOW IPC
// ─────────────────────────────────────────────────────────────

ipcMain.on('window-minimize', () => mainWindow?.minimize());

ipcMain.on('window-maximize', () => {
  if (!mainWindow) return;
  mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
});

ipcMain.on('window-close', () => mainWindow?.close());

// ─────────────────────────────────────────────────────────────
// CONFIG IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('get-api-keys', () => getAllApiKeysMasked());
ipcMain.handle('set-api-key', (_e, p: string, k: string) => setApiKey(p, k));
ipcMain.handle('get-settings', () => getAllSettings());
ipcMain.handle('set-settings', (_e, s) => setSettings(s));
ipcMain.handle('get-usage', () => getMonthlyUsage());
ipcMain.handle('reset-usage', () => resetUsage());

// ─────────────────────────────────────────────────────────────
// CONNECTION TEST
// ─────────────────────────────────────────────────────────────

ipcMain.handle('test-connection', async (_e, provider: string, key: string) => {
  try {
    let url = '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    if (provider === 'claude') {
      url = 'https://api.anthropic.com/v1/models';
      headers['x-api-key'] = key;
      headers['anthropic-version'] = '2023-06-01';
    } else if (provider === 'openai') {
      url = 'https://api.openai.com/v1/models';
      headers['Authorization'] = `Bearer ${key}`;
    } else if (provider === 'kimi') {
      url = 'https://api.moonshot.cn/v1/models';
      headers['Authorization'] = `Bearer ${key}`;
    } else if (provider === 'ollama') {
      const settings = getAllSettings();
      const base = (settings.ollamaEndpoint || 'http://localhost:11434').replace(/\/$/, '');
      url = `${base}/v1/models`;
      headers['Authorization'] = 'Bearer ollama';
    } else if (provider === 'search-engine') {
      const settings = getAllSettings();
      const p = settings.searchProvider || 'brave';
      if (p === 'brave') {
        url = 'https://api.search.brave.com/res/v1/web/search?q=test&count=1';
        headers['X-Subscription-Token'] = key;
        headers['Accept'] = 'application/json';
      } else if (p === 'bing') {
        url = 'https://api.bing.microsoft.com/v7.0/search?q=test&count=1';
        headers['Ocp-Apim-Subscription-Key'] = key;
      } else if (p === 'google') {
        url = `https://www.googleapis.com/customsearch/v1?q=test&num=1&key=${key}&cx=placeholder`;
      } else if (p === 'serpapi') {
        url = `https://serpapi.com/search?q=test&num=1&api_key=${key}`;
      } else {
        return { ok: false, error: `Unknown search provider: ${p}` };
      }
    } else {
      return { ok: false, error: 'Unknown provider' };
    }

    const res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(10000) });

    if (res.ok) return { ok: true };

    let msg = `HTTP ${res.status}`;
    try {
      const body: any = await res.json();
      msg = body?.error?.message || body?.message || msg;
    } catch {}

    return { ok: false, error: msg };
  } catch (err: any) {
    return { ok: false, error: err.message || 'Connection failed' };
  }
});

// ─────────────────────────────────────────────────────────────
// WORKSPACE IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('list-workspaces', () => listWorkspaces());

ipcMain.handle('create-workspace', (_e, name: string, wsPath: string): Workspace => {
  const id = randomUUID();
  const now = Math.floor(Date.now() / 1000);

  createWorkspaceRecord(id, name, wsPath);

  return { id, name, path: wsPath, createdAt: now, lastOpenedAt: now };
});

ipcMain.handle('delete-workspace', (_e, id: string) => deleteWorkspaceRecord(id));

ipcMain.handle('pick-folder', async () => {
  if (!mainWindow) return null;

  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });

  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('get-active-workspace-id', () => {
  const s = getAllSettings() as any;
  return s.activeWorkspaceId ?? null;
});

ipcMain.handle('set-active-workspace-id', (_e, id: string | null) => {
  setSettings({ activeWorkspaceId: id } as any);
  if (id) updateWorkspaceLastOpened(id);
});

// ─────────────────────────────────────────────────────────────
// WORKSPACE MEMORY (FIXED STORAGE)
// ─────────────────────────────────────────────────────────────

ipcMain.handle('get-workspace-memory', async (_e, wsPath: string) => {
  const file = path.join(wsPath, WS_MEMORY_SUBDIR, WS_MEMORY_FILE);
  try {
    return await fs.readFile(file, 'utf-8');
  } catch {
    return '';
  }
});

ipcMain.handle('set-workspace-memory', async (_e, wsPath: string, content: string) => {
  const dir = path.join(wsPath, WS_MEMORY_SUBDIR);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, WS_MEMORY_FILE), content, 'utf-8');
});

// ─────────────────────────────────────────────────────────────
// STREAM CHAT ENGINE
// ─────────────────────────────────────────────────────────────

// ── Tool-call loop orchestrator ───────────────────────────────────────────────
// Streams one turn, handles tool calls, feeds results back, loops up to maxIter.

async function runStreamWithToolLoop(
  event: Electron.IpcMainInvokeEvent,
  req: StreamRequest,
  providerKey: string,
  apiKey: string,
): Promise<void> {
  const MAX_ITER = 8;
  const settings = getAllSettings();

  // Resolve the actual API model ID from the model registry.
  // This overrides any hardcoded MODEL_MAP inside providers so the user's
  // configured apiModelId (e.g. 'gpt-5', 'claude-opus-4-5') is always used.
  const allModels   = listModels();
  const modelDef    = allModels.find(m => m.id === req.modelId);
  const apiModelId  = modelDef?.apiModelId ?? req.modelId;

  // Build the bound provider function (Ollama needs baseURL injection)
  function callProvider(
    r: StreamRequest & { _claudeMessages?: unknown[]; _openaiMessages?: unknown[] },
    cb: Parameters<typeof streamClaude>[2],
  ): Promise<void> {
    if (providerKey === 'ollama') {
      const base = (settings.ollamaEndpoint || 'http://localhost:11434').replace(/\/$/, '');
      return streamOllama(apiKey, r, cb, base);
    }
    // Pass apiModelId as modelOverride so providers use the DB value, not MODEL_MAP
    if (providerKey === 'openai') return streamOpenAI(apiKey, r, cb, undefined, apiModelId);
    if (providerKey === 'kimi')   return streamKimi(apiKey, r, cb);
    // For Claude: inject _apiModelId into the request
    return streamClaude(apiKey, { ...r, _apiModelId: apiModelId } as any, cb);
  }

  let responseText = '';
  let tokensIn     = 0;
  let tokensOut    = 0;

  // These hold the native-format messages for subsequent tool-loop iterations.
  // For the first turn we build them from req.messages; for subsequent turns
  // we append tool-call and tool-result messages in the provider's native format.
  let claudeMessages: unknown[] | undefined = undefined;
  let openaiMessages: unknown[] | undefined = undefined;

  for (let iter = 0; iter < MAX_ITER; iter++) {
    const toolCalls: ToolCallChunk[] = [];
    let stopReason = 'end_turn';
    let turnText   = '';

    await callProvider({ ...req, _claudeMessages: claudeMessages, _openaiMessages: openaiMessages }, (chunk) => {
      if (event.sender.isDestroyed()) return;

      if (chunk.token) {
        turnText    += chunk.token;
        responseText += chunk.token;
        try { event.sender.send('stream-token', req.id, chunk.token); } catch {}
      }
      if (chunk.toolCall) toolCalls.push(chunk.toolCall);
      if (chunk.stopReason) stopReason = chunk.stopReason;
      if (chunk.done) {
        tokensIn  += chunk.tokensIn  ?? 0;
        tokensOut += chunk.tokensOut ?? 0;
      }
      if (chunk.error) {
        event.sender.send('stream-error', req.id, chunk.error);
      }
    });

    if (event.sender.isDestroyed()) return;

    const wantsTools = toolCalls.length > 0 &&
      (stopReason === 'tool_use' || stopReason === 'tool_calls');

    if (!wantsTools) {
      // Final turn — save and notify renderer
      break;
    }

    // Execute each tool call
    const toolResults: Array<{ id: string; name: string; content: string }> = [];
    for (const tc of toolCalls) {
      const toolDef = (req.mcpTools ?? []).find(t => t.name === tc.name);
      if (!toolDef) {
        toolResults.push({ id: tc.id, name: tc.name, content: `Error: Tool "${tc.name}" not found in enabled MCP servers` });
        continue;
      }

      // Notify renderer that a tool is being called
      try {
        event.sender.send('stream-tool-call', req.id, { toolName: tc.name, serverName: toolDef.serverName });
      } catch {}

      const result = await callTool(toolDef.serverId, tc.name, tc.input);
      let content = result.ok
        ? (typeof result.result === 'string' ? result.result : JSON.stringify(result.result))
        : `Error: ${result.error ?? 'Tool call failed'}`;

      // Cap tool results at 6 000 chars to prevent token overflow.
      // Large results (screenshots as base64, full DOM dumps, etc.) can easily
      // exceed 200K tokens and trigger rate-limit errors.
      const MAX_RESULT_CHARS = 6_000;
      if (content.length > MAX_RESULT_CHARS) {
        content = content.slice(0, MAX_RESULT_CHARS)
          + `\n\n[… result truncated at ${MAX_RESULT_CHARS} chars to stay within token limits]`;
      }
      toolResults.push({ id: tc.id, name: tc.name, content });
    }

    // Build provider-specific next-turn messages
    if (providerKey === 'claude') {
      const base: unknown[] = claudeMessages
        ?? req.messages.map(m => ({ role: m.role, content: m.content }));
      claudeMessages = [
        ...base,
        // Assistant message with tool_use blocks
        {
          role: 'assistant',
          content: toolCalls.map(tc => ({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.input })),
        },
        // User message with tool_result blocks
        {
          role: 'user',
          content: toolResults.map(tr => ({
            type: 'tool_result',
            tool_use_id: tr.id,
            content: tr.content,
          })),
        },
      ];
    } else {
      // OpenAI-compatible (openai, kimi, ollama)
      const systemMsg = req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : [];
      const base: unknown[] = openaiMessages
        ?? [...systemMsg, ...req.messages.map(m => ({ role: m.role, content: m.content }))];
      openaiMessages = [
        ...base,
        // Assistant message with tool_calls
        {
          role: 'assistant',
          content: turnText || null,
          tool_calls: toolCalls.map(tc => ({
            id: tc.id, type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.input) },
          })),
        },
        // One tool message per result
        ...toolResults.map(tr => ({
          role: 'tool',
          tool_call_id: tr.id,
          content: tr.content,
        })),
      ];
    }
  }

  // Save conversation + usage
  const costUsd = calcModelCost(req.modelId, tokensIn, tokensOut);
  const usage: TokenUsage = {
    modelId: req.modelId as LLMProviderType,
    tokensIn, tokensOut, costUsd,
    conversationId: req.conversationId,
    timestamp: Date.now(),
  };

  const title = req.messages.find(m => m.role === 'user')?.content.slice(0, 60) ?? 'New chat';
  saveConversationWithWorkspace(req.conversationId, title, req.workspaceId);

  const lastUser = [...req.messages].reverse().find(m => m.role === 'user');
  if (lastUser) {
    saveMessage({ id: req.userMessageId ?? randomUUID(), conversationId: req.conversationId, role: 'user', content: lastUser.content });
  }

  appendUsage(usage);
  saveMessage({
    id: randomUUID(), conversationId: req.conversationId,
    role: 'assistant', content: responseText,
    modelId: req.modelId, tokensIn, tokensOut, costUsd,
  });

  event.sender.send('stream-end', req.id, usage);
}

ipcMain.handle('stream-chat', async (event, req: StreamRequest) => {
  const providerKey = providerForModel(req.modelId);
  const validKeys = ['claude', 'openai', 'kimi', 'ollama'];
  if (!validKeys.includes(providerKey)) {
    event.sender.send('stream-error', req.id, 'No provider found');
    return;
  }

  const apiKey = providerKey === 'ollama' ? 'ollama' : getApiKeyRaw(providerKey);
  if (!apiKey) {
    event.sender.send('stream-error', req.id, 'Missing API key');
    return;
  }

  await runStreamWithToolLoop(event, req, providerKey, apiKey);
});

// ─────────────────────────────────────────────────────────────
// CANCEL STREAM
// ─────────────────────────────────────────────────────────────

ipcMain.on('cancel-stream', (_e, id: string) => cancelStream(id));

// ─────────────────────────────────────────────────────────────
// CONVERSATION & MESSAGE IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('list-conversations', (_e, workspaceId: string) => {
  return listConversations(workspaceId);
});

ipcMain.handle('get-messages', (_e, conversationId: string) => getMessages(conversationId));

ipcMain.handle('save-message', (_e, msg: any) => saveMessage(msg));

ipcMain.handle('update-conversation-title', (_e, id: string, title: string) =>
  updateConversationTitle(id, title)
);

ipcMain.handle('delete-conversation', (_e, id: string) => deleteConversation(id));

ipcMain.handle('truncate-messages', (_e, conversationId: string, keepCount: number) =>
  deleteMessagesFrom(conversationId, keepCount));

// ─────────────────────────────────────────────────────────────
// MODEL & CONNECTOR CONFIG IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('list-models', () => listModels());

ipcMain.handle('create-model', (_e, model: any) => createModel(model));

ipcMain.handle('update-model', (_e, id: string, model: any) => updateModel(id, model));

ipcMain.handle('delete-model', (_e, id: string) => deleteModel(id));

ipcMain.handle('get-connector-config', () => getConnectorConfig());

ipcMain.handle('set-connector-config', (_e, patch: any) => setConnectorConfig(patch));

// ─────────────────────────────────────────────────────────────
// CONNECTOR RUNTIME IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('connector-run', (_e, req: any) => {
  if (!mainWindow) return { ok: false, error: 'No main window' };
  return runConnector(req, getConnectorConfig(), mainWindow);
});

// ─────────────────────────────────────────────────────────────
// CLASSIFIER-BASED ROUTING
// ─────────────────────────────────────────────────────────────

ipcMain.handle('classify-route', async (
  _e,
  text: string,
  classifierModelId: string,
  candidates: { id: string; name: string; strengths: string[] }[],
) => {
  if (!text || !classifierModelId || !candidates?.length) return null;

  const candidateList = candidates
    .map(m => `- ${m.id}: ${m.name} (strengths: ${m.strengths.join(', ')})`)
    .join('\n');

  const prompt =
    `You are a routing assistant. Given the user's message, pick the BEST model from this list:\n${candidateList}\n\nUser message: "${text.slice(0, 500)}"\n\nReply with ONLY the exact model ID, nothing else.`;

  try {
    const result = await summarizeBatch(prompt, classifierModelId, {
      maxTokens: 60,
      system: 'You are a routing assistant. Respond with only the model ID from the provided list.',
    });
    if (!result) return null;
    const picked = result.trim().replace(/['"]/g, '');
    const match = candidates.find(c => c.id === picked || picked.includes(c.id) || c.id.includes(picked));
    return match?.id ?? null;
  } catch {
    return null;
  }
});

// ─────────────────────────────────────────────────────────────
// AI RULE GENERATOR
// ─────────────────────────────────────────────────────────────

ipcMain.handle(
  'generate-rules',
  async (
    _e,
    description: string,
    modelId: string,
    availableModels: { id: string; name: string; strengths: string[] }[],
  ) => {
    if (!description?.trim() || !modelId || !availableModels?.length) {
      return { ok: false, error: 'Missing required parameters.' };
    }

    const modelList = availableModels
      .map(m => `  - ${m.id}: ${m.name} (strengths: ${m.strengths.join(', ')})`)
      .join('\n');

    const prompt =
`Generate routing rules for an AI router based on these preferences:

"${description.trim()}"

Available models:
${modelList}

Each rule must follow this JSON structure:
{
  "name": "string",
  "enabled": true,
  "priority": number,
  "conditions": [
    { "field": "category|messageLength|hasCode|hasUrl|tier|speed|quality|cost", "operator": "eq|neq|gt|gte|lt|lte|contains", "value": "string or number" }
  ],
  "targetModelId": "exact model id from the list above"
}

Valid field values:
- category → eq/neq/contains: "Code" | "Reasoning" | "Writing" | "Vision" | "Long-context" | "Quick chat" | "General chat"
- messageLength → gt/gte/lt/lte: number (character count)
- hasCode / hasUrl → eq: "true" or "false"
- tier → eq/neq: "Frontier" | "Balanced" | "Fast" | "Long-context"
- speed / quality / cost → gt/gte/lt/lte/eq: 1–5

Return ONLY a valid JSON array. No markdown fences. No explanation. Start with [ and end with ].`;

    try {
      const raw = await summarizeBatch(prompt, modelId, {
        maxTokens: 1200,
        system: 'You generate JSON only. Return a valid JSON array of routing rule objects. No markdown, no explanation, no code fences.',
      });
      if (!raw) return { ok: false, error: 'Model returned no output.' };

      // Extract the JSON array even if wrapped in backticks
      const jsonMatch = raw.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return { ok: false, error: 'Model did not return a valid JSON array. Try rephrasing your description.' };

      const parsed = JSON.parse(jsonMatch[0]) as {
        name?: string; enabled?: boolean; priority?: number;
        conditions?: { field: string; operator: string; value: string | number }[];
        targetModelId?: string;
      }[];

      const rules = parsed.map((r, i) => ({
        id: randomUUID(),
        name: r.name?.trim() || `Rule ${i + 1}`,
        enabled: r.enabled !== false,
        priority: typeof r.priority === 'number' ? r.priority : i,
        conditions: Array.isArray(r.conditions) ? r.conditions : [],
        targetModelId: r.targetModelId?.trim() || '',
      }));

      return { ok: true, rules };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to parse rules JSON.';
      return { ok: false, error: msg };
    }
  },
);

// ─────────────────────────────────────────────────────────────
// WORKSPACE FILES IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('list-workspace-files', (_e, workspaceId: string) =>
  listWorkspaceFiles(workspaceId),
);

function csvToMarkdown(csv: string): string {
  const lines = csv.trim().split(/\r?\n/).filter(l => l.trim());
  if (lines.length === 0) return '';
  const parseRow = (line: string): string[] => {
    const result: string[] = [];
    let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; }
      else if (ch === ',' && !inQ) { result.push(cur.trim()); cur = ''; }
      else { cur += ch; }
    }
    result.push(cur.trim());
    return result.map(c => c.replace(/\|/g, '\\|'));
  };
  const rows = lines.map(parseRow);
  const maxCols = Math.max(...rows.map(r => r.length));
  const pad = (r: string[]) => [...r, ...Array(maxCols - r.length).fill('')];
  const header = pad(rows[0]);
  const sep = header.map(() => '---');
  const body = rows.slice(1).map(r => pad(r));
  return [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...body.map(r => `| ${r.join(' | ')} |`),
  ].join('\n');
}

ipcMain.handle(
  'upload-workspace-file',
  (
    _e,
    workspaceId: string,
    filename: string,
    rawText: string,
    extension: 'md' | 'txt' | 'csv',
  ) => {
    try {
      const MAX_BYTES = 25 * 1024 * 1024; // 25 MB
      if (Buffer.byteLength(rawText, 'utf8') > MAX_BYTES) {
        return { ok: false, error: 'File exceeds the 25 MB limit.' };
      }
      let content: string;
      if (extension === 'csv') {
        content = csvToMarkdown(rawText);
      } else {
        content = rawText; // txt and md stored as-is
      }
      const id = randomUUID();
      const file = createWorkspaceFile(id, workspaceId, filename, extension, content);
      return { ok: true, file };
    } catch (e: unknown) {
      return { ok: false, error: e instanceof Error ? e.message : 'Upload failed.' };
    }
  },
);

ipcMain.handle('toggle-workspace-file', (_e, id: string, enabled: boolean) => {
  updateWorkspaceFileEnabled(id, enabled);
});

ipcMain.handle('delete-workspace-file', (_e, id: string) => {
  deleteWorkspaceFile(id);
});

// ─────────────────────────────────────────────────────────────
// RENAME CONVERSATION (alias for update-conversation-title)
// ─────────────────────────────────────────────────────────────

ipcMain.handle('rename-conversation', (_e, id: string, title: string) =>
  updateConversationTitle(id, title)
);

// ─────────────────────────────────────────────────────────────
// ONE-SHOT SUMMARIZATION (no streaming, returns full text)
// ─────────────────────────────────────────────────────────────

ipcMain.handle('summarize-text', async (_e, text: string, modelId: string) => {
  return summarizeBatch(text, modelId);
});

// ─────────────────────────────────────────────────────────────
// PROXY GATEWAY IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('proxy-get-config', () => ({
  enabled: getProxyGlobalEnabled(),
  endpoints: listProxyEndpoints(),
}));

ipcMain.handle('proxy-set-enabled', async (_e, enabled: boolean) => {
  setProxyGlobalEnabled(enabled);
  const endpoints = listProxyEndpoints().filter(ep => ep.enabled);
  if (enabled) {
    const errors: string[] = [];
    for (const ep of endpoints) {
      try { await startEndpoint(ep); } catch (err) { errors.push(String(err)); }
    }
    if (errors.length) return { ok: false, errors };
  } else {
    stopAllEndpoints();
  }
  return { ok: true };
});

ipcMain.handle('proxy-save-endpoint', async (_e, ep: ProxyEndpoint) => {
  try {
    saveProxyEndpoint(ep);
    // Restart server for this endpoint if proxy is globally enabled and endpoint is enabled
    stopEndpoint(ep.id);
    if (ep.enabled && getProxyGlobalEnabled()) {
      await startEndpoint(ep);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
});

ipcMain.handle('proxy-delete-endpoint', (_e, id: string) => {
  stopEndpoint(id);
  deleteProxyEndpoint(id);
});

ipcMain.handle('proxy-get-logs', (_e, limit?: number) => getProxyLogs(limit));

ipcMain.handle('proxy-get-monthly-usage', () => getProxyMonthlyUsage());

// ─────────────────────────────────────────────────────────────
// MCP IPC
// ─────────────────────────────────────────────────────────────

ipcMain.handle('mcp-get-registry', () => getMcpRegistry());

ipcMain.handle('mcp-save-server', async (_e, server: McpServer) => {
  try {
    upsertMcpServer(server);
    if (server.enabledGlobal && mainWindow) {
      await connectServer(server, mainWindow);
    } else {
      await disconnectServer(server.id);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
});

ipcMain.handle('mcp-delete-server', async (_e, id: string) => {
  await disconnectServer(id);
  deleteMcpServer(id);
});

ipcMain.handle('mcp-test-server', async (_e, id: string) => {
  const servers = getMcpRegistry();
  const server = servers.find((s) => s.id === id);
  if (!server) return { ok: false, error: 'Server not found' };
  return mcpTestConnection(server);
});

ipcMain.handle('mcp-export-registry', async () => {
  if (!mainWindow) return { ok: false, error: 'No window' };
  const servers = getMcpRegistry();
  // Redact secrets by default (SEC-004)
  const redacted = servers.map((s) => ({ ...s, authHeader: s.authHeader ? '[REDACTED]' : undefined, env: {} }));
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath: 'mcp-registry.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return { ok: false };
  try {
    await fs.writeFile(filePath, JSON.stringify(redacted, null, 2), 'utf-8');
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
});

ipcMain.handle('mcp-import-registry', async () => {
  if (!mainWindow) return { ok: false, added: 0, skipped: 0, error: 'No window' };
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths[0]) return { ok: false, added: 0, skipped: 0 };
  try {
    const raw = await fs.readFile(filePaths[0], 'utf-8');
    const servers = JSON.parse(raw) as McpServer[];
    const result = mergeImportMcp(servers);
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, added: 0, skipped: 0, error: (err as Error).message };
  }
});

ipcMain.handle('mcp-list-status', () => getStatus());

ipcMain.handle('mcp-list-tools', (_e, id: string) => listTools(id));

ipcMain.handle('mcp-get-workspace-state', (_e, workspaceId: string) =>
  getWorkspaceMcpState(workspaceId));

ipcMain.handle('mcp-set-workspace-enabled', (_e, workspaceId: string, mcpId: string, enabled: boolean) =>
  setWorkspaceMcpEnabled(workspaceId, mcpId, enabled));

ipcMain.handle('mcp-call-tool', (_e, req: { serverId: string; tool: string; args: Record<string, unknown> }) =>
  callTool(req.serverId, req.tool, req.args));