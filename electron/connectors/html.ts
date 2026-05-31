import { BrowserWindow } from 'electron';
import type { ConnectorResult, ConnectorSettings } from '../../src/lib/types';

export async function runHtml(
  action: string,
  params: Record<string, unknown>,
  _workspacePath: string | undefined,
  _config: ConnectorSettings,
): Promise<ConnectorResult> {
  if (action !== 'render') return { ok: false, error: `Unknown html action: ${action}` };

  const html = params.html as string | undefined;
  if (!html?.trim()) return { ok: false, error: 'params.html is required' };

  try {
    const win = new BrowserWindow({
      width: 900,
      height: 700,
      title: 'HTML Preview',
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
      },
    });

    // Block external navigation
    win.webContents.on('will-navigate', (e, url) => {
      if (!url.startsWith('data:')) e.preventDefault();
    });

    // Open links in default browser rather than in this window
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    const encoded = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
    await win.loadURL(encoded);

    return { ok: true, output: 'HTML preview opened in a sandboxed window.' };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export const DESTRUCTIVE_ACTIONS = new Set<string>();
