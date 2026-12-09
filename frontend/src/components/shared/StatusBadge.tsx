import React from 'react';
import { CheckCircle2, AlertTriangle, XCircle, WifiOff } from 'lucide-react';
import type { EquipmentStatus, HealthStatus, AlertSeverity } from '../../types';
import { getStatusBgClass } from '../../utils/health';
import { clsx } from 'clsx';

type StatusValue = EquipmentStatus | HealthStatus | AlertSeverity | 'offline';

interface StatusBadgeProps {
  status: StatusValue;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
  showIcon?: boolean;
  className?: string;
}

const STATUS_ICONS: Record<StatusValue, React.ElementType> = {
  healthy:  CheckCircle2,
  warning:  AlertTriangle,
  critical: XCircle,
  offline:  WifiOff,
  info:     CheckCircle2,
};

const STATUS_LABELS: Record<StatusValue, string> = {
  healthy:  'Healthy',
  warning:  'Warning',
  critical: 'Critical',
  offline:  'Offline',
  info:     'Info',
};

const SIZE_CLASSES = {
  sm: 'text-[11px] px-2 py-0.5 gap-1',
  md: 'text-xs px-2.5 py-0.5 gap-1.5',
  lg: 'text-xs px-3 py-1 gap-1.5',
};

const ICON_SIZES = {
  sm: 11,
  md: 12,
  lg: 13,
};

export function StatusBadge({
  status,
  label,
  size = 'md',
  showIcon = true,
  className,
}: StatusBadgeProps): React.ReactElement {
  const Icon = STATUS_ICONS[status] ?? AlertTriangle;
  const displayLabel = label ?? STATUS_LABELS[status] ?? status;
  const iconSize = ICON_SIZES[size];

  return (
    <span
      className={clsx(
        'inline-flex items-center font-medium rounded-md border',
        getStatusBgClass(status as EquipmentStatus),
        SIZE_CLASSES[size],
        className
      )}
    >
      {showIcon && <Icon size={iconSize} aria-hidden="true" />}
      <span>{displayLabel}</span>
    </span>
  );
}
