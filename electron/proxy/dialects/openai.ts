import type { IncomingHttpHeaders } from 'http';
import type { DialectAdapter, ParsedProxyRequest } from './types.js';

// Fake model ID used in stream events so callers see a stable ID
const FAKE_MODEL = 'llm-router-proxy';

export const openaiDialect: DialectAdapter = {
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

    return {
      messages,
      systemPrompt,
      maxTokens: (parsed.max_tokens as number | undefined) ?? (parsed.max_completion_tokens as number | undefined),
      modelHint: parsed.model as string | undefined,
    };
  },

  streamHeaders(): Record<string, string> {
    return {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    };
  },

  formatToken(token: string): string {
    const data = JSON.stringify({
      id: 'chatcmpl-proxy',
      object: 'chat.completion.chunk',
      model: FAKE_MODEL,
      choices: [{ index: 0, delta: { content: token }, finish_reason: null }],
    });
    return `data: ${data}\n\n`;
  },

  formatDone(): string {
    const data = JSON.stringify({
      id: 'chatcmpl-proxy',
      object: 'chat.completion.chunk',
      model: FAKE_MODEL,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    });
    return `data: ${data}\n\ndata: [DONE]\n\n`;
  },

  formatError(message: string): string {
    const data = JSON.stringify({ error: { message, type: 'proxy_error' } });
    return `data: ${data}\n\n`;
  },
};
