import React from 'react';
import { Card } from '../Card';
import { RingGauge } from '../RingGauge';

export const ChainHealthCard: React.FC = () => {
  return (
    <Card
      delay={0.25}
      eyebrow="Chain health"
      title="Registry status"
      className="min-h-[260px]"
    >
      <div className="flex items-center justify-around gap-3 mt-4">
        <RingGauge value={0.87} label="Latency" display="1.2s" size={100} />
        <RingGauge value={0.998} label="Uptime" display="99.8" size={100} />
      </div>
      <div className="mt-5 flex items-center justify-between font-mono text-[10px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
        <span className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#ccff00] border border-[#0a0a0a] animate-pulse" />
          nominal
        </span>
        <span>7d rolling</span>
      </div>
    </Card>
  );
};
