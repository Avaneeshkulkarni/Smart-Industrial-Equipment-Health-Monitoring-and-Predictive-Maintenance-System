import React, { useState, useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import { useQuery } from '@tanstack/react-query';
import type { SensorParameter } from '../../types';
import { getChartDataFromReadings, computeSeriesStats, type TimeWindow } from '../../utils/chartData';
import { fetchHistoricalReadings } from '../../services/sensorApi';
import { useAppStore } from '../../store/appStore';
import { clsx } from 'clsx';

interface SensorChartProps {
  equipmentId: string;
  parameter: SensorParameter;
  className?: string;
}

const TIME_WINDOWS: TimeWindow[] = ['1H', '6H', '24H', '7D', '30D'];

export function SensorChart({
  equipmentId,
  parameter,
  className,
}: SensorChartProps): React.ReactElement {
  const [window, setWindow] = useState<TimeWindow>('24H');
  const theme = useAppStore((s) => s.theme);
  const isLight = theme === 'light';

  const { data: readings = [] } = useQuery({
    queryKey: ['historicalReadings', equipmentId, parameter.key, window],
    queryFn: () => fetchHistoricalReadings(equipmentId, parameter.key, window),
    staleTime: 30_000,
  });

  const data = useMemo(
    () =>
      getChartDataFromReadings(
        readings,
        parameter.key,
        window,
        parameter.warningThreshold,
        parameter.criticalThreshold
      ),
    [readings, parameter.key, window, parameter.warningThreshold, parameter.criticalThreshold]
  );

  const stats = useMemo(() => computeSeriesStats(data), [data]);

  const strokeColor = (() => {
    if (stats.current >= parameter.criticalThreshold) return isLight ? '#dc2626' : '#ef4444';
    if (stats.current >= parameter.warningThreshold) return isLight ? '#d97706' : '#f59e0b';
    return isLight ? '#2563eb' : '#3b82f6';
  })();

  const gridStroke = isLight ? '#e2e8f0' : '#1e222c';
  const axisStroke = isLight ? '#cbd5e1' : '#27272a';
  const tickStroke = isLight ? '#475569' : '#71717a';

  return (
    <div
      className={clsx(
        'bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4',
        className
      )}
    >
      <div className="flex items-center justify-between mb-3 gap-4 flex-wrap">
        <div>
          <h3 className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
            {parameter.label}
          </h3>
          <p className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
            Cur{' '}
            <span className="text-slate-900 dark:text-zinc-100 font-medium">
              {stats.current} {parameter.unit}
            </span>
            {' · '}Avg {stats.avg}
            {' · '}Min {stats.min}
            {' · '}Max {stats.max}
          </p>
        </div>

        <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-0.5">
          {TIME_WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setWindow(w)}
              className={clsx(
                'px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer',
                window === w
                  ? 'bg-white text-slate-900 shadow-xs font-medium dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-slate-500 hover:text-slate-800 dark:text-zinc-500 dark:hover:text-zinc-300'
              )}
              aria-pressed={window === w}
              aria-label={`Show ${w} data`}
            >
              {w}
            </button>
          ))}
        </div>
      </div>

      <div className="h-44">
        {data.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
              <XAxis
                dataKey="displayTime"
                tick={{ fontSize: 10, fill: tickStroke }}
                tickLine={false}
                axisLine={{ stroke: axisStroke }}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fontSize: 10, fill: tickStroke }}
                tickLine={false}
                axisLine={{ stroke: axisStroke }}
                width={46}
                tickFormatter={(v) => `${v}${parameter.unit ? ` ${parameter.unit}` : ''}`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: isLight ? '#ffffff' : '#161a22',
                  border: `1px solid ${isLight ? '#cbd5e1' : '#27272a'}`,
                  borderRadius: '6px',
                  fontSize: 12,
                }}
                labelStyle={{ color: isLight ? '#475569' : '#a1a1aa' }}
                itemStyle={{ color: isLight ? '#0f172a' : '#f4f4f5' }}
                formatter={(v: unknown) => [`${v} ${parameter.unit}`, parameter.label]}
              />

              <ReferenceLine
                y={parameter.warningThreshold}
                stroke="#d97706"
                strokeDasharray="4 4"
                strokeWidth={1}
                strokeOpacity={0.65}
                label={{ value: 'Warn', position: 'insideTopRight', fontSize: 10, fill: '#d97706' }}
              />
              <ReferenceLine
                y={parameter.criticalThreshold}
                stroke="#dc2626"
                strokeDasharray="4 4"
                strokeWidth={1}
                strokeOpacity={0.65}
                label={{ value: 'Crit', position: 'insideTopRight', fontSize: 10, fill: '#dc2626' }}
              />

              <Line
                type="monotone"
                dataKey="value"
                stroke={strokeColor}
                strokeWidth={1.75}
                dot={false}
                activeDot={{ r: 3, fill: strokeColor }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-full flex items-center justify-center text-slate-400 dark:text-zinc-500 text-xs">
            No telemetry data for this window
          </div>
        )}
      </div>
    </div>
  );
}
