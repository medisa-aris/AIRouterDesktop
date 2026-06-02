import { app, safeStorage } from 'electron';
import { join } from 'path';
import { randomUUID } from 'crypto';
// 🌟 SWAP OUT NATIVE C++ ENGINES FOR NODE v24 BUILT-IN DRIVER
import { DatabaseSync } from 'node:sqlite'; 
import type {
  AppSettings, ModelDef, TokenUsage, UsageRecord,
  ConnectorConfig, ConnectorSettings, Workspace, WorkspaceFile,
  ProxyEndpoint, ProxySession, ProxyRequestLog, ProxyMonthlyUsage,
  McpServer, McpToolInfo,
} from '../src/lib/types.js';

let db: DatabaseSync;

// ── Default settings ────────────────────────────────────────────────────────

const DEFAULT_SETTINGS: AppSettings = {
  autoRoute: true,
  decisionEngine: 'hybrid',
  fallbackEnabled: true,
  fallbackChain: ['gpt-5', 'claude-sonnet-4.5', 'gpt-5-mini'],
  monthlyBudgetUsd: 200,
  alertThresholdPct: 80,
  enabledModels: {
    'claude-opus-4.5': true,
    'claude-sonnet-4.5': true,
    'gpt-5': true,
    'gpt-5-mini': true,
    'kimi-k2': false,
  },
  accent: '#0078D4',
  dark: false,
  chatLayout: 'inspector',
  routeViz: 'pipeline',
  ollamaEndpoint: 'http://localhost:11434',
  dataCrawlerEnabled: false,
  searchProvider: 'brave',
  crawlSummaryTokenBudget: 1500,
  classifierModelId: 'claude-sonnet-4.5',
  routingRules: [],
  mcpEnabled: false,
  mcpSelection: 'auto',
} as AppSettings;

const DEFAULT_CONNECTOR_CONFIG: ConnectorConfig = {
  file:       { enabled: false, readOnly: false, scopeToWorkspace: true, timeoutMs: 30000 },
  powershell: { enabled: false, scopeToWorkspace: true, timeoutMs: 30000 },
  bash:       { enabled: false, scopeToWorkspace: true, timeoutMs: 30000 },
  html:       { enabled: false, timeoutMs: 30000 },
  python:     { enabled: false, scopeToWorkspace: true, timeoutMs: 30000 },
  webcrawler: { enabled: false, timeoutMs: 15000 },
};

// ── Provider mapping ────────────────────────────────────────────────────────

export function providerForModel(modelId: string): string {
  if (db) {
    const row = db.prepare('SELECT provider_key FROM models WHERE id = ?').get(modelId) as
      { provider_key: string } | undefined;
    if (row?.provider_key) return row.provider_key;
  }
  if (modelId.startsWith('claude')) return 'claude';
  if (modelId.startsWith('gpt')) return 'openai';
  if (modelId === 'kimi-k2') return 'kimi';
  return '';
}

// ── Cost calculation ────────────────────────────────────────────────────────

export function calcModelCost(modelId: string, tokIn: number, tokOut: number): number {
  if (db) {
    const row = db.prepare('SELECT in_price, out_price FROM models WHERE id = ?').get(modelId) as
      { in_price: number; out_price: number } | undefined;
    if (row) {
      return (tokIn * row.in_price + tokOut * row.out_price) / 1_000_000;
    }
  }
  return 0;
}

// ── Database init & migrations ──────────────────────────────────────────────

const MIGRATION_V1 = `
CREATE TABLE IF NOT EXISTS schema_version (
  version     INTEGER PRIMARY KEY,
  applied_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  description TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
  id          TEXT    PRIMARY KEY,
  title       TEXT    NOT NULL DEFAULT 'New conversation',
  created_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  deleted_at  INTEGER
);

CREATE TABLE IF NOT EXISTS messages (
  id                TEXT    PRIMARY KEY,
  conversation_id   TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role              TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
  content           TEXT    NOT NULL,
  model_id          TEXT,
  category          TEXT,
  tokens_in         INTEGER DEFAULT 0,
  tokens_out        INTEGER DEFAULT 0,
  cost_usd          REAL    DEFAULT 0,
  ttft_ms           REAL,
  confidence        INTEGER,
  routing_decision  TEXT,
  created_at        INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS usage_records (
  id                TEXT    PRIMARY KEY,
  message_id        TEXT    UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id   TEXT    NOT NULL REFERENCES conversations(id),
  model_id          TEXT    NOT NULL,
  tokens_in         INTEGER NOT NULL DEFAULT 0,
  tokens_out        INTEGER NOT NULL DEFAULT 0,
  cost_usd          REAL    NOT NULL DEFAULT 0,
  month             TEXT    NOT NULL DEFAULT (strftime('%Y-%m', 'now')),
  timestamp         INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_usage_month ON usage_records(month);
CREATE INDEX IF NOT EXISTS idx_usage_model ON usage_records(model_id, month);

CREATE TABLE IF NOT EXISTS api_keys (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  provider    TEXT    NOT NULL UNIQUE,
  ciphertext  BLOB    NOT NULL,
  updated_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key         TEXT    PRIMARY KEY,
  value       TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

INSERT OR IGNORE INTO schema_version (version, description)
  VALUES (1, 'Initial schema: conversations, messages, usage_records, api_keys, settings');
`;

const MIGRATION_V2 = `
CREATE TABLE IF NOT EXISTS workspaces (
  id             TEXT    PRIMARY KEY,
  name           TEXT    NOT NULL,
  path           TEXT    NOT NULL UNIQUE,
  created_at     INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_opened_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

INSERT OR IGNORE INTO schema_version (version, description)
  VALUES (2, 'Workspaces table; workspace_id on conversations');
`;

