import React from 'react';
import { cn } from '@/lib/utils';

interface SectionLabelProps {
  text: string;
  className?: string;
  centered?: boolean;
}

export const SectionLabel: React.FC<SectionLabelProps> = ({
  text,
  className,
  centered = false
}) => {
  return (
    <span
      className={cn(
        'font-mono text-xs tracking-ultra-wide text-[#666666] uppercase',
        centered && 'text-center block',
        className
      )}
    >
      [ {text} ]
    </span>
  );
};
