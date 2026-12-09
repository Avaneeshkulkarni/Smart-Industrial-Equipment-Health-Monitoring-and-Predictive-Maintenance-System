import React from 'react';
import { AlertTriangle, XCircle, CheckCircle2, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Alert } from '../../types';
import { StatusBadge } from './StatusBadge';
import { getRelativeTime } from '../../utils/chartData';
import { clsx } from 'clsx';

interface AlertPanelProps {
  alerts: Alert[];
  equipmentId?: string;
  onAcknowledge?: (id: string) => void;
  onResolve?: (id: string) => void;
  maxItems?: number;
  showActions?: boolean;
  className?: string;
}

const SEVERITY_ICONS = {
  critical: XCircle,
  warning:  AlertTriangle,
  info:     CheckCircle2,
};

export function AlertPanel({
  alerts,
  equipmentId,
  onAcknowledge,
  onResolve,
  maxItems,
  showActions = true,
  className,
}: AlertPanelProps): React.ReactElement {
  const displayed = maxItems ? alerts.slice(0, maxItems) : alerts;

  if (displayed.length === 0) {
    return (
      <div
        className={clsx(
          'bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-6 text-center',
          className
        )}
      >
        <CheckCircle2 size={24} className="text-emerald-600 dark:text-emerald-400 mx-auto mb-2" />
        <p className="text-xs font-medium text-slate-800 dark:text-zinc-200">No active alerts</p>
        <p className="text-xs text-slate-500 dark:text-zinc-500 mt-0.5">
          All monitored telemetry channels are within threshold limits.
        </p>
      </div>
    );
  }

  return (
    <div className={clsx('space-y-2.5', className)}>
      {displayed.map((alert) => {
        const Icon = SEVERITY_ICONS[alert.severity] ?? AlertTriangle;
        return (
          <div
            key={alert.id}
            className={clsx(
              'bg-white dark:bg-[#11141a] rounded-lg border border-slate-200 dark:border-zinc-800 border-l-2 p-4 transition-colors',
              alert.severity === 'critical'
                ? 'border-l-red-500'
                : alert.severity === 'warning'
                ? 'border-l-amber-500'
                : 'border-l-blue-500',
              alert.status !== 'active' && 'opacity-60'
            )}
          >
            <div className="flex items-start gap-3">
              <Icon
                size={16}
                className={clsx(
                  'flex-shrink-0 mt-0.5',
                  alert.severity === 'critical'
                    ? 'text-red-600 dark:text-red-400'
                    : alert.severity === 'warning'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-blue-600 dark:text-blue-400'
                )}
                aria-hidden="true"
              />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="text-xs font-mono text-slate-500 dark:text-zinc-500">
                    {alert.id}
                  </span>
                  <span className="text-sm font-medium text-slate-900 dark:text-zinc-100">
                    {alert.title}
                  </span>
                  <StatusBadge status={alert.severity} size="sm" />
                  {alert.status !== 'active' && (
                    <span className="text-[11px] text-slate-600 dark:text-zinc-400 bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded capitalize">
                      {alert.status}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed mb-2">
                  {alert.message}
                </p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-zinc-500">
                  <span>
                    Triggered:{' '}
                    <span className="text-slate-700 dark:text-zinc-300">
                      {getRelativeTime(alert.triggeredAt)}
                    </span>
                  </span>
                  {alert.parameterKey && (
                    <span>
                      {alert.parameterKey}:{' '}
                      <span className="text-slate-800 dark:text-zinc-200 font-medium">
                        {alert.parameterValue?.toFixed(2)}
                      </span>{' '}
                      (limit{' '}
                      <span className="text-amber-700 dark:text-amber-400">{alert.threshold}</span>)
                    </span>
                  )}
                  {!equipmentId && (
                    <Link
                      to={`/equipment/${alert.equipmentId}`}
                      className="inline-flex items-center gap-0.5 text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                    >
                      {alert.equipmentName}
                      <ChevronRight size={11} />
                    </Link>
                  )}
                </div>
              </div>

              {showActions && alert.status === 'active' && (
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {onAcknowledge && (
                    <button
                      onClick={() => onAcknowledge(alert.id)}
                      className="text-xs font-medium px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-[#161a22] dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700 rounded transition-colors cursor-pointer"
                      aria-label={`Acknowledge alert: ${alert.title}`}
                    >
                      Acknowledge
                    </button>
                  )}
                  {onResolve && (
                    <button
                      onClick={() => onResolve(alert.id)}
                      className="text-xs font-medium px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/25 rounded transition-colors cursor-pointer"
                      aria-label={`Resolve alert: ${alert.title}`}
                    >
                      Resolve
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
