import React from 'react';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface OutlineButtonProps {
  children: React.ReactNode;
  href?: string;
  onClick?: () => void;
  className?: string;
  fullWidth?: boolean;
}

export const OutlineButton: React.FC<OutlineButtonProps> = ({
  children,
  href,
  onClick,
  className,
  fullWidth = false
}) => {
  const baseClasses = cn(
    'group inline-flex items-center justify-between gap-3 border border-[#333] px-5 py-3',
    'text-sm font-medium tracking-wide uppercase text-white',
    'transition-all duration-300 hover:border-[#666] hover:bg-white/5',
    fullWidth && 'w-full',
    className
  );

  const content = (
    <>
      <span>{children}</span>
      <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
    </>
  );

  if (href) {
    return (
      <a href={href} className={baseClasses}>
        {content}
      </a>
    );
  }

  return (
    <button onClick={onClick} className={baseClasses}>
      {content}
    </button>
  );
};
