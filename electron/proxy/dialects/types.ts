import type { IncomingHttpHeaders } from 'http';

export interface ParsedProxyRequest {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  systemPrompt?: string;
  maxTokens?: number;
  modelHint?: string;
}

export interface DialectAdapter {
  parseRequest(body: string, headers: IncomingHttpHeaders): ParsedProxyRequest;
  streamHeaders(): Record<string, string>;
  formatToken(token: string): string;
  formatDone(): string;
  formatError(message: string): string;
}
