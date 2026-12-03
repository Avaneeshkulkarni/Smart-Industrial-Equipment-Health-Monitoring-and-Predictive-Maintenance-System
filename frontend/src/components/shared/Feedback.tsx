import React from 'react';
import { Loader2 } from 'lucide-react';
import { clsx } from 'clsx';

// ─── Loading Spinner ──────────────────────────────────────────────────────────
export function LoadingSpinner({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <Loader2
      size={size}
      className={clsx('animate-spin text-blue-400', className)}
      aria-label="Loading..."
      role="status"
    />
  );
}

// ─── Skeleton Card ────────────────────────────────────────────────────────────
export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div className={clsx('bg-slate-800/50 rounded-xl border border-slate-700/50 p-4 animate-pulse', className)}>
      <div className="h-3 bg-slate-700 rounded w-1/3 mb-3" />
      <div className="h-6 bg-slate-700 rounded w-1/2 mb-2" />
      <div className="h-2 bg-slate-700 rounded w-full mb-1" />
      <div className="h-2 bg-slate-700 rounded w-4/5" />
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

// ─── Empty State ──────────────────────────────────────────────────────────────
interface EmptyStateProps {
  icon?: React.ElementType;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={clsx('text-center py-12 px-4', className)}>
      {Icon && <Icon size={40} className="mx-auto mb-3 text-slate-600" aria-hidden="true" />}
      <h3 className="text-sm font-semibold text-slate-300 mb-1">{title}</h3>
      {description && <p className="text-sm text-slate-500 mb-4">{description}</p>}
      {action}
    </div>
  );
}

// ─── Error State ──────────────────────────────────────────────────────────────
interface ErrorStateProps {
  error: Error | unknown;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({ error, onRetry, className }: ErrorStateProps) {
  const message = error instanceof Error ? error.message : 'An unexpected error occurred.';
  return (
    <div className={clsx('text-center py-12 px-4', className)}>
      <div className="w-12 h-12 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center mx-auto mb-3">
        <span className="text-red-400 text-xl font-bold" aria-hidden="true">!</span>
      </div>
      <h3 className="text-sm font-semibold text-red-400 mb-1">Failed to load</h3>
      <p className="text-sm text-slate-500 mb-4">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg text-sm transition-colors"
          aria-label="Retry loading data"
        >
          Retry
        </button>
      )}
    </div>
  );
}
