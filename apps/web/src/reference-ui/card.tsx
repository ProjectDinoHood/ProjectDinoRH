import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cx } from './cx.js';

interface CardProps {
  children: ReactNode;
  className?: string;
  eyebrow?: string;
  title?: string;
  action?: ReactNode;
  delay?: number;
  variant?: 'default' | 'dark' | 'lime';
}

export function Card({
  children,
  className,
  eyebrow,
  title,
  action,
  delay = 0,
  variant = 'default'
}: CardProps) {
  const reduceMotion = useReducedMotion();
  const isDark = variant === 'dark';
  const isLime = variant === 'lime';
  const bg = isDark
    ? 'border-[#0a0a0a] bg-[#0a0a0a] text-[#f5f3ee]'
    : isLime
      ? 'bg-[#ccff00] text-[#0a0a0a] border-[#0a0a0a]'
      : 'bg-white/60 text-[#0a0a0a] border-[#0a0a0a]/12';

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: reduceMotion ? 0 : 0.6,
        delay: reduceMotion ? 0 : delay,
        ease: [0.25, 0.1, 0.25, 1]
      }}
      whileHover={reduceMotion ? undefined : { y: -3 }}
      className={cx(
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
              <h3
                className={cx(
                  'text-base lg:text-lg font-bold uppercase leading-tight tracking-tight',
                  isDark ? 'text-[#ccff00]' : 'text-[#0a0a0a]'
                )}
              >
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
}
