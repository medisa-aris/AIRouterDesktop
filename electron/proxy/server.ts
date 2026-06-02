import http from 'http';
import { createHash, randomUUID } from 'crypto';
import { join } from 'path';
import { promises as fs } from 'fs';

import {
  getApiKeyRaw, getAllSettings, listModels, saveMessage, appendUsage, calcModelCost,
  listWorkspaceFiles, listWorkspaces, getMessages,
  appendProxyLog,
} from '../db.js';
import { resolveSession } from './session.js';
import { selectModelForProxy } from './router.js';
import { openaiDialect }    from './dialects/openai.js';
import { anthropicDialect } from './dialects/anthropic.js';
import { ollamaDialect }    from './dialects/ollama.js';
import { kimiDialect }      from './dialects/kimi.js';
import { streamClaude }     from '../providers/claude.js';
import { streamOpenAI }     from '../providers/openai.js';
import { streamKimi }       from '../providers/kimi.js';
import { streamOllama }     from '../providers/ollama.js';
import { registerStream, cleanupStream } from '../providers/base.js';
import type { ProxyEndpoint, ProxyEvent, StreamRequest } from '../../src/lib/types.js';
import type { DialectAdapter } from './dialects/types.js';

// ── State ────────────────────────────────────────────────────────────────────

const servers = new Map<string, http.Server>(); // key: endpoint id
let emitEvent: ((e: ProxyEvent) => void) = () => {};

