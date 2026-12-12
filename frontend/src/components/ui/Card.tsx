import React from 'react';
import { cn } from './cn';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  subtleGradient?: boolean;
}

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, subtleGradient = false, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'rounded-[12px] border border-[var(--border-default)] text-[var(--text-primary)]',
        subtleGradient
          ? 'bg-gradient-to-b from-white to-[#f6f6f6] dark:from-[var(--bg-card)] dark:to-[var(--bg-card)]'
          : 'bg-[var(--bg-card)]',
        className
      )}
      {...props}
    />
  )
);
Card.displayName = 'Card';

export const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex flex-col gap-1 p-6 pb-3', className)} {...props} />
  )
);
CardHeader.displayName = 'CardHeader';

export const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h3
      ref={ref}
      className={cn('text-[16px] font-semibold leading-6 text-[var(--text-primary)]', className)}
      {...props}
    />
  )
);
CardTitle.displayName = 'CardTitle';

export const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn('text-[13px] leading-5 text-[var(--text-secondary)]', className)}
    {...props}
  />
));
CardDescription.displayName = 'CardDescription';

export const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('p-6 pt-0', className)} {...props} />
  )
);
CardContent.displayName = 'CardContent';

export interface MetricCardProps {
  label: string;
  value: string;
  summary: string;
  context: string;
  className?: string;
}

export function MetricCard({
  label,
  value,
  summary,
  context,
  className,
}: MetricCardProps): React.ReactElement {
  return (
    <Card
      subtleGradient
      className={cn('flex min-h-[164px] min-w-0 flex-col justify-between p-5', className)}
    >
      <div className="min-w-0 space-y-2">
        <p className="text-[14px] leading-5 text-[var(--text-secondary)] break-words">{label}</p>
        <p className="text-[30px] font-semibold leading-9 tracking-tight text-[var(--text-primary)] tabular-nums break-words">
          {value}
        </p>
      </div>
      <div className="min-w-0 space-y-0.5 pt-3">
        <p className="text-[14px] font-medium leading-5 text-[var(--text-primary)] break-words">{summary}</p>
        <p className="text-[13px] leading-5 text-[var(--text-secondary)] break-words">{context}</p>
      </div>
    </Card>
  );
}
