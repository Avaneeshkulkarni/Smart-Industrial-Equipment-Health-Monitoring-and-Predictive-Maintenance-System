import React, { useMemo, useSyncExternalStore } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity } from 'lucide-react';
import {
  getLiveHealthPoints,
  subscribeLiveHealth,
  type HealthHistoryResponse,
} from '../../services/healthApi';
import { getChartPalette } from '../../config/theme';
import { useAppStore } from '../../store/appStore';
import {
  formatTimestampForAxis,
  formatTimestampUtc,
  parseSensorTimestamp,
  type TimeWindow,
} from '../../utils/chartData';
import { Card } from '../ui/Card';
import { ErrorState, SkeletonCard } from '../shared/Feedback';

interface OverallHealthChartProps {
  equipmentId: string;
  window: TimeWindow;
  history: HealthHistoryResponse | undefined;
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  syncId?: string;
}

interface HealthChartDatum {
  timestampMs: number;
  healthScore: number;
  healthStatus: string;
  failureRisk: number | null;
}

function classifyHealth(score: number): string {
  if (score >= 80) return 'Healthy';
  if (score >= 60) return 'Warning';
  if (score >= 30) return 'Degrading';
  return 'Critical';
}

export function OverallHealthChart({
  equipmentId,
  window,
  history,
  isLoading = false,
  error,
  onRetry,
  syncId,
}: OverallHealthChartProps): React.ReactElement {
  const theme = useAppStore((s) => s.theme);
  const palette = useMemo(() => getChartPalette(theme), [theme]);
  const isDark = theme === 'dark';

  const activeLivePoints = useSyncExternalStore(
    subscribeLiveHealth,
    () => getLiveHealthPoints(equipmentId),
  );

  const series = useMemo<HealthChartDatum[]>(() => {
    const byMs = new Map<number, HealthChartDatum>();
    const combined = [...(history?.points ?? []), ...activeLivePoints];

    for (const pt of combined) {
      const parsed = parseSensorTimestamp(pt.timestamp);
      if (!parsed.ok || typeof pt.healthScore !== 'number' || !Number.isFinite(pt.healthScore)) {
        continue;
      }
      byMs.set(parsed.ms, {
        timestampMs: parsed.ms,
        healthScore: Math.min(100, Math.max(0, Math.round(pt.healthScore * 10) / 10)),
        healthStatus: pt.healthStatus || classifyHealth(pt.healthScore),
        failureRisk:
          typeof pt.failureRisk === 'number' && Number.isFinite(pt.failureRisk)
            ? pt.failureRisk
            : null,
      });
    }

    return Array.from(byMs.values()).sort((a, b) => a.timestampMs - b.timestampMs);
  }, [history?.points, activeLivePoints]);

  const stats = useMemo(() => {
    if (series.length === 0) {
      return { current: null, min: null, avg: null, max: null };
    }
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const pt of series) {
      if (pt.healthScore < min) min = pt.healthScore;
      if (pt.healthScore > max) max = pt.healthScore;
      sum += pt.healthScore;
    }
    return {
      current: series[series.length - 1],
      min: Math.round(min * 10) / 10,
      avg: Math.round((sum / series.length) * 10) / 10,
      max: Math.round(max * 10) / 10,
    };
  }, [series]);

  const currentScore = stats.current?.healthScore ?? null;
  const lineColor = useMemo(() => {
    if (currentScore === null) return palette.vibration;
    if (currentScore >= 80) return isDark ? '#4ade80' : '#16a34a';
    if (currentScore >= 60) return palette.warning;
    return palette.critical;
  }, [currentScore, isDark, palette.critical, palette.vibration, palette.warning]);

  const gradientId = useMemo(
    () => `overall-health-grad-${equipmentId.replace(/[^a-zA-Z0-9_-]/g, '_')}-${theme}`,
    [equipmentId, theme],
  );

  if (isLoading && !history && series.length === 0) {
    return <SkeletonCard className="h-[260px]" />;
  }

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity size={16} className="text-[var(--text-secondary)]" aria-hidden="true" />
            <h3 className="text-[16px] font-semibold leading-6 text-[var(--text-primary)]">
              Overall equipment health
            </h3>
          </div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Live composite ML health score over time ({window})
          </p>
        </div>

        <div className="flex items-center gap-3">
          {stats.current && (
            <div className="text-right">
              <p className="text-[22px] font-semibold font-mono tabular-nums text-[var(--text-primary)] leading-tight">
                {stats.current.healthScore.toFixed(1)}%
              </p>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {stats.current.healthStatus}
              </p>
            </div>
          )}
        </div>
      </div>

      {error && !history && series.length === 0 ? (
        <ErrorState error={error} onRetry={onRetry} className="py-6" />
      ) : history && !history.available && series.length === 0 ? (
        <div className="flex h-[170px] flex-col items-center justify-center rounded-[8px] border border-dashed border-[var(--border-default)] px-4 text-center">
          <p className="text-[13px] font-medium text-[var(--text-primary)]">
            Live ML health trend unavailable
          </p>
          <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
            {history.reason || 'No trained ML model artifact is active for this equipment type.'}
          </p>
        </div>
      ) : series.length === 0 ? (
        <div className="flex h-[170px] flex-col items-center justify-center rounded-[8px] border border-dashed border-[var(--border-default)] px-4 text-center">
          <p className="text-[13px] font-medium text-[var(--text-primary)]">
            No health samples in {window}
          </p>
          <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
            Waiting for live telemetry readings to compute overall equipment health.
          </p>
        </div>
      ) : (
        <div role="img" aria-label={`Overall equipment health trend (${window})`} className="h-[190px] w-full min-w-0">
          <ResponsiveContainer width="100%" height={190}>
            <AreaChart
              data={series}
              syncId={syncId}
              syncMethod="value"
              margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={lineColor} stopOpacity={palette.areaTopOpacity} />
                  <stop offset="100%" stopColor={lineColor} stopOpacity={palette.areaBottomOpacity} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />

              <XAxis
                dataKey="timestampMs"
                type="number"
                scale="time"
                domain={['dataMin', 'dataMax']}
                tickFormatter={(ms) => formatTimestampForAxis(Number(ms), window)}
                tick={{ fontSize: 11, fill: palette.tick }}
                axisLine={false}
                tickLine={false}
                minTickGap={42}
              />

              <YAxis
                width={44}
                domain={[0, 100]}
                ticks={[0, 30, 60, 80, 100]}
                tick={{ fontSize: 11, fill: palette.tick }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `${v}%`}
              />

              <Tooltip
                isAnimationActive={false}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const pt = payload[0].payload as HealthChartDatum;
                  return (
                    <div
                      className="rounded-[8px] border px-3 py-2 text-[12px] shadow-md"
                      style={{
                        backgroundColor: palette.tooltipBg,
                        borderColor: palette.tooltipBorder,
                        color: palette.tooltipText,
                      }}
                    >
                      <p className="font-mono text-[11px] opacity-80">
                        {formatTimestampUtc(pt.timestampMs)}
                      </p>
                      <p className="mt-1 font-medium">
                        Overall Health:{' '}
                        <span className="font-mono tabular-nums" style={{ color: lineColor }}>
                          {pt.healthScore.toFixed(1)}%
                        </span>{' '}
                        <span className="opacity-80">({pt.healthStatus})</span>
                      </p>
                      {pt.failureRisk !== null && (
                        <p className="mt-0.5 text-[11px] font-mono opacity-85">
                          Failure risk: {pt.failureRisk.toFixed(1)}%
                        </p>
                      )}
                    </div>
                  );
                }}
              />

              <ReferenceLine
                y={80}
                stroke={isDark ? '#4ade80' : '#16a34a'}
                strokeDasharray="4 3"
                strokeWidth={1}
              />
              <ReferenceLine
                y={60}
                stroke={palette.warning}
                strokeDasharray="4 3"
                strokeWidth={1}
              />
              <ReferenceLine
                y={30}
                stroke={palette.critical}
                strokeDasharray="2 2"
                strokeWidth={1.25}
              />

              <Area
                type="monotone"
                dataKey="healthScore"
                name="Overall Health"
                stroke={lineColor}
                strokeWidth={2}
                fill={`url(#${gradientId})`}
                fillOpacity={1}
                isAnimationActive={false}
                dot={series.length <= 4 ? { r: 2.5, fill: lineColor, strokeWidth: 0 } : false}
                activeDot={{
                  r: 4,
                  fill: lineColor,
                  stroke: palette.tooltipBg,
                  strokeWidth: 2,
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-default)] pt-2.5 text-[12px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block w-3 border-t-2 border-dashed"
              style={{ borderColor: isDark ? '#4ade80' : '#16a34a' }}
              aria-hidden="true"
            />
            <span>Healthy ≥ 80%</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block w-3 border-t-2 border-dashed"
              style={{ borderColor: palette.warning }}
              aria-hidden="true"
            />
            <span>Warning &lt; 80%</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block w-3 border-t-2 border-dotted"
              style={{ borderColor: palette.critical }}
              aria-hidden="true"
            />
            <span>Critical &lt; 30%</span>
          </span>
        </div>

        {stats.min !== null && stats.avg !== null && stats.max !== null && (
          <span className="font-mono text-[11px] tabular-nums">
            Min {stats.min.toFixed(1)}% · Avg {stats.avg.toFixed(1)}% · Max {stats.max.toFixed(1)}%
          </span>
        )}
      </div>
    </Card>
  );
}
