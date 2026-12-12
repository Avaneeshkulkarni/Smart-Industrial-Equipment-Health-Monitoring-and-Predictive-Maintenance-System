import React from 'react';
import { Wrench, Clock, User, Calendar, Info } from 'lucide-react';
import type { MaintenanceRecommendation, WorkOrder, WorkOrderStatus } from '../../types';
import { PRIORITY_ORDER } from '../../utils/health';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { cn } from '../ui/cn';

interface MaintenancePanelProps {
  recommendations: MaintenanceRecommendation[];
  workOrders: WorkOrder[];
  onUpdateStatus?: (id: string, status: WorkOrderStatus) => void;
  className?: string;
}

const PRIORITY_BADGE_CLASS = {
  critical:
    'text-[var(--status-critical-text)] bg-[var(--status-critical-surface)] border-[var(--status-critical-border)]',
  high: 'text-[var(--status-warning-text)] bg-[var(--status-warning-surface)] border-[var(--status-warning-border)]',
  medium:
    'text-[var(--status-warning-text)] bg-[var(--status-warning-surface)] border-[var(--status-warning-border)]',
  low: 'text-[var(--text-secondary)] bg-[var(--bg-subtle)] border-[var(--border-default)]',
};

const STATUS_TRANSITIONS: Record<WorkOrderStatus, WorkOrderStatus | null> = {
  pending: 'scheduled',
  scheduled: 'in-progress',
  'in-progress': 'completed',
  completed: null,
};

export function MaintenancePanel({
  recommendations,
  workOrders,
  onUpdateStatus,
  className,
}: MaintenancePanelProps): React.ReactElement {
  const sortedRecs = [...recommendations].sort(
    (a, b) => (PRIORITY_ORDER[a.priority] ?? 99) - (PRIORITY_ORDER[b.priority] ?? 99),
  );

  return (
    <div className={cn('space-y-5', className)}>
      {sortedRecs.length > 0 && (
        <div className="space-y-2.5">
          <h4 className="text-[13px] font-medium text-[var(--text-secondary)]">
            Recommended actions
          </h4>
          <div className="space-y-2.5">
            {sortedRecs.map((rec) => (
              <Card key={rec.id} className="p-4">
                <div className="flex flex-wrap items-start gap-2 mb-1.5">
                  <span className="flex-1 text-[14px] font-medium text-[var(--text-primary)]">
                    {rec.title}
                  </span>
                  <span
                    className={cn(
                      'text-[11px] font-medium px-2 py-0.5 rounded-[6px] border capitalize',
                      PRIORITY_BADGE_CLASS[rec.priority],
                    )}
                  >
                    {rec.priority}
                  </span>
                </div>
                <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed mb-3">
                  {rec.description}
                </p>
                {(rec.estimatedCost !== undefined || rec.estimatedDowntime !== undefined) && (
                  <div className="flex flex-wrap gap-4 text-[12px] font-mono text-[var(--text-secondary)] bg-[var(--bg-subtle)] px-3 py-2 rounded-[6px] border border-[var(--border-default)]">
                    {rec.estimatedCost !== undefined && (
                      <span>
                        Est. cost:{' '}
                        <span className="text-[var(--text-primary)] font-medium">
                          ${rec.estimatedCost.toLocaleString()}
                        </span>
                      </span>
                    )}
                    {rec.estimatedDowntime !== undefined && (
                      <span>
                        Est. downtime:{' '}
                        <span className="text-[var(--text-primary)] font-medium">
                          {rec.estimatedDowntime}h
                        </span>
                      </span>
                    )}
                  </div>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}

      {workOrders.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[13px] font-medium text-[var(--text-secondary)]">
              Work orders
            </h4>
          </div>

          <div
            role="note"
            className="flex items-start gap-2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
          >
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Session-only changes: Work order status updates are held in local client state and are
              not persisted to the backend database.
            </span>
          </div>

          <div className="space-y-2.5">
            {workOrders.map((wo) => {
              const nextStatus = STATUS_TRANSITIONS[wo.status];
              return (
                <Card key={wo.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                    <div>
                      <span className="text-[12px] text-[var(--text-secondary)] font-mono">
                        {wo.id}
                      </span>
                      <p className="text-[14px] font-medium text-[var(--text-primary)] mt-0.5">
                        {wo.issue}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'text-[11px] font-medium px-2 py-0.5 rounded-[6px] border capitalize',
                          PRIORITY_BADGE_CLASS[wo.priority],
                        )}
                      >
                        {wo.priority}
                      </span>
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-primary)] capitalize">
                        {wo.status.replace('-', ' ')}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 text-[12px] text-[var(--text-secondary)] mb-3">
                    {wo.technician && (
                      <span className="inline-flex items-center gap-1.5">
                        <User size={12} aria-hidden="true" />
                        {wo.technician}
                      </span>
                    )}
                    {wo.scheduledDate && (
                      <span className="inline-flex items-center gap-1.5 font-mono">
                        <Calendar size={12} aria-hidden="true" />
                        {wo.scheduledDate}
                      </span>
                    )}
                    {wo.estimatedDuration && (
                      <span className="inline-flex items-center gap-1.5 font-mono">
                        <Clock size={12} aria-hidden="true" />
                        {wo.estimatedDuration}h
                      </span>
                    )}
                  </div>

                  {wo.notes && (
                    <p className="text-[12px] text-[var(--text-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-default)] rounded-[6px] p-2.5 mb-3">
                      {wo.notes}
                    </p>
                  )}

                  {onUpdateStatus && nextStatus && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onUpdateStatus(wo.id, nextStatus)}
                      className="capitalize"
                      aria-label={`Advance work order ${wo.id} to ${nextStatus} (session only)`}
                    >
                      Mark as {nextStatus.replace('-', ' ')}
                    </Button>
                  )}
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {sortedRecs.length === 0 && workOrders.length === 0 && (
        <Card className="p-6 text-center text-[var(--text-secondary)]">
          <Wrench size={20} className="mx-auto mb-2" aria-hidden="true" />
          <p className="text-[13px]">No active maintenance items returned for this equipment.</p>
        </Card>
      )}
    </div>
  );
}
