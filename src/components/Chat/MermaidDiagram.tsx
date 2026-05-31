import { useEffect, useId, useRef, useState } from 'react';
import mermaid from 'mermaid';

mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'loose' });

export function MermaidDiagram({ code }: { code: string }) {
  const uid = useId().replace(/:/g, '');
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ref.current || !code.trim()) return;
    let cancelled = false;
    mermaid.render(`mmd-${uid}`, code)
      .then(({ svg }) => {
        if (!cancelled && ref.current) {
          ref.current.innerHTML = svg;
          setError(null);
        }
      })
      .catch(e => {
        if (!cancelled) setError(String(e));
      });
    return () => { cancelled = true; };
  }, [code, uid]);

  if (error) {
    return (
      <pre className="code-block mermaid-error">
        <span className="code-lang">mermaid (render error)</span>
        <code>{code}</code>
      </pre>
    );
  }
  return <div ref={ref} className="mermaid-diagram" />;
}
