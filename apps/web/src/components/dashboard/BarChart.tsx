import React from 'react';
import { motion } from 'framer-motion';

interface BarChartProps {
  data: { label: string; value: number; highlight?: boolean }[];
  height?: number;
}

export const BarChart: React.FC<BarChartProps> = ({ data, height = 130 }) => {
  const max = Math.max(...data.map((d) => d.value));
  return (
    <div
      className="flex items-end justify-between gap-2 h-full w-full"
      style={{ minHeight: height }}
    >
      {data.map((d, i) => {
        const pct = (d.value / max) * 100;
        return (
          <div
            key={`${d.label}-${i}`}
            className="flex-1 flex flex-col items-center gap-2 h-full justify-end min-w-0"
          >
            <div
              className="relative w-full flex flex-col items-center justify-end"
              style={{ height: height }}
            >
              {d.highlight && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.8 + i * 0.06 }}
                  className="absolute -top-1 font-mono text-[10px] text-[#0a0a0a] font-bold bg-[#ccff00] border border-[#0a0a0a] px-1.5 py-0.5 rounded"
                >
                  {d.value}
                </motion.div>
              )}
              <motion.div
                initial={{ height: 0 }}
                animate={{ height: `${pct}%` }}
                transition={{
                  duration: 0.9,
                  delay: 0.1 * i,
                  ease: [0.25, 0.1, 0.25, 1]
                }}
                className={
                  d.highlight
                    ? 'w-full max-w-[28px] bg-[#ccff00] border border-[#0a0a0a] rounded-t-md relative overflow-hidden'
                    : 'w-full max-w-[28px] border border-[#0a0a0a]/25 rounded-t-md'
                }
              >
                {d.highlight && (
                  <div className="absolute inset-x-0 top-0 h-2 bg-[#0a0a0a]/10" />
                )}
              </motion.div>
            </div>
            <span className="font-mono text-[10px] text-[#0a0a0a]/60 uppercase">
              {d.label}
            </span>
          </div>
        );
      })}
    </div>
  );
};
