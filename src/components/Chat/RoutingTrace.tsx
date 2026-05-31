import React from 'react';
import Icon from '../Icons';
import ModelTag from './ModelTag';
import type { RoutingDecision, StreamPhase } from '../../lib/types';

interface RoutingTraceProps {
  trace: RoutingDecision;
  phase: StreamPhase;
}

const RoutingTrace: React.FC<RoutingTraceProps> = ({ trace, phase }) => {
  const top = trace.ranked[0];
  return (
    <div className="trace fade-in">
      <div className="trace-rail">
        <div className={'trace-step' + (phase !== 'idle' ? ' done' : '')}>
          <span className="ts-num">1</span>
          <div>
            <div className="ts-title">Analyzing request</div>
            <div className="ts-meta">
              Classified as <strong>{trace.category}</strong> · {trace.ranked.length} candidates scored
            </div>
          </div>
          {phase === 'classifying'
            ? <span className="spinner" />
            : <Icon name="check" size={14} style={{ color: 'var(--success)' }} />}
        </div>
        <div className={
          'trace-step' +
          (phase === 'streaming' || phase === 'done' ? ' done' : phase === 'routing' ? ' active' : '')
        }>
          <span className="ts-num">2</span>
          <div>
            <div className="ts-title">Routing to model</div>
            <div className="ts-meta">
              {(phase === 'routing' || phase === 'streaming' || phase === 'done')
                ? <><ModelTag id={top.id} /> · {top.conf}% confidence</>
                : 'Waiting…'}
            </div>
          </div>
          {phase === 'routing'
            ? <span className="spinner" />
            : (phase === 'streaming' || phase === 'done')
              ? <Icon name="check" size={14} style={{ color: 'var(--success)' }} />
              : null}
        </div>
      </div>
    </div>
  );
};

export default RoutingTrace;
