import React from 'react';
import type { McpServer, McpDecision, McpServerStatus, McpToolInfo } from './types';

// ── decideMcp ────────────────────────────────────────────────────────────────
// Pure, deterministic function — no side effects, no imports of Node/Electron APIs.
// Safe to import in both the renderer (Vite bundle) and the main process.

export function decideMcp(
  text: string,
  servers: McpServer[],
  workspaceState: Record<string, boolean>,
  conversationOverride?: Record<string, boolean>,
): McpDecision {
  const lowerText = text.toLowerCase();
  const selectedServers: string[] = [];
  const reasons: string[] = [];
  let totalScore = 0;

  for (const server of servers) {
    // Resolve effective-enabled: conversationOverride wins, then workspaceState, then false
    const effectiveEnabled =
      // Fall back to server.enabledGlobal when there is no workspace state
      // (i.e. no workspace is active) so globally-enabled servers are active by default.
      conversationOverride?.[server.id] ?? workspaceState[server.id] ?? server.enabledGlobal;

    if (!effectiveEnabled || !server.enabledGlobal) continue;

    let score = 0;
    const serverReasons: string[] = [];

    // Score by tool name / description keyword overlap
    for (const tool of (server.toolsCache ?? []) as McpToolInfo[]) {
      const toolName = tool.name.toLowerCase().replace(/[-_]/g, ' ');
      if (lowerText.includes(toolName)) {
        score += 10;
        serverReasons.push(`tool "${tool.name}" matches query`);
      }
      if (tool.description) {
        const descWords = tool.description.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
        for (const word of descWords) {
          if (lowerText.includes(word)) {
            score += 2;
            serverReasons.push(`keyword "${word}" from tool "${tool.name}"`);
            break; // count each tool once for description words
          }
        }
      }
    }

    // Score by server name / description keyword overlap
    const serverName = server.name.toLowerCase().replace(/[-_]/g, ' ');
    if (lowerText.includes(serverName)) {
      score += 5;
      serverReasons.push(`server name "${server.name}" matches query`);
    }

    if (score > 0) {
      selectedServers.push(server.id);
      reasons.push(...serverReasons);
      totalScore += score;
    }
  }

  const confidence = selectedServers.length > 0
    ? Math.min(100, Math.round((totalScore / (selectedServers.length * 15)) * 100))
    : 0;

  return { selectedServers, confidence, reasons };
}

// ── McpContext ───────────────────────────────────────────────────────────────

export interface McpContextValue {
  servers: McpServer[];
  statusMap: Record<string, McpServerStatus>;
  workspaceState: Record<string, boolean>;
  conversationOverride: Record<string, boolean>;
  setConversationOverride: (id: string, enabled: boolean) => void;
}

export const McpContext = React.createContext<McpContextValue | null>(null);
