import React from 'react';
import { Clock, Info } from 'lucide-react';
import type { RULPrediction } from '../../types';
import { clsx } from 'clsx';

interface RULCardProps {
  rul: RULPrediction;
  isRealModel?: boolean;
  className?: string;
}

function getRULColor(days: number): string {
  if (days <= 14) return 'text-red-700 dark:text-red-400';
  if (days <= 60) return 'text-amber-700 dark:text-amber-400';
  return 'text-emerald-700 dark:text-emerald-400';
}

function getRULBarColor(days: number): string {
  if (days <= 14) return 'bg-red-500';
  if (days <= 60) return 'bg-amber-500';
  return 'bg-emerald-500';
}

function getRULLabel(days: number): string {
  if (days <= 7)  return 'Critical — replace immediately';
  if (days <= 14) return 'Schedule replacement';
  if (days <= 60) return 'Inspect in next window';
  return 'Normal service interval';
}

export function RULCard({ rul, isRealModel = true, className }: RULCardProps): React.ReactElement {
  const maxDays = 365;
  const barPct = Math.min(100, (rul.estimatedDays / maxDays) * 100);
  const color = getRULColor(rul.estimatedDays);
  const barColor = getRULBarColor(rul.estimatedDays);

  return (
    <div
      className={clsx(
        'bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 flex flex-col justify-between',
        className
      )}
    >
      <div>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Clock size={14} className="text-slate-400 dark:text-zinc-400" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
              Remaining Useful Life
            </h3>
          </div>
          {isRealModel ? (
            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 rounded px-2 py-0.5">
              Model estimate
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-zinc-400 bg-slate-100 dark:bg-zinc-800/80 rounded px-2 py-0.5 border border-slate-200 dark:border-zinc-700">
              <Info size={10} aria-hidden="true" />
              Fallback
            </span>
          )}
        </div>

        <div className="flex items-baseline justify-between mb-2.5">
          <div className="flex items-baseline gap-2">
            <span className={clsx('text-3xl font-semibold font-mono tabular-nums', color)}>
              {rul.estimatedDays}
            </span>
            <span className="text-slate-500 dark:text-zinc-400 text-xs">days</span>
          </div>
          <span className={clsx('text-xs font-medium', color)}>{getRULLabel(rul.estimatedDays)}</span>
        </div>

        <div className="h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-full overflow-hidden mb-3">
          <div
            className={clsx('h-full rounded-full transition-all duration-300', barColor)}
            style={{ width: `${barPct}%` }}
            role="progressbar"
            aria-valuenow={rul.estimatedDays}
            aria-valuemin={0}
            aria-valuemax={maxDays}
            aria-label={`${rul.estimatedDays} days remaining`}
          />
        </div>

        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 mb-3 bg-slate-50 dark:bg-[#0b0d11] px-3 py-2 rounded-md border border-slate-200 dark:border-zinc-800">
          <span>
            Range:{' '}
            <span className="text-slate-800 dark:text-zinc-200 font-mono">
              {rul.lowerBound}–{rul.upperBound} d
            </span>
          </span>
          <span>
            Confidence:{' '}
            <span className="text-slate-800 dark:text-zinc-200 font-mono">
              {Math.round(rul.confidenceLevel * 100)}%
            </span>
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-200 dark:border-zinc-800">
        <span className="text-[11px] text-slate-500 dark:text-zinc-500">Signals:</span>
        {rul.basisParameters.map((p) => (
          <span
            key={p}
            className="text-[11px] font-mono bg-slate-100 dark:bg-[#161a22] text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 rounded px-1.5 py-0.5"
          >
            {p}
          </span>
        ))}
      </div>
    </div>
  );
}
