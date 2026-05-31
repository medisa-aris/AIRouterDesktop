import React, { useState } from 'react';
import Icon from '../Icons';
import type { ModelDef, RoutingRule, RuleCondition, RuleField, RuleOp } from '../../lib/types';

// ── AI rule-generation panel ───────────────────────────────────────────────
function AiGeneratePanel({
  models,
  configuredKeys,
  enabledModels,
  onAppend,
  onReplace,
}: {
  models: ModelDef[];
  configuredKeys: Record<string, string>;
  enabledModels: Record<string, boolean>;
  onAppend: (rules: RoutingRule[]) => void;
  onReplace: (rules: RoutingRule[]) => void;
}) {
  const available = models.filter(m => modelAvailable(m, configuredKeys, enabledModels));
  const [selectedModel, setSelectedModel] = useState(() => available[0]?.id ?? '');
  const [description, setDescription]     = useState('');
  const [status, setStatus]               = useState<'idle' | 'generating' | 'done' | 'error'>('idle');
  const [errorMsg, setErrorMsg]           = useState('');
  const [generated, setGenerated]         = useState<RoutingRule[] | null>(null);

  const candidates = available.map(m => ({ id: m.id, name: m.name, strengths: m.strengths }));

  async function handleGenerate() {
    if (!description.trim() || !selectedModel || !window.llmApi) return;
    setStatus('generating');
    setGenerated(null);
    setErrorMsg('');
    try {
      const result = await window.llmApi.generateRules(description.trim(), selectedModel, candidates);
      if (result.ok && result.rules) {
        setGenerated(result.rules);
        setStatus('done');
      } else {
        setErrorMsg(result.error ?? 'Generation failed.');
        setStatus('error');
      }
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Unexpected error.');
      setStatus('error');
    }
  }

  return (
    <div style={{
      background: 'color-mix(in oklch, var(--accent) 5%, var(--card))',
      border: '1px solid color-mix(in oklch, var(--accent) 22%, transparent)',
      borderRadius: 10, padding: '14px 16px', marginBottom: 16,
    }}>
      {/* Panel title */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent-dark1)' }}>
          ✦ Generate rules with AI
        </span>
      </div>

      {/* AI model selector */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <label style={{ fontSize: 12, color: 'var(--text-secondary)', flex: '0 0 auto' }}>
          Model
        </label>
        {available.length === 0 ? (
          <span style={{ fontSize: 12, color: 'var(--caution)' }}>No active models — configure API keys first</span>
        ) : (
          <select
            className="input"
            style={{ flex: 1, fontSize: 12 }}
            value={selectedModel}
            onChange={e => setSelectedModel(e.target.value)}
          >
            {available.map(m => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.provider})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Description textarea */}
      <textarea
        className="input"
        rows={3}
        style={{ width: '100%', resize: 'vertical', fontSize: 12.5, lineHeight: 1.5, fontFamily: 'var(--font)', boxSizing: 'border-box' }}
        placeholder={'Describe your routing preferences in plain language.\nExamples:\n• Route code questions to GPT-5, philosophical reasoning to Claude Opus, quick chats to Kimi\n• Use the fastest model for messages under 100 chars; use the highest quality for long documents'}
        value={description}
        onChange={e => { setDescription(e.target.value); if (status !== 'idle') setStatus('idle'); }}
        disabled={status === 'generating'}
      />

      {/* Generate button + status */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
        <button
          className="btn accent"
          disabled={!description.trim() || !selectedModel || status === 'generating' || available.length === 0}
          onClick={handleGenerate}
          style={{ fontSize: 12 }}
        >
          {status === 'generating'
            ? <><span className="spinner" style={{ width: 11, height: 11 }} /> Generating…</>
            : '✦ Generate'}
        </button>

        {status === 'error' && (
          <span style={{ fontSize: 12, color: 'var(--critical)', flex: 1 }}>⚠ {errorMsg}</span>
        )}
        {status === 'done' && generated && (
          <span style={{ fontSize: 12, color: 'var(--success)', flex: 1 }}>
            ✓ {generated.length} rule{generated.length !== 1 ? 's' : ''} generated
          </span>
        )}
      </div>

      {/* Preview + action buttons after generation */}
      {status === 'done' && generated && generated.length > 0 && (
        <div style={{ marginTop: 12, background: 'var(--mica-base)', border: '1px solid var(--card-stroke)', borderRadius: 7, padding: '10px 12px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--text-tertiary)', marginBottom: 8 }}>
            Preview — {generated.length} rule{generated.length !== 1 ? 's' : ''}
          </div>
          {generated.map((r, i) => (
            <div key={i} style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '3px 0', borderBottom: i < generated.length - 1 ? '1px solid var(--divider)' : 'none', display: 'flex', gap: 8 }}>
              <span style={{ fontWeight: 600, color: 'var(--text-primary)', flex: 1 }}>{r.name}</span>
              <span style={{ color: 'var(--text-tertiary)' }}>→ {r.targetModelId || '(no target)'}</span>
              <span style={{ color: 'var(--text-tertiary)' }}>{r.conditions.length} cond.</span>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button className="btn accent" style={{ flex: 1, fontSize: 12 }} onClick={() => { onReplace(generated); setStatus('idle'); setDescription(''); setGenerated(null); }}>
              Replace all rules
            </button>
            <button className="btn subtle" style={{ flex: 1, fontSize: 12 }} onClick={() => { onAppend(generated); setStatus('idle'); setGenerated(null); }}>
              Append to existing
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface RulesModalProps {
  models: ModelDef[];
  configuredKeys: Record<string, string>;
  enabledModels: Record<string, boolean>;
  rules: RoutingRule[];
  onSave: (rules: RoutingRule[]) => void;
  onClose: () => void;
}

const FIELD_META: { value: RuleField; label: string; type: 'string' | 'number' | 'boolean' | 'category' | 'tier' }[] = [
  { value: 'category',      label: 'Task category',       type: 'category' },
  { value: 'messageLength', label: 'Message length (chars)', type: 'number' },
  { value: 'hasCode',       label: 'Contains code',       type: 'boolean' },
  { value: 'hasUrl',        label: 'Contains URL',        type: 'boolean' },
  { value: 'tier',          label: 'Model tier',          type: 'tier' },
  { value: 'speed',         label: 'Speed score (1–5)',   type: 'number' },
  { value: 'quality',       label: 'Quality score (1–5)', type: 'number' },
  { value: 'cost',          label: 'Cost efficiency (1–5)', type: 'number' },
];

const CATEGORY_OPTIONS = ['Code', 'Reasoning', 'Writing', 'Vision', 'Long-context', 'Quick chat', 'General chat'];
const TIER_OPTIONS = ['Frontier', 'Balanced', 'Fast', 'Long-context'];
const BOOL_OPTIONS = ['true', 'false'];

const OP_OPTIONS: { value: RuleOp; label: string; forTypes: string[] }[] = [
  { value: 'eq',       label: '=',            forTypes: ['string', 'number', 'boolean', 'category', 'tier'] },
  { value: 'neq',      label: '≠',            forTypes: ['string', 'number', 'boolean', 'category', 'tier'] },
  { value: 'gt',       label: '>',             forTypes: ['number'] },
  { value: 'gte',      label: '≥',             forTypes: ['number'] },
  { value: 'lt',       label: '<',             forTypes: ['number'] },
  { value: 'lte',      label: '≤',             forTypes: ['number'] },
  { value: 'contains', label: 'contains',      forTypes: ['string', 'category'] },
];

function emptyCondition(): RuleCondition {
  return { field: 'category', operator: 'eq', value: 'Code' };
}

function emptyRule(priority: number): RoutingRule {
  return {
    id: crypto.randomUUID(),
    name: `Rule ${priority + 1}`,
    enabled: true,
    priority,
    conditions: [emptyCondition()],
    targetModelId: '',
  };
}

function modelAvailable(m: ModelDef, keys: Record<string, string>, enabled: Record<string, boolean>): boolean {
  return !!(keys[m.providerKey] && keys[m.providerKey] !== '') && enabled[m.id] !== false;
}

function ConditionRow({
  cond, onChange, onRemove, canRemove,
}: { cond: RuleCondition; onChange: (c: RuleCondition) => void; onRemove: () => void; canRemove: boolean }) {
  const meta = FIELD_META.find(f => f.value === cond.field) ?? FIELD_META[0];
  const ops = OP_OPTIONS.filter(o => o.forTypes.includes(meta.type));

  function renderValueInput() {
    if (meta.type === 'category') {
      return (
        <select className="input" style={{ flex: 1, fontSize: 12 }} value={String(cond.value)}
          onChange={e => onChange({ ...cond, value: e.target.value })}>
          {CATEGORY_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      );
    }
    if (meta.type === 'tier') {
      return (
        <select className="input" style={{ flex: 1, fontSize: 12 }} value={String(cond.value)}
          onChange={e => onChange({ ...cond, value: e.target.value })}>
          {TIER_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      );
    }
    if (meta.type === 'boolean') {
      return (
        <select className="input" style={{ flex: 1, fontSize: 12 }} value={String(cond.value)}
          onChange={e => onChange({ ...cond, value: e.target.value })}>
          {BOOL_OPTIONS.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
      );
    }
    return (
      <input className="input" type="number" style={{ flex: 1, fontSize: 12 }}
        value={cond.value} min={1}
        onChange={e => onChange({ ...cond, value: Number(e.target.value) })} />
    );
  }

  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 4 }}>
      {/* Field */}
      <select className="input" style={{ flex: '0 0 175px', fontSize: 12 }} value={cond.field}
        onChange={e => {
          const newField = e.target.value as RuleField;
          const newMeta = FIELD_META.find(f => f.value === newField)!;
          const defaultOp = OP_OPTIONS.find(o => o.forTypes.includes(newMeta.type))?.value ?? 'eq';
          let defaultValue: string | number = newMeta.type === 'category' ? 'Code'
            : newMeta.type === 'tier' ? 'Balanced'
            : newMeta.type === 'boolean' ? 'true' : 3;
          onChange({ field: newField, operator: defaultOp, value: defaultValue });
        }}>
        {FIELD_META.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
      </select>

      {/* Operator */}
      <select className="input" style={{ flex: '0 0 60px', fontSize: 12 }} value={cond.operator}
        onChange={e => onChange({ ...cond, operator: e.target.value as RuleOp })}>
        {ops.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>

      {/* Value */}
      {renderValueInput()}

      {/* Remove */}
      {canRemove && (
        <button className="btn subtle btn-icon" style={{ flex: '0 0 auto', color: 'var(--text-tertiary)' }} onClick={onRemove}>
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
}

function RuleEditor({
  rule, models, configuredKeys, enabledModels, onChange, onDelete,
}: {
  rule: RoutingRule;
  models: ModelDef[];
  configuredKeys: Record<string, string>;
  enabledModels: Record<string, boolean>;
  onChange: (r: RoutingRule) => void;
  onDelete: () => void;
}) {
  const availableModels = models.filter(m => modelAvailable(m, configuredKeys, enabledModels));
  const targetModel = models.find(m => m.id === rule.targetModelId);

  return (
    <div style={{
      background: 'var(--card)', border: '1px solid var(--card-stroke)',
      borderRadius: 10, padding: '14px 16px', marginBottom: 10,
    }}>
      {/* Rule header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <div
          style={{
            width: 8, height: 8, borderRadius: '50%',
            background: rule.enabled ? 'var(--success)' : 'var(--text-tertiary)',
            flex: '0 0 auto', cursor: 'pointer',
          }}
          title={rule.enabled ? 'Enabled — click to disable' : 'Disabled — click to enable'}
          onClick={() => onChange({ ...rule, enabled: !rule.enabled })}
        />
        <input
          className="input"
          style={{ flex: 1, fontWeight: 600, fontSize: 13 }}
          value={rule.name}
          onChange={e => onChange({ ...rule, name: e.target.value })}
          placeholder="Rule name"
        />
        <span style={{ fontSize: 11, color: 'var(--text-tertiary)', flex: '0 0 auto' }}>
          Priority
        </span>
        <input
          className="input"
          type="number"
          style={{ width: 52, fontSize: 12, textAlign: 'center' }}
          value={rule.priority}
          min={0}
          onChange={e => onChange({ ...rule, priority: Number(e.target.value) })}
        />
        <button className="btn subtle btn-icon" style={{ color: 'var(--text-tertiary)' }} onClick={onDelete}>
          <Icon name="x" size={13} />
        </button>
      </div>

      {/* Conditions */}
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--text-tertiary)', marginBottom: 6 }}>
        If all conditions match
      </div>
      {rule.conditions.map((cond, ci) => (
        <ConditionRow
          key={ci}
          cond={cond}
          canRemove={rule.conditions.length > 1}
          onChange={c => {
            const updated = [...rule.conditions];
            updated[ci] = c;
            onChange({ ...rule, conditions: updated });
          }}
          onRemove={() => {
            onChange({ ...rule, conditions: rule.conditions.filter((_, i) => i !== ci) });
          }}
        />
      ))}
      <button
        className="btn subtle"
        style={{ fontSize: 11, padding: '2px 8px', marginTop: 4 }}
        onClick={() => onChange({ ...rule, conditions: [...rule.conditions, emptyCondition()] })}
      >
        + Add condition
      </button>

      {/* Target model */}
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--text-tertiary)', margin: '12px 0 6px' }}>
        Route to
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {targetModel && (
          <span className="mdot" style={{ background: targetModel.color, width: 10, height: 10, flex: '0 0 10px' }} />
        )}
        <select
          className="input"
          style={{ flex: 1, fontSize: 13 }}
          value={rule.targetModelId}
          onChange={e => onChange({ ...rule, targetModelId: e.target.value })}
        >
          <option value="">— Select target model —</option>
          {availableModels.map(m => (
            <option key={m.id} value={m.id}>{m.name} ({m.provider})</option>
          ))}
        </select>
      </div>
      {!rule.targetModelId && (
        <div style={{ fontSize: 11, color: 'var(--caution)', marginTop: 4 }}>Target model required</div>
      )}
    </div>
  );
}

const RulesModal: React.FC<RulesModalProps> = ({
  models, configuredKeys, enabledModels, rules: initialRules, onSave, onClose,
}) => {
  const [rules, setRules] = useState<RoutingRule[]>(
    [...initialRules].sort((a, b) => a.priority - b.priority),
  );
  const [aiPanelOpen, setAiPanelOpen] = useState(false);

  const sorted = [...rules].sort((a, b) => a.priority - b.priority);
  const canSave = rules.every(r => r.targetModelId && r.name.trim());

  function appendRules(newRules: RoutingRule[]) {
    const maxPriority = rules.length > 0 ? Math.max(...rules.map(r => r.priority)) : -1;
    const reindexed = newRules.map((r, i) => ({ ...r, priority: maxPriority + 1 + i }));
    setRules(prev => [...prev, ...reindexed]);
  }

  function replaceRules(newRules: RoutingRule[]) {
    setRules(newRules);
  }

  function updateRule(id: string, updated: RoutingRule) {
    setRules(prev => prev.map(r => r.id === id ? updated : r));
  }

  function deleteRule(id: string) {
    setRules(prev => prev.filter(r => r.id !== id));
  }

  function addRule() {
    const maxPriority = rules.length > 0 ? Math.max(...rules.map(r => r.priority)) + 1 : 0;
    const availableModels = models.filter(m => modelAvailable(m, configuredKeys, enabledModels));
    const newRule = emptyRule(maxPriority);
    if (availableModels.length > 0) newRule.targetModelId = availableModels[0].id;
    setRules(prev => [...prev, newRule]);
  }

  return (
    <div className="model-form-overlay" onClick={onClose}>
      <div
        className="model-form-card"
        style={{ maxWidth: 640, maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="model-form-head">
          <span>Routing rules</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className={'btn' + (aiPanelOpen ? ' accent' : ' subtle')}
              style={{ fontSize: 12, padding: '3px 10px', height: 28 }}
              onClick={() => setAiPanelOpen(v => !v)}
              title="Generate rules using AI"
            >
              ✦ Generate with AI
            </button>
            <button className="btn subtle btn-icon" onClick={onClose}>
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="model-form-body" style={{ overflowY: 'auto', flex: 1 }}>
          {/* AI generation panel */}
          {aiPanelOpen && (
            <AiGeneratePanel
              models={models}
              configuredKeys={configuredKeys}
              enabledModels={enabledModels}
              onAppend={appendRules}
              onReplace={replaceRules}
            />
          )}

          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 16px', lineHeight: 1.5 }}>
            Rules are evaluated in priority order (lowest number first). The first matching rule wins.
            Each rule's conditions are AND-ed together.
          </p>

          {sorted.length === 0 && (
            <div style={{
              padding: '24px', textAlign: 'center', fontSize: 13, color: 'var(--text-tertiary)',
              border: '1px dashed var(--card-stroke)', borderRadius: 10,
            }}>
              No rules yet. Click "+ Add rule" to create your first routing rule.
            </div>
          )}

          {sorted.map(rule => (
            <RuleEditor
              key={rule.id}
              rule={rule}
              models={models}
              configuredKeys={configuredKeys}
              enabledModels={enabledModels}
              onChange={updated => updateRule(rule.id, updated)}
              onDelete={() => deleteRule(rule.id)}
            />
          ))}

          <button className="btn accent" style={{ width: '100%', marginTop: 4 }} onClick={addRule}>
            + Add rule
          </button>
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--divider)' }}>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            {rules.filter(r => r.enabled).length} active rule{rules.filter(r => r.enabled).length !== 1 ? 's' : ''}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn subtle" onClick={onClose}>Cancel</button>
            <button className="btn accent" disabled={!canSave} onClick={() => onSave(rules)}>
              Save rules
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default RulesModal;
