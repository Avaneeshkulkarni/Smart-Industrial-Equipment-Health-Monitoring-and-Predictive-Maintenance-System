import React from 'react';
import type { EquipmentStatus, HealthStatus, AlertSeverity } from '../../types';
import { cn } from '../ui/cn';

type StatusValue = EquipmentStatus | HealthStatus | AlertSeverity | 'offline' | 'unknown';

interface StatusBadgeProps {
  status: StatusValue;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
  showDot?: boolean;
  className?: string;
}

const STATUS_LABELS: Record<StatusValue, string> = {
  healthy: 'Healthy',
  warning: 'Warning',
  degrading: 'Degrading',
  critical: 'Critical',
  offline: 'Offline',
  unknown: 'Unknown',
  info: 'Info',
};

const STATUS_STYLES: Record<StatusValue, { text: string; dot: string; border: string }> = {
  healthy: {
    text: 'text-[var(--status-healthy-text)]',
    dot: 'bg-[var(--status-healthy-dot)]',
    border: 'border-[var(--border-default)]',
  },
  warning: {
    text: 'text-[var(--status-warning-text)]',
    dot: 'bg-[var(--status-warning-dot)]',
    border: 'border-[var(--border-default)]',
  },
  degrading: {
    text: 'text-orange-600 dark:text-orange-400',
    dot: 'bg-orange-500',
    border: 'border-[var(--border-default)]',
  },
  critical: {
    text: 'text-[var(--status-critical-text)]',
    dot: 'bg-[var(--status-critical-dot)]',
    border: 'border-[var(--border-default)]',
  },
  offline: {
    text: 'text-[var(--status-offline-text)]',
    dot: 'bg-[var(--status-offline-dot)]',
    border: 'border-[var(--border-default)]',
  },
  unknown: {
    text: 'text-[var(--text-secondary-strong)]',
    dot: 'bg-[var(--text-secondary)]',
    border: 'border-[var(--border-default)]',
  },
  info: {
    text: 'text-[var(--text-secondary-strong)]',
    dot: 'bg-[var(--text-secondary)]',
    border: 'border-[var(--border-default)]',
  },
};

const SIZE_CLASSES = {
  sm: 'h-6 px-2 text-[12px] gap-1.5',
  md: 'h-6 px-2.5 text-[12px] gap-1.5',
  lg: 'h-7 px-3 text-[12px] gap-2',
};

export function StatusBadge({
  status,
  label,
  size = 'md',
  showDot = true,
  className,
}: StatusBadgeProps): React.ReactElement {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.unknown;
  const displayLabel = label ?? STATUS_LABELS[status] ?? status;

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border font-medium leading-4 whitespace-nowrap',
        style.border,
        style.text,
        SIZE_CLASSES[size],
        className
      )}
    >
      {showDot && (
        <span
          className={cn('h-1.5 w-1.5 shrink-0 rounded-full', style.dot)}
          aria-hidden="true"
        />
      )}
      <span>{displayLabel}</span>
    </span>
  );
}
