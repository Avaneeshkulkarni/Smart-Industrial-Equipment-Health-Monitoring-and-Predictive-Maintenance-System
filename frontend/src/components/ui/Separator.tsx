import React from 'react';
import { cn } from './cn';

export const Separator: React.FC<{
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}> = ({ orientation = 'horizontal', className }) => (
  <div
    role="separator"
    aria-orientation={orientation}
    className={cn(
      'shrink-0 bg-[var(--border-default)]',
      orientation === 'horizontal' ? 'h-px w-full' : 'h-4 w-px',
      className
    )}
  />
);
