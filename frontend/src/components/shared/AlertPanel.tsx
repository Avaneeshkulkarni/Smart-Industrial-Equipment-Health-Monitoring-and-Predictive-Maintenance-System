import React from 'react';
import { AlertTriangle, XCircle, CheckCircle2, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Alert } from '../../types';
import { StatusBadge } from './StatusBadge';
import { formatRelativeAge } from '../../utils/chartData';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { cn } from '../ui/cn';

interface AlertPanelProps {
  alerts: Alert[];
  equipmentId?: string;
  onAcknowledge?: (id: string) => void;
  onResolve?: (id: string) => void;
  pendingAlertId?: string | null;
  maxItems?: number;
  showActions?: boolean;
  className?: string;
}

const SEVERITY_ICONS = {
  critical: XCircle,
  warning: AlertTriangle,
  info: CheckCircle2,
};

export function AlertPanel({
  alerts,
  equipmentId,
  onAcknowledge,
  onResolve,
  pendingAlertId,
  maxItems,
  showActions = true,
  className,
}: AlertPanelProps): React.ReactElement {
  const displayed = maxItems ? alerts.slice(0, maxItems) : alerts;

  if (displayed.length === 0) {
    return (
      <Card className={cn('p-6 text-center', className)}>
        <CheckCircle2
          size={22}
          className="mx-auto mb-2 text-[var(--status-healthy-text)]"
          aria-hidden="true"
        />
        <p className="text-[13px] font-medium text-[var(--text-primary)]">No active alerts</p>
        <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
          No active alert records are currently open for this equipment.
        </p>
      </Card>
    );
  }

  return (
    <div className={cn('space-y-2.5', className)}>
      {displayed.map((alert) => {
        const Icon = SEVERITY_ICONS[alert.severity] ?? AlertTriangle;
        const isBusy = pendingAlertId === alert.id;
        return (
          <Card
            key={alert.id}
            className={cn(
              'p-4 border-l-2 transition-colors',
              alert.severity === 'critical'
                ? 'border-l-[var(--status-critical-text)]'
                : alert.severity === 'warning'
                ? 'border-l-[var(--status-warning-text)]'
                : 'border-l-[var(--text-secondary)]',
              alert.status !== 'active' && 'opacity-70',
            )}
          >
            <div className="flex flex-wrap items-start gap-3">
              <Icon
                size={16}
                className={cn(
                  'flex-shrink-0 mt-0.5',
                  alert.severity === 'critical'
                    ? 'text-[var(--status-critical-text)]'
                    : alert.severity === 'warning'
                    ? 'text-[var(--status-warning-text)]'
                    : 'text-[var(--text-secondary)]',
                )}
                aria-hidden="true"
              />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="text-[12px] font-mono text-[var(--text-secondary)]">
                    {alert.id}
                  </span>
                  <span className="text-[14px] font-medium text-[var(--text-primary)]">
                    {alert.title}
                  </span>
                  <StatusBadge status={alert.severity} size="sm" />
                  {alert.status !== 'active' && (
                    <span className="text-[11px] text-[var(--text-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-default)] px-1.5 py-0.5 rounded-[4px] capitalize">
                      {alert.status}
                    </span>
                  )}
                </div>

                <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed mb-2">
                  {alert.message}
                </p>

                <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono text-[var(--text-secondary)]">
                  <span>
                    Triggered:{' '}
                    <span className="text-[var(--text-primary)]">
                      {alert.triggeredAt
                        ? formatRelativeAge(Date.parse(alert.triggeredAt)) || alert.triggeredAt
                        : '—'}
                    </span>
                  </span>
                  {alert.parameterKey && (
                    <span>
                      {alert.parameterKey}:{' '}
                      <span className="text-[var(--text-primary)] font-medium">
                        {typeof alert.parameterValue === 'number' && Number.isFinite(alert.parameterValue)
                          ? alert.parameterValue.toFixed(2)
                          : '—'}
                      </span>
                      {typeof alert.threshold === 'number' && Number.isFinite(alert.threshold)
                        ? ` (limit ${alert.threshold})`
                        : ''}
                    </span>
                  )}
                  {!equipmentId && (
                    <Link
                      to={`/equipment/${encodeURIComponent(alert.equipmentId)}`}
                      className="inline-flex items-center gap-0.5 text-[var(--text-primary)] hover:underline"
                    >
                      {alert.equipmentName}
                      <ChevronRight size={12} aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </div>

              {showActions && alert.status === 'active' && (
                <div className="flex items-center gap-2 flex-shrink-0">
                  {onAcknowledge && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => onAcknowledge(alert.id)}
                      aria-label={`Acknowledge alert: ${alert.title}`}
                    >
                      {isBusy ? 'Saving…' : 'Acknowledge'}
                    </Button>
                  )}
                  {onResolve && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => onResolve(alert.id)}
                      aria-label={`Resolve alert: ${alert.title}`}
                    >
                      {isBusy ? 'Saving…' : 'Resolve'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
