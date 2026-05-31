import React from 'react';
import { MODELS } from '../../lib/models';
import type { LLMProviderType } from '../../lib/types';

interface ModelTagProps {
  id: LLMProviderType;
  size?: 'sm' | 'lg';
}

const ModelTag: React.FC<ModelTagProps> = ({ id, size = 'sm' }) => {
  const m = MODELS[id];
  if (!m) return null;
  return (
    <span className="model-tag" style={{ fontSize: size === 'lg' ? 13 : 12 }}>
      <span className="mdot" style={{ background: m.color }} />
      {m.short}
    </span>
  );
};

export default ModelTag;
