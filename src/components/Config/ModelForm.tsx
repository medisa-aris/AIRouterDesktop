import React, { useState, useEffect } from 'react';
import Icon from '../Icons';
import type { ModelDef } from '../../lib/types';

interface ModelFormProps {
  mode: 'create' | 'edit';
  model?: ModelDef;
  onClose: () => void;
  onSaved: () => void;
}

interface CompanyCatalog {
  company: string;
  providerKey: string;
  api: string;
  color: string;
  models: { id: string; name: string; apiModelId: string }[];
}

const COMPANY_CATALOG: CompanyCatalog[] = [
  {
    company: 'Anthropic',
    providerKey: 'claude',
    api: 'Claude API',
    color: 'var(--m-claude)',
    models: [
      { id: 'claude-opus-4.5',   name: 'Claude Opus 4.5',   apiModelId: 'claude-opus-4-5' },
      { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', apiModelId: 'claude-sonnet-4-5' },
      { id: 'claude-haiku-4.5',  name: 'Claude Haiku 4.5',  apiModelId: 'claude-haiku-4-5' },
    ],
  },
  {
    company: 'OpenAI',
    providerKey: 'openai',
    api: 'ChatGPT API',
    color: 'var(--m-openai)',
    models: [
      { id: 'gpt-5',      name: 'GPT-5',      apiModelId: 'gpt-5' },
      { id: 'gpt-5-mini', name: 'GPT-5 mini', apiModelId: 'gpt-5-mini' },
      { id: 'gpt-4o',     name: 'GPT-4o',     apiModelId: 'gpt-4o' },
      { id: 'gpt-4o-mini',name: 'GPT-4o mini',apiModelId: 'gpt-4o-mini' },
    ],
  },
  {
    company: 'Moonshot / Kimi',
    providerKey: 'kimi',
    api: 'Kimi API',
    color: 'var(--m-kimi)',
    models: [
      { id: 'kimi-k2',              name: 'Kimi K2',              apiModelId: 'moonshot-v1-32k' },
      { id: 'moonshot-v1-8k',       name: 'Moonshot v1 8K',       apiModelId: 'moonshot-v1-8k' },
      { id: 'moonshot-v1-128k',     name: 'Moonshot v1 128K',     apiModelId: 'moonshot-v1-128k' },
    ],
  },
  {
    company: 'Ollama (Local)',
    providerKey: 'ollama',
    api: 'Ollama API',
    color: 'var(--m-ollama)',
    models: [
      { id: 'ollama-llama3.2',  name: 'Llama 3.2 (3B)', apiModelId: 'llama3.2' },
      { id: 'ollama-llama3.1',  name: 'Llama 3.1 (8B)', apiModelId: 'llama3.1' },
      { id: 'ollama-mistral',   name: 'Mistral 7B',      apiModelId: 'mistral' },
      { id: 'ollama-codellama', name: 'Code Llama',      apiModelId: 'codellama' },
    ],
  },
  {
    company: 'OpenAI-compatible / Custom',
    providerKey: 'openai',
    api: 'Custom API',
    color: 'var(--text-secondary)',
    models: [],
  },
];

const STRENGTH_OPTIONS = ['code', 'reasoning', 'vision', 'writing', 'chat', 'long-context'];
const TIER_OPTIONS = ['Frontier', 'Balanced', 'Fast', 'Long-context'];
const COLORS = [
  'var(--m-claude)', 'var(--m-openai)', 'var(--m-kimi)', 'var(--m-ollama)',
  '#e74c3c', '#e67e22', '#2ecc71', '#9b59b6', '#1abc9c', '#3498db',
];

function Field({ label, children, error }: { label: string; children: React.ReactNode; error?: string }) {
  return (
    <div className="mf-field">
      <label className="mf-label">{label}</label>
      {children}
      {error && <div className="mf-error">{error}</div>}
    </div>
  );
}

const ModelForm: React.FC<ModelFormProps> = ({ mode, model, onClose, onSaved }) => {
  const isEdit = mode === 'edit';

  // Company / catalog state
  const [companyIdx, setCompanyIdx] = useState(() => {
    if (!model) return 0;
    const idx = COMPANY_CATALOG.findIndex(c => c.providerKey === model.providerKey);
    return idx >= 0 ? idx : 0;
  });
  const [catalogModelId, setCatalogModelId] = useState(() => {
    if (!model) return '';
    const c = COMPANY_CATALOG.find(c => c.providerKey === model.providerKey);
    return c?.models.find(m => m.id === model.id)?.id ?? 'custom';
  });

  const company = COMPANY_CATALOG[companyIdx];

  // Form fields
  const [id,         setId]         = useState(model?.id         ?? '');
  const [name,       setName]       = useState(model?.name       ?? '');
  const [short,      setShort]      = useState(model?.short      ?? '');
  const [apiModelId, setApiModelId] = useState(model?.apiModelId ?? '');
  const [inPrice,    setInPrice]    = useState(String(model?.inPrice  ?? 0));
  const [outPrice,   setOutPrice]   = useState(String(model?.outPrice ?? 0));
  const [ctx,        setCtx]        = useState(String(model?.ctx      ?? 8192));
  const [tier,       setTier]       = useState(model?.tier       ?? 'Balanced');
  const [strengths,  setStrengths]  = useState<string[]>(model?.strengths ?? []);
  const [speed,      setSpeed]      = useState(String(model?.speed   ?? 3));
  const [quality,    setQuality]    = useState(String(model?.quality ?? 3));
  const [cost,       setCost]       = useState(String(model?.cost    ?? 3));
  const [color,      setColor]      = useState(model?.color ?? 'var(--m-openai)');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Prefill from catalog selection
  useEffect(() => {
    if (isEdit || !catalogModelId || catalogModelId === 'custom') return;
    const entry = company.models.find(m => m.id === catalogModelId);
    if (!entry) return;
    setId(entry.id);
    setName(entry.name);
    setShort(entry.name);
    setApiModelId(entry.apiModelId);
  }, [catalogModelId, company, isEdit]);

  // Update color when company changes (for new models)
  useEffect(() => {
    if (!isEdit) setColor(company.color);
  }, [companyIdx, company, isEdit]);

  const toggleStrength = (s: string) => {
    setStrengths(prev =>
      prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]
    );
  };

  const validate = (): boolean => {
    const errs: Record<string, string> = {};
    if (!id.trim()) errs.id = 'Required';
    if (!name.trim()) errs.name = 'Required';
    if (!short.trim()) errs.short = 'Required';
    if (!apiModelId.trim()) errs.apiModelId = 'Required';
    if (isNaN(parseFloat(inPrice)) || parseFloat(inPrice) < 0) errs.inPrice = 'Must be ≥ 0';
    if (isNaN(parseFloat(outPrice)) || parseFloat(outPrice) < 0) errs.outPrice = 'Must be ≥ 0';
    if (!parseInt(ctx) || parseInt(ctx) <= 0) errs.ctx = 'Must be > 0';
    const sp = parseInt(speed), qu = parseInt(quality), co = parseInt(cost);
    if (sp < 1 || sp > 5) errs.speed = '1–5';
    if (qu < 1 || qu > 5) errs.quality = '1–5';
    if (co < 1 || co > 5) errs.cost = '1–5';
    if (strengths.length === 0) errs.strengths = 'Select at least one';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSave = async () => {
    if (!validate() || !window.llmApi) return;
    setSaving(true);
    setErrors({});

    const payload: Omit<ModelDef, 'builtin'> = {
      id: id.trim(),
      name: name.trim(),
      short: short.trim(),
      provider: company.company,
      providerKey: company.providerKey,
      apiModelId: apiModelId.trim(),
      api: company.api,
      color,
      inPrice: parseFloat(inPrice),
      outPrice: parseFloat(outPrice),
      ctx: parseInt(ctx),
      tps: 60,
      ttft: 1.0,
      tier,
      strengths,
      speed: parseInt(speed),
      quality: parseInt(quality),
      cost: parseInt(cost),
    };

    try {
      const result = isEdit
        ? await window.llmApi.updateModel(model!.id, payload)
        : await window.llmApi.createModel(payload);

      if (result.ok) {
        onSaved();
      } else {
        setErrors({ _general: result.error ?? 'Save failed' });
      }
    } catch (err) {
      setErrors({ _general: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="model-form-overlay" onClick={onClose}>
      <div className="model-form-card" onClick={e => e.stopPropagation()}>
        <div className="model-form-head">
          <span>{isEdit ? `Edit ${model?.name}` : 'Add model'}</span>
          <button className="btn subtle btn-icon" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="model-form-body">
          {errors._general && (
            <div style={{ padding: '8px 12px', background: 'var(--critical-bg)', color: 'var(--critical)', borderRadius: 6, fontSize: 13, marginBottom: 12 }}>
              {errors._general}
            </div>
          )}

          {/* Company */}
          <Field label="Company / provider">
            <select
              className="input"
              value={companyIdx}
              onChange={e => { setCompanyIdx(Number(e.target.value)); setCatalogModelId(''); }}
              disabled={isEdit}
            >
              {COMPANY_CATALOG.map((c, i) => (
                <option key={i} value={i}>{c.company}</option>
              ))}
            </select>
          </Field>

          {/* Catalog model */}
          {company.models.length > 0 && !isEdit && (
            <Field label="Catalog model">
              <select
                className="input"
                value={catalogModelId}
                onChange={e => setCatalogModelId(e.target.value)}
              >
                <option value="">— select or type custom below —</option>
                {company.models.map(m => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
                <option value="custom">Custom…</option>
              </select>
            </Field>
          )}

          <div className="mf-row">
            <Field label="Model ID (unique)" error={errors.id}>
              <input
                className="input"
                value={id}
                onChange={e => setId(e.target.value)}
                placeholder="my-model-id"
                readOnly={isEdit && !!model?.builtin}
              />
            </Field>
            <Field label="API model ID" error={errors.apiModelId}>
              <input
                className="input"
                value={apiModelId}
                onChange={e => setApiModelId(e.target.value)}
                placeholder="sent in request body"
              />
            </Field>
          </div>

          <div className="mf-row">
            <Field label="Display name" error={errors.name}>
              <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="My Model" />
            </Field>
            <Field label="Short name" error={errors.short}>
              <input className="input" value={short} onChange={e => setShort(e.target.value)} placeholder="My Model" />
            </Field>
          </div>

          <div className="mf-row">
            <Field label="Input price / 1M tok" error={errors.inPrice}>
              <input className="input" type="number" min={0} step={0.01} value={inPrice} onChange={e => setInPrice(e.target.value)} />
            </Field>
            <Field label="Output price / 1M tok" error={errors.outPrice}>
              <input className="input" type="number" min={0} step={0.01} value={outPrice} onChange={e => setOutPrice(e.target.value)} />
            </Field>
            <Field label="Context (max tokens)" error={errors.ctx}>
              <input className="input" type="number" min={1} value={ctx} onChange={e => setCtx(e.target.value)} />
            </Field>
          </div>

          <div className="mf-row">
            <Field label="Tier">
              <select className="input" value={tier} onChange={e => setTier(e.target.value)}>
                {TIER_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Speed (1–5)" error={errors.speed}>
              <input className="input" type="number" min={1} max={5} value={speed} onChange={e => setSpeed(e.target.value)} />
            </Field>
            <Field label="Quality (1–5)" error={errors.quality}>
              <input className="input" type="number" min={1} max={5} value={quality} onChange={e => setQuality(e.target.value)} />
            </Field>
            <Field label="Cost efficiency (1–5)" error={errors.cost}>
              <input className="input" type="number" min={1} max={5} value={cost} onChange={e => setCost(e.target.value)} />
            </Field>
          </div>

          <Field label="Strengths (select all that apply)" error={errors.strengths}>
            <div className="mf-strength-grid">
              {STRENGTH_OPTIONS.map(s => (
                <button
                  key={s}
                  type="button"
                  className={'mf-strength-btn' + (strengths.includes(s) ? ' sel' : '')}
                  onClick={() => toggleStrength(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </Field>

          <Field label="Color">
            <div className="mf-color-row">
              {COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  className={'mf-color-swatch' + (color === c ? ' sel' : '')}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  title={c}
                />
              ))}
            </div>
          </Field>
        </div>

        <div className="model-form-foot">
          <button className="btn subtle" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn accent" onClick={handleSave} disabled={saving}>
            {saving
              ? <><span className="spinner" style={{ width: 13, height: 13 }} /> Saving…</>
              : <><Icon name="check" size={14} /> {isEdit ? 'Update model' : 'Add model'}</>
            }
          </button>
        </div>
      </div>
    </div>
  );
};

export default ModelForm;
