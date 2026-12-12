import React, { useMemo, useState } from 'react';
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
import { AlertTriangle, Table2 } from 'lucide-react';
import type { SensorParameter, SensorReading } from '../../types';
import { getChartPalette, getSeriesColorForKey } from '../../config/theme';
import { useAppStore } from '../../store/appStore';
import {
  buildSensorSeries,
  formatDateTimeRangeUtc,
  formatRelativeAge,
  formatTimestampForAxis,
  formatTimestampUtc,
  resolveLatestParameterObservation,
  type TimeWindow,
} from '../../utils/chartData';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/Table';
import { ErrorState, SkeletonCard } from '../shared/Feedback';

interface SensorTrendChartProps {
  equipmentId: string;
  parameter: SensorParameter;
  window: TimeWindow;
  historicalReadings: SensorReading[] | undefined;
  latestMergedReading: SensorReading | null | undefined;
  isLoading?: boolean;
  isPlaceholderWindow?: boolean;
  error?: Error | unknown;
  onRetry?: () => void;
  syncId?: string;
  className?: string;
}

function formatMetric(value: number | null, unit: string, decimalPlaces?: number): string {
  if (value === null || !Number.isFinite(value)) return 'Unavailable';
  const decimals = typeof decimalPlaces === 'number' ? decimalPlaces : undefined;
  const formatted =
    decimals !== undefined
      ? value.toLocaleString(undefined, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })
      : value.toLocaleString();
  return unit ? `${formatted} ${unit}` : formatted;
}

function formatStatNumber(value: number | null, decimalPlaces?: number): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const decimals = typeof decimalPlaces === 'number' ? decimalPlaces : undefined;
  return decimals !== undefined
    ? value.toLocaleString(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : value.toLocaleString();
}

