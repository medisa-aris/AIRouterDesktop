import type { IncomingHttpHeaders } from 'http';
import type { DialectAdapter, ParsedProxyRequest } from './types.js';

export const ollamaDialect: DialectAdapter = {
  parseRequest(body: string, _headers: IncomingHttpHeaders): ParsedProxyRequest {
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(body.trim()); } catch { return { messages: [] }; }

    const rawMessages = (parsed.messages as Array<Record<string, unknown>> | undefined) ?? [];
    const messages: ParsedProxyRequest['messages'] = [];
    let systemPrompt: string | undefined;

    for (const m of rawMessages) {
      const role = m.role as string;
      const content = (m.content as string | undefined) ?? '';
      if (role === 'system') {
        systemPrompt = content;
      } else if (role === 'user' || role === 'assistant') {
        messages.push({ role, content });
      }
    }

    // Ollama also supports a top-level system key
    if (!systemPrompt && typeof parsed.system === 'string') {
      systemPrompt = parsed.system;
    }

    return {
      messages,
      systemPrompt,
      modelHint: parsed.model as string | undefined,
    };
  },

  streamHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    };
  },

  formatToken(token: string): string {
    return JSON.stringify({
      model: 'llm-router-proxy',
      message: { role: 'assistant', content: token },
      done: false,
    }) + '\n';
  },

  formatDone(): string {
    return JSON.stringify({
      model: 'llm-router-proxy',
      message: { role: 'assistant', content: '' },
      done: true,
      done_reason: 'stop',
    }) + '\n';
  },

  formatError(message: string): string {
    return JSON.stringify({ error: message, done: true }) + '\n';
  },
};
