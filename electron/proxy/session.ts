import { createHash, randomUUID } from 'crypto';
import {
  getProxySessionByKey,
  createProxySession,
  touchProxySession,
  saveConversationWithWorkspace,
} from '../db.js';
import type { ProxyEndpoint, ProxySession } from '../../src/lib/types.js';

function hashIp(ip: string): string {
  return createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

function makeSessionTitle(dialect: string, sourceIp: string): string {
  const time = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  return `[Proxy] ${dialect} · ${sourceIp} · ${time}`;
}

export function resolveSession(
  ep: ProxyEndpoint,
  sourceIp: string,
  xSessionId?: string,
): ProxySession {
  const ipHash = hashIp(sourceIp);
  const compositeKey = xSessionId
    ? `${ep.id}::${xSessionId}`
    : `${ep.id}::${ipHash}`;

  const existing = getProxySessionByKey(compositeKey);
  const now = Math.floor(Date.now() / 1000);

  if (existing) {
    const ttlSecs = ep.sessionTtlMin * 60;
    if (now - existing.lastActiveAt < ttlSecs) {
      touchProxySession(existing.id);
      return existing;
    }
    // TTL expired — fall through to create a new session
  }

  const sessionId = randomUUID();
  const convId = randomUUID();
  const title = makeSessionTitle(ep.dialect, sourceIp);

  saveConversationWithWorkspace(convId, title, ep.workspaceId ?? null);

  return createProxySession(
    sessionId,
    compositeKey,
    ep.id,
    convId,
    ep.workspaceId,
    ipHash,
    xSessionId,
  );
}