export function setEventEmitter(fn: (e: ProxyEvent) => void): void {
  emitEvent = fn;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getDialect(dialect: ProxyEndpoint['dialect']): DialectAdapter {
  switch (dialect) {
    case 'openai':    return openaiDialect;
    case 'anthropic': return anthropicDialect;
    case 'ollama':    return ollamaDialect;
    case 'kimi':      return kimiDialect;
  }
}

function checkAuth(req: http.IncomingMessage, tokenHash: string): boolean {
  const auth = req.headers['authorization'] ?? req.headers['x-api-key'] ?? '';
  const token = String(auth).replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  const hash = createHash('sha256').update(token).digest('hex');
  return hash === tokenHash;
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(payload);
}

async function buildWorkspaceContext(workspaceId: string): Promise<{ systemPrefix: string }> {
  const workspaces = listWorkspaces();
  const ws = workspaces.find(w => w.id === workspaceId);
  if (!ws) return { systemPrefix: '' };

  const parts: string[] = [];

  // Memory file
  try {
    const memPath = join(ws.path, '.llm-router', 'memory.md');
    const memory = await fs.readFile(memPath, 'utf-8');
    if (memory.trim()) parts.push(`<workspace_memory>\n${memory.trim()}\n</workspace_memory>`);
  } catch { /* no memory file */ }

  // Enabled workspace files
  const files = listWorkspaceFiles(workspaceId).filter(f => f.enabled);
  for (const file of files.slice(0, 5)) { // cap at 5 files to stay within token budget
    parts.push(`<file name="${file.filename}">\n${file.content.slice(0, 4000)}\n</file>`);
  }

  return { systemPrefix: parts.join('\n\n') };
}

// ── Core request handler ──────────────────────────────────────────────────────

async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ep: ProxyEndpoint,
): Promise<void> {
  const start = Date.now();
  const logId = randomUUID();
  const sourceIp = (req.socket.remoteAddress ?? '127.0.0.1').replace(/^::ffff:/, '');
  const ipHash = createHash('sha256').update(sourceIp).digest('hex').slice(0, 16);

  // Only handle POST to chat endpoints; answer health check
  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
    sendJson(res, 200, { status: 'ok', dialect: ep.dialect, proxy: 'llm-router' });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: { code: 'method_not_allowed' } });
    return;
  }

  // 1. Auth check
  if (ep.authTokenHash && !checkAuth(req, ep.authTokenHash)) {
    sendJson(res, 401, { error: { code: 'unauthorized', message: 'Bearer token required for this endpoint.' } });
    appendProxyLog({ id: logId, endpointId: ep.id, dialect: ep.dialect, sourceIpHash: ipHash, tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: Date.now() - start, httpStatus: 401, errorCode: 'unauthorized' });
    return;
  }

  // 2. Body size limit (4 MB)
  let body: string;
  try {
    body = await readBody(req, 4 * 1024 * 1024);
  } catch {
    sendJson(res, 413, { error: { code: 'payload_too_large' } });
    return;
  }

  // 3. Parse dialect request
  const dialect = getDialect(ep.dialect);
  const parsed = dialect.parseRequest(body, req.headers);

  if (!parsed.messages.length) {
    sendJson(res, 400, { error: { code: 'bad_request', message: 'No messages provided.' } });
    return;
  }

  // 4. Emit received event
  emitEvent({ id: logId, type: 'received', endpointId: ep.id, dialect: ep.dialect, sourceLabel: sourceIp, timestamp: Date.now() });

  // 5. Resolve session + load conversation history
  const session = resolveSession(ep, sourceIp, req.headers['x-session-id'] as string | undefined);
  const conversationId = session.conversationId!;

  // Inject prior turns from this session's conversation (cap at 20 messages to stay within token budget)
  const priorMessages = getMessages(conversationId)
    .slice(-20)
    .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  const messagesWithHistory = [...priorMessages, ...parsed.messages];

  // 6. Workspace context injection
  let systemPrompt = parsed.systemPrompt ?? '';
  if (ep.workspaceId) {
    const { systemPrefix } = await buildWorkspaceContext(ep.workspaceId);
    if (systemPrefix) {
      systemPrompt = systemPrefix + (systemPrompt ? '\n\n' + systemPrompt : '');
    }
  }

  // 7. Route to best model (use full history for routing context)
  const settings = getAllSettings();
  const models = listModels();
  const { modelId, reason } = selectModelForProxy(messagesWithHistory, settings, models);

  emitEvent({ id: logId, type: 'routing', endpointId: ep.id, dialect: ep.dialect, sourceLabel: sourceIp, sessionId: session.id, selectedModel: modelId, routingReason: reason, timestamp: Date.now() });

  // 8. Get API key
  const model = models.find(m => m.id === modelId);
  const providerKey = model?.providerKey ?? 'claude';
  const apiKey = providerKey === 'ollama' ? 'ollama' : getApiKeyRaw(providerKey);
  if (!apiKey && providerKey !== 'ollama') {
    sendJson(res, 503, { error: { code: 'no_api_key', message: `No API key configured for ${providerKey}.` } });
    appendProxyLog({ id: logId, sessionId: session.id, endpointId: ep.id, dialect: ep.dialect, sourceIpHash: ipHash, selectedModel: modelId, routingReason: reason, tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: Date.now() - start, httpStatus: 503, errorCode: 'no_api_key' });
    return;
  }

  // 9. Begin streaming response
  res.writeHead(200, {
    ...dialect.streamHeaders(),
    'X-LLM-Router-Decision': JSON.stringify({ provider: providerKey, model: modelId, reason }),
  });

  const streamId = randomUUID();
  registerStream(streamId);

  const streamReq: StreamRequest = {
    id: streamId,
    conversationId,
    modelId,
    messages: messagesWithHistory,  // includes conversation history
    systemPrompt: systemPrompt || undefined,
    maxTokens: parsed.maxTokens,
    workspaceId: ep.workspaceId,
  };

  let responseText = '';
  let tokensIn = 0;
  let tokensOut = 0;
  let hadError = false;

  emitEvent({ id: logId, type: 'streaming', endpointId: ep.id, dialect: ep.dialect, sourceLabel: sourceIp, sessionId: session.id, selectedModel: modelId, timestamp: Date.now() });

  // Cancel upstream stream when client disconnects
  req.on('close', () => { if (!res.writableEnded) cleanupStream(streamId); });

  const onChunk = (chunk: { token?: string; done?: boolean; tokensIn?: number; tokensOut?: number; error?: string }) => {
    if (res.destroyed || res.writableEnded) return;

    if (chunk.token) {
      responseText += chunk.token;
      try { res.write(dialect.formatToken(chunk.token)); } catch { /* socket closed */ }
    }

    if (chunk.done) {
      tokensIn  = chunk.tokensIn  ?? 0;
      tokensOut = chunk.tokensOut ?? 0;
      try { res.write(dialect.formatDone()); } catch { /* socket closed */ }
      if (!res.writableEnded) res.end();

      const costUsd = calcModelCost(modelId, tokensIn, tokensOut);

      const lastUser = [...parsed.messages].reverse().find(m => m.role === 'user');
      if (lastUser) saveMessage({ id: randomUUID(), conversationId, role: 'user', content: lastUser.content });
      saveMessage({ id: randomUUID(), conversationId, role: 'assistant', content: responseText, modelId, tokensIn, tokensOut, costUsd });

      appendUsage({ modelId: modelId as any, tokensIn, tokensOut, costUsd, conversationId, timestamp: Date.now() });
      appendProxyLog({ id: logId, sessionId: session.id, endpointId: ep.id, dialect: ep.dialect, sourceIpHash: ipHash, selectedModel: modelId, routingReason: reason, tokensIn, tokensOut, costUsd, latencyMs: Date.now() - start, httpStatus: 200 });
      emitEvent({ id: logId, type: 'done', endpointId: ep.id, dialect: ep.dialect, sourceLabel: sourceIp, sessionId: session.id, selectedModel: modelId, routingReason: reason, tokensIn, tokensOut, costUsd, latencyMs: Date.now() - start, timestamp: Date.now() });
    }

    if (chunk.error) {
      hadError = true;
      try { res.write(dialect.formatError(chunk.error)); } catch { /* socket closed */ }
      if (!res.writableEnded) res.end();
      appendProxyLog({ id: logId, sessionId: session.id, endpointId: ep.id, dialect: ep.dialect, sourceIpHash: ipHash, selectedModel: modelId, routingReason: reason, tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: Date.now() - start, httpStatus: 500, errorCode: chunk.error.slice(0, 80) });
      emitEvent({ id: logId, type: 'error', endpointId: ep.id, dialect: ep.dialect, sourceLabel: sourceIp, sessionId: session.id, error: chunk.error, timestamp: Date.now() });
    }
  };

  try {
    if (providerKey === 'ollama') {
      const ollamaBase = (settings.ollamaEndpoint || 'http://localhost:11434').replace(/\/$/, '');
      await streamOllama(apiKey, streamReq, onChunk, ollamaBase);
    } else if (providerKey === 'openai') {
      await streamOpenAI(apiKey, streamReq, onChunk);
    } else if (providerKey === 'kimi') {
      await streamKimi(apiKey, streamReq, onChunk);
    } else {
      await streamClaude(apiKey, streamReq, onChunk);
    }
  } catch (err) {
    if (!hadError && !res.writableEnded) {
      try { res.write(dialect.formatError(String(err))); res.end(); } catch { /* ignore */ }
    }
  }
}

// ── Server lifecycle ──────────────────────────────────────────────────────────

export function startEndpoint(ep: ProxyEndpoint): Promise<void> {
  return new Promise((resolve, reject) => {
    // Stop existing server for this endpoint id if any
    stopEndpoint(ep.id);

    const server = http.createServer((req, res) => {
      handleRequest(req, res, ep).catch((err) => {
        if (!res.writableEnded) {
          sendJson(res, 500, { error: { code: 'internal_error', message: String(err) } });
        }
      });
    });

    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        reject(new Error(`Port ${ep.port} is already in use. Try a different port.`));
      } else {
        reject(err);
      }
    });

    server.listen(ep.port, '127.0.0.1', () => {
      servers.set(ep.id, server);
      resolve();
    });
  });
}

export function stopEndpoint(endpointId: string): void {
  const server = servers.get(endpointId);
  if (server) {
    server.closeAllConnections?.();
    server.close();
    servers.delete(endpointId);
  }
}

export function stopAllEndpoints(): void {
  for (const id of servers.keys()) stopEndpoint(id);
}

export function getRunningEndpointIds(): string[] {
  return [...servers.keys()];
}
