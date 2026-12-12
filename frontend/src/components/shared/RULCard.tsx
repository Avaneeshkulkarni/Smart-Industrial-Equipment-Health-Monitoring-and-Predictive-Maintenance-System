import React from 'react';
import { Clock, Info } from 'lucide-react';
import type { RULPrediction } from '../../types';
import { Card } from '../ui/Card';
import { cn } from '../ui/cn';

interface RULCardProps {
  rul?: RULPrediction;
  isRealModel?: boolean;
  className?: string;
}

/**
 * Remaining Useful Life card.
 * Per V4.1 integrity policy, backend `_compute_rul_from_health()` emits a
 * heuristic estimate rather than a validated RUL prediction; therefore this card
 * preserves the structural slot while suppressing heuristic day estimates,
 * intervals, and confidence percentages until a validated RUL model is integrated.
 */
export function RULCard({
  rul: _rul,
  isRealModel: _isRealModel = false,
  className,
}: RULCardProps): React.ReactElement {
  return (
    <Card className={cn('flex flex-col justify-between gap-2 p-5', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[14px] text-[var(--text-secondary)]">
          <Clock size={14} aria-hidden="true" />
          <span>Remaining useful life</span>
        </span>
        <span className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
          <Info size={11} aria-hidden="true" />
          Unavailable
        </span>
      </div>

      <p className="text-[30px] font-semibold leading-9 text-[var(--text-primary)] font-mono tabular-nums">
        —
      </p>

      <div className="space-y-0.5">
        <p className="text-[14px] font-medium text-[var(--text-primary)]">Unavailable</p>
        <p className="text-[12px] leading-4 text-[var(--text-secondary)]">
          No validated RUL model is currently available. Heuristic day estimates are withheld.
        </p>
      </div>
    </Card>
  );
}
