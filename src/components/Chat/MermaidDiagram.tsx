import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mermaid from 'mermaid';

mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'loose' });

const ZOOM_STEP = 0.25;
const ZOOM_MIN  = 0.25;
const ZOOM_MAX  = 3.0;

export function MermaidDiagram({ code }: { code: string }) {
  const uid      = useId().replace(/:/g, '');
  const ref      = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  const [svg,   setSvg]   = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open,  setOpen]  = useState(false);
  const [zoom,  setZoom]  = useState(1);

  const zoomIn    = () => setZoom(z => Math.min(ZOOM_MAX, +(z + ZOOM_STEP).toFixed(2)));
  const zoomOut   = () => setZoom(z => Math.max(ZOOM_MIN, +(z - ZOOM_STEP).toFixed(2)));
  const zoomReset = () => setZoom(1);
  const close     = () => { setOpen(false); setZoom(1); };

  // Effect 1: render mermaid → store SVG string in state
  useEffect(() => {
    if (!code.trim()) return;
    let cancelled = false;
    mermaid.render(`mmd-${uid}`, code)
      .then(({ svg: rendered }) => {
        if (!cancelled) { setSvg(rendered); setError(null); }
      })
      .catch(e => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, [code, uid]);

  // Effect 2: paint SVG into the inline container
  useEffect(() => {
    if (ref.current && svg) ref.current.innerHTML = svg;
  }, [svg]);

  // Effect 3: paint SVG into the modal container when it opens
  useEffect(() => {
    if (open && modalRef.current && svg) modalRef.current.innerHTML = svg;
  }, [open, svg]);

  // Effect 4: keyboard shortcuts while modal is open
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape')               { setOpen(false); setZoom(1); }
      if (e.key === '+' || e.key === '=')   { setZoom(z => Math.min(ZOOM_MAX, +(z + ZOOM_STEP).toFixed(2))); }
      if (e.key === '-')                    { setZoom(z => Math.max(ZOOM_MIN, +(z - ZOOM_STEP).toFixed(2))); }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open]);

  if (error) {
    return (
      <pre className="code-block mermaid-error">
        <span className="code-lang">mermaid (render error)</span>
        <code>{code}</code>
      </pre>
    );
  }

  const modal = open ? createPortal(
    <div className="mmd-modal-overlay" onClick={close}>
      <div className="mmd-modal" onClick={e => e.stopPropagation()}>
        <div className="mmd-modal-toolbar">
          <div className="mmd-zoom-controls">
            <button
              className="btn subtle btn-icon"
              onClick={zoomOut}
              disabled={zoom <= ZOOM_MIN}
              title="Zoom out (−)"
            >−</button>
            <button
              className="btn subtle mmd-zoom-label"
              onClick={zoomReset}
              title="Reset zoom to 100%"
            >{Math.round(zoom * 100)}%</button>
            <button
              className="btn subtle btn-icon"
              onClick={zoomIn}
              disabled={zoom >= ZOOM_MAX}
              title="Zoom in (+)"
            >+</button>
          </div>
          <button className="btn subtle btn-icon" onClick={close} title="Close (Esc)">✕</button>
        </div>
        <div className="mmd-modal-body">
          <div
            className="mmd-modal-svg-wrap"
            ref={modalRef}
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
          />
        </div>
      </div>
    </div>,
    document.body,
  ) : null;

  return (
    <>
      <div
        className="mermaid-diagram mermaid-diagram--clickable"
        onClick={() => { if (svg) setOpen(true); }}
        title="Click to expand"
      >
        <div ref={ref} />
        <span className="mmd-expand-hint" aria-hidden="true">⤢</span>
      </div>
      {modal}
    </>
  );
}
