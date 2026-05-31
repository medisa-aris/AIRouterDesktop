import { spawn, spawnSync } from 'child_process';
import type { ConnectorResult, ConnectorSettings } from '../../src/lib/types';

const OUTPUT_CAP = 100 * 1024; // 100 KB

function detectPwsh(): string {
  // Prefer pwsh (PowerShell 7+), fall back to powershell.exe
  const probe = spawnSync('pwsh', ['--version'], { timeout: 3000 });
  return probe.error ? 'powershell.exe' : 'pwsh';
}

function truncate(s: string): { output: string; truncated: boolean } {
  const buf = Buffer.from(s, 'utf-8');
  if (buf.length <= OUTPUT_CAP) return { output: s, truncated: false };
  return {
    output: buf.slice(0, OUTPUT_CAP).toString('utf-8') + '\n[...output truncated]',
    truncated: true,
  };
}

export async function runPowerShell(
  action: string,
  params: Record<string, unknown>,
  workspacePath: string | undefined,
  config: ConnectorSettings,
): Promise<ConnectorResult> {
  if (action !== 'exec') return { ok: false, error: `Unknown powershell action: ${action}` };

  const command = params.command as string | undefined;
  if (!command?.trim()) return { ok: false, error: 'params.command is required' };

  const timeoutMs = config.timeoutMs ?? 30000;
  const cwd = workspacePath ?? process.cwd();
  const exe = detectPwsh();

  return new Promise<ConnectorResult>((resolve) => {
    const proc = spawn(
      exe,
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { cwd, windowsHide: true }
    );

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGKILL');
    }, timeoutMs);

    proc.stdout?.on('data', (d: Buffer) => { stdout += d.toString(); });
    proc.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        resolve({ ok: false, error: `Process timed out after ${timeoutMs}ms` });
        return;
      }
      const combined = stdout + (stderr ? `\n[stderr]\n${stderr}` : '');
      const { output, truncated } = truncate(combined);
      resolve({ ok: true, output, truncated, exitCode: code ?? 0 });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
  });
}

export const DESTRUCTIVE_ACTIONS = new Set(['exec']);
