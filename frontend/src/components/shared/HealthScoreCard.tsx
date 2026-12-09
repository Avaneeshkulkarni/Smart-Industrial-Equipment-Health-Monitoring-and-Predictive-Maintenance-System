import React, { useMemo } from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer } from 'recharts';
import { getHealthStatus, getStatusColor } from '../../utils/health';
import { useAppStore } from '../../store/appStore';
import { clsx } from 'clsx';

interface HealthScoreCardProps {
  score: number;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  showRing?: boolean;
  className?: string;
}

const SIZE_CONFIG = {
  sm: { ring: 72,  textSize: 'text-xl',  labelSize: 'text-xs' },
  md: { ring: 120, textSize: 'text-3xl', labelSize: 'text-xs' },
  lg: { ring: 148, textSize: 'text-4xl', labelSize: 'text-xs' },
};

export function HealthScoreCard({
  score,
  size = 'md',
  showLabel = true,
  showRing = true,
  className,
}: HealthScoreCardProps): React.ReactElement {
  const theme = useAppStore((s) => s.theme);
  const status = getHealthStatus(score);
  const color = getStatusColor(status, theme);
  const trackColor = theme === 'light' ? '#e2e8f0' : '#27272a';
  const config = SIZE_CONFIG[size];

  const data = useMemo(() => [{ value: score }, { value: Math.max(0, 100 - score) }], [score]);

  if (!showRing) {
    return (
      <div className={clsx('text-center', className)}>
        <span className={clsx(config.textSize, 'font-semibold font-mono tabular-nums')} style={{ color }}>
          {Math.round(score)}
        </span>
        <span className={clsx(config.textSize, 'text-slate-400 dark:text-zinc-500')}>%</span>
        {showLabel && (
          <p className={clsx(config.labelSize, 'text-slate-500 dark:text-zinc-400 mt-0.5 capitalize')}>
            {status}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={clsx('relative flex flex-col items-center', className)}>
      <div style={{ width: config.ring, height: config.ring }} className="relative">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              cx="50%"
              cy="50%"
              startAngle={90}
              endAngle={-270}
              innerRadius="74%"
              outerRadius="92%"
              dataKey="value"
              strokeWidth={0}
              isAnimationActive={false}
            >
              <Cell fill={color} />
              <Cell fill={trackColor} />
            </Pie>
          </PieChart>
        </ResponsiveContainer>

        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span
            className={clsx(config.textSize, 'font-semibold font-mono tabular-nums leading-none')}
            style={{ color }}
          >
            {Math.round(score)}
          </span>
          <span className="text-slate-400 dark:text-zinc-500 text-[11px] font-mono leading-none mt-1">
            / 100
          </span>
        </div>
      </div>

      {showLabel && (
        <span
          className={clsx(
            config.labelSize,
            'font-medium capitalize mt-1.5',
            status === 'healthy'
              ? 'text-emerald-700 dark:text-emerald-400'
              : status === 'warning'
              ? 'text-amber-700 dark:text-amber-400'
              : 'text-red-700 dark:text-red-400'
          )}
        >
          {status}
        </span>
      )}
    </div>
  );
}
