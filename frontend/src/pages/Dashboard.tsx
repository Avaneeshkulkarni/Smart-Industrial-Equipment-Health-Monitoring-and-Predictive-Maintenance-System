import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { ServerOff } from 'lucide-react';
import { fetchEquipment } from '../services/equipmentApi';
import { useAppStore } from '../store/appStore';
import { getChartPalette } from '../config/theme';
import { StatusBadge } from '../components/shared/StatusBadge';
import { EmptyState, ErrorState, SkeletonCard, StaleDataBanner } from '../components/shared/Feedback';
import { Card, MetricCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/Tabs';
import {
  TableContainer,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../components/ui/Table';
import {
  computeFleetSummary,
  formatEquipmentHealthScore,
  formatEquipmentTypeLabel,
  normalizeEquipmentCondition,
  sortEquipmentByPriority,
} from '../utils/equipment';

type OverviewTab = 'overview' | 'attention';

export function Dashboard(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<OverviewTab>('overview');
  const [showDataTable, setShowDataTable] = useState(false);
  const theme = useAppStore((s) => s.theme);
  const palette = useMemo(() => getChartPalette(theme), [theme]);

  const {
    data: equipment,
    isLoading,
    error,
    dataUpdatedAt,
    refetch,
  } = useQuery({
    queryKey: ['equipment'],
    queryFn: ({ signal }) => fetchEquipment(undefined, signal),
    refetchInterval: 2500,
    placeholderData: keepPreviousData,
  });

  const hasData = Array.isArray(equipment);
  const fleet = useMemo(() => (hasData ? equipment : []), [hasData, equipment]);
  const summary = useMemo(() => computeFleetSummary(fleet), [fleet]);
  const sortedFleet = useMemo(() => sortEquipmentByPriority(fleet), [fleet]);

  const displayedRows = useMemo(() => {
    if (activeTab === 'attention') {
      return sortedFleet.filter((eq) => {
        const cond = normalizeEquipmentCondition(eq.status);
        return cond === 'critical' || cond === 'degrading' || cond === 'warning' || cond === 'unknown';
      });
    }
    return sortedFleet;
  }, [activeTab, sortedFleet]);

  const distributionData = useMemo(() => {
    if (!hasData || summary.total === 0) return [];
    const isDark = theme === 'dark';
    const items = [
      {
        key: 'healthy',
        label: 'Healthy',
        count: summary.healthy,
        pct: Math.round((summary.healthy / summary.total) * 100),
        color: isDark ? '#4ade80' : '#16a34a',
      },
      {
        key: 'warning',
        label: 'Warning',
        count: summary.warning,
        pct: Math.round((summary.warning / summary.total) * 100),
        color: palette.warning,
      },
      {
        key: 'degrading',
        label: 'Degrading',
        count: summary.degrading,
        pct: Math.round((summary.degrading / summary.total) * 100),
        color: isDark ? '#fb923c' : '#ea580c',
      },
      {
        key: 'critical',
        label: 'Critical',
        count: summary.critical,
        pct: Math.round((summary.critical / summary.total) * 100),
        color: palette.critical,
      },
      {
        key: 'offline',
        label: 'Offline',
        count: summary.offline,
        pct: Math.round((summary.offline / summary.total) * 100),
        color: isDark ? '#a1a1aa' : '#737373',
      },
    ];
    if (summary.unknown > 0) {
      items.push({
        key: 'unknown',
        label: 'Unknown',
        count: summary.unknown,
        pct: Math.round((summary.unknown / summary.total) * 100),
        color: isDark ? '#737373' : '#525252',
      });
    }
    return items;
  }, [hasData, summary, theme, palette.warning, palette.critical]);

  const secondaryContext = useMemo(() => {
    if (isLoading && !hasData) return 'Loading fleet…';
    if (error && !hasData) return 'Fleet data unavailable';
    const parts: string[] = [];
    if (summary.degrading > 0) parts.push(`${summary.degrading} degrading`);
    if (summary.offline > 0) parts.push(`${summary.offline} offline`);
    if (summary.unknown > 0) parts.push(`${summary.unknown} unknown`);
    return parts.length > 0 ? parts.join(' · ') : '0 offline';
  }, [isLoading, hasData, error, summary.degrading, summary.offline, summary.unknown]);

  const formatShareContext = (count: number): string => {
    if (isLoading && !hasData) return 'Loading…';
    if (error && !hasData) return 'Unavailable';
    return `${count} of ${summary.total} assets`;
  };

  return (
    <div className="space-y-6">
      {error && hasData && (
        <StaleDataBanner
          dataUpdatedAt={dataUpdatedAt}
          error={error}
          onRetry={() => refetch()}
          subject="fleet data"
        />
      )}

      {/* Row 1: Four KPI Cards */}
      <section aria-label="Fleet summary metrics">
        {isLoading && !hasData ? (
          <div className="grid grid-cols-1 @md/workspace:grid-cols-2 @4xl/workspace:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <SkeletonCard key={i} className="h-[164px]" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 @md/workspace:grid-cols-2 @4xl/workspace:grid-cols-4 gap-4">
            <MetricCard
              label="Total equipment"
              value={hasData ? String(summary.total) : '—'}
              summary="All equipment types"
              context={secondaryContext}
            />
            <MetricCard
              label="Healthy equipment"
              value={hasData ? String(summary.healthy) : '—'}
              summary="Normal condition"
              context={formatShareContext(summary.healthy)}
            />
            <MetricCard
              label="Warning equipment"
              value={hasData ? String(summary.warning) : '—'}
              summary="Inspection advised"
              context={formatShareContext(summary.warning)}
            />
            <MetricCard
              label="Critical equipment"
              value={hasData ? String(summary.critical) : '—'}
              summary="Requires attention"
              context={formatShareContext(summary.critical)}
            />
          </div>
        )}
      </section>

      {/* Row 2: Analytical Chart — Current Fleet Condition Distribution */}
      <section aria-label="Current fleet condition distribution">
        <Card className="p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-[16px] font-semibold leading-6 text-[var(--text-primary)]">
                Current fleet condition distribution
              </h2>
              <p className="text-[13px] leading-5 text-[var(--text-secondary)]">
                Live condition summary across fleet
              </p>
            </div>
            {hasData && summary.total > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowDataTable((v) => !v)}
                aria-expanded={showDataTable}
              >
                {showDataTable ? 'Hide counts' : 'View counts'}
              </Button>
            )}
          </div>

          {isLoading && !hasData ? (
            <div className="h-[188px] w-full rounded-[8px] bg-[var(--bg-hover)] animate-pulse" />
          ) : error && !hasData ? (
            <ErrorState error={error} onRetry={() => refetch()} />
          ) : summary.total === 0 ? (
            <EmptyState
              icon={ServerOff}
              title="No equipment registered"
              description="The backend returned an empty equipment fleet."
              className="border-0 py-8"
            />
          ) : (
            <>
              <div className="h-[188px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={distributionData}
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={palette.tick}
                      fontSize={12}
                      tickLine={false}
                      axisLine={{ stroke: palette.axis }}
                    />
                    <YAxis
                      allowDecimals={false}
                      stroke={palette.tick}
                      fontSize={11}
                      tickLine={false}
                      axisLine={{ stroke: palette.axis }}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--bg-hover)', opacity: 0.45 }}
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const pt = payload[0].payload as {
                          label: string;
                          count: number;
                          pct: number;
                        };
                        return (
                          <div
                            className="rounded-[8px] border px-3 py-2 text-[12px] shadow-md"
                            style={{
                              backgroundColor: palette.tooltipBg,
                              borderColor: palette.tooltipBorder,
                              color: palette.tooltipText,
                            }}
                          >
                            <p className="font-medium">{pt.label} equipment</p>
                            <p className="font-mono tabular-nums mt-0.5">
                              {pt.count} {pt.count === 1 ? 'asset' : 'assets'} ({pt.pct}%)
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={56} isAnimationActive={false}>
                      {distributionData.map((entry) => (
                        <Cell key={entry.key} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--text-secondary)]">
                {distributionData.map((entry) => (
                  <div key={entry.key} className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-[2px] shrink-0"
                      style={{ backgroundColor: entry.color }}
                      aria-hidden="true"
                    />
                    <span>
                      {entry.label}:{' '}
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">
                        {entry.count}
                      </span>
                    </span>
                  </div>
                ))}
              </div>

              {showDataTable && (
                <TableContainer>
                  <Table aria-label="Fleet condition breakdown">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Condition</TableHead>
                        <TableHead className="text-right">Count</TableHead>
                        <TableHead className="text-right">Share of fleet</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {distributionData.map((entry) => (
                        <TableRow key={entry.key}>
                          <TableCell className="font-medium">{entry.label}</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {entry.count}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {entry.pct}%
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </>
          )}
        </Card>
      </section>

      {/* Row 3: Table Controls & Unified Equipment Table */}
      <section aria-label="Equipment overview table" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as OverviewTab)}
          >
            <TabsList aria-label="Equipment view filter">
              <TabsTrigger value="overview">Equipment overview</TabsTrigger>
              <TabsTrigger value="attention">
                Requires attention{hasData ? ` (${summary.attentionCount})` : ''}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <Link
            to="/equipment"
            className="inline-flex h-9 items-center justify-center rounded-[8px] border border-[var(--border-input)] bg-[var(--btn-secondary-bg)] px-3 text-[14px] font-medium text-[var(--btn-secondary-fg)] hover:bg-[var(--btn-secondary-hover)] transition-colors"
          >
            View equipment
          </Link>
        </div>

        {isLoading && !hasData ? (
          <SkeletonCard className="h-60" />
        ) : error && !hasData ? (
          <ErrorState error={error} onRetry={() => refetch()} />
        ) : summary.total === 0 ? (
          <EmptyState
            icon={ServerOff}
            title="No equipment registered"
            description="No equipment records were returned by the backend API."
          />
        ) : displayedRows.length === 0 ? (
          <EmptyState
            title="No equipment requires attention"
            description="No assets are currently in critical, warning, or unknown condition."
            action={
              <Button variant="secondary" size="sm" onClick={() => setActiveTab('overview')}>
                Show all equipment
              </Button>
            }
          />
        ) : (
          <TableContainer>
            <Table aria-label="Fleet equipment summary">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Equipment</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Health score</TableHead>
                  <TableHead>Condition</TableHead>
                  <TableHead>Operating hours</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayedRows.map((eq) => {
                  const cond = normalizeEquipmentCondition(eq.status);
                  return (
                    <TableRow key={eq.id}>
                      <TableCell>
                        <Link
                          to={`/equipment/${encodeURIComponent(eq.id)}`}
                          className="inline-flex items-baseline gap-2 font-medium text-[var(--text-primary)] hover:underline"
                        >
                          <span className="font-mono">{eq.id}</span>
                          {eq.name && (
                            <span className="text-[13px] font-normal text-[var(--text-secondary)]">
                              {eq.name}
                            </span>
                          )}
                        </Link>
                      </TableCell>
                      <TableCell>{formatEquipmentTypeLabel(eq.type)}</TableCell>
                      <TableCell className="text-[var(--text-secondary-strong)]">
                        {eq.location || '—'}
                      </TableCell>
                      <TableCell className="font-mono tabular-nums">
                        {formatEquipmentHealthScore(eq)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={cond} size="sm" />
                      </TableCell>
                      <TableCell className="font-mono tabular-nums text-[var(--text-secondary)]">
                        {typeof eq.operatingHours === 'number' && Number.isFinite(eq.operatingHours)
                          ? `${eq.operatingHours.toLocaleString()} hrs`
                          : '—'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {hasData && summary.total > 0 && (
          <p className="text-[13px] text-[var(--text-secondary)]">
            Showing {displayedRows.length} of {summary.total} assets
            {error ? ' · Refresh failed, showing cached data' : ''}
          </p>
        )}
      </section>
    </div>
  );
}
