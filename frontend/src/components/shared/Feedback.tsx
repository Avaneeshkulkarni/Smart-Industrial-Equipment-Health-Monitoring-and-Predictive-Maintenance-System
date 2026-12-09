import React from 'react';
import { Loader2 } from 'lucide-react';
import { clsx } from 'clsx';

export function LoadingSpinner({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <Loader2
      size={size}
      className={clsx('animate-spin text-blue-600 dark:text-blue-500', className)}
      aria-label="Loading..."
      role="status"
    />
  );
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      className={clsx(
        'bg-white dark:bg-[#11141a] rounded-lg border border-slate-200 dark:border-zinc-800 p-4 animate-pulse',
        className
      )}
    >
      <div className="h-3 bg-slate-200 dark:bg-zinc-800 rounded w-1/3 mb-3" />
      <div className="h-6 bg-slate-200 dark:bg-zinc-800 rounded w-1/2 mb-2" />
      <div className="h-2 bg-slate-100 dark:bg-zinc-800/80 rounded w-full mb-1" />
      <div className="h-2 bg-slate-100 dark:bg-zinc-800/80 rounded w-4/5" />
    </div>
  );
}

export function SkeletonSensorGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} />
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
      className={clsx(
        'text-center py-12 px-4 bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg',
        className
      )}
    >
      {Icon && (
        <Icon size={32} className="mx-auto mb-3 text-slate-400 dark:text-zinc-600" aria-hidden="true" />
      )}
      <h3 className="text-sm font-medium text-slate-800 dark:text-zinc-200 mb-1">{title}</h3>
      {description && <p className="text-xs text-slate-500 dark:text-zinc-500 mb-4">{description}</p>}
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
  const message = error instanceof Error ? error.message : 'An unexpected error occurred.';
  return (
    <div
      className={clsx(
        'text-center py-10 px-4 bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg',
        className
      )}
    >
      <div className="w-10 h-10 rounded-full bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 flex items-center justify-center mx-auto mb-3">
        <span className="text-red-600 dark:text-red-400 text-base font-semibold" aria-hidden="true">
          !
        </span>
      </div>
      <h3 className="text-sm font-medium text-red-700 dark:text-red-400 mb-1">
        Failed to load data
      </h3>
      <p className="text-xs text-slate-500 dark:text-zinc-500 mb-4">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 rounded-md text-xs font-medium transition-colors cursor-pointer"
          aria-label="Retry loading data"
        >
          Retry
        </button>
      )}
    </div>
  );
}
