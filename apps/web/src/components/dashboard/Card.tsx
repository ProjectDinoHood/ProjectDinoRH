import React from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  eyebrow?: string;
  title?: React.ReactNode;
  action?: React.ReactNode;
  delay?: number;
  variant?: 'default' | 'dark' | 'lime';
}

export const Card: React.FC<CardProps> = ({
  children,
  className,
  eyebrow,
  title,
  action,
  delay = 0,
  variant = 'default'
}) => {
  const isDark = variant === 'dark';
  const isLime = variant === 'lime';
  const bg = isDark
    ? 'border-[#0a0a0a]'
    : isLime
      ? 'bg-[#ccff00] text-[#0a0a0a] border-[#0a0a0a]'
      : 'bg-white/60 text-[#0a0a0a] border-[#0a0a0a]/12';

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, delay, ease: [0.25, 0.1, 0.25, 1] }}
      whileHover={{ y: -3 }}
      style={
        isDark ? { backgroundColor: '#0a0a0a', color: '#f5f3ee' } : undefined
      }
      className={cn(
        'relative rounded-[24px] border backdrop-blur-xl p-5 lg:p-6 overflow-hidden h-full',
        'shadow-[0_1px_0_rgba(255,255,255,0.6)_inset]',
        bg,
        className
      )}
    >
      {(eyebrow || title || action) && (
        <div className="flex items-start justify-between mb-4 gap-3">
          <div className="min-w-0">
            {eyebrow && (
              <div
                className="font-mono text-[10px] tracking-[0.25em] uppercase mb-1"
                style={
                  isDark
                    ? { color: 'rgba(245,243,238,0.7)' }
                    : { color: 'rgba(10,10,10,0.5)' }
                }
              >
                {eyebrow}
              </div>
            )}
            {title && (
              <h3 className="text-base lg:text-lg font-bold uppercase leading-tight tracking-tight text-[#ccff00]">
                {title}
              </h3>
            )}
          </div>
          {action}
        </div>
      )}
      <div className="relative">{children}</div>
    </motion.div>
  );
};
