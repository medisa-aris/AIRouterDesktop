import React, { useState, useCallback, useEffect } from 'react';
import Shell from './components/Shell/Shell';
import ChatView from './components/Chat/ChatView';
import ConfigView from './components/Config/ConfigView';
import RouteVizView from './components/RouteViz/RouteVizView';
import TokensView from './components/Tokens/TokensView';
import WorkspaceView from './components/Workspace/WorkspaceView';
import ProxyMonitorView from './components/ProxyMonitor/ProxyMonitorView';
import { seedModels, MODEL_SEEDS } from './lib/models';
import type { AppSettings, ModelDef, Workspace } from './lib/types';

export type NavId = 'chat' | 'route' | 'tokens' | 'config' | 'workspace' | 'proxy-monitor';

type Tweaks = Pick<AppSettings, 'accent' | 'dark' | 'chatLayout' | 'routeViz'>;

const DEFAULT_TWEAKS: Tweaks = {
  accent: '#0078D4',
  dark: false,
  chatLayout: 'inspector',
  routeViz: 'pipeline',
};

const App: React.FC = () => {
  const [active, setActive] = useState<NavId>('chat');
  const [t, setT] = useState<Tweaks>(DEFAULT_TWEAKS);
  const [conversationId, setConversationId] = useState<string>(() => crypto.randomUUID());
  const [usageVersion, setUsageVersion] = useState(0);
  const [activeWorkspace, setActiveWorkspaceState] = useState<Workspace | null>(null);
  const [models, setModels] = useState<ModelDef[]>(MODEL_SEEDS);

  // Load models from DB, refresh after CRUD operations
  const refreshModels = useCallback(() => {
    if (!window.llmApi) return;
    window.llmApi.listModels().then((result) => {
      seedModels(result);
      setModels(result);
    }).catch(() => {});
  }, []);

  useEffect(() => { refreshModels(); }, [refreshModels]);

  // Restore active workspace on mount
  useEffect(() => {
    if (!window.llmApi) return;
    window.llmApi.getActiveWorkspaceId().then(async (id) => {
      if (!id) return;
      const workspaces = await window.llmApi.listWorkspaces();
      const ws = workspaces.find(w => w.id === id) ?? null;
      setActiveWorkspaceState(ws);
    }).catch(() => {});
  }, []);

  const setTweak = <K extends keyof Tweaks>(key: K, value: Tweaks[K]) => {
    setT((prev) => ({ ...prev, [key]: value }));
  };
  void setTweak; // suppress unused warning

  const handleNewConversation = useCallback(() => {
    setConversationId(crypto.randomUUID());
  }, []);

  const handleSelectConversation = useCallback((id: string) => {
    setConversationId(id);
  }, []);

  const handleUsageReset = useCallback(() => {
    setUsageVersion(v => v + 1);
  }, []);

  const handleSetActiveWorkspace = useCallback((ws: Workspace | null) => {
    setActiveWorkspaceState(ws);
    window.llmApi?.setActiveWorkspaceId(ws?.id ?? null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey) return;
      const map: Record<string, NavId> = {
        c: 'chat', f: 'config', r: 'route', t: 'tokens', w: 'workspace', p: 'proxy-monitor',
      };
      const nav = map[e.key.toLowerCase()];
      if (nav) { e.preventDefault(); setActive(nav); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Shell active={active} setActive={setActive} accent={t.accent} dark={t.dark}>
      {/* ChatView stays mounted so routing inspector state persists across navigation */}
      <div style={{
        display: active === 'chat' ? 'flex' : 'none',
        flexDirection: 'column', flex: 1, minHeight: 0,
      }}>
        <ChatView
          t={t}
          models={models}
          conversationId={conversationId}
          onNewConversation={handleNewConversation}
          onSelectConversation={handleSelectConversation}
          activeWorkspace={activeWorkspace}
          onSetActiveWorkspace={handleSetActiveWorkspace}
          visible={active === 'chat'}
        />
      </div>
      {active === 'config' && (
        <ConfigView
          onUsageReset={handleUsageReset}
          models={models}
          refreshModels={refreshModels}
        />
      )}
      {active === 'route' && <RouteVizView t={t} />}
      {active === 'tokens' && <TokensView usageVersion={usageVersion} />}
      {active === 'workspace' && (
        <WorkspaceView
          activeWorkspace={activeWorkspace}
          onSetActiveWorkspace={handleSetActiveWorkspace}
        />
      )}
      {/* ProxyMonitorView stays mounted so live feed accumulates events across navigation */}
      <div style={{
        display: active === 'proxy-monitor' ? 'flex' : 'none',
        flexDirection: 'column', flex: 1, minHeight: 0,
      }}>
        <ProxyMonitorView />
      </div>
    </Shell>
  );
};

export default App;
