import React from 'react';
import { useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface MarqueeProps {
  children: React.ReactNode;
  reverse?: boolean;
  className?: string;
  speed?: number;
}

export const Marquee: React.FC<MarqueeProps> = ({
  children,
  reverse = false,
  className,
  speed = 30
}) => {
  const reduceMotion = useReducedMotion();
  return (
    <div className={cn('overflow-hidden whitespace-nowrap', className)}>
      <div
        className={cn(
          'inline-flex',
          !reduceMotion &&
            (reverse ? 'animate-marquee-reverse' : 'animate-marquee')
        )}
        style={reduceMotion ? undefined : { animationDuration: `${speed}s` }}
      >
        <span className="inline-flex items-center">{children}</span>
        <span className="inline-flex items-center">{children}</span>
      </div>
    </div>
  );
};
