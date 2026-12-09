import React from 'react';
import { Wrench, Clock, User, Calendar } from 'lucide-react';
import type { MaintenanceRecommendation, WorkOrder, WorkOrderStatus } from '../../types';
import { PRIORITY_ORDER } from '../../utils/health';
import { clsx } from 'clsx';

interface MaintenancePanelProps {
  recommendations: MaintenanceRecommendation[];
  workOrders: WorkOrder[];
  onUpdateStatus?: (id: string, status: WorkOrderStatus) => void;
  className?: string;
}

const PRIORITY_COLORS = {
  critical: 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-500/10 dark:border-red-500/25',
  high:     'text-orange-700 bg-orange-50 border-orange-200 dark:text-orange-400 dark:bg-orange-500/10 dark:border-orange-500/25',
  medium:   'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/25',
  low:      'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-500/10 dark:border-blue-500/25',
};

const STATUS_COLORS: Record<WorkOrderStatus, string> = {
  pending:       'text-slate-700 bg-slate-100 dark:text-zinc-400 dark:bg-zinc-800',
  scheduled:     'text-blue-700 bg-blue-50 dark:text-blue-400 dark:bg-blue-500/10',
  'in-progress': 'text-amber-700 bg-amber-50 dark:text-amber-400 dark:bg-amber-500/10',
  completed:     'text-emerald-700 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-500/10',
};

const STATUS_TRANSITIONS: Record<WorkOrderStatus, WorkOrderStatus | null> = {
  pending:       'scheduled',
  scheduled:     'in-progress',
  'in-progress': 'completed',
  completed:     null,
};

export function MaintenancePanel({
  recommendations,
  workOrders,
  onUpdateStatus,
  className,
}: MaintenancePanelProps): React.ReactElement {
  const sortedRecs = [...recommendations].sort(
    (a, b) => (PRIORITY_ORDER[a.priority] ?? 99) - (PRIORITY_ORDER[b.priority] ?? 99)
  );

  return (
    <div className={clsx('space-y-5', className)}>
      {sortedRecs.length > 0 && (
        <div>
          <h4 className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2.5">
            Recommended Actions
          </h4>
          <div className="space-y-2.5">
            {sortedRecs.map((rec) => (
              <div
                key={rec.id}
                className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4"
              >
                <div className="flex flex-wrap items-start gap-2 mb-1.5">
                  <span className="flex-1 text-sm font-medium text-slate-900 dark:text-zinc-100">
                    {rec.title}
                  </span>
                  <span
                    className={clsx(
                      'text-[11px] font-medium px-2 py-0.5 rounded border capitalize',
                      PRIORITY_COLORS[rec.priority]
                    )}
                  >
                    {rec.priority}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed mb-3">
                  {rec.description}
                </p>
                <div className="flex flex-wrap gap-4 text-xs font-mono text-slate-500 dark:text-zinc-400 bg-slate-50 dark:bg-[#0b0d11] px-3 py-2 rounded-md border border-slate-200 dark:border-zinc-800">
                  {rec.estimatedCost !== undefined && (
                    <span>
                      Est. cost:{' '}
                      <span className="text-slate-800 dark:text-zinc-200 font-medium">
                        ${rec.estimatedCost.toLocaleString()}
                      </span>
                    </span>
                  )}
                  {rec.estimatedDowntime !== undefined && (
                    <span>
                      Est. downtime:{' '}
                      <span className="text-slate-800 dark:text-zinc-200 font-medium">
                        {rec.estimatedDowntime}h
                      </span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {workOrders.length > 0 && (
        <div>
          <h4 className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2.5">
            Active Work Orders
          </h4>
          <div className="space-y-2.5">
            {workOrders.map((wo) => {
              const nextStatus = STATUS_TRANSITIONS[wo.status];
              return (
                <div
                  key={wo.id}
                  className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                    <div>
                      <span className="text-xs text-slate-500 dark:text-zinc-500 font-mono">
                        {wo.id}
                      </span>
                      <p className="text-sm font-medium text-slate-900 dark:text-zinc-100 mt-0.5">
                        {wo.issue}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={clsx(
                          'text-[11px] font-medium px-2 py-0.5 rounded border capitalize',
                          PRIORITY_COLORS[wo.priority]
                        )}
                      >
                        {wo.priority}
                      </span>
                      <span
                        className={clsx(
                          'text-[11px] font-medium px-2 py-0.5 rounded capitalize',
                          STATUS_COLORS[wo.status]
                        )}
                      >
                        {wo.status.replace('-', ' ')}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-zinc-400 mb-3">
                    {wo.technician && (
                      <span className="inline-flex items-center gap-1.5">
                        <User size={12} className="text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                        {wo.technician}
                      </span>
                    )}
                    {wo.scheduledDate && (
                      <span className="inline-flex items-center gap-1.5 font-mono">
                        <Calendar size={12} className="text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                        {wo.scheduledDate}
                      </span>
                    )}
                    {wo.estimatedDuration && (
                      <span className="inline-flex items-center gap-1.5 font-mono">
                        <Clock size={12} className="text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                        {wo.estimatedDuration}h
                      </span>
                    )}
                  </div>

                  {wo.notes && (
                    <p className="text-xs text-slate-600 dark:text-zinc-400 bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-2.5 mb-3">
                      {wo.notes}
                    </p>
                  )}

                  {onUpdateStatus && nextStatus && (
                    <button
                      onClick={() => onUpdateStatus(wo.id, nextStatus)}
                      className="text-xs font-medium px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-[#161a22] dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 rounded-md transition-colors capitalize cursor-pointer"
                      aria-label={`Advance work order ${wo.id} to ${nextStatus}`}
                    >
                      Mark as {nextStatus.replace('-', ' ')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {sortedRecs.length === 0 && workOrders.length === 0 && (
        <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-6 text-center text-slate-500 dark:text-zinc-500">
          <Wrench size={20} className="mx-auto mb-2 text-slate-400 dark:text-zinc-600" />
          <p className="text-xs">No active maintenance items for this equipment.</p>
        </div>
      )}
    </div>
  );
}
