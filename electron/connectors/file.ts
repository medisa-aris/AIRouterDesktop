import { resolve, relative, join } from 'path';
import { readdirSync, readFileSync, writeFileSync, unlinkSync, statSync } from 'fs';
import type { ConnectorResult, ConnectorSettings } from '../../src/lib/types';

const OUTPUT_CAP = 100 * 1024; // 100 KB

function safeResolvePath(workspacePath: string | undefined, filePath: string): string | null {
  if (!workspacePath) return null;
  const abs = resolve(workspacePath, filePath);
  const rel = relative(workspacePath, abs);
  // Reject paths that escape the workspace root
  if (rel.startsWith('..') || resolve(abs) === resolve(workspacePath)) return null;
  return abs;
}

function truncate(s: string): { output: string; truncated: boolean } {
  const buf = Buffer.from(s, 'utf-8');
  if (buf.length <= OUTPUT_CAP) return { output: s, truncated: false };
  return {
    output: buf.slice(0, OUTPUT_CAP).toString('utf-8') + '\n[...output truncated]',
    truncated: true,
  };
}

export async function runFile(
  action: string,
  params: Record<string, unknown>,
  workspacePath: string | undefined,
  _config: ConnectorSettings,
): Promise<ConnectorResult> {
  const filePath = params.path as string | undefined;
  if (!filePath) return { ok: false, error: 'params.path is required' };

  switch (action) {
    case 'list': {
      const dir = workspacePath
        ? safeResolvePath(workspacePath, filePath) ?? resolve(filePath)
        : resolve(filePath);
      try {
        const entries = readdirSync(dir, { withFileTypes: true });
        const lines = entries.map(e => `${e.isDirectory() ? 'd' : 'f'} ${e.name}`).join('\n');
        const { output, truncated } = truncate(lines);
        return { ok: true, output, truncated };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }

    case 'read': {
      const abs = workspacePath
        ? safeResolvePath(workspacePath, filePath)
        : resolve(filePath);
      if (!abs && workspacePath) return { ok: false, error: 'Path is outside the active workspace' };
      const target = abs ?? resolve(filePath);
      try {
        const stat = statSync(target);
        if (!stat.isFile()) return { ok: false, error: 'Not a file' };
        const raw = readFileSync(target, 'utf-8');
        const { output, truncated } = truncate(raw);
        return { ok: true, output, truncated };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }

    case 'write': {
      const content = params.content as string | undefined;
      if (content === undefined) return { ok: false, error: 'params.content is required' };
      const abs = workspacePath
        ? safeResolvePath(workspacePath, filePath)
        : resolve(filePath);
      if (!abs && workspacePath) return { ok: false, error: 'Path is outside the active workspace' };
      const target = abs ?? resolve(filePath);
      try {
        writeFileSync(target, content, 'utf-8');
        return { ok: true, output: `Written ${Buffer.byteLength(content)} bytes to ${target}` };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }

    case 'delete': {
      const abs = workspacePath
        ? safeResolvePath(workspacePath, filePath)
        : resolve(filePath);
      if (!abs && workspacePath) return { ok: false, error: 'Path is outside the active workspace' };
      const target = abs ?? resolve(filePath);
      try {
        unlinkSync(target);
        return { ok: true, output: `Deleted ${target}` };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }

    default:
      return { ok: false, error: `Unknown file action: ${action}` };
  }
}

export const DESTRUCTIVE_ACTIONS = new Set(['write', 'delete']);
