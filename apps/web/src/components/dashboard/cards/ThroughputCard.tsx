import React from 'react';
import { motion } from 'framer-motion';
import { Card } from '../Card';

const windows = [
  { label: '34m', value: 42, highlight: false },
  { label: '1h 24m', value: 78, highlight: false },
  { label: '4h 30m', value: 100, highlight: true },
  { label: '46m', value: 55, highlight: false }
];

export const ThroughputCard: React.FC = () => {
  return (
    <Card
      delay={0.3}
      eyebrow="Anchoring throughput"
      title="Records / rolling window"
      className="min-h-[260px]"
    >
      <div className="flex items-baseline gap-3 mb-6">
        <span className="text-4xl lg:text-5xl font-bold text-[#0a0a0a] leading-none">
          1,673
        </span>
        <span className="font-mono text-[11px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
          last 24h
        </span>
      </div>

      <div className="w-full h-3 border border-[#0a0a0a]/20 rounded-full overflow-hidden flex">
        {windows.map((w, i) => (
          <motion.div
            key={i}
            initial={{ width: 0 }}
            animate={{
              width: `${(w.value / windows.reduce((s, x) => s + x.value, 0)) * 100}%`
            }}
            transition={{
              duration: 1,
              delay: 0.1 + i * 0.15,
              ease: [0.25, 0.1, 0.25, 1]
            }}
            className={
              w.highlight
                ? 'h-full bg-[#ccff00] border-r border-[#0a0a0a]'
                : 'h-full bg-[#0a0a0a]/15 border-r border-[#0a0a0a]/30'
            }
          />
        ))}
      </div>

      <div className="flex items-center justify-between mt-4">
        {windows.map((w, i) => (
          <div key={i} className="flex flex-col items-center gap-1">
            <div
              className={`w-2 h-2 border border-[#0a0a0a] ${w.highlight ? 'bg-[#ccff00]' : 'bg-transparent'}`}
            />
            <span className="font-mono text-[10px] tracking-[0.15em] uppercase text-[#0a0a0a]/60">
              {w.label}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-6 pt-4 border-t border-[#0a0a0a]/10 grid grid-cols-3 gap-3 text-center">
        {[
          { k: 'Peak', v: '187/min' },
          { k: 'Median', v: '69/min' },
          { k: 'Corrections', v: '12' }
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
