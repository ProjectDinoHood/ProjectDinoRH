import React from 'react';
import { Card } from '../Card';
import { RingGauge } from '../RingGauge';

export const VerifierPerformanceCard: React.FC = () => {
  return (
    <Card
      delay={0.45}
      eyebrow="Your performance"
      title="Verifier metrics"
      className="min-h-[260px]"
    >
      <div className="flex items-center justify-around gap-4 mt-2">
        <RingGauge value={0.94} label="Acceptance" display="94%" size={110} />
        <RingGauge
          value={0.82}
          label="Reputation"
          display="0.82"
          size={110}
          color="#0a0a0a"
        />
      </div>
      <div className="mt-5 pt-4 border-t border-[#0a0a0a]/10 grid grid-cols-3 gap-2 text-center">
        {[
          { k: 'Findings', v: '188' },
          { k: 'Streak', v: '14d' },
          { k: 'Rank', v: '#42' }
        ].map((s) => (
          <div key={s.k}>
            <div className="text-lg font-bold text-[#0a0a0a]">{s.v}</div>
            <div className="font-mono text-[9px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
              {s.k}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
};
