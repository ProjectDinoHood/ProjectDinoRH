import React from 'react';
import { motion } from 'framer-motion';

interface RingGaugeProps {
  value: number; // 0..1
  label: string;
  display: string;
  color?: string; // stroke color
  size?: number;
}

export const RingGauge: React.FC<RingGaugeProps> = ({
  value,
  label,
  display,
  color = '#ccff00',
  size = 110
}) => {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, value));

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative" style={{ width: size, height: size }}>
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90 w-full h-full"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgba(10,10,10,0.10)"
            strokeWidth={stroke}
          />
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            initial={{ strokeDashoffset: c }}
            animate={{ strokeDashoffset: c * (1 - clamped) }}
            transition={{ duration: 1.6, ease: [0.25, 0.1, 0.25, 1] }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className="text-lg lg:text-xl font-bold text-[#0a0a0a] leading-none">
            {display}
          </div>
        </div>
      </div>
      <div className="font-mono text-[10px] tracking-[0.2em] text-[#0a0a0a]/60 uppercase">
        {label}
      </div>
    </div>
  );
};
