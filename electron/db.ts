import { app, safeStorage } from 'electron';
import { join } from 'path';
import { randomUUID } from 'crypto';
// 🌟 SWAP OUT NATIVE C++ ENGINES FOR NODE v24 BUILT-IN DRIVER
import { DatabaseSync } from 'node:sqlite'; 
import type {
  AppSettings, ModelDef, TokenUsage, UsageRecord,
  ConnectorConfig, ConnectorSettings, Workspace, WorkspaceFile,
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
};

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
  const wsFilter = workspaceId != null
    ? 'AND c.workspace_id = ?'
    : workspaceId === null
      ? 'AND c.workspace_id IS NULL'
      : '';
  const sql = `SELECT c.id, c.title, c.updated_at,
       (SELECT model_id FROM messages WHERE conversation_id = c.id AND role = 'assistant'
        ORDER BY created_at DESC LIMIT 1) AS last_model,
       (SELECT category FROM messages WHERE conversation_id = c.id AND role = 'assistant'
        ORDER BY created_at DESC LIMIT 1) AS last_category
     FROM conversations c
     WHERE c.deleted_at IS NULL ${wsFilter}
     ORDER BY c.updated_at DESC LIMIT 50`;
  const rows = (workspaceId != null
    ? db.prepare(sql).all(workspaceId)
    : db.prepare(sql).all()
  ) as Array<{ id: string; title: string; updated_at: number; last_model: string | null; last_category: string | null }>;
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