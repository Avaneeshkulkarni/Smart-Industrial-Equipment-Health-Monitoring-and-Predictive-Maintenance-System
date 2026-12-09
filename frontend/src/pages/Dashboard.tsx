import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  TrendingUp,
  ArrowRight,
  RefreshCw,
  Cpu,
  Upload,
} from 'lucide-react';
import { fetchEquipment } from '../services/equipmentApi';
import { fetchAnalyticsSummary, fetchEquipmentTypeMetrics } from '../services/analyticsApi';
import { StatusBadge } from '../components/shared/StatusBadge';
import { SkeletonCard, ErrorState } from '../components/shared/Feedback';
import equipmentConfig from '../config/equipmentConfig';
import { clsx } from 'clsx';
import type { EquipmentType } from '../types';

export function Dashboard(): React.ReactElement {
  const [categoryFilter, setCategoryFilter] = useState<EquipmentType | null>(null);

  const { data: equipment = [], isLoading: eqLoading, error: eqError, refetch, isFetching } = useQuery({
    queryKey: ['equipment'],
    queryFn: () => fetchEquipment(),
    refetchInterval: 2500,
  });

  const { isLoading: sumLoading } = useQuery({
    queryKey: ['analyticsSummary'],
    queryFn: fetchAnalyticsSummary,
    refetchInterval: 2500,
  });

  const { data: typeMetrics = [], isLoading: metricsLoading } = useQuery({
    queryKey: ['equipmentTypeMetrics'],
    queryFn: fetchEquipmentTypeMetrics,
    refetchInterval: 2500,
  });

  const filteredEquipment = categoryFilter
    ? equipment.filter((e) => e.type === categoryFilter)
    : equipment;

  const totalEquip = equipment.length;
  const healthyCount = equipment.filter((e) => e.status === 'healthy').length;
  const warningCount = equipment.filter((e) => e.status === 'warning').length;
  const criticalCount = equipment.filter((e) => e.status === 'critical').length;

  const equipmentWithHealth = equipment.filter(
    (e) => typeof e.healthScore === 'number' && e.healthScore > 0
  );
  const avgHealth =
    equipmentWithHealth.length > 0
      ? Math.round(
          equipmentWithHealth.reduce((acc, e) => acc + e.healthScore, 0) /
            equipmentWithHealth.length
        )
      : 0;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-zinc-800/90">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100 tracking-tight">
            Plant Operations Overview
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Real-time multi-signal ML health monitoring across active manufacturing equipment
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            to="/upload-dataset"
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 dark:bg-[#11141a] dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-zinc-800 transition-colors"
          >
            <Upload size={13} className="text-slate-500 dark:text-zinc-400" />
            Batch CSV Analysis
          </Link>
          <button
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
            aria-label="Refresh telemetry"
          >
            <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section aria-label="Key performance indicators">
        {eqLoading || sumLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <KPICard
              label="Monitored Assets"
              value={totalEquip}
              icon={Activity}
              accent="blue"
              subtext="Active telemetry"
            />
            <KPICard
              label="Healthy"
              value={healthyCount}
              icon={CheckCircle2}
              accent="emerald"
              subtext={
                totalEquip > 0
                  ? `${Math.round((healthyCount / totalEquip) * 100)}% of fleet`
                  : undefined
              }
            />
            <KPICard
              label="Warning"
              value={warningCount}
              icon={AlertTriangle}
              accent="amber"
              subtext="Inspection advised"
            />
            <KPICard
              label="Critical"
              value={criticalCount}
              icon={XCircle}
              accent="red"
              subtext="Immediate attention"
            />
            <KPICard
              label="Fleet Health"
              value={equipmentWithHealth.length > 0 ? `${avgHealth}%` : 'N/A'}
              icon={TrendingUp}
              accent={avgHealth >= 80 ? 'emerald' : avgHealth >= 60 ? 'amber' : 'red'}
              subtext="Mean ensemble score"
            />
          </div>
        )}
      </section>

      {/* Equipment Categories */}
      <section aria-label="Equipment health by category">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
            Asset Categories
          </h3>
          {categoryFilter && (
            <button
              onClick={() => setCategoryFilter(null)}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 transition-colors cursor-pointer"
              aria-label="Clear category filter"
            >
              Show all categories
            </button>
          )}
        </div>

        {metricsLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {typeMetrics.map((metric) => {
              const isSelected = categoryFilter === metric.type;
              return (
                <button
                  key={metric.type}
                  onClick={() => setCategoryFilter(isSelected ? null : metric.type)}
                  className={clsx(
                    'text-left rounded-lg p-4 transition-colors cursor-pointer border',
                    isSelected
                      ? 'bg-blue-50 border-blue-400 dark:bg-blue-500/10 dark:border-blue-500/50'
                      : 'bg-white border-slate-200 hover:border-slate-300 dark:bg-[#11141a] dark:border-zinc-800 dark:hover:border-zinc-700'
                  )}
                  aria-pressed={isSelected}
                  aria-label={`Filter by ${metric.displayName} — average health ${metric.avgHealth}%`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-medium text-slate-900 dark:text-zinc-100">
                      {metric.displayName}
                    </span>
                    <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                      {metric.count} {metric.count === 1 ? 'unit' : 'units'}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between mb-2.5">
                    <span className="text-2xl font-semibold text-slate-900 dark:text-zinc-100 font-mono tabular-nums">
                      {metric.avgHealth}%
                    </span>
                    {metric.criticalCount > 0 ? (
                      <span className="text-xs font-medium text-red-700 dark:text-red-400">
                        {metric.criticalCount} critical
                      </span>
                    ) : metric.warningCount > 0 ? (
                      <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                        {metric.warningCount} warning
                      </span>
                    ) : (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        Nominal
                      </span>
                    )}
                  </div>

                  <div className="w-full bg-slate-200 dark:bg-zinc-800 rounded-full h-1.5 overflow-hidden">
                    <div
                      className={clsx(
                        'h-full rounded-full transition-all duration-300',
                        metric.avgHealth >= 80
                          ? 'bg-emerald-500'
                          : metric.avgHealth >= 60
                          ? 'bg-amber-500'
                          : 'bg-red-500'
                      )}
                      style={{ width: `${metric.avgHealth}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Monitored Assets */}
      <section aria-label="Equipment list">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
            {categoryFilter
              ? `${typeMetrics.find((m) => m.type === categoryFilter)?.displayName} (${filteredEquipment.length})`
              : `Monitored Equipment (${equipment.length})`}
          </h3>
          <Link
            to="/equipment"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 transition-colors"
            aria-label="View full equipment inventory"
          >
            <span>View fleet table</span>
            <ArrowRight size={13} />
          </Link>
        </div>

        {eqLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonCard key={i} className="h-36" />
            ))}
          </div>
        ) : eqError ? (
          <ErrorState error={eqError} onRetry={refetch} />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredEquipment.map((eq) => {
              const config = equipmentConfig[eq.type];
              const Icon = config?.icon ?? Cpu;

              return (
                <Link
                  key={eq.id}
                  to={`/equipment/${eq.id}`}
                  className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 rounded-lg p-4 transition-colors group block"
                  aria-label={`${eq.name} — ${eq.status}, health ${eq.healthScore}%`}
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 flex items-center justify-center text-slate-500 dark:text-zinc-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors flex-shrink-0">
                        <Icon size={17} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-zinc-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                          {eq.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-zinc-500 font-mono">{eq.id}</p>
                      </div>
                    </div>
                    <StatusBadge status={eq.status} size="sm" />
                  </div>

                  <div className="flex items-end justify-between pt-3 border-t border-slate-100 dark:border-zinc-800/80">
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-500 block">
                        Health Score
                      </span>
                      <span
                        className={clsx(
                          'text-lg font-semibold font-mono tabular-nums',
                          eq.healthScore >= 80
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : eq.healthScore >= 60
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-red-700 dark:text-red-400'
                        )}
                      >
                        {eq.healthScore.toFixed(1)}%
                      </span>
                    </div>

                    <div className="text-right min-w-0">
                      <p className="text-xs text-slate-700 dark:text-zinc-300 truncate">
                        {eq.location}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-500 font-mono">
                        {eq.operatingHours.toLocaleString()} hrs
                      </p>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

interface KPICardProps {
  label: string;
  value: number | string;
  icon: React.ElementType;
  accent: 'blue' | 'emerald' | 'amber' | 'red';
  subtext?: string;
}

function KPICard({ label, value, icon: Icon, accent, subtext }: KPICardProps) {
  const accentStyles = {
    blue:    { value: 'text-slate-900 dark:text-zinc-100',       icon: 'text-blue-600 dark:text-blue-400' },
    emerald: { value: 'text-emerald-700 dark:text-emerald-400',  icon: 'text-emerald-600 dark:text-emerald-400' },
    amber:   { value: 'text-amber-700 dark:text-amber-400',      icon: 'text-amber-600 dark:text-amber-400' },
    red:     { value: 'text-red-700 dark:text-red-400',          icon: 'text-red-600 dark:text-red-400' },
  }[accent];

  return (
    <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">{label}</span>
        <Icon size={15} className={accentStyles.icon} aria-hidden="true" />
      </div>
      <p className={clsx('text-2xl font-semibold font-mono tabular-nums', accentStyles.value)}>
        {value}
      </p>
      {subtext && (
        <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-1 truncate">{subtext}</p>
      )}
    </div>
  );
}
