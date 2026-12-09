import React from 'react';
import { BarChart2, Cpu, CheckCircle2, Info } from 'lucide-react';
import type { Prediction } from '../../types';
import { useAppStore } from '../../store/appStore';
import { clsx } from 'clsx';

interface PredictionPanelProps {
  prediction: Prediction;
  className?: string;
}

export function PredictionPanel({ prediction, className }: PredictionPanelProps): React.ReactElement {
  const theme = useAppStore((s) => s.theme);
  const isLight = theme === 'light';

  const isReal = prediction.isRealModel ?? false;
  const anomalyPct = Math.round(prediction.anomalyScore * 100);
  const riskPct = Math.round(prediction.riskScore);
  const confPct = Math.round(prediction.predictionConfidence * 100);

  const anomalyColor =
    anomalyPct >= 70
      ? isLight ? '#dc2626' : '#f87171'
      : anomalyPct >= 40
      ? isLight ? '#d97706' : '#fbbf24'
      : isLight ? '#059669' : '#34d399';
  const riskColor =
    riskPct >= 70
      ? isLight ? '#dc2626' : '#f87171'
      : riskPct >= 40
      ? isLight ? '#d97706' : '#fbbf24'
      : isLight ? '#059669' : '#34d399';

  const sortedFaults = [...(prediction.faultPredictions || [])].sort(
    (a, b) => b.probability - a.probability
  );

  return (
    <div
      className={clsx(
        'bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 space-y-5',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart2 size={16} className="text-slate-500 dark:text-zinc-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
            ML Fault Diagnostics & Signal Breakdown
          </h3>
        </div>

        {isReal ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 rounded-md px-2.5 py-0.5">
            <CheckCircle2 size={12} aria-hidden="true" />
            Active ML pipeline
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 rounded-md px-2.5 py-0.5">
            <Info size={12} aria-hidden="true" />
            Model offline
          </span>
        )}
      </div>

      {/* Model Architecture Summary */}
      {isReal ? (
        <div className="bg-slate-50 dark:bg-[#0b0d11] rounded-md p-3.5 border border-slate-200 dark:border-zinc-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Cpu size={14} className="text-slate-500 dark:text-zinc-400" />
              <span className="text-slate-500 dark:text-zinc-400">Architecture:</span>
              <span className="text-slate-900 dark:text-zinc-200 font-medium">
                Tri-Signal (XGBoost + Isolation Forest + LSTM)
              </span>
            </div>
            {prediction.healthStatus && (
              <span
                className={clsx(
                  'px-2 py-0.5 rounded text-[11px] font-medium border',
                  prediction.healthStatus === 'Healthy' &&
                    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25',
                  prediction.healthStatus === 'Warning' &&
                    'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25',
                  prediction.healthStatus === 'Degrading' &&
                    'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-500/10 dark:text-orange-400 dark:border-orange-500/25',
                  prediction.healthStatus === 'Critical' &&
                    'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25'
                )}
              >
                {prediction.healthStatus}
              </span>
            )}
          </div>

          {prediction.decisionRule && (
            <div className="text-xs text-slate-500 dark:text-zinc-400 flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200 dark:border-zinc-800">
              <span className="text-slate-500 dark:text-zinc-500">Decision rule:</span>
              <span className="text-slate-800 dark:text-zinc-300 font-mono text-[11px]">
                {prediction.decisionRule}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="text-xs text-slate-600 dark:text-zinc-400 bg-amber-50 dark:bg-amber-500/5 border border-amber-200 dark:border-amber-500/25 rounded-md px-3.5 py-2.5">
          <p className="font-medium text-amber-800 dark:text-amber-300 mb-0.5">Model Unavailable</p>
          <p>
            {prediction.message ||
              'No trained machine learning model artifact is active for this equipment type.'}
          </p>
        </div>
      )}

      {/* Signals Breakdown */}
      {isReal && prediction.signals && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-slate-50 dark:bg-[#0b0d11] rounded-md border border-slate-200 dark:border-zinc-800 p-3 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-zinc-400">XGBoost (24h Risk)</span>
              <span
                className={clsx(
                  'text-[11px] font-medium',
                  prediction.signals.xgboost?.triggered
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                )}
              >
                {prediction.signals.xgboost?.triggered ? 'Triggered' : 'Normal'}
              </span>
            </div>
            <div className="flex items-baseline justify-between pt-1">
              <span className="text-lg font-semibold font-mono text-slate-900 dark:text-zinc-100 tabular-nums">
                {Math.round((prediction.signals.xgboost?.probability ?? 0) * 100)}%
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-500">
                thresh {Math.round((prediction.signals.xgboost?.threshold ?? 0.4) * 100)}%
              </span>
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-[#0b0d11] rounded-md border border-slate-200 dark:border-zinc-800 p-3 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-zinc-400">Isolation Forest</span>
              <span
                className={clsx(
                  'text-[11px] font-medium',
                  prediction.signals.isolationForest?.triggered
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                )}
              >
                {prediction.signals.isolationForest?.triggered ? 'Anomaly' : 'Nominal'}
              </span>
            </div>
            <div className="flex items-baseline justify-between pt-1">
              <span className="text-lg font-semibold font-mono text-slate-900 dark:text-zinc-100 tabular-nums">
                {Math.round(prediction.signals.isolationForest?.anomalyRisk ?? 0)}%
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-500">
                thresh {prediction.signals.isolationForest?.threshold ?? 70}%
              </span>
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-[#0b0d11] rounded-md border border-slate-200 dark:border-zinc-800 p-3 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-zinc-400">Temporal LSTM</span>
              <span
                className={clsx(
                  'text-[11px] font-medium',
                  prediction.signals.lstm?.triggered
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                )}
              >
                {prediction.signals.lstm?.triggered ? 'Warning' : 'Stable'}
              </span>
            </div>
            <div className="flex items-baseline justify-between pt-1">
              <span className="text-lg font-semibold font-mono text-slate-900 dark:text-zinc-100 tabular-nums">
                {Math.round((prediction.signals.lstm?.probability ?? 0) * 100)}%
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-500">
                thresh {Math.round((prediction.signals.lstm?.threshold ?? 0.6) * 100)}%
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Score Row */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Anomaly Risk', value: anomalyPct, color: anomalyColor, suffix: '%' },
          { label: 'Composite Risk', value: riskPct, color: riskColor, suffix: '/100' },
          {
            label: 'Model Confidence',
            value: confPct,
            color: isLight ? '#2563eb' : '#60a5fa',
            suffix: '%',
          },
        ].map(({ label, value, color, suffix }) => (
          <div
            key={label}
            className="bg-slate-50 dark:bg-[#0b0d11] rounded-md p-3 text-center border border-slate-200 dark:border-zinc-800"
          >
            <p className="text-xs text-slate-500 dark:text-zinc-500 mb-1">{label}</p>
            <p className="text-lg font-semibold font-mono tabular-nums" style={{ color }}>
              {value}
              <span className="text-xs font-normal text-slate-400 dark:text-zinc-500">{suffix}</span>
            </p>
          </div>
        ))}
      </div>

      {/* Component Fault Probabilities */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h4 className="text-xs font-medium text-slate-700 dark:text-zinc-300">
            Failure Mode Attribution
          </h4>
          <span className="text-[11px] text-slate-500 dark:text-zinc-500">Weighted probability</span>
        </div>
        <div className="space-y-2">
          {sortedFaults.map((fault) => {
            const pct = Math.round(fault.probability * 100);
            const barColor =
              pct >= 60
                ? isLight ? '#dc2626' : '#ef4444'
                : pct >= 30
                ? isLight ? '#d97706' : '#f59e0b'
                : isLight ? '#2563eb' : '#3b82f6';
            return (
              <div
                key={fault.failureMode}
                className="bg-slate-50 dark:bg-[#0b0d11] rounded-md p-2.5 border border-slate-200 dark:border-zinc-800"
              >
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-800 dark:text-zinc-200 font-medium">
                    {fault.failureMode}
                  </span>
                  <span className="font-mono font-semibold tabular-nums" style={{ color: barColor }}>
                    {pct}%
                  </span>
                </div>
                <div className="h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${pct}%`, backgroundColor: barColor }}
                    role="progressbar"
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${fault.failureMode}: ${pct}%`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
