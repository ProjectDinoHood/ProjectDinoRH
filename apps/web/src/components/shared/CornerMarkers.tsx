import React from 'react';
import { cn } from '@/lib/utils';

interface CornerMarkersProps {
  className?: string;
  color?: string;
}

export const CornerMarkers: React.FC<CornerMarkersProps> = ({
  className,
  color = 'text-[#444]'
}) => {
  return (
    <>
      <span
        className={cn(
          'absolute top-0 left-0 -translate-x-1/2 -translate-y-1/2 text-xs',
          color,
          className
        )}
      >
        +
      </span>
      <span
        className={cn(
          'absolute top-0 right-0 translate-x-1/2 -translate-y-1/2 text-xs',
          color,
          className
        )}
      >
        +
      </span>
      <span
        className={cn(
          'absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2 text-xs',
          color,
          className
        )}
      >
        +
      </span>
      <span
        className={cn(
          'absolute bottom-0 right-0 translate-x-1/2 translate-y-1/2 text-xs',
          color,
          className
        )}
      >
        +
      </span>
    </>
  );
};
