import React from 'react';
import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { cn } from '../ui/cn';
import { sanitizeErrorMessage } from '../../utils/errorSanitizer';

export function LoadingSpinner({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <Loader2
      size={size}
      className={cn('animate-spin text-[var(--text-secondary)]', className)}
      aria-label="Loading"
      role="status"
    />
  );
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-card)] p-5 animate-pulse',
        className
      )}
    >
      <div className="mb-3 h-3 w-1/3 rounded bg-[var(--bg-hover)]" />
      <div className="mb-2 h-7 w-1/2 rounded bg-[var(--bg-hover)]" />
      <div className="mb-1.5 h-2.5 w-full rounded bg-[var(--bg-hover)]" />
      <div className="h-2.5 w-4/5 rounded bg-[var(--bg-hover)]" />
    </div>
  );
}

export function SkeletonSensorGrid({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} className="h-48" />
      ))}
    </div>
  );
}

interface EmptyStateProps {
  icon?: React.ElementType;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-10 text-center',
        className
      )}
    >
      {Icon && (
        <Icon
          size={28}
          className="mx-auto mb-3 text-[var(--text-secondary)]"
          aria-hidden="true"
        />
      )}
      <h3 className="text-[14px] font-medium text-[var(--text-primary)] mb-1">{title}</h3>
      {description && (
        <p className="text-[13px] text-[var(--text-secondary)] mb-4 max-w-md mx-auto">
          {description}
        </p>
      )}
      {action}
    </div>
  );
}

interface ErrorStateProps {
  error: Error | unknown;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({ error, onRetry, className }: ErrorStateProps) {
  const message = sanitizeErrorMessage(error);
  return (
    <div
      role="alert"
      className={cn(
        'rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-10 text-center',
        className
      )}
    >
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)]">
        <AlertCircle
          size={18}
          className="text-[var(--status-critical-text)]"
          aria-hidden="true"
        />
      </div>
      <h3 className="text-[14px] font-medium text-[var(--status-critical-text)] mb-1">
        Failed to load data
      </h3>
      <p className="text-[13px] text-[var(--text-secondary)] mb-4 max-w-md mx-auto">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} aria-label="Retry loading data">
          Retry
        </Button>
      )}
    </div>
  );
}

interface StaleDataBannerProps {
  dataUpdatedAt?: number;
  error?: Error | unknown;
  onRetry?: () => void;
  subject?: string;
  className?: string;
}

export function StaleDataBanner({
  dataUpdatedAt,
  error,
  onRetry,
  subject = 'data',
  className,
}: StaleDataBannerProps) {
  const message = sanitizeErrorMessage(error, 'Background refresh failed.');
  const updatedLabel =
    typeof dataUpdatedAt === 'number' && dataUpdatedAt > 0
      ? new Date(dataUpdatedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-3.5 py-2.5 text-[13px] text-[var(--status-warning-text)]',
        className
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <span className="font-medium">Stale {subject}</span>
          <span>
            {' '}
            — showing last known snapshot
            {updatedLabel ? ` from ${updatedLabel}` : ''}. Refresh failed ({message}).
          </span>
        </div>
      </div>
      {onRetry && (
        <Button
          variant="secondary"
          size="sm"
          onClick={onRetry}
          className="h-8 shrink-0"
          aria-label={`Retry refreshing ${subject}`}
        >
          Retry
        </Button>
      )}
    </div>
  );
}
