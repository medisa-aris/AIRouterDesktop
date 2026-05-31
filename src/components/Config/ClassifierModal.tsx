import React, { useState } from 'react';
import Icon from '../Icons';
import type { ModelDef } from '../../lib/types';

interface ClassifierModalProps {
  models: ModelDef[];
  configuredKeys: Record<string, string>;
  enabledModels: Record<string, boolean>;
  selectedId: string;
  onSave: (modelId: string) => void;
  onClose: () => void;
}

function modelIsAvailable(m: ModelDef, configuredKeys: Record<string, string>, enabledModels: Record<string, boolean>): boolean {
  const hasKey = !!(configuredKeys[m.providerKey] && configuredKeys[m.providerKey] !== '');
  const isEnabled = enabledModels[m.id] !== false;
  return hasKey && isEnabled;
}

const ClassifierModal: React.FC<ClassifierModalProps> = ({
  models, configuredKeys, enabledModels, selectedId, onSave, onClose,
}) => {
  const [picked, setPicked] = useState(selectedId);

  const available = models.filter(m => modelIsAvailable(m, configuredKeys, enabledModels));
  const unavailable = models.filter(m => !modelIsAvailable(m, configuredKeys, enabledModels));

  return (
    <div className="model-form-overlay" onClick={onClose}>
      <div className="model-form-card" style={{ maxWidth: 520 }} onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="model-form-head">
          <span>Classifier model</span>
          <button className="btn subtle btn-icon" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="model-form-body">
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 16px', lineHeight: 1.5 }}>
            Select which model reads each user prompt and decides the best routing target.
            Only models with a configured API key and enabled in the registry are available.
          </p>

          {available.length === 0 && (
            <div style={{ padding: '12px 14px', background: 'var(--caution-bg)', color: 'var(--caution)', borderRadius: 6, fontSize: 13 }}>
              No active models available. Configure API keys in the AI config tab and enable models in the registry.
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {available.map(m => (
              <label
                key={m.id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '10px 12px', borderRadius: 8, cursor: 'pointer',
                  background: picked === m.id ? 'color-mix(in oklch, var(--accent) 8%, var(--card))' : 'var(--card)',
                  border: `1px solid ${picked === m.id ? 'color-mix(in oklch, var(--accent) 40%, transparent)' : 'var(--card-stroke)'}`,
                  transition: 'all .15s',
                }}
                onClick={() => setPicked(m.id)}
              >
                <input type="radio" style={{ display: 'none' }} checked={picked === m.id} readOnly />
                <span className="mdot" style={{ background: m.color, width: 10, height: 10, flex: '0 0 10px' }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)' }}>{m.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                    {m.provider} · {m.api} · {m.tier}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  {m.strengths.slice(0, 3).map(s => (
                    <span key={s} className="pill" style={{ fontSize: 10, height: 18, padding: '0 6px' }}>{s}</span>
                  ))}
                </div>
                {picked === m.id && (
                  <span style={{ color: 'var(--accent)', flex: '0 0 auto' }}>
                    <Icon name="check" size={14} />
                  </span>
                )}
              </label>
            ))}

            {unavailable.length > 0 && (
              <>
                <div style={{ fontSize: 11, color: 'var(--text-tertiary)', margin: '8px 0 4px', textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: 700 }}>
                  Not available (no key or disabled)
                </div>
                {unavailable.map(m => (
                  <div
                    key={m.id}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '8px 12px', borderRadius: 8, opacity: 0.4,
                      background: 'var(--card)', border: '1px solid var(--card-stroke)',
                    }}
                  >
                    <span className="mdot" style={{ background: m.color, width: 10, height: 10, flex: '0 0 10px' }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{m.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{m.provider} · no key or disabled</div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '14px 20px', borderTop: '1px solid var(--divider)' }}>
          <button className="btn subtle" onClick={onClose}>Cancel</button>
          <button
            className="btn accent"
            disabled={!picked || !available.find(m => m.id === picked)}
            onClick={() => onSave(picked)}
          >
            Select model
          </button>
        </div>
      </div>
    </div>
  );
};

export default ClassifierModal;
