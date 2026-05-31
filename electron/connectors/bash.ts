import { spawn, spawnSync } from 'child_process';
import type { ConnectorResult, ConnectorSettings } from '../../src/lib/types';

const OUTPUT_CAP = 100 * 1024; // 100 KB

function detectBash(): string | null {
  // Try: system bash, WSL bash, Git Bash
  const candidates = ['bash', 'wsl', 'C:\\Program Files\\Git\\bin\\bash.exe'];
  for (const exe of candidates) {
    const probe = spawnSync(exe, ['--version'], { timeout: 3000, windowsHide: true });
    if (!probe.error) return exe;
  }
  return null;
}

function truncate(s: string): { output: string; truncated: boolean } {
  const buf = Buffer.from(s, 'utf-8');
  if (buf.length <= OUTPUT_CAP) return { output: s, truncated: false };
  return {
    output: buf.slice(0, OUTPUT_CAP).toString('utf-8') + '\n[...output truncated]',
    truncated: true,
  };
}

export async function runBash(
  action: string,
  params: Record<string, unknown>,
  workspacePath: string | undefined,
  config: ConnectorSettings,
): Promise<ConnectorResult> {
  if (action !== 'exec') return { ok: false, error: `Unknown bash action: ${action}` };

  const command = params.command as string | undefined;
  if (!command?.trim()) return { ok: false, error: 'params.command is required' };

  const exe = detectBash();
  if (!exe) {
    return { ok: false, error: 'Bash interpreter not found. Install WSL, Git Bash, or a POSIX-compatible bash.' };
  }

  const timeoutMs = config.timeoutMs ?? 30000;
  const cwd = workspacePath ?? process.cwd();
  const args = exe === 'wsl' ? ['bash', '-c', command] : ['-c', command];

  return new Promise<ConnectorResult>((resolve) => {
    const proc = spawn(exe, args, { cwd, windowsHide: true });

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
