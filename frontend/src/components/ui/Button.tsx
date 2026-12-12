import React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[8px] text-[14px] font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-45 select-none',
  {
    variants: {
      variant: {
        primary:
          'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)]',
        secondary:
          'bg-[var(--btn-secondary-bg)] text-[var(--btn-secondary-fg)] border border-[var(--border-input)] hover:bg-[var(--btn-secondary-hover)]',
        outline:
          'bg-transparent text-[var(--text-primary)] border border-[var(--border-input)] hover:bg-[var(--bg-hover)]',
        ghost:
          'bg-transparent text-[var(--text-primary)] hover:bg-[var(--bg-hover)]',
        destructive:
          'bg-[var(--status-critical-surface)] text-[var(--status-critical-text)] border border-[var(--status-critical-border)] hover:opacity-90',
      },
      size: {
        sm: 'h-8 px-3 text-[13px]',
        md: 'h-9 px-3',
        lg: 'h-10 px-4',
        icon: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
