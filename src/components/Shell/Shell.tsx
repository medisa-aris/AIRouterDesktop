import React, { useState, useRef } from 'react';
import Icon from '../Icons';
import type { NavId } from '../../App';

interface NavItem {
  id: NavId;
  label: string;
  icon: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'chat',          label: 'Chat',          icon: 'chat' },
  { id: 'workspace',     label: 'Workspace',     icon: 'folder' },
  { id: 'route',         label: 'Route process', icon: 'route' },
  { id: 'tokens',        label: 'Token usage',   icon: 'gauge' },
  { id: 'proxy-monitor', label: 'Proxy Monitor', icon: 'proxy' },
];

interface ShellProps {
  active: string;
  setActive: (id: NavId) => void;
  accent: string;
  dark: boolean;
  children: React.ReactNode;
}

const Shell: React.FC<ShellProps> = ({ active, setActive, accent, dark, children }) => {
  const [compact, setCompact] = useState(false);
  const [navWidth, setNavWidth] = useState(() => {
    const saved = localStorage.getItem('navWidth');
    return saved ? parseInt(saved, 10) : 264;
  });
  const navWidthRef = useRef(navWidth);
  navWidthRef.current = navWidth;

  const handleMinimize = () => (window as unknown as { electronAPI?: { minimize?: () => void } }).electronAPI?.minimize?.();
  const handleMaximize = () => (window as unknown as { electronAPI?: { maximize?: () => void } }).electronAPI?.maximize?.();
  const handleClose = () => (window as unknown as { electronAPI?: { close?: () => void } }).electronAPI?.close?.();

  const handleNavResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = navWidthRef.current;

    const onMove = (ev: PointerEvent) => {
      const w = Math.max(160, Math.min(400, startW + ev.clientX - startX));
      setNavWidth(w);
    };
    const onUp = () => {
      localStorage.setItem('navWidth', String(navWidthRef.current));
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  };

  return (
    <div
      className="appwin"
      data-theme={dark ? 'dark' : 'light'}
      style={{ '--accent': accent } as React.CSSProperties}
    >
      {/* Title bar */}
      <div className="titlebar">
        <div className="tb-left">
          <div className="tb-appicon">
            <Icon name="route" size={11} stroke={2} style={{ color: '#fff' }} />
          </div>
          <span className="tb-title">AI Router</span>
        </div>
        <div className="tb-spacer" />
        <div className="caption-btns">
          <div className="caption-btn" onClick={handleMinimize} title="Minimize">
            <Icon name="min" size={12} stroke={1.4} />
          </div>
          <div className="caption-btn" onClick={handleMaximize} title="Maximize">
            <Icon name="max" size={11} stroke={1.4} />
          </div>
          <div className="caption-btn close" onClick={handleClose} title="Close">
            <Icon name="x" size={12} stroke={1.4} />
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="win-body">
        <nav
          className={'nav' + (compact ? ' compact' : '')}
          style={compact ? undefined : ({ '--nav-w': navWidth + 'px' } as React.CSSProperties)}
        >
          <button
            className="nav-hamburger"
            onClick={() => setCompact((c) => !c)}
            title="Toggle navigation"
          >
            <Icon name="menu" size={16} />
          </button>

          <div className="nav-items">
            {NAV_ITEMS.map((n) => (
              <button
                key={n.id}
                className={'nav-item' + (active === n.id ? ' active' : '')}
                onClick={() => setActive(n.id)}
              >
                <span className="ni-icon"><Icon name={n.icon} /></span>
                <span className="ni-label">{n.label}</span>
              </button>
            ))}
          </div>

          <div className="nav-foot">
            <button
              className={'nav-item' + (active === 'config' ? ' active' : '')}
              onClick={() => setActive('config')}
            >
              <span className="ni-icon"><Icon name="config" /></span>
              <span className="ni-label">Configuration</span>
            </button>
          </div>

          {!compact && (
            <div className="nav-resize-handle" onPointerDown={handleNavResizePointerDown} />
          )}
        </nav>

        <main className="content">{children}</main>
      </div>
    </div>
  );
};

export default Shell;
