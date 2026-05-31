import { spawn, spawnSync } from 'child_process';
import { writeFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import type { ConnectorResult, ConnectorSettings } from '../../src/lib/types';

const OUTPUT_CAP = 100 * 1024; // 100 KB

function detectPython(): string | null {
  for (const exe of ['python3', 'python']) {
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

async function spawnPython(
  exe: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<ConnectorResult> {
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
      resolve({ ok: code === 0, output, truncated, exitCode: code ?? 0 });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
  });
}

export async function runPython(
  action: string,
  params: Record<string, unknown>,
  workspacePath: string | undefined,
  config: ConnectorSettings,
): Promise<ConnectorResult> {
  const exe = detectPython();
  if (!exe) {
    return { ok: false, error: 'Python interpreter not found. Install Python 3 and ensure it is on PATH.' };
  }

  const timeoutMs = config.timeoutMs ?? 30000;
  const cwd = workspacePath ?? process.cwd();

  if (action === 'exec') {
    const code = params.code as string | undefined;
    if (!code?.trim()) return { ok: false, error: 'params.code is required' };

    const tmpFile = join(tmpdir(), `llm-router-py-${randomUUID()}.py`);
    try {
      writeFileSync(tmpFile, code, 'utf-8');
      return await spawnPython(exe, [tmpFile], cwd, timeoutMs);
    } finally {
      try { unlinkSync(tmpFile); } catch { /* cleanup best-effort */ }
    }
  }

  if (action === 'runFile') {
    const filePath = params.path as string | undefined;
    if (!filePath) return { ok: false, error: 'params.path is required' };
    return await spawnPython(exe, [filePath], cwd, timeoutMs);
  }

  return { ok: false, error: `Unknown python action: ${action}` };
}

export const DESTRUCTIVE_ACTIONS = new Set(['exec', 'runFile']);
