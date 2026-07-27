import React from 'react';
import { Card } from '../Card';
import { Sparkline } from '../Sparkline';

export const DiscrepancyFeedCard: React.FC = () => {
  const data = [4, 7, 5, 9, 8, 12, 10, 15, 13, 17, 14, 19, 22, 18, 24];
  return (
    <Card
      delay={0.4}
      eyebrow="Discrepancies flagged"
      title="Verifier findings · 30d"
      className="min-h-[260px]"
    >
      <div className="flex items-baseline gap-3 mb-2">
        <span className="text-3xl lg:text-4xl font-bold text-[#0a0a0a] leading-none">
          312
        </span>
        <span className="font-mono text-[10px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
          total flagged
        </span>
      </div>
      <div className="flex items-center gap-4 mb-4">
        <div>
          <div className="text-sm font-bold text-[#0a0a0a]">247</div>
          <div className="font-mono text-[9px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
            upheld
          </div>
        </div>
        <div>
          <div className="text-sm font-bold text-[#0a0a0a]">42</div>
          <div className="font-mono text-[9px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
            appealed
          </div>
        </div>
        <div>
          <div className="text-sm font-bold text-[#0a0a0a]">23</div>
          <div className="font-mono text-[9px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
            overturned
          </div>
        </div>
      </div>
      <div className="-mx-2">
        <Sparkline data={data} height={80} />
      </div>
    </Card>
  );
};
