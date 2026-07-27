import React from 'react';
import { motion } from 'framer-motion';
import { Card } from '../Card';

const pins = [
  { x: 22, y: 40 },
  { x: 30, y: 32 },
  { x: 48, y: 38 },
  { x: 55, y: 55 },
  { x: 68, y: 42 },
  { x: 78, y: 50 },
  { x: 82, y: 30 }
];

export const AnchorMapCard: React.FC = () => {
  return (
    <Card
      delay={0.15}
      eyebrow="Records anchored / 24h"
      title="Global anchor activity"
      className="min-h-[260px]"
    >
      <div className="flex items-baseline gap-3 mb-4">
        <span className="text-3xl lg:text-4xl font-bold text-[#0a0a0a]">
          1,673
        </span>
        <span className="font-mono text-[10px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
          records / 24h
        </span>
      </div>
      <div className="relative w-full aspect-[16/7] bg-[#0a0a0a]/[0.02] rounded-xl border border-[#0a0a0a]/10 overflow-hidden">
        {/* Fake continents - stylized dots */}
        <svg
          viewBox="0 0 100 50"
          className="absolute inset-0 w-full h-full"
          preserveAspectRatio="none"
        >
          {Array.from({ length: 300 }).map((_, i) => {
            const x = (i * 37) % 100;
            const y = ((i * 53) % 45) + 3;
            const noise = (i * 13) % 7 < 4;
            if (!noise) return null;
            return (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={0.35}
                fill="rgba(10,10,10,0.28)"
              />
            );
          })}
        </svg>
        {/* Anchor pins */}
        {pins.map((p, i) => (
          <React.Fragment key={i}>
            <motion.span
              className="absolute rounded-full bg-[#ccff00] border border-[#0a0a0a]"
              style={{
                left: `${p.x}%`,
                top: `${p.y}%`,
                width: 10,
                height: 10,
                transform: 'translate(-50%,-50%)'
              }}
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{
                delay: 0.3 + i * 0.1,
                type: 'spring',
                stiffness: 300
              }}
            />
            <motion.span
              className="absolute rounded-full border border-[#ccff00]"
              style={{
                left: `${p.x}%`,
                top: `${p.y}%`,
                width: 10,
                height: 10,
                transform: 'translate(-50%,-50%)'
              }}
              animate={{ scale: [1, 3, 1], opacity: [0.9, 0, 0.9] }}
              transition={{ duration: 2.4, delay: i * 0.3, repeat: Infinity }}
            />
          </React.Fragment>
        ))}
      </div>
      <div className="flex items-center justify-between mt-4 font-mono text-[10px] tracking-[0.2em] uppercase text-[#0a0a0a]/50">
        <span>7 regions · 47 orgs</span>
        <span>Live · Robinhood Chain</span>
      </div>
    </Card>
  );
};
