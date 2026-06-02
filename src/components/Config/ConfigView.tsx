import React, { useState, useEffect } from 'react';
import GeneralTab from './GeneralTab';
import AiConfigTab from './AiConfigTab';
import ProxyTab from './ProxyTab';
import McpTab from './McpTab';
import type { ModelDef, Workspace } from '../../lib/types';

type TabId = 'general' | 'aiconfig' | 'proxy' | 'mcp';

interface ConfigViewProps {
  models: ModelDef[];
  refreshModels: () => void;
  onUsageReset?: () => void;
}

const ConfigView: React.FC<ConfigViewProps> = ({ models, refreshModels, onUsageReset }) => {
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    return (localStorage.getItem('configTab') as TabId | null) ?? 'general';
  });
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);

  useEffect(() => {
    window.llmApi?.listWorkspaces().then(setWorkspaces).catch(() => {});
  }, []);

  const switchTab = (tab: TabId) => {
    setActiveTab(tab);
    localStorage.setItem('configTab', tab);
  };

  return (
    <div className="page" style={{ position: 'relative' }}>
      <div className="page-head">
        <h1 className="page-title">Configuration</h1>
        <p className="page-sub">Manage connectors, API connections, routing strategy, and model registry.</p>
        <div className="config-tabs">
          <button
            className={'config-tab-btn' + (activeTab === 'general' ? ' active' : '')}
            onClick={() => switchTab('general')}
          >
            General
          </button>
          <button
            className={'config-tab-btn' + (activeTab === 'aiconfig' ? ' active' : '')}
            onClick={() => switchTab('aiconfig')}
          >
            AI config
          </button>
          <button
            className={'config-tab-btn' + (activeTab === 'proxy' ? ' active' : '')}
            onClick={() => switchTab('proxy')}
          >
            AI Proxy
          </button>
          <button
            className={'config-tab-btn' + (activeTab === 'mcp' ? ' active' : '')}
            onClick={() => switchTab('mcp')}
          >
            MCP
          </button>
        </div>
      </div>

      {activeTab === 'general' && <GeneralTab />}
      {activeTab === 'aiconfig' && (
        <AiConfigTab
          models={models}
          refreshModels={refreshModels}
          onUsageReset={onUsageReset}
        />
      )}
      {activeTab === 'proxy' && <ProxyTab workspaces={workspaces} />}
      {activeTab === 'mcp' && <McpTab />}
    </div>
  );
};

export default ConfigView;