const MIGRATION_V3 = `
CREATE TABLE IF NOT EXISTS models (
  id            TEXT    PRIMARY KEY,
  name          TEXT    NOT NULL,
  short         TEXT    NOT NULL,
  provider      TEXT    NOT NULL,
  provider_key  TEXT    NOT NULL,
  api_model_id  TEXT    NOT NULL,
  api           TEXT    NOT NULL DEFAULT '',
  color         TEXT    NOT NULL DEFAULT 'var(--m-router)',
  in_price      REAL    NOT NULL DEFAULT 0,
  out_price     REAL    NOT NULL DEFAULT 0,
  ctx           INTEGER NOT NULL DEFAULT 8192,
  tps           INTEGER NOT NULL DEFAULT 60,
  ttft          REAL    NOT NULL DEFAULT 1.0,
  tier          TEXT    NOT NULL DEFAULT 'Balanced',
  strengths     TEXT    NOT NULL DEFAULT '[]',
  speed         INTEGER NOT NULL DEFAULT 3 CHECK(speed   BETWEEN 1 AND 5),
  quality       INTEGER NOT NULL DEFAULT 3 CHECK(quality BETWEEN 1 AND 5),
  cost          INTEGER NOT NULL DEFAULT 3 CHECK(cost    BETWEEN 1 AND 5),
  builtin       INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS connector_audit (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  connector  TEXT    NOT NULL,
  action     TEXT    NOT NULL,
  approved   INTEGER NOT NULL DEFAULT 0,
  detail     TEXT,
  ts         INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX IF NOT EXISTS idx_connector_audit_ts ON connector_audit(ts);
`;

const MODEL_SEEDS_SQL = [
  { id: 'claude-opus-4.5',   name: 'Claude Opus 4.5',  short: 'Opus 4.5',    provider: 'Anthropic',   provider_key: 'claude',  api_model_id: 'claude-opus-4-5',    api: 'Claude API',   color: 'var(--m-claude)',  in_price: 5.00,  out_price: 25.00, ctx: 200000, tps: 62,  ttft: 1.9, tier: 'Frontier',      strengths: ['reasoning','code','vision'],           speed: 2, quality: 5, cost: 1, builtin: 1 },
  { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5',short: 'Sonnet 4.5',   provider: 'Anthropic',   provider_key: 'claude',  api_model_id: 'claude-sonnet-4-5',  api: 'Claude API',   color: 'var(--m-claude)',  in_price: 3.00,  out_price: 15.00, ctx: 200000, tps: 88,  ttft: 0.9, tier: 'Balanced',      strengths: ['code','writing','vision'],              speed: 4, quality: 4, cost: 3, builtin: 1 },
  { id: 'gpt-5',             name: 'GPT-5',              short: 'GPT-5',         provider: 'OpenAI',      provider_key: 'openai',  api_model_id: 'gpt-5',               api: 'ChatGPT API',  color: 'var(--m-openai)', in_price: 1.25,  out_price: 10.00, ctx: 400000, tps: 74,  ttft: 1.2, tier: 'Frontier',      strengths: ['reasoning','vision','writing'],        speed: 3, quality: 5, cost: 3, builtin: 1 },
  { id: 'gpt-5-mini',        name: 'GPT-5 mini',        short: 'GPT-5 mini',   provider: 'OpenAI',      provider_key: 'openai',  api_model_id: 'gpt-5-mini',          api: 'ChatGPT API',  color: 'var(--m-openai)', in_price: 0.25,  out_price: 2.00,  ctx: 400000, tps: 142, ttft: 0.5, tier: 'Fast',           strengths: ['chat','writing'],                      speed: 5, quality: 3, cost: 5, builtin: 1 },
  { id: 'kimi-k2',           name: 'Kimi K2',           short: 'Kimi K2',      provider: 'Moonshot AI', provider_key: 'kimi',    api_model_id: 'moonshot-v1-32k',    api: 'Kimi API',     color: 'var(--m-kimi)',   in_price: 0.15,  out_price: 2.50,  ctx: 256000, tps: 96,  ttft: 0.8, tier: 'Long-context',  strengths: ['long-context','chat','writing'],       speed: 4, quality: 3, cost: 5, builtin: 1 },
  { id: 'ollama-llama3.2',   name: 'Llama 3.2 (3B)',     short: 'Llama 3.2',    provider: 'Ollama',      provider_key: 'ollama',  api_model_id: 'llama3.2',            api: 'Ollama API',   color: 'var(--m-ollama)', in_price: 0,     out_price: 0,     ctx: 128000, tps: 40,  ttft: 0.3, tier: 'Fast',           strengths: ['chat','reasoning'],                    speed: 5, quality: 3, cost: 5, builtin: 1 },
  { id: 'ollama-llama3.1',   name: 'Llama 3.1 (8B)',     short: 'Llama 3.1',    provider: 'Ollama',      provider_key: 'ollama',  api_model_id: 'llama3.1',            api: 'Ollama API',   color: 'var(--m-ollama)', in_price: 0,     out_price: 0,     ctx: 128000, tps: 30,  ttft: 0.5, tier: 'Balanced',      strengths: ['chat','code'],                         speed: 4, quality: 4, cost: 5, builtin: 1 },
  { id: 'ollama-mistral',    name: 'Mistral 7B',         short: 'Mistral 7B',   provider: 'Ollama',      provider_key: 'ollama',  api_model_id: 'mistral',             api: 'Ollama API',   color: 'var(--m-ollama)', in_price: 0,     out_price: 0,     ctx: 32000,  tps: 35,  ttft: 0.4, tier: 'Fast',           strengths: ['chat','code'],                         speed: 5, quality: 3, cost: 5, builtin: 1 },
  { id: 'ollama-codellama',  name: 'Code Llama',         short: 'CodeLlama',    provider: 'Ollama',      provider_key: 'ollama',  api_model_id: 'codellama',           api: 'Ollama API',   color: 'var(--m-ollama)', in_price: 0,     out_price: 0,     ctx: 16000,  tps: 30,  ttft: 0.5, tier: 'Balanced',      strengths: ['code'],                                speed: 4, quality: 4, cost: 5, builtin: 1 },
];

const OLLAMA_SEED_IDS = ['ollama-llama3.2', 'ollama-llama3.1', 'ollama-mistral', 'ollama-codellama'];

export function initDb(): void {
  const dbPath = join(app.getPath('userData'), 'app.db');
  
  // 🌟 Open built-in DB connection synchronously
  db = new DatabaseSync(dbPath);
  
  // PRAGMA syntax mappings
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(MIGRATION_V1);

  // Migration v2
  const v2 = db.prepare('SELECT version FROM schema_version WHERE version = 2').get() as Record<string, unknown> | undefined;
  if (!v2) {
    db.exec(MIGRATION_V2);
    try {
      db.exec('ALTER TABLE conversations ADD COLUMN workspace_id TEXT REFERENCES workspaces(id)');
    } catch { /* column already exists */ }
  }

  // Ensure the models table exists before preparing any statement that
  // references it (node:sqlite compiles SQL eagerly in prepare()).
  db.exec(MIGRATION_V3);

  // 🌟 Prepare insertion statement with positional arguments (?)
  const insertModel = db.prepare(`
    INSERT OR IGNORE INTO models
      (id, name, short, provider, provider_key, api_model_id, api, color,
       in_price, out_price, ctx, tps, ttft, tier, strengths,
       speed, quality, cost, builtin)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Migration v3 — seed built-in models once
  const v3 = db.prepare('SELECT version FROM schema_version WHERE version = 3').get() as Record<string, unknown> | undefined;
  if (!v3) {
    db.exec('BEGIN TRANSACTION;');
    try {
      for (const m of MODEL_SEEDS_SQL) {
        insertModel.run(
          m.id, m.name, m.short, m.provider, m.provider_key, m.api_model_id, m.api, m.color,
          m.in_price, m.out_price, m.ctx, m.tps, m.ttft, m.tier, JSON.stringify(m.strengths),
          m.speed, m.quality, m.cost, m.builtin
        );
      }
      db.prepare(`INSERT OR IGNORE INTO schema_version (version, description) VALUES (3, 'models registry + connector audit')`).run();
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }
  }

  // Migration v4 — seed Ollama built-in models
  const v4 = db.prepare('SELECT version FROM schema_version WHERE version = 4').get() as Record<string, unknown> | undefined;
  if (!v4) {
    const ollamaSeeds = MODEL_SEEDS_SQL.filter(m => OLLAMA_SEED_IDS.includes(m.id));

    db.exec('BEGIN TRANSACTION;');
    try {
      for (const m of ollamaSeeds) {
        insertModel.run(
          m.id, m.name, m.short, m.provider, m.provider_key, m.api_model_id, m.api, m.color,
          m.in_price, m.out_price, m.ctx, m.tps, m.ttft, m.tier, JSON.stringify(m.strengths),
          m.speed, m.quality, m.cost, m.builtin
        );
      }
      db.prepare(`INSERT OR IGNORE INTO schema_version (version, description) VALUES (4, 'Ollama built-in model seeds')`).run();
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }
  }

  // Migration v5 — workspace files table
  const v5 = db.prepare('SELECT version FROM schema_version WHERE version = 5').get() as Record<string, unknown> | undefined;
  if (!v5) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_files (
        id           TEXT    PRIMARY KEY,
        workspace_id TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        filename     TEXT    NOT NULL,
        extension    TEXT    NOT NULL DEFAULT 'md',
        content      TEXT    NOT NULL DEFAULT '',
        enabled      INTEGER NOT NULL DEFAULT 1,
        created_at   INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );
      CREATE INDEX IF NOT EXISTS idx_ws_files_workspace ON workspace_files(workspace_id);
      INSERT OR IGNORE INTO schema_version (version, description)
        VALUES (5, 'workspace_files table');
    `);
  }

  // Migration v6 — Proxy Gateway tables
  runMigrationV6();

  // Migration v7 — MCP registry + workspace MCP state
  runMigrationV7();
}