export function SensorTrendChart({
  equipmentId,
  parameter,
  window,
  historicalReadings,
  latestMergedReading,
  isLoading = false,
  isPlaceholderWindow = false,
  error,
  onRetry,
  syncId,
  className = '',
}: SensorTrendChartProps): React.ReactElement {
  const [showDataTable, setShowDataTable] = useState(false);
  const theme = useAppStore((s) => s.theme);
  const palette = useMemo(() => getChartPalette(theme), [theme]);
  const seriesColor = useMemo(
    () => getSeriesColorForKey(parameter.key, theme),
    [parameter.key, theme],
  );

  const series = useMemo(
    () =>
      buildSensorSeries(historicalReadings ?? [], parameter.key, window, {
        warningThreshold: parameter.warningThreshold,
        criticalThreshold: parameter.criticalThreshold,
        decimalPlaces: parameter.decimalPlaces,
      }),
    [
      historicalReadings,
      parameter.key,
      parameter.warningThreshold,
      parameter.criticalThreshold,
      parameter.decimalPlaces,
      window,
    ],
  );

  const latestObs = useMemo(
    () =>
      resolveLatestParameterObservation(
        parameter.key,
        latestMergedReading,
        historicalReadings,
        { decimalPlaces: parameter.decimalPlaces },
      ),
    [parameter.key, parameter.decimalPlaces, latestMergedReading, historicalReadings],
  );

  const hasWarningThreshold =
    typeof parameter.warningThreshold === 'number' && Number.isFinite(parameter.warningThreshold);
  const hasCriticalThreshold =
    typeof parameter.criticalThreshold === 'number' && Number.isFinite(parameter.criticalThreshold);

  // Compute Y-axis domain safely from real observations + verified thresholds (never fabricate 0)
  const yDomain = useMemo<[number | 'auto', number | 'auto']>(() => {
    if (series.stats.validCount === 0) return ['auto', 'auto'];
    let lo = series.stats.min ?? 0;
    let hi = series.stats.max ?? 0;
    if (hasWarningThreshold && parameter.warningThreshold !== undefined) {
      lo = Math.min(lo, parameter.warningThreshold);
      hi = Math.max(hi, parameter.warningThreshold);
    }
    if (hasCriticalThreshold && parameter.criticalThreshold !== undefined) {
      lo = Math.min(lo, parameter.criticalThreshold);
      hi = Math.max(hi, parameter.criticalThreshold);
    }
    if (lo === hi) {
      const pad = lo === 0 ? 1 : Math.abs(lo) * 0.2;
      return [Math.floor((lo - pad) * 100) / 100, Math.ceil((hi + pad) * 100) / 100];
    }
    const span = hi - lo;
    const pad = span * 0.12;
    const minBound = lo >= 0 ? Math.max(0, Math.floor((lo - pad) * 100) / 100) : Math.floor((lo - pad) * 100) / 100;
    const maxBound = Math.ceil((hi + pad) * 100) / 100;
    return [minBound, maxBound];
  }, [
    series.stats.validCount,
    series.stats.min,
    series.stats.max,
    hasWarningThreshold,
    hasCriticalThreshold,
    parameter.warningThreshold,
    parameter.criticalThreshold,
  ]);

  const gradientId = useMemo(() => {
    const safeId = `${equipmentId}-${parameter.key}-${theme}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `grad-${safeId}`;
  }, [equipmentId, parameter.key, theme]);

  const tableId = useMemo(
    () => `sensor-table-${`${equipmentId}-${parameter.key}`.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    [equipmentId, parameter.key],
  );

  // Show isolated dots when data is very sparse or points are flanked by nulls
  const hasSparseOrIsolatedPoints =
    series.stats.validCount <= 4 || series.stats.missingCount > 0;

  // Prefer historical valid reading for current display if latestMerged returned null
  const displayValue = latestObs.value ?? series.stats.current;
  const currentValueLabel =
    displayValue !== null
      ? formatMetric(displayValue, parameter.unit, parameter.decimalPlaces)
      : 'Unavailable';

  const freshnessNote = useMemo(() => {
    if (latestObs.isFuture && latestObs.timestampMs !== null) {
      return `Future timestamp excluded from current status (${formatTimestampUtc(latestObs.timestampMs)})`;
    }
    if (latestObs.value !== null && latestObs.timestampMs !== null) {
      const age = formatRelativeAge(latestObs.timestampMs);
      const tsStr = formatTimestampUtc(latestObs.timestampMs);
      if (latestObs.timestampProvenance === 'merged') {
        return `Merged snapshot (${tsStr}) · individual sensor time unconfirmed${
          latestObs.isStale ? ` · stale (${age})` : age ? ` · ${age}` : ''
        }`;
      }
      return `${tsStr}${latestObs.timezoneAssumedUtc ? ' (naive UTC)' : ''}${
        latestObs.isStale ? ` · stale (${age})` : age ? ` · ${age}` : ''
      }`;
    }
    if (series.latestMs !== null && series.stats.current !== null) {
      return `Latest sample: ${formatTimestampUtc(series.latestMs)}`;
    }
    return 'No valid current reading returned';
  }, [latestObs, series.latestMs, series.stats]);

  const coverageSummary = useMemo(() => {
    if (series.stats.validCount === 0) {
      if (series.stats.missingCount > 0) {
        return `${series.stats.missingCount} samples returned without finite values`;
      }
      return `No samples available in requested ${window} window`;
    }
    const parts = [
      `Available range: ${formatDateTimeRangeUtc(series.earliestMs, series.latestMs)}`,
      `${series.stats.validCount} valid`,
    ];
    if (series.stats.missingCount > 0) {
      parts.push(`${series.stats.missingCount} gap${series.stats.missingCount === 1 ? '' : 's'}`);
    }
    if (series.conflictingDuplicateCount > 0) {
      parts.push(
        `${series.conflictingDuplicateCount} duplicate-ts conflict${
          series.conflictingDuplicateCount === 1 ? '' : 's'
        }`,
      );
    }
    if (series.hitRowCap) {
      parts.push('500-row API cap reached (window may be truncated)');
    }
    if (series.futureTimestampCount > 0) {
      parts.push(`${series.futureTimestampCount} future ts excluded from current`);
    }
    if (series.invalidTimestampCount > 0) {
      parts.push(`${series.invalidTimestampCount} invalid ts skipped`);
    }
    return parts.join(' · ');
  }, [series, window]);

  const chartSummaryText = useMemo(() => {
    if (series.stats.validCount === 0) {
      return `${parameter.label} chart has no valid observations in the ${window} window.`;
    }
    return `${parameter.label}: current ${currentValueLabel}, min ${formatStatNumber(
      series.stats.min,
      parameter.decimalPlaces,
    )}, avg ${formatStatNumber(series.stats.avg, parameter.decimalPlaces)}, max ${formatStatNumber(
      series.stats.max,
      parameter.decimalPlaces,
    )} ${parameter.unit} across ${series.stats.validCount} valid samples.`;
  }, [parameter, currentValueLabel, series.stats, window]);

  if (isLoading && !historicalReadings) {
    return <SkeletonCard className={`h-[268px] ${className}`} />;
  }

  return (
    <Card className={`flex flex-col gap-3 p-5 ${className}`}>
      {/* Header: Parameter Title + 20px Current Reading + Accessible Table Toggle */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-[16px] font-semibold leading-6 text-[var(--text-primary)]">
              {parameter.label}
            </h3>
            <span className="text-[12px] font-mono text-[var(--text-secondary)]">
              {parameter.unit ? `(${parameter.unit})` : '(unit unavailable)'}
            </span>
          </div>
          <p
            className={`mt-1 text-[20px] font-semibold leading-7 font-mono tabular-nums ${
              displayValue === null ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'
            }`}
          >
            {currentValueLabel}
          </p>
          <p
            className={`mt-0.5 text-[12px] leading-4 ${
              latestObs.isStale || latestObs.isFuture
                ? 'text-[var(--status-warning-text)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            {freshnessNote}
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => setShowDataTable((prev) => !prev)}
          aria-expanded={showDataTable}
          aria-controls={tableId}
          aria-label={`Toggle data table for ${parameter.label}`}
          className="h-8 shrink-0 px-2.5 text-[12px]"
        >
          <Table2 size={14} aria-hidden="true" />
          <span>{showDataTable ? 'Hide data' : 'View data'}</span>
        </Button>
      </div>

      {isPlaceholderWindow && historicalReadings && (
        <div
          role="status"
          className="rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-2.5 py-1.5 text-[12px] text-[var(--status-warning-text)]"
        >
          Loading {window} history — showing cached prior-window samples until updated.
        </div>
      )}

      {/* Inline error notice when background refresh fails after prior data loaded */}
      {Boolean(error) && historicalReadings && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-2.5 py-1.5 text-[12px] text-[var(--status-warning-text)]"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <AlertTriangle size={13} className="shrink-0" aria-hidden="true" />
            <span className="truncate">History refresh failed — displaying last fetched samples</span>
          </span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="underline font-medium shrink-0 cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Plot area */}
      {error && !historicalReadings ? (
        <ErrorState error={error} onRetry={onRetry} className="py-6" />
      ) : series.stats.validCount === 0 ? (
        <div
          role="img"
          aria-label={chartSummaryText}
          className="flex h-[136px] flex-col items-center justify-center rounded-[8px] border border-dashed border-[var(--border-default)] px-4 text-center"
        >
          <p className="text-[13px] font-medium text-[var(--text-primary)]">
            No valid readings in {window}
          </p>
          <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
            {series.stats.missingCount > 0
              ? `${series.stats.missingCount} returned rows had missing or non-numeric values.`
              : 'No samples returned for this parameter in the selected time range.'}
          </p>
        </div>
      ) : (
        <div role="img" aria-label={chartSummaryText} className="h-[136px] w-full min-w-0">
          <ResponsiveContainer width="100%" height={136}>
            <AreaChart
              data={series.points}
              syncId={syncId}
              syncMethod="value"
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={seriesColor} stopOpacity={palette.areaTopOpacity} />
                  <stop offset="100%" stopColor={seriesColor} stopOpacity={palette.areaBottomOpacity} />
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
                minTickGap={40}
              />

              <YAxis
                width={44}
                domain={yDomain}
                tick={{ fontSize: 11, fill: palette.tick }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) =>
                  typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString() : ''
                }
              />

              <Tooltip
                isAnimationActive={false}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const pt = payload[0].payload as (typeof series.points)[number];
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
                        {pt.timezoneAssumedUtc ? ' (UTC inferred)' : ''}
                      </p>
                      <p className="mt-1 font-medium">
                        {parameter.label}:{' '}
                        <span className="font-mono tabular-nums" style={{ color: seriesColor }}>
                          {pt.value !== null
                            ? formatMetric(pt.value, parameter.unit, parameter.decimalPlaces)
                            : 'Missing (gap)'}
                        </span>
                      </p>
                      {pt.conflictingValues && pt.conflictingValues.length > 1 && (
                        <p className="mt-0.5 text-[11px] font-mono opacity-85">
                          Conflicting values at ts: {pt.conflictingValues.join(', ')}
                        </p>
                      )}
                    </div>
                  );
                }}
              />

              {hasWarningThreshold && parameter.warningThreshold !== undefined && (
                <ReferenceLine
                  y={parameter.warningThreshold}
                  stroke={palette.warning}
                  strokeDasharray="4 3"
                  strokeWidth={1.25}
                />
              )}

              {hasCriticalThreshold && parameter.criticalThreshold !== undefined && (
                <ReferenceLine
                  y={parameter.criticalThreshold}
                  stroke={palette.critical}
                  strokeDasharray="2 2"
                  strokeWidth={1.5}
                />
              )}

              <Area
                type="linear"
                dataKey="value"
                name={parameter.label}
                stroke={seriesColor}
                strokeWidth={2}
                fill={`url(#${gradientId})`}
                fillOpacity={1}
                connectNulls={false}
                isAnimationActive={false}
                dot={
                  hasSparseOrIsolatedPoints
                    ? { r: 2.5, fill: seriesColor, strokeWidth: 0 }
                    : false
                }
                activeDot={{
                  r: 4,
                  fill: seriesColor,
                  stroke: palette.tooltipBg,
                  strokeWidth: 2,
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Footer: Legend + Thresholds + Available Sample Stats & Coverage Disclosure */}
      <div className="space-y-1.5 border-t border-[var(--border-default)] pt-2.5 text-[12px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-[2px] shrink-0"
                style={{ backgroundColor: seriesColor }}
                aria-hidden="true"
              />
              <span>
                {parameter.label}
                {parameter.unit ? ` (${parameter.unit})` : ''}
              </span>
            </span>
            {hasWarningThreshold && (
              <span
                className="inline-flex items-center gap-1 font-mono text-[11px]"
                title="Prototype UI threshold — not an engineering standard"
              >
                <span
                  className="inline-block w-3 border-t-2 border-dashed"
                  style={{ borderColor: palette.warning }}
                  aria-hidden="true"
                />
                <span>
                  Proto warn {parameter.warningThreshold}
                  {parameter.unit ? ` ${parameter.unit}` : ''}
                </span>
              </span>
            )}
            {hasCriticalThreshold && (
              <span
                className="inline-flex items-center gap-1 font-mono text-[11px]"
                title="Prototype UI threshold — not an engineering standard"
              >
                <span
                  className="inline-block w-3 border-t-2 border-dotted"
                  style={{ borderColor: palette.critical }}
                  aria-hidden="true"
                />
                <span>
                  Proto crit {parameter.criticalThreshold}
                  {parameter.unit ? ` ${parameter.unit}` : ''}
                </span>
              </span>
            )}
          </div>

          <span
            className="font-mono text-[11px] tabular-nums"
            title="Computed strictly from returned valid samples"
          >
            Min {formatStatNumber(series.stats.min, parameter.decimalPlaces)} · Avg{' '}
            {formatStatNumber(series.stats.avg, parameter.decimalPlaces)} · Max{' '}
            {formatStatNumber(series.stats.max, parameter.decimalPlaces)}
          </span>
        </div>

        <p
          className={`text-[11px] leading-4 ${
            series.hitRowCap ||
            series.futureTimestampCount > 0 ||
            series.conflictingDuplicateCount > 0
              ? 'text-[var(--status-warning-text)]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          {coverageSummary}
        </p>
      </div>

      {/* Accessible data-table alternative */}
      {showDataTable && (
        <div id={tableId} className="pt-1">
          <TableContainer className="max-h-56 overflow-y-auto">
            <Table aria-label={`${parameter.label} sample values`}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Timestamp (UTC)</TableHead>
                  <TableHead className="text-right">
                    Value{parameter.unit ? ` (${parameter.unit})` : ''}
                  </TableHead>
                  <TableHead>Sample state</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {series.points.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center text-[var(--text-secondary)]">
                      No samples returned for this parameter.
                    </TableCell>
                  </TableRow>
                ) : (
                  [...series.points].reverse().map((pt) => (
                    <TableRow key={pt.timestampMs}>
                      <TableCell className="font-mono text-[12px]">
                        {formatTimestampUtc(pt.timestampMs)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {pt.value !== null
                          ? formatStatNumber(pt.value, parameter.decimalPlaces)
                          : 'Unavailable'}
                      </TableCell>
                      <TableCell className="text-[12px] text-[var(--text-secondary)]">
                        {pt.conflictingValues && pt.conflictingValues.length > 1
                          ? `Conflicting values (${pt.conflictingValues.join(', ')})`
                          : pt.value === null
                          ? 'Missing / null'
                          : pt.isFuture
                          ? 'Future timestamp (excluded from current)'
                          : pt.timezoneAssumedUtc
                          ? 'Valid (naive UTC assumed)'
                          : 'Valid'}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </div>
      )}
    </Card>
  );
}
