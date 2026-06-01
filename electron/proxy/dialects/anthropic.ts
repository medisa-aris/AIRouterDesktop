import type { IncomingHttpHeaders } from 'http';
import type { DialectAdapter, ParsedProxyRequest } from './types.js';

export const anthropicDialect: DialectAdapter = {
  parseRequest(body: string, _headers: IncomingHttpHeaders): ParsedProxyRequest {
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(body.trim()); } catch { return { messages: [] }; }

    const rawMessages = (parsed.messages as Array<Record<string, unknown>> | undefined) ?? [];
    const messages: ParsedProxyRequest['messages'] = rawMessages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({
        role: m.role as 'user' | 'assistant',
        content: typeof m.content === 'string'
          ? m.content
          : Array.isArray(m.content)
            ? (m.content as Array<{ type: string; text?: string }>)
                .filter(b => b.type === 'text')
                .map(b => b.text ?? '')
                .join('')
            : '',
      }));

    return {
      messages,
      systemPrompt: typeof parsed.system === 'string' ? parsed.system : undefined,
      maxTokens: parsed.max_tokens as number | undefined,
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
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: token },
    });
    return `event: content_block_delta\ndata: ${data}\n\n`;
  },

  formatDone(): string {
    return (
      `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })}\n\n` +
      `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`
    );
  },

  formatError(message: string): string {
    const data = JSON.stringify({ type: 'error', error: { type: 'proxy_error', message } });
    return `event: error\ndata: ${data}\n\n`;
  },
};