// ── API Keys (encrypted with safeStorage) ───────────────────────────────────

function encrypt(plaintext: string): Buffer {
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(plaintext);
  }
  return Buffer.from(plaintext, 'utf-8');
}

function decrypt(ciphertext: Buffer): string {
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(ciphertext);
  }
  return ciphertext.toString('utf-8');
}

export function setApiKey(provider: string, key: string): void {
  if (!key) {
    db.prepare('DELETE FROM api_keys WHERE provider = ?').run(provider);
    return;
  }
  const cipher = encrypt(key);
  db.prepare(
    `INSERT INTO api_keys (provider, ciphertext, updated_at)
     VALUES (?, ?, strftime('%s', 'now'))
     ON CONFLICT(provider) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`
  ).run(provider, cipher);
}

export function getApiKeyRaw(provider: string): string {
  const row = db.prepare('SELECT ciphertext FROM api_keys WHERE provider = ?').get(provider) as
    { ciphertext: Uint8Array | Buffer } | undefined;
  if (!row) return '';
  try {
    return decrypt(Buffer.from(row.ciphertext));
  } catch {
    return '';
  }
}

function maskKey(raw: string): string {
  if (!raw) return '';
  return raw.slice(0, 8) + '•'.repeat(Math.max(0, raw.length - 8));
}

export function getAllApiKeysMasked(): Record<string, string> {
  const result: Record<string, string> = { claude: '', openai: '', kimi: '' };
  const rows = db.prepare('SELECT provider, ciphertext FROM api_keys').all() as
    Array<{ provider: string; ciphertext: Uint8Array | Buffer }>;
  for (const row of rows) {
    try {
      result[row.provider] = maskKey(decrypt(Buffer.from(row.ciphertext)));
    } catch {
      result[row.provider] = '';
    }
  }
  return result;
}

export function getConfiguredProviders(): string[] {
  const rows = db.prepare('SELECT provider FROM api_keys').all() as Array<{ provider: string }>;
  return rows.map(r => r.provider);
}

// ── Settings ────────────────────────────────────────────────────────────────

export function getAllSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as
    Array<{ key: string; value: string }>;
  const parsed: Record<string, unknown> = {};
  for (const row of rows) {
    try { parsed[row.key] = JSON.parse(row.value); } catch { /* skip bad rows */ }
  }
  return { ...DEFAULT_SETTINGS, ...parsed } as AppSettings;
}

