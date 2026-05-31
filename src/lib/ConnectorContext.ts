import React from 'react';
import type { ConnectorResult } from './types';

export interface ConnectorContextValue {
  enabledConnectors: Set<string>;
  workspacePath?: string;
  onRunCode: (connector: string, action: string, params: Record<string, unknown>) => Promise<ConnectorResult>;
}

export const ConnectorContext = React.createContext<ConnectorContextValue | null>(null);

/** Maps a code-fence language tag to a connector key */
export function langToConnector(lang: string): 'powershell' | 'bash' | 'python' | 'html' | null {
  const l = lang.toLowerCase().trim();
  if (['powershell', 'ps1', 'pwsh'].includes(l)) return 'powershell';
  if (['bash', 'sh', 'shell', 'zsh'].includes(l)) return 'bash';
  if (['python', 'py', 'python3'].includes(l)) return 'python';
  if (['html'].includes(l)) return 'html';
  return null;
}
