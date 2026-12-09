import React, { useMemo } from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { LineChart, Line, ResponsiveContainer } from 'recharts';
import { useQuery } from '@tanstack/react-query';
import type { SensorParameter } from '../../types';
import { getSensorStatus } from '../../utils/health';
import { getSparklineDataFromReadings } from '../../utils/chartData';
import { fetchHistoricalReadings } from '../../services/sensorApi';
import { clsx } from 'clsx';

interface SensorCardProps {
  parameter: SensorParameter;
  value: number;
  equipmentId: string;
  showSparkline?: boolean;
  className?: string;
}

const SENSOR_STATUS_COLORS = {
  healthy: {
    text: 'text-slate-900 dark:text-zinc-100',
    dot: 'bg-emerald-500',
    border: 'border-slate-200 bg-white dark:border-zinc-800 dark:bg-[#11141a]',
  },
  warning: {
    text: 'text-amber-700 dark:text-amber-400',
    dot: 'bg-amber-500',
    border: 'border-amber-300 bg-white dark:border-amber-500/40 dark:bg-[#11141a]',
  },
  critical: {
    text: 'text-red-700 dark:text-red-400',
    dot: 'bg-red-500',
    border: 'border-red-300 bg-white dark:border-red-500/40 dark:bg-[#11141a]',
  },
};

export function SensorCard({
  parameter,
  value,
  equipmentId,
  showSparkline = true,
  className,
}: SensorCardProps): React.ReactElement {
  const status = getSensorStatus(value, {
    warning: parameter.warningThreshold,
    critical: parameter.criticalThreshold,
  });

  const colors = SENSOR_STATUS_COLORS[status];

  const { data: historicalReadings = [] } = useQuery({
    queryKey: ['sparklineReadings', equipmentId, parameter.key],
    queryFn: () => fetchHistoricalReadings(equipmentId, parameter.key, '1H'),
    staleTime: 30_000,
    enabled: showSparkline,
  });

  const sparklineData = useMemo(() => {
    if (!showSparkline || historicalReadings.length === 0) return [];
    return getSparklineDataFromReadings(historicalReadings, parameter.key).map((v) => ({ v }));
  }, [historicalReadings, parameter.key, showSparkline]);

  const trend = useMemo<'up' | 'down' | 'stable'>(() => {
    const data = sparklineData.map((d) => d.v);
    if (data.length < 10) return 'stable';
    const prev = data.slice(-10, -5).reduce((a, b) => a + b, 0) / 5;
    const curr = data.slice(-5).reduce((a, b) => a + b, 0) / 5;
    if (curr > prev * 1.02) return 'up';
    if (curr < prev * 0.98) return 'down';
    return 'stable';
  }, [sparklineData]);

  const TrendIcon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;

  const formattedValue =
    parameter.decimalPlaces !== undefined ? value.toFixed(parameter.decimalPlaces) : value.toFixed(1);

  const sparkColor = status === 'healthy' ? '#2563eb' : status === 'warning' ? '#d97706' : '#dc2626';

  return (
    <div
      className={clsx(
        'rounded-lg border p-3.5 flex flex-col justify-between transition-colors',
        colors.border,
        className
      )}
      role="region"
      aria-label={`${parameter.label} sensor reading`}
    >
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-xs text-slate-500 dark:text-zinc-400 font-medium truncate">
            {parameter.label}
          </span>
          <TrendIcon
            size={13}
            className={clsx(
              trend === 'up'
                ? status === 'healthy'
                  ? 'text-slate-400 dark:text-zinc-400'
                  : 'text-red-600 dark:text-red-400'
                : trend === 'down'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-300 dark:text-zinc-600'
            )}
            aria-label={`Trend: ${trend}`}
          />
        </div>

        <div className="flex items-baseline gap-1 my-1">
          <span className={clsx('text-xl font-semibold font-mono tabular-nums', colors.text)}>
            {formattedValue}
          </span>
          {parameter.unit && (
            <span className="text-xs font-mono text-slate-500 dark:text-zinc-500">
              {parameter.unit}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-zinc-500 mt-1">
          <span>W: {parameter.warningThreshold}</span>
          <span className="text-slate-300 dark:text-zinc-700">·</span>
          <span>C: {parameter.criticalThreshold}</span>
        </div>
      </div>

      <div>
        {showSparkline && sparklineData.length > 0 && (
          <div className="h-7 -mx-1 my-2">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sparklineData}>
                <Line
                  type="monotone"
                  dataKey="v"
                  stroke={sparkColor}
                  strokeWidth={1.5}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-zinc-800/80 text-[11px]">
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-400 capitalize">
            <span className={clsx('w-1.5 h-1.5 rounded-full', colors.dot)} />
            {status}
          </span>
          <span className="text-slate-400 dark:text-zinc-500 font-mono">1H</span>
        </div>
      </div>
    </div>
  );
}