export function setSettings(partial: Partial<AppSettings>): void {
  const stmt = db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, strftime('%s', 'now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  );
  
  db.exec('BEGIN TRANSACTION;');
  try {
    for (const [k, v] of Object.entries(partial)) {
      stmt.run(k, JSON.stringify(v));
    }
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    throw e;
  }
}

// ── Connector config ────────────────────────────────────────────────────────

export function getConnectorConfig(): ConnectorConfig {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('connectors') as
    { value: string } | undefined;
  if (!row) return DEFAULT_CONNECTOR_CONFIG;
  try {
    const stored = JSON.parse(row.value) as Partial<ConnectorConfig>;
    const result: ConnectorConfig = { ...DEFAULT_CONNECTOR_CONFIG };
    for (const key of Object.keys(DEFAULT_CONNECTOR_CONFIG) as Array<keyof ConnectorConfig>) {
      if (stored[key]) {
        result[key] = { ...DEFAULT_CONNECTOR_CONFIG[key], ...stored[key] } as ConnectorSettings;
      }
    }
    return result;
  } catch {
    return DEFAULT_CONNECTOR_CONFIG;
  }
}

export function setConnectorConfig(patch: Partial<ConnectorConfig>): void {
  const current = getConnectorConfig();
  const merged: ConnectorConfig = { ...current };
  for (const key of Object.keys(patch) as Array<keyof ConnectorConfig>) {
    if (patch[key]) {
      merged[key] = { ...current[key], ...patch[key] } as ConnectorSettings;
    }
  }
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, strftime('%s','now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run('connectors', JSON.stringify(merged));
}

// ── Model registry CRUD ─────────────────────────────────────────────────────

function rowToModelDef(r: Record<string, unknown>): ModelDef {
  return {
    id:          r.id as string,
    name:        r.name as string,
    short:       r.short as string,
    provider:    r.provider as string,
    providerKey: r.provider_key as string,
    apiModelId:  r.api_model_id as string,
    api:         r.api as string,
    color:       r.color as string,
    inPrice:     Number(r.in_price ?? 0),
    outPrice:    Number(r.out_price ?? 0),
    ctx:         Number(r.ctx ?? 8192),
    tps:         Number(r.tps ?? 60),
    ttft:        Number(r.ttft ?? 1.0),
    tier:        r.tier as string,
    strengths:   JSON.parse(r.strengths as string ?? '[]') as string[],
    speed:       Number(r.speed ?? 3),
    quality:     Number(r.quality ?? 3),
    cost:        Number(r.cost ?? 3),
    builtin:     !!(r.builtin as number),
  };
}

export function listModels(): ModelDef[] {
  const rows = db.prepare(
    'SELECT * FROM models ORDER BY builtin DESC, name ASC'
  ).all() as Array<Record<string, unknown>>;
  return rows.map(rowToModelDef);
}

export function createModel(m: Omit<ModelDef, 'builtin'>): { ok: boolean; error?: string } {
  if (!m.id?.trim()) return { ok: false, error: 'Model ID is required' };
  if (m.inPrice < 0 || m.outPrice < 0) return { ok: false, error: 'Prices must be ≥ 0' };
  if (m.ctx <= 0) return { ok: false, error: 'Context (max tokens) must be > 0' };
  if (m.speed < 1 || m.speed > 5) return { ok: false, error: 'Speed must be 1–5' };
  if (m.quality < 1 || m.quality > 5) return { ok: false, error: 'Quality must be 1–5' };
  if (m.cost < 1 || m.cost > 5) return { ok: false, error: 'Cost must be 1–5' };

  const existing = db.prepare('SELECT id FROM models WHERE id = ?').get(m.id);
  if (existing) return { ok: false, error: `Model id '${m.id}' already exists` };

  try {
    db.prepare(`
      INSERT INTO models
        (id, name, short, provider, provider_key, api_model_id, api, color,
         in_price, out_price, ctx, tps, ttft, tier, strengths,
         speed, quality, cost, builtin)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      m.id, m.name, m.short, m.provider, m.providerKey, m.apiModelId, m.api, m.color,
      m.inPrice, m.outPrice, m.ctx, m.tps, m.ttft, m.tier, JSON.stringify(m.strengths),
      m.speed, m.quality, m.cost
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export function updateModel(id: string, patch: Partial<ModelDef>): { ok: boolean; error?: string } {
  const existing = db.prepare('SELECT builtin FROM models WHERE id = ?').get(id) as
    { builtin: number } | undefined;
  if (!existing) return { ok: false, error: 'Model not found' };

  if (existing.builtin && patch.id && patch.id !== id) {
    return { ok: false, error: 'Built-in model ID cannot be changed' };
  }

  const colMap: Record<string, string> = {
    name: 'name', short: 'short', provider: 'provider', providerKey: 'provider_key',
    apiModelId: 'api_model_id', api: 'api', color: 'color',
    inPrice: 'in_price', outPrice: 'out_price', ctx: 'ctx',
    tps: 'tps', ttft: 'ttft', tier: 'tier', strengths: 'strengths',
    speed: 'speed', quality: 'quality', cost: 'cost',
  };

  const sets: string[] = [];
  const bindings: Array<string | number | bigint | null | Uint8Array> = [];

  for (const [jsKey, colName] of Object.entries(colMap)) {
    if (jsKey in patch) {
      sets.push(`${colName} = ?`);
      bindings.push(jsKey === 'strengths'
        ? JSON.stringify((patch as Record<string, unknown>)[jsKey])
        : (patch as Record<string, string | number | bigint | null | Uint8Array>)[jsKey]);
    }
  }

  if (sets.length === 0) return { ok: true };

  sets.push(`updated_at = strftime('%s','now')`);
  bindings.push(id); // For the WHERE clause target matching marker
  
  try {
    db.prepare(`UPDATE models SET ${sets.join(', ')} WHERE id = ?`).run(...bindings);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export function deleteModel(id: string): { ok: boolean; error?: string } {
  let result: { ok: boolean; error?: string } = { ok: false, error: 'Transaction failed' };

  db.exec('BEGIN TRANSACTION;');
  try {
    const m = db.prepare('SELECT builtin FROM models WHERE id = ?').get(id) as
      { builtin: number } | undefined;
    if (!m) { 
      result = { ok: false, error: 'Model not found' };
      db.exec('ROLLBACK;');
      return result;
    }
    if (m.builtin) { 
      result = { ok: false, error: 'Built-in models cannot be deleted' };
      db.exec('ROLLBACK;');
      return result;
    }

    db.prepare('DELETE FROM models WHERE id = ?').run(id);

    const s = getAllSettings();
    const newChain = (s.fallbackChain ?? []).filter((x: string) => x !== id);
    const newEnabled = { ...s.enabledModels };
    delete newEnabled[id];
    setSettings({ fallbackChain: newChain, enabledModels: newEnabled });

    db.exec('COMMIT;');
    result = { ok: true };
  } catch (err) {
    db.exec('ROLLBACK;');
    result = { ok: false, error: (err as Error).message };
  }

  return result;
}

// ── Usage records ───────────────────────────────────────────────────────────

export function appendUsage(usage: TokenUsage): UsageRecord {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO usage_records (id, conversation_id, model_id, tokens_in, tokens_out, cost_usd)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, usage.conversationId, usage.modelId, usage.tokensIn, usage.tokensOut, usage.costUsd);
  return { ...usage, id };
}

export function getMonthlyUsage(): UsageRecord[] {
  const rows = db.prepare(
    `SELECT id, conversation_id, model_id, tokens_in, tokens_out, cost_usd, timestamp
     FROM usage_records
     WHERE month = strftime('%Y-%m', 'now')
     ORDER BY timestamp ASC`
  ).all() as Array<{
    id: string; conversation_id: string; model_id: string;
    tokens_in: number; tokens_out: number; cost_usd: number; timestamp: number;
  }>;
  return rows.map(r => ({
    id: r.id,
    modelId: r.model_id,
    tokensIn: r.tokens_in,
    tokensOut: r.tokens_out,
    costUsd: r.cost_usd,
    conversationId: r.conversation_id,
    timestamp: r.timestamp,
  }));
}

export function resetUsage(): { deletedCount: number } {
  const result = db.prepare(
    `DELETE FROM usage_records WHERE month = strftime('%Y-%m', 'now')`
  ).run();
  return { deletedCount: Number(result.changes ?? 0) };
}

// ── Conversations & Messages ────────────────────────────────────────────────

export function saveConversation(id: string, title: string): void {
  db.prepare(
    `INSERT INTO conversations (id, title)
     VALUES (?, ?)
     ON CONFLICT(id) DO UPDATE SET updated_at = strftime('%s', 'now')`
  ).run(id, title);
}

export function saveMessage(msg: {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  modelId?: string;
  category?: string;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  ttftMs?: number;
  confidence?: number;
  routingDecision?: string;
}): void {
  db.prepare(
    `INSERT OR IGNORE INTO messages
       (id, conversation_id, role, content, model_id, category, tokens_in, tokens_out,
        cost_usd, ttft_ms, confidence, routing_decision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msg.id, msg.conversationId, msg.role, msg.content,
    msg.modelId ?? null, msg.category ?? null,
    msg.tokensIn ?? 0, msg.tokensOut ?? 0,
    msg.costUsd ?? 0, msg.ttftMs ?? null,
    msg.confidence ?? null, msg.routingDecision ?? null,
  );
  db.prepare(
    `UPDATE conversations SET updated_at = strftime('%s', 'now') WHERE id = ?`
  ).run(msg.conversationId);
}

export function listConversations(workspaceId?: string | null): Array<{ id: string; title: string; updatedAt: number; lastModel: string | null; lastCategory: string | null }> {
  // Always include proxy sessions (title starts with '[Proxy]') alongside workspace filter.
  const baseSelect = `SELECT c.id, c.title, c.updated_at,
     (SELECT model_id FROM messages WHERE conversation_id = c.id AND role = 'assistant'
      ORDER BY created_at DESC LIMIT 1) AS last_model,
     (SELECT category FROM messages WHERE conversation_id = c.id AND role = 'assistant'
      ORDER BY created_at DESC LIMIT 1) AS last_category
   FROM conversations c
   WHERE c.deleted_at IS NULL`;

  let sql: string;
  let rows: Array<{ id: string; title: string; updated_at: number; last_model: string | null; last_category: string | null }>;

  if (workspaceId != null) {
    // Workspace active: show that workspace's conversations + all proxy sessions
    sql = `${baseSelect} AND (c.workspace_id = ? OR c.title LIKE '[Proxy]%') ORDER BY c.updated_at DESC LIMIT 100`;
    rows = db.prepare(sql).all(workspaceId) as typeof rows;
  } else if (workspaceId === null) {
    // Explicit null: workspace-less conversations + proxy sessions
    sql = `${baseSelect} AND (c.workspace_id IS NULL OR c.title LIKE '[Proxy]%') ORDER BY c.updated_at DESC LIMIT 100`;
    rows = db.prepare(sql).all() as typeof rows;
  } else {
    // undefined: show everything
    sql = `${baseSelect} ORDER BY c.updated_at DESC LIMIT 100`;
    rows = db.prepare(sql).all() as typeof rows;
  }

  return rows.map(r => ({
    id: r.id, title: r.title, updatedAt: r.updated_at,
    lastModel: r.last_model, lastCategory: r.last_category,
  }));
}

export function deleteConversation(id: string): void {
  db.prepare(`UPDATE conversations SET deleted_at = strftime('%s', 'now') WHERE id = ?`).run(id);
}

export function getMessages(conversationId: string): Array<{
  id: string; role: string; content: string; modelId: string | null;
  category: string | null; tokensIn: number; tokensOut: number; costUsd: number;
  createdAt: number;
}> {
  const rows = db.prepare(
    `SELECT id, role, content, model_id, category, tokens_in, tokens_out, cost_usd, created_at
     FROM messages WHERE conversation_id = ? ORDER BY created_at ASC`
  ).all(conversationId) as Array<{
    id: string; role: string; content: string; model_id: string | null;
    category: string | null; tokens_in: number; tokens_out: number; cost_usd: number;
    created_at: number;
  }>;
  return rows.map(r => ({
    id: r.id, role: r.role, content: r.content,
    modelId: r.model_id, category: r.category,
    tokensIn: r.tokens_in, tokensOut: r.tokens_out, costUsd: r.cost_usd,
    createdAt: r.created_at,
  }));
}

export function updateConversationTitle(id: string, title: string): void {
  db.prepare(`UPDATE conversations SET title = ? WHERE id = ?`).run(title, id);
}

// Delete all but the first `keepCount` messages of a conversation (chronological order).
// Used by chat "edit prompt & regenerate" to drop the edited turn onward.
export function deleteMessagesFrom(conversationId: string, keepCount: number): void {
  db.prepare(
    `DELETE FROM messages WHERE conversation_id = ? AND id IN (
       SELECT id FROM messages WHERE conversation_id = ?
       ORDER BY created_at ASC, rowid ASC
       LIMIT -1 OFFSET ?)`
  ).run(conversationId, conversationId, keepCount);
}

export function saveConversationWithWorkspace(id: string, title: string, workspaceId?: string | null): void {
  db.prepare(
    `INSERT INTO conversations (id, title, workspace_id)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET updated_at = strftime('%s', 'now')`
  ).run(id, title, workspaceId ?? null);
}

// ── Workspace CRUD ───────────────────────────────────────────────────────────

export function listWorkspaces(): Workspace[] {
  const rows = db.prepare(
    `SELECT id, name, path, created_at, last_opened_at FROM workspaces ORDER BY last_opened_at DESC`
  ).all() as Array<{ id: string; name: string; path: string; created_at: number; last_opened_at: number }>;
  return rows.map(r => ({
    id: r.id, name: r.name, path: r.path,
    createdAt: r.created_at, lastOpenedAt: r.last_opened_at,
  }));
}

export function createWorkspaceRecord(id: string, name: string, path: string): void {
  db.prepare(
    `INSERT INTO workspaces (id, name, path) VALUES (?, ?, ?)`
  ).run(id, name, path);
}

export function updateWorkspaceLastOpened(id: string): void {
  db.prepare(`UPDATE workspaces SET last_opened_at = strftime('%s', 'now') WHERE id = ?`).run(id);
}

export function deleteWorkspaceRecord(id: string): void {
  db.prepare(`DELETE FROM workspaces WHERE id = ?`).run(id);
}

// ── Workspace files ─────────────────────────────────────────────────────────

export function listWorkspaceFiles(workspaceId: string): WorkspaceFile[] {
  const rows = db.prepare(
    `SELECT id, workspace_id, filename, extension, content, enabled, created_at
     FROM workspace_files WHERE workspace_id = ? ORDER BY created_at ASC`
  ).all(workspaceId) as Array<{
    id: string; workspace_id: string; filename: string; extension: string;
    content: string; enabled: number; created_at: number;
  }>;
  return rows.map(r => ({
    id: r.id,
    workspaceId: r.workspace_id,
    filename: r.filename,
    extension: r.extension as WorkspaceFile['extension'],
    content: r.content,
    enabled: r.enabled === 1,
    createdAt: r.created_at,
  }));
}

export function createWorkspaceFile(
  id: string,
  workspaceId: string,
  filename: string,
  extension: string,
  content: string,
): WorkspaceFile {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(
    `INSERT INTO workspace_files (id, workspace_id, filename, extension, content, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(id, workspaceId, filename, extension, content, now);
  return { id, workspaceId, filename, extension: extension as WorkspaceFile['extension'], content, enabled: true, createdAt: now };
}

export function updateWorkspaceFileEnabled(id: string, enabled: boolean): void {
  db.prepare(`UPDATE workspace_files SET enabled = ? WHERE id = ?`).run(enabled ? 1 : 0, id);
}

export function deleteWorkspaceFile(id: string): void {
  db.prepare(`DELETE FROM workspace_files WHERE id = ?`).run(id);
}

// ── Connector audit log ─────────────────────────────────────────────────────

export function logConnectorAudit(connector: string, action: string, approved: boolean, detail?: string): void {
  try {
    db.prepare(
      `INSERT INTO connector_audit (connector, action, approved, detail)
       VALUES (?, ?, ?, ?)`
    ).run(connector, action, approved ? 1 : 0, detail ?? null);
  } catch { /* non-fatal */ }
}

// ── Migration V6 — Proxy Gateway tables ──────────────────────────────────────

export function runMigrationV6(): void {
  const v6 = db.prepare('SELECT version FROM schema_version WHERE version = 6').get() as Record<string, unknown> | undefined;
  if (v6) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS proxy_endpoints (
      id              TEXT    PRIMARY KEY,
      name            TEXT    NOT NULL DEFAULT '',
      dialect         TEXT    NOT NULL CHECK(dialect IN ('openai','anthropic','ollama','kimi')),
      port            INTEGER NOT NULL,
      enabled         INTEGER NOT NULL DEFAULT 1,
      auth_token_hash TEXT,
      workspace_id    TEXT    REFERENCES workspaces(id) ON DELETE SET NULL,
      session_ttl_min INTEGER NOT NULL DEFAULT 30,
      created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS proxy_sessions (
      id                  TEXT    PRIMARY KEY,
      composite_key       TEXT    NOT NULL UNIQUE,
      endpoint_id         TEXT    NOT NULL REFERENCES proxy_endpoints(id) ON DELETE CASCADE,
      workspace_id        TEXT    REFERENCES workspaces(id) ON DELETE SET NULL,
      source_ip_hash      TEXT,
      external_session_id TEXT,
      conversation_id     TEXT    REFERENCES conversations(id),
      created_at          INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      last_active_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_proxy_sessions_key ON proxy_sessions(composite_key);
    CREATE INDEX IF NOT EXISTS idx_proxy_sessions_endpoint ON proxy_sessions(endpoint_id);

    CREATE TABLE IF NOT EXISTS proxy_request_log (
      id              TEXT    PRIMARY KEY,
      session_id      TEXT    REFERENCES proxy_sessions(id),
      endpoint_id     TEXT    NOT NULL,
      dialect         TEXT    NOT NULL,
      source_ip_hash  TEXT,
      selected_model  TEXT,
      routing_reason  TEXT,
      tokens_in       INTEGER NOT NULL DEFAULT 0,
      tokens_out      INTEGER NOT NULL DEFAULT 0,
      cost_usd        REAL    NOT NULL DEFAULT 0,
      latency_ms      INTEGER NOT NULL DEFAULT 0,
      http_status     INTEGER NOT NULL DEFAULT 200,
      error_code      TEXT,
      created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_proxy_log_created ON proxy_request_log(created_at);
    CREATE INDEX IF NOT EXISTS idx_proxy_log_endpoint ON proxy_request_log(endpoint_id);

    INSERT OR IGNORE INTO schema_version (version, description)
      VALUES (6, 'Proxy Gateway: proxy_endpoints, proxy_sessions, proxy_request_log');
  `);
}

// ── Proxy endpoints CRUD ─────────────────────────────────────────────────────

function rowToProxyEndpoint(r: Record<string, unknown>): ProxyEndpoint {
  return {
    id:             r.id as string,
    name:           r.name as string,
    dialect:        r.dialect as ProxyEndpoint['dialect'],
    port:           Number(r.port),
    enabled:        (r.enabled as number) === 1,
    authTokenHash:  (r.auth_token_hash as string | null) ?? undefined,
    workspaceId:    (r.workspace_id as string | null) ?? undefined,
    sessionTtlMin:  Number(r.session_ttl_min ?? 30),
    createdAt:      Number(r.created_at),
  };
}

export function listProxyEndpoints(): ProxyEndpoint[] {
  const rows = db.prepare(
    'SELECT * FROM proxy_endpoints ORDER BY created_at ASC'
  ).all() as Array<Record<string, unknown>>;
  return rows.map(rowToProxyEndpoint);
}

export function saveProxyEndpoint(ep: ProxyEndpoint): void {
  db.prepare(`
    INSERT INTO proxy_endpoints (id, name, dialect, port, enabled, auth_token_hash, workspace_id, session_ttl_min)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name            = excluded.name,
      dialect         = excluded.dialect,
      port            = excluded.port,
      enabled         = excluded.enabled,
      auth_token_hash = excluded.auth_token_hash,
      workspace_id    = excluded.workspace_id,
      session_ttl_min = excluded.session_ttl_min
  `).run(
    ep.id, ep.name, ep.dialect, ep.port,
    ep.enabled ? 1 : 0,
    ep.authTokenHash ?? null,
    ep.workspaceId ?? null,
    ep.sessionTtlMin,
  );
}

export function deleteProxyEndpoint(id: string): void {
  db.prepare('DELETE FROM proxy_endpoints WHERE id = ?').run(id);
}

export function getProxyGlobalEnabled(): boolean {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'proxyEnabled'`).get() as
    { value: string } | undefined;
  if (!row) return false;
  try { return JSON.parse(row.value) === true; } catch { return false; }
}

export function setProxyGlobalEnabled(enabled: boolean): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ('proxyEnabled', ?, strftime('%s','now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(JSON.stringify(enabled));
}

// ── Proxy sessions ────────────────────────────────────────────────────────────

export function getProxySessionByKey(compositeKey: string): ProxySession | undefined {
  const row = db.prepare(
    'SELECT * FROM proxy_sessions WHERE composite_key = ?'
  ).get(compositeKey) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  return {
    id:             row.id as string,
    compositeKey:   row.composite_key as string,
    endpointId:     row.endpoint_id as string,
    workspaceId:    (row.workspace_id as string | null) ?? undefined,
    conversationId: (row.conversation_id as string | null) ?? undefined,
    createdAt:      Number(row.created_at),
    lastActiveAt:   Number(row.last_active_at),
  };
}

export function createProxySession(
  id: string,
  compositeKey: string,
  endpointId: string,
  conversationId: string,
  workspaceId?: string,
  sourceIpHash?: string,
  externalSessionId?: string,
): ProxySession {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    INSERT INTO proxy_sessions
      (id, composite_key, endpoint_id, workspace_id, source_ip_hash, external_session_id, conversation_id, created_at, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, compositeKey, endpointId, workspaceId ?? null, sourceIpHash ?? null, externalSessionId ?? null, conversationId, now, now);
  return { id, compositeKey, endpointId, workspaceId, conversationId, createdAt: now, lastActiveAt: now };
}

export function touchProxySession(id: string): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE proxy_sessions SET last_active_at = ? WHERE id = ?').run(now, id);
}

// ── Proxy request log ─────────────────────────────────────────────────────────

export function appendProxyLog(entry: {
  id: string;
  sessionId?: string;
  endpointId: string;
  dialect: string;
  sourceIpHash?: string;
  selectedModel?: string;
  routingReason?: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  httpStatus: number;
  errorCode?: string;
}): void {
  try {
    db.prepare(`
      INSERT INTO proxy_request_log
        (id, session_id, endpoint_id, dialect, source_ip_hash, selected_model, routing_reason,
         tokens_in, tokens_out, cost_usd, latency_ms, http_status, error_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id, entry.sessionId ?? null, entry.endpointId, entry.dialect,
      entry.sourceIpHash ?? null, entry.selectedModel ?? null, entry.routingReason ?? null,
      entry.tokensIn, entry.tokensOut, entry.costUsd, entry.latencyMs,
      entry.httpStatus, entry.errorCode ?? null,
    );
  } catch { /* non-fatal */ }
}

export function getProxyLogs(limit = 200): ProxyRequestLog[] {
  const rows = db.prepare(
    `SELECT * FROM proxy_request_log ORDER BY created_at DESC LIMIT ?`
  ).all(limit) as Array<Record<string, unknown>>;
  return rows.map(r => ({
    id:            r.id as string,
    sessionId:     (r.session_id as string | null) ?? undefined,
    endpointId:    r.endpoint_id as string,
    dialect:       r.dialect as string,
    sourceIpHash:  (r.source_ip_hash as string | null) ?? undefined,
    selectedModel: (r.selected_model as string | null) ?? undefined,
    routingReason: (r.routing_reason as string | null) ?? undefined,
    tokensIn:      Number(r.tokens_in),
    tokensOut:     Number(r.tokens_out),
    costUsd:       Number(r.cost_usd),
    latencyMs:     Number(r.latency_ms),
    httpStatus:    Number(r.http_status),
    errorCode:     (r.error_code as string | null) ?? undefined,
    createdAt:     Number(r.created_at),
  }));
}

export function getProxyMonthlyUsage(): ProxyMonthlyUsage[] {
  const rows = db.prepare(`
    SELECT
      selected_model  AS model_id,
      strftime('%Y-%m', datetime(created_at, 'unixepoch')) AS month,
      SUM(tokens_in)   AS tokens_in,
      SUM(tokens_out)  AS tokens_out,
      SUM(cost_usd)    AS cost_usd,
      COUNT(*)         AS request_count
    FROM proxy_request_log
    WHERE selected_model IS NOT NULL
    GROUP BY selected_model, month
    ORDER BY month DESC, cost_usd DESC
  `).all() as Array<Record<string, unknown>>;
  return rows.map(r => ({
    modelId:      r.model_id as string,
    month:        r.month as string,
    tokensIn:     Number(r.tokens_in),
    tokensOut:    Number(r.tokens_out),
    costUsd:      Number(r.cost_usd),
    requestCount: Number(r.request_count),
  }));
}

// ── Migration V7 — MCP registry + workspace MCP state ────────────────────────

export function runMigrationV7(): void {
  const v7 = db.prepare('SELECT version FROM schema_version WHERE version = 7').get() as Record<string, unknown> | undefined;
  if (v7) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_servers (
      id              TEXT    PRIMARY KEY,
      name            TEXT    NOT NULL UNIQUE,
      description     TEXT    NOT NULL DEFAULT '',
      transport       TEXT    NOT NULL CHECK (transport IN ('stdio','http')),
      command         TEXT,
      args            TEXT    NOT NULL DEFAULT '[]',
      env             TEXT    NOT NULL DEFAULT '{}',
      url             TEXT,
      auth_header     TEXT,
      enabled_global  INTEGER NOT NULL DEFAULT 1,
      tools_cache     TEXT    NOT NULL DEFAULT '[]',
      created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS workspace_mcp_state (
      workspace_id   TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      mcp_server_id  TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
      enabled        INTEGER NOT NULL DEFAULT 0,
      updated_at     INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      PRIMARY KEY (workspace_id, mcp_server_id)
    );

    INSERT OR IGNORE INTO schema_version (version, description)
      VALUES (7, 'MCP registry + workspace MCP state');
  `);
}

// ── MCP registry CRUD ─────────────────────────────────────────────────────────

function rowToMcpServer(r: Record<string, unknown>): McpServer {
  return {
    id:            r.id as string,
    name:          r.name as string,
    description:   r.description as string,
    transport:     r.transport as McpServer['transport'],
    command:       (r.command as string | null) ?? undefined,
    args:          JSON.parse(r.args as string || '[]') as string[],
    env:           JSON.parse(r.env as string || '{}') as Record<string, string>,
    url:           (r.url as string | null) ?? undefined,
    authHeader:    (r.auth_header as string | null) ?? undefined,
    enabledGlobal: (r.enabled_global as number) === 1,
    toolsCache:    JSON.parse(r.tools_cache as string || '[]') as McpToolInfo[],
    createdAt:     Number(r.created_at),
    updatedAt:     Number(r.updated_at),
  };
}

export function getMcpRegistry(): McpServer[] {
  const rows = db.prepare(
    'SELECT * FROM mcp_servers ORDER BY created_at ASC'
  ).all() as Array<Record<string, unknown>>;
  return rows.map(rowToMcpServer);
}

export function upsertMcpServer(server: McpServer): void {
  db.prepare(`
    INSERT INTO mcp_servers
      (id, name, description, transport, command, args, env, url, auth_header, enabled_global, tools_cache)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name           = excluded.name,
      description    = excluded.description,
      transport      = excluded.transport,
      command        = excluded.command,
      args           = excluded.args,
      env            = excluded.env,
      url            = excluded.url,
      auth_header    = excluded.auth_header,
      enabled_global = excluded.enabled_global,
      tools_cache    = excluded.tools_cache,
      updated_at     = strftime('%s','now')
  `).run(
    server.id,
    server.name,
    server.description,
    server.transport,
    server.command ?? null,
    JSON.stringify(server.args),
    JSON.stringify(server.env),
    server.url ?? null,
    server.authHeader ?? null,
    server.enabledGlobal ? 1 : 0,
    JSON.stringify(server.toolsCache),
  );
}

export function deleteMcpServer(id: string): void {
  db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id);
}

export function mergeImportMcp(servers: McpServer[]): { added: number; skipped: number } {
  let added = 0;
  let skipped = 0;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO mcp_servers
      (id, name, description, transport, command, args, env, url, auth_header, enabled_global, tools_cache)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const s of servers) {
    const result = stmt.run(
      s.id, s.name, s.description, s.transport,
      s.command ?? null, JSON.stringify(s.args ?? []), JSON.stringify(s.env ?? {}),
      s.url ?? null, s.authHeader ?? null, s.enabledGlobal ? 1 : 0, JSON.stringify(s.toolsCache ?? []),
    );
    if ((result.changes ?? 0) > 0) added++; else skipped++;
  }
  return { added, skipped };
}

export function cacheMcpTools(serverId: string, tools: McpToolInfo[]): void {
  db.prepare(
    `UPDATE mcp_servers SET tools_cache = ?, updated_at = strftime('%s','now') WHERE id = ?`
  ).run(JSON.stringify(tools), serverId);
}

// ── Workspace MCP state ───────────────────────────────────────────────────────

export function getWorkspaceMcpState(workspaceId: string): Record<string, boolean> {
  const rows = db.prepare(
    'SELECT mcp_server_id, enabled FROM workspace_mcp_state WHERE workspace_id = ?'
  ).all(workspaceId) as Array<{ mcp_server_id: string; enabled: number }>;
  const result: Record<string, boolean> = {};
  for (const r of rows) {
    result[r.mcp_server_id] = r.enabled === 1;
  }
  return result;
}

export function setWorkspaceMcpEnabled(workspaceId: string, mcpId: string, enabled: boolean): void {
  db.prepare(`
    INSERT INTO workspace_mcp_state (workspace_id, mcp_server_id, enabled)
    VALUES (?, ?, ?)
    ON CONFLICT(workspace_id, mcp_server_id) DO UPDATE SET
      enabled    = excluded.enabled,
      updated_at = strftime('%s','now')
  `).run(workspaceId, mcpId, enabled ? 1 : 0);
}