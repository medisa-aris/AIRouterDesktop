import { dialog, BrowserWindow } from 'electron';
import type { ConnectorConfig, ConnectorRequest, ConnectorResult } from '../../src/lib/types';
import { runFile, DESTRUCTIVE_ACTIONS as FILE_DESTRUCTIVE } from './file';
import { runPowerShell, DESTRUCTIVE_ACTIONS as PWSH_DESTRUCTIVE } from './powershell';
import { runBash, DESTRUCTIVE_ACTIONS as BASH_DESTRUCTIVE } from './bash';
import { runHtml, DESTRUCTIVE_ACTIONS as HTML_DESTRUCTIVE } from './html';
import { runPython, DESTRUCTIVE_ACTIONS as PYTHON_DESTRUCTIVE } from './python';
import { runWebCrawler, DESTRUCTIVE_ACTIONS as CRAWLER_DESTRUCTIVE } from './webcrawler';

const DESTRUCTIVE_MAP: Record<string, Set<string>> = {
  file:       FILE_DESTRUCTIVE,
  powershell: PWSH_DESTRUCTIVE,
  bash:       BASH_DESTRUCTIVE,
  html:       HTML_DESTRUCTIVE,
  python:     PYTHON_DESTRUCTIVE,
  webcrawler: CRAWLER_DESTRUCTIVE,
};

function isDestructiveAction(connector: string, action: string): boolean {
  return DESTRUCTIVE_MAP[connector]?.has(action) ?? false;
}

export async function runConnector(
  req: ConnectorRequest,
  config: ConnectorConfig,
  mainWindow: BrowserWindow,
): Promise<ConnectorResult> {
  const { connector, action, params, workspacePath } = req;

  // Gate 1: connector must be enabled
  const cfg = config[connector as keyof ConnectorConfig];
  if (!cfg?.enabled) {
    return { ok: false, error: `connector disabled` };
  }

  // Gate 2: destructive ops need explicit user approval
  if (isDestructiveAction(connector, action)) {
    const detail = JSON.stringify(params, null, 2).slice(0, 500);
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Allow', 'Deny'],
      defaultId: 1,
      cancelId: 1,
      title: 'Connector approval required',
      message: `Allow ${connector.toUpperCase()} to execute?`,
      detail: `Action: ${action}\nParams:\n${detail}${workspacePath ? `\nWorkspace: ${workspacePath}` : ''}`,
    });
    if (choice !== 0) {
      return { ok: false, error: 'user denied' };
    }
  }

  // Dispatch
  switch (connector) {
    case 'file':       return runFile(action, params, workspacePath, cfg);
    case 'powershell': return runPowerShell(action, params, workspacePath, cfg);
    case 'bash':       return runBash(action, params, workspacePath, cfg);
    case 'html':       return runHtml(action, params, workspacePath, cfg);
    case 'python':     return runPython(action, params, workspacePath, cfg);
    case 'webcrawler': return runWebCrawler(action, params, workspacePath, cfg);
    default:
      return { ok: false, error: `Unknown connector: ${connector}` };
  }
}
