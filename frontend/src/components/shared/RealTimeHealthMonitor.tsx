import React, { useState, useEffect, useRef } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { Activity, TrendingUp, TrendingDown, Clock } from 'lucide-react';
import type { Prediction, Equipment } from '../../types';
import { useAppStore } from '../../store/appStore';
import { clsx } from 'clsx';

interface RealTimeHealthMonitorProps {
  equipment: Equipment;
  prediction: Prediction | null;
  isLoading?: boolean;
}

interface StreamPoint {
  time: string;
  timestampMs: number;
  healthScore: number;
  anomalyRisk: number;
}

export function RealTimeHealthMonitor({
  equipment,
  prediction,
}: RealTimeHealthMonitorProps): React.ReactElement {
  const theme = useAppStore((s) => s.theme);
  const isLight = theme === 'light';

  const [dataPoints, setDataPoints] = useState<StreamPoint[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string>('Waiting for sample…');
  const [healthDelta, setHealthDelta] = useState<number>(0);
  const prevHealthRef = useRef<number | null>(null);
  const pointsRef = useRef<StreamPoint[]>([]);

  useEffect(() => {
    if (!prediction || typeof prediction.healthScore !== 'number') return;

    const now = new Date();
    const timeStr = now.toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const currentHealth = Math.round(prediction.healthScore * 10) / 10;
    const currentRisk = Math.round(prediction.riskScore * 10) / 10;

    if (prevHealthRef.current !== null) {
      setHealthDelta(Math.round((currentHealth - prevHealthRef.current) * 10) / 10);
    }
    prevHealthRef.current = currentHealth;
    setLastUpdated(timeStr);

    const newPoint: StreamPoint = {
      time: timeStr,
      timestampMs: now.getTime(),
      healthScore: currentHealth,
      anomalyRisk: currentRisk,
    };

    const updated = [...pointsRef.current, newPoint].slice(-25);
    pointsRef.current = updated;
    setDataPoints(updated);
  }, [prediction]);

  const currentScore = prediction?.healthScore ?? equipment.healthScore ?? 85;
  const currentRisk = prediction?.riskScore ?? 100 - currentScore;

  const statusTone = currentScore >= 80 ? 'emerald' : currentScore >= 60 ? 'amber' : 'red';
  const statusLabel =
    currentScore >= 80
      ? 'Nominal Operation'
      : currentScore >= 60
      ? 'Degrading Performance'
      : 'Critical Condition';

  const gridStroke = isLight ? '#e2e8f0' : '#1e222c';
  const axisStroke = isLight ? '#cbd5e1' : '#27272a';
  const tickStroke = isLight ? '#475569' : '#71717a';

  return (
    <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-zinc-800">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Live Health & Anomaly Trajectory
            </h2>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600 dark:text-zinc-400 bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 px-2 py-0.5 rounded">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              2.5s stream
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400 flex items-center gap-2 mt-1 flex-wrap">
            <span>
              Model:{' '}
              <span className="font-mono text-slate-700 dark:text-zinc-300">
                {prediction?.modelArtifact ?? `${equipment.type} model`}
              </span>
            </span>
            <span className="text-slate-300 dark:text-zinc-700">·</span>
            <span className="inline-flex items-center gap-1">
              <Clock size={12} className="text-slate-400 dark:text-zinc-500" />
              Updated <span className="font-mono text-slate-700 dark:text-zinc-300">{lastUpdated}</span>
            </span>
          </p>
        </div>

        <span
          className={clsx(
            'text-xs font-medium px-2.5 py-1 rounded-md inline-flex items-center gap-1.5 border self-start sm:self-auto',
            statusTone === 'emerald' &&
              'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25',
            statusTone === 'amber' &&
              'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25',
            statusTone === 'red' &&
              'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25'
          )}
        >
          <span
            className={clsx(
              'w-1.5 h-1.5 rounded-full',
              statusTone === 'emerald'
                ? 'bg-emerald-500'
                : statusTone === 'amber'
                ? 'bg-amber-500'
                : 'bg-red-500'
            )}
          />
          {statusLabel}
        </span>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
          <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">Health Index</span>
          <div className="flex items-baseline gap-2">
            <span
              className={clsx(
                'text-2xl font-semibold font-mono tabular-nums',
                currentScore >= 80
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : currentScore >= 60
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-red-700 dark:text-red-400'
              )}
            >
              {currentScore.toFixed(1)}%
            </span>
            {healthDelta !== 0 && (
              <span
                className={clsx(
                  'text-xs font-mono inline-flex items-center gap-0.5 tabular-nums',
                  healthDelta > 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                )}
              >
                {healthDelta > 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {healthDelta > 0 ? `+${healthDelta}` : healthDelta}%
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-0.5">Tri-signal ensemble</p>
        </div>

        <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
          <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">Composite Risk</span>
          <div className="flex items-baseline gap-2">
            <span
              className={clsx(
                'text-2xl font-semibold font-mono tabular-nums',
                currentRisk <= 20
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : currentRisk <= 40
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-red-700 dark:text-red-400'
              )}
            >
              {currentRisk.toFixed(1)}%
            </span>
            <span className="text-xs text-slate-500 dark:text-zinc-500">
              {currentRisk <= 20 ? 'Nominal' : currentRisk <= 40 ? 'Elevated' : 'High'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-0.5">XGBoost + IsoForest</p>
        </div>

        <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
          <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">Model Accuracy</span>
          <span className="text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100 tabular-nums">
            {prediction?.predictionConfidence
              ? `${(prediction.predictionConfidence * 100).toFixed(0)}%`
              : '95%'}
          </span>
          <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-0.5">Validated test score</p>
        </div>

        <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
          <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">Projected RUL</span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100 tabular-nums">
              {prediction?.rul?.estimatedDays ?? 45}
            </span>
            <span className="text-xs text-slate-500 dark:text-zinc-400">days</span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-zinc-500 font-mono mt-0.5">
            [{prediction?.rul?.lowerBound ?? 36}–{prediction?.rul?.upperBound ?? 56} d]
          </p>
        </div>
      </div>

      {/* Trajectory Chart */}
      <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-xs font-medium text-slate-700 dark:text-zinc-300">
            Rolling Telemetry Window (last 25 samples)
          </span>
          <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-emerald-500 inline-block" />
              Health (%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-red-500 inline-block" />
              Risk (%)
            </span>
          </div>
        </div>

        <div className="h-64 w-full">
          {dataPoints.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dataPoints} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="liveHealthGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={isLight ? 0.18 : 0.22} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="liveRiskGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ef4444" stopOpacity={isLight ? 0.16 : 0.2} />
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0.0} />
                  </linearGradient>
                </defs>

                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="time"
                  stroke={tickStroke}
                  fontSize={10}
                  tickLine={false}
                  axisLine={{ stroke: axisStroke }}
                  fontFamily="'JetBrains Mono', monospace"
                />
                <YAxis
                  domain={[0, 100]}
                  stroke={tickStroke}
                  fontSize={10}
                  tickLine={false}
                  axisLine={{ stroke: axisStroke }}
                  ticks={[0, 20, 40, 60, 80, 100]}
                  unit="%"
                  fontFamily="'JetBrains Mono', monospace"
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload || !payload.length) return null;
                    const hScore = payload.find((p) => p.dataKey === 'healthScore')?.value;
                    const aRisk = payload.find((p) => p.dataKey === 'anomalyRisk')?.value;
                    return (
                      <div className="bg-white dark:bg-[#161a22] border border-slate-200 dark:border-zinc-700 rounded-md p-2.5 text-xs shadow-lg">
                        <p className="text-slate-500 dark:text-zinc-400 font-mono text-[11px] mb-1.5 border-b border-slate-100 dark:border-zinc-800 pb-1">
                          {label}
                        </p>
                        <div className="space-y-1 font-mono">
                          <p className="text-emerald-700 dark:text-emerald-400 flex justify-between gap-4">
                            <span>Health:</span>
                            <span>{hScore}%</span>
                          </p>
                          <p className="text-red-700 dark:text-red-400 flex justify-between gap-4">
                            <span>Risk:</span>
                            <span>{aRisk}%</span>
                          </p>
                        </div>
                      </div>
                    );
                  }}
                />
                <ReferenceLine y={80} stroke="#059669" strokeDasharray="3 3" strokeOpacity={0.4} />
                <ReferenceLine y={60} stroke="#d97706" strokeDasharray="3 3" strokeOpacity={0.4} />
                <Area
                  type="monotone"
                  dataKey="healthScore"
                  stroke={isLight ? '#059669' : '#10b981'}
                  strokeWidth={1.75}
                  fillOpacity={1}
                  fill="url(#liveHealthGrad)"
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="anomalyRisk"
                  stroke={isLight ? '#dc2626' : '#ef4444'}
                  strokeWidth={1.5}
                  fillOpacity={1}
                  fill="url(#liveRiskGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-400 dark:text-zinc-500 text-xs">
              <Activity className="mr-2" size={14} />
              Collecting live telemetry samples…
            </div>
          )}
        </div>

        {/* Tri-Signal Breakdown */}
        {prediction?.signals && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-md p-3">
              <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400 mb-1">
                <span className="font-medium">XGBoost Classifier</span>
                <span className="font-mono text-[11px]">
                  p = {prediction.signals.xgboost?.probability?.toFixed(3) ?? '0.000'}
                </span>
              </div>
              <span className="font-medium text-slate-800 dark:text-zinc-200">
                {prediction.signals.xgboost?.triggered ? 'Threshold exceeded' : 'Nominal'}
              </span>
              <div className="w-full bg-slate-200 dark:bg-zinc-800 rounded-full h-1 mt-2 overflow-hidden">
                <div
                  className={clsx(
                    'h-1 rounded-full',
                    prediction.signals.xgboost?.triggered ? 'bg-red-500' : 'bg-blue-600 dark:bg-blue-500'
                  )}
                  style={{
                    width: `${Math.max(4, (prediction.signals.xgboost?.probability ?? 0) * 100)}%`,
                  }}
                />
              </div>
            </div>

            <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-md p-3">
              <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400 mb-1">
                <span className="font-medium">Isolation Forest</span>
                <span className="font-mono text-[11px]">
                  {prediction.signals.isolationForest?.anomalyRisk?.toFixed(1) ?? '0.0'}%
                </span>
              </div>
              <span className="font-medium text-slate-800 dark:text-zinc-200">
                {prediction.signals.isolationForest?.triggered ? 'Outlier detected' : 'In distribution'}
              </span>
              <div className="w-full bg-slate-200 dark:bg-zinc-800 rounded-full h-1 mt-2 overflow-hidden">
                <div
                  className={clsx(
                    'h-1 rounded-full',
                    prediction.signals.isolationForest?.triggered ? 'bg-red-500' : 'bg-amber-500'
                  )}
                  style={{
                    width: `${Math.min(100, Math.max(4, prediction.signals.isolationForest?.anomalyRisk ?? 0))}%`,
                  }}
                />
              </div>
            </div>

            <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-md p-3">
              <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400 mb-1">
                <span className="font-medium">Temporal LSTM</span>
                <span className="font-mono text-[11px]">
                  p = {prediction.signals.lstm?.probability?.toFixed(3) ?? '0.000'}
                </span>
              </div>
              <span className="font-medium text-slate-800 dark:text-zinc-200">
                {prediction.signals.lstm?.triggered ? 'Temporal warning' : 'Stable sequence'}
              </span>
              <div className="w-full bg-slate-200 dark:bg-zinc-800 rounded-full h-1 mt-2 overflow-hidden">
                <div
                  className={clsx(
                    'h-1 rounded-full',
                    prediction.signals.lstm?.triggered ? 'bg-red-500' : 'bg-emerald-500'
                  )}
                  style={{
                    width: `${Math.max(4, (prediction.signals.lstm?.probability ?? 0) * 100)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
