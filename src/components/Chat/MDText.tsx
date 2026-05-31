import React, { useContext, useState } from 'react';
import hljs from 'highlight.js';
import { MermaidDiagram } from './MermaidDiagram';
import { ConnectorContext, langToConnector } from '../../lib/ConnectorContext';
import type { ConnectorResult } from '../../lib/types';

interface MDTextProps { text: string; }

// ── Connector code block with Run button ──────────────────────────────────────
function ConnectorCodeBlock({ lang, code, highlighted }: { lang: string; code: string; highlighted: string }) {
  const ctx = useContext(ConnectorContext);
  const connector = langToConnector(lang);
  const isEnabled = connector && ctx?.enabledConnectors.has(connector);

  const [running, setRunning]   = useState(false);
  const [result, setResult]     = useState<ConnectorResult | null>(null);

  const handleRun = async () => {
    if (!ctx || !connector) return;
    setRunning(true);
    setResult(null);
    try {
      const action = connector === 'python' ? 'exec'
                   : connector === 'html'   ? 'render'
                   : 'exec';
      const params: Record<string, unknown> = connector === 'python' ? { code }
                                             : connector === 'html'   ? { html: code }
                                             : { command: code };
      const r = await ctx.onRunCode(connector, action, params);
      setResult(r);
    } catch (err) {
      setResult({ ok: false, error: (err as Error).message });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="code-block-wrap">
      <pre className="code-block">
        {lang && (
          <span className="code-lang-row">
            <span className="code-lang">{lang}</span>
            {isEnabled && (
              <button
                className={'connector-run-btn' + (running ? ' running' : '')}
                onClick={handleRun}
                disabled={running}
                title={`Run with ${connector} connector`}
              >
                {running ? (
                  <span className="spinner" style={{ width: 11, height: 11 }} />
                ) : (
                  '▶ Run'
                )}
              </button>
            )}
          </span>
        )}
        <code dangerouslySetInnerHTML={{ __html: highlighted }} />
      </pre>
      {result && (
        <div className={'connector-result' + (result.ok ? '' : ' error')}>
          <div className="connector-result-head">
            {result.ok ? '✓ Output' : '✗ Error'}
            {result.exitCode != null && <span className="connector-exit-code">exit {result.exitCode}</span>}
            {result.truncated && <span className="connector-truncated">[truncated]</span>}
            <button className="connector-result-close" onClick={() => setResult(null)}>×</button>
          </div>
          <pre className="connector-result-body">{result.ok ? result.output : result.error}</pre>
        </div>
      )}
    </div>
  );
}

// ── Inline parser: **bold**, *italic*, `code`, ~~strike~~ ─────────────────────
function parseInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /\*\*(.+?)\*\*|\*(.+?)\*|`([^`]+)`|~~(.+?)~~/g;
  let last = 0, key = 0, m: RegExpExecArray | null;

  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[1] != null) nodes.push(<strong key={key++}>{m[1]}</strong>);
    else if (m[2] != null) nodes.push(<em key={key++}>{m[2]}</em>);
    else if (m[3] != null) nodes.push(<code key={key++} className="md-inline-code">{m[3]}</code>);
    else if (m[4] != null) nodes.push(<s key={key++}>{m[4]}</s>);
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

// ── Block parser ───────────────────────────────────────────────────────────────
function parseBlocks(text: string): React.ReactNode[] {
  const segments = text.split(/(```[\s\S]*?```)/g);
  const result: React.ReactNode[] = [];
  let k = 0;

  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si];

    if (seg.startsWith('```')) {
      const inner = seg.slice(3, -3);
      const firstNL = inner.indexOf('\n');
      const lang = firstNL > -1 ? inner.slice(0, firstNL).trim() : '';
      const code = firstNL > -1 ? inner.slice(firstNL + 1) : inner;
      const trimmed = code.replace(/\n$/, '');

      if (lang.toLowerCase() === 'mermaid') {
        result.push(<MermaidDiagram key={k++} code={trimmed} />);
      } else {
        const highlighted = lang
          ? hljs.highlight(trimmed, { language: lang, ignoreIllegals: true }).value
          : hljs.highlightAuto(trimmed).value;
        result.push(
          <ConnectorCodeBlock key={k++} lang={lang} code={trimmed} highlighted={highlighted} />
        );
      }
      continue;
    }

    const lines = seg.split('\n');
    type ListItem = { text: string; ordered: boolean };
    let listBuf: ListItem[] | null = null;
    let bqBuf: string[] | null = null;
    let paraBuf: string[] | null = null;

    const flushList = () => {
      if (!listBuf?.length) return;
      const ordered = listBuf[0].ordered;
      const Tag = ordered ? 'ol' : 'ul';
      result.push(
        <Tag key={k++} className="md-list">
          {listBuf.map((item, i) => <li key={i}>{parseInline(item.text)}</li>)}
        </Tag>
      );
      listBuf = null;
    };

    const flushBq = () => {
      if (!bqBuf?.length) return;
      result.push(
        <blockquote key={k++} className="md-blockquote">
          {bqBuf.map((l, i) => <span key={i}>{parseInline(l)}<br /></span>)}
        </blockquote>
      );
      bqBuf = null;
    };

    const flushPara = () => {
      if (!paraBuf?.length || paraBuf.every(l => !l.trim())) { paraBuf = null; return; }
      const joined = paraBuf.join(' ');
      result.push(<p key={k++} className="md-p">{parseInline(joined)}</p>);
      paraBuf = null;
    };

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const trimmed = line.trim();

      if (/^([-*_]){3,}$/.test(trimmed)) {
        flushList(); flushBq(); flushPara();
        result.push(<hr key={k++} className="md-hr" />);
        continue;
      }

      const hm = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (hm) {
        flushList(); flushBq(); flushPara();
        const level = Math.min(hm[1].length, 3) as 1 | 2 | 3;
        const Tag = `h${level}` as 'h1' | 'h2' | 'h3';
        result.push(<Tag key={k++} className={`md-h${level}`}>{parseInline(hm[2])}</Tag>);
        continue;
      }

      const ulm = trimmed.match(/^[-*+]\s+(.+)$/);
      if (ulm) {
        flushBq(); flushPara();
        if (listBuf && listBuf[0]?.ordered) flushList();
        (listBuf ??= []).push({ ordered: false, text: ulm[1] });
        continue;
      }

      const olm = trimmed.match(/^\d+[.)]\s+(.+)$/);
      if (olm) {
        flushBq(); flushPara();
        if (listBuf && !listBuf[0]?.ordered) flushList();
        (listBuf ??= []).push({ ordered: true, text: olm[1] });
        continue;
      }

      if (trimmed.startsWith('> ')) {
        flushList(); flushPara();
        (bqBuf ??= []).push(trimmed.slice(2));
        continue;
      }

      if (!trimmed) {
        flushBq(); flushPara();
        continue;
      }

      flushList(); flushBq();
      (paraBuf ??= []).push(trimmed);
    }

    flushList(); flushBq(); flushPara();
  }

  return result;
}

const MDText: React.FC<MDTextProps> = ({ text }) => (
  <div className="msg-text">{parseBlocks(String(text))}</div>
);

export default MDText;
