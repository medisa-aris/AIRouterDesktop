import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { dialog, type BrowserWindow } from 'electron';
import { createStdioTransport } from './transport.stdio.js';
import { createHttpTransport } from './transport.http.js';
import { cacheMcpTools } from '../db.js';
import type { McpServer, McpServerStatus, McpEvent, McpToolInfo } from '../../src/lib/types.js';

// Track which stdio server IDs have already been approved this session.
// Cleared on app quit — users re-approve on each launch (first-enable semantics per session).
const stdioApproved = new Set<string>();

const clients = new Map<string, Client>();
const statusMap = new Map<string, McpServerStatus>();
const toolsMap = new Map<string, McpToolInfo[]>();

let emitMcpEvent: (e: McpEvent) => void = () => {};

export function setMcpEventEmitter(fn: (e: McpEvent) => void): void {
  emitMcpEvent = fn;
}

function emit(e: McpEvent): void {
  emitMcpEvent(e);
}

function setStatus(serverId: string, status: McpServerStatus): void {
  statusMap.set(serverId, status);
  emit({ type: 'status-change', serverId, status, timestamp: Date.now() });
}

export async function connectServer(
  server: McpServer,
  mainWindow: BrowserWindow,
): Promise<void> {
  // Disconnect any existing connection first
  await disconnectServer(server.id);

  // Security gate for stdio: require explicit user confirmation on first enable per session
  if (server.transport === 'stdio') {
    if (!stdioApproved.has(server.id)) {
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning',
        title: 'Enable MCP stdio server?',
        message: `Allow spawning the following local process as an MCP server?\n\nCommand: ${server.command ?? '(none)'}`,
        detail: 'stdio MCP servers run local processes and can access your file system and environment. Only enable servers you trust.',
        buttons: ['Enable', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice !== 0) {
        setStatus(server.id, 'error');
        return;
      }
      stdioApproved.add(server.id);
    }
  }

  setStatus(server.id, 'connecting');

  try {
    const transport = server.transport === 'stdio'
      ? createStdioTransport(server.command ?? '', server.args, server.env)
      : createHttpTransport(server.url ?? '', server.authHeader);

    const client = new Client({ name: 'llm-router', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);

    const { tools } = await client.listTools();
    const toolInfos: McpToolInfo[] = (tools ?? []).map((t) => ({
      name:        t.name,
      description: t.description ?? undefined,
      inputSchema: t.inputSchema ?? undefined,
    }));

    toolsMap.set(server.id, toolInfos);
    clients.set(server.id, client);

    // Persist tool cache to DB (non-blocking, non-fatal)
    try { cacheMcpTools(server.id, toolInfos); } catch { /* non-fatal */ }

    setStatus(server.id, 'connected');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit({ type: 'error', serverId: server.id, error: msg, timestamp: Date.now() });
    setStatus(server.id, 'error');
    clients.delete(server.id);
  }
}

export async function disconnectServer(id: string): Promise<void> {
  const client = clients.get(id);
  if (client) {
    try { await client.close(); } catch { /* non-fatal */ }
    clients.delete(id);
  }
  toolsMap.delete(id);
  if (statusMap.get(id) !== 'error') {
    setStatus(id, 'disconnected');
  } else {
    statusMap.set(id, 'disconnected');
  }
}

export async function connectAll(
  servers: McpServer[],
  mainWindow?: BrowserWindow,
): Promise<void> {
  const enabled = servers.filter((s) => s.enabledGlobal);
  await Promise.allSettled(
    enabled.map((s) => mainWindow ? connectServer(s, mainWindow) : Promise.resolve()),
  );
}

export function getStatus(): Array<{ id: string; status: McpServerStatus; toolCount: number }> {
  const result: Array<{ id: string; status: McpServerStatus; toolCount: number }> = [];
  for (const [id, status] of statusMap.entries()) {
    result.push({ id, status, toolCount: toolsMap.get(id)?.length ?? 0 });
  }
  return result;
}

export function listTools(serverId: string): McpToolInfo[] {
  return toolsMap.get(serverId) ?? [];
}

export async function callTool(
  serverId: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  const client = clients.get(serverId);
  if (!client) {
    return { ok: false, error: `MCP server "${serverId}" is not connected` };
  }

  emit({ type: 'tool-call', serverId, tool, timestamp: Date.now() });

  try {
    const response = await client.callTool({ name: tool, arguments: args });
    emit({ type: 'tool-result', serverId, tool, result: response, timestamp: Date.now() });
    return { ok: true, result: response };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit({ type: 'error', serverId, tool, error: msg, timestamp: Date.now() });
    return { ok: false, error: msg };
  }
}

export async function testConnection(
  server: McpServer,
): Promise<{ ok: boolean; toolCount?: number; error?: string }> {
  try {
    const transport = server.transport === 'stdio'
      ? createStdioTransport(server.command ?? '', server.args, server.env)
      : createHttpTransport(server.url ?? '', server.authHeader);

    const client = new Client({ name: 'llm-router-test', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);
    const { tools } = await client.listTools();
    await client.close();
    return { ok: true, toolCount: tools?.length ?? 0 };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function teardownAll(): Promise<void> {
  const ids = [...clients.keys()];
  await Promise.allSettled(ids.map((id) => disconnectServer(id)));
}
