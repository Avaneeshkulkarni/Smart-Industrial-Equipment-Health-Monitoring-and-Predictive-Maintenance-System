import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search, LayoutGrid, List, ArrowUpDown, ChevronRight, Cpu } from 'lucide-react';
import { fetchEquipment } from '../services/equipmentApi';
import { StatusBadge } from '../components/shared/StatusBadge';
import { SkeletonCard, EmptyState, ErrorState } from '../components/shared/Feedback';
import equipmentConfig from '../config/equipmentConfig';
import type { EquipmentType, EquipmentStatus } from '../types';
import { clsx } from 'clsx';

type SortBy = 'healthScore' | 'name' | 'id' | 'operatingHours';
type ViewMode = 'grid' | 'list';

const TYPE_FILTERS: { value: EquipmentType | ''; label: string }[] = [
  { value: '', label: 'All Equipment Types' },
  { value: 'cnc_machine', label: 'CNC Machines' },
  { value: 'compressor', label: 'Compressors' },
  { value: 'pump', label: 'Centrifugal Pumps' },
  { value: 'robotic_arm', label: 'Robotic Arms' },
];

const STATUS_FILTERS: { value: EquipmentStatus | ''; label: string }[] = [
  { value: '', label: 'All Statuses' },
  { value: 'healthy', label: 'Healthy' },
  { value: 'warning', label: 'Warning' },
  { value: 'critical', label: 'Critical' },
  { value: 'offline', label: 'Offline' },
];

export function EquipmentList(): React.ReactElement {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<EquipmentType | ''>('');
  const [statusFilter, setStatusFilter] = useState<EquipmentStatus | ''>('');
  const [sortBy, setSortBy] = useState<SortBy>('healthScore');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [viewMode, setViewMode] = useState<ViewMode>('list');

  const { data: equipment = [], isLoading, error, refetch } = useQuery({
    queryKey: ['equipment'],
    queryFn: () => fetchEquipment(),
    refetchInterval: 2500,
  });

  const filtered = equipment
    .filter((e) => {
      if (typeFilter && e.type !== typeFilter) return false;
      if (statusFilter && e.status !== statusFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        return (
          e.name.toLowerCase().includes(q) ||
          e.id.toLowerCase().includes(q) ||
          e.location.toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'healthScore') cmp = a.healthScore - b.healthScore;
      else if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'id') cmp = a.id.localeCompare(b.id);
      else if (sortBy === 'operatingHours') cmp = a.operatingHours - b.operatingHours;
      return sortDir === 'asc' ? cmp : -cmp;
    });

  function toggleSort(field: SortBy) {
    if (sortBy === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(field);
      setSortDir('asc');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-zinc-800/90">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100 tracking-tight">
            Equipment Fleet
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Live ML health scores, operating hours, and telemetry status across all assets
          </p>
        </div>
        <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
          {filtered.length} of {equipment.length} assets
        </span>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-56">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
            aria-hidden="true"
          />
          <input
            id="equipment-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, ID, or location…"
            className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-200 rounded-md pl-9 pr-3 py-1.5 text-xs focus:outline-none focus:border-blue-500 transition-colors placeholder:text-slate-400 dark:placeholder:text-zinc-500"
            aria-label="Search equipment"
          />
        </div>

        <select
          id="type-filter"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as EquipmentType | '')}
          className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs rounded-md px-3 py-1.5 focus:outline-none focus:border-blue-500 cursor-pointer"
          aria-label="Filter by equipment type"
        >
          {TYPE_FILTERS.map((f) => (
            <option key={f.value} value={f.value} className="bg-white dark:bg-[#11141a]">
              {f.label}
            </option>
          ))}
        </select>

        <select
          id="status-filter"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as EquipmentStatus | '')}
          className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs rounded-md px-3 py-1.5 focus:outline-none focus:border-blue-500 cursor-pointer"
          aria-label="Filter by status"
        >
          {STATUS_FILTERS.map((f) => (
            <option key={f.value} value={f.value} className="bg-white dark:bg-[#11141a]">
              {f.label}
            </option>
          ))}
        </select>

        <button
          onClick={() => toggleSort('healthScore')}
          className={clsx(
            'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer',
            sortBy === 'healthScore'
              ? 'bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-500/10 dark:border-blue-500/40 dark:text-blue-400'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#0b0d11] dark:border-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
          )}
          aria-label="Sort by health score"
        >
          <ArrowUpDown size={12} />
          Health {sortBy === 'healthScore' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
        </button>

        <div className="flex bg-slate-100 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md overflow-hidden ml-auto">
          <button
            onClick={() => setViewMode('list')}
            className={clsx(
              'p-1.5 transition-colors cursor-pointer',
              viewMode === 'list'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-slate-500 hover:text-slate-800 dark:text-zinc-500 dark:hover:text-zinc-200'
            )}
            aria-pressed={viewMode === 'list'}
            aria-label="Table view"
          >
            <List size={15} />
          </button>
          <button
            onClick={() => setViewMode('grid')}
            className={clsx(
              'p-1.5 transition-colors cursor-pointer',
              viewMode === 'grid'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-slate-500 hover:text-slate-800 dark:text-zinc-500 dark:hover:text-zinc-200'
            )}
            aria-pressed={viewMode === 'grid'}
            aria-label="Grid view"
          >
            <LayoutGrid size={15} />
          </button>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <SkeletonCard key={i} className="h-36" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching equipment"
          description="Try broadening your search term or clearing active filters."
          action={
            <button
              onClick={() => {
                setSearch('');
                setTypeFilter('');
                setStatusFilter('');
              }}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-md text-xs transition-colors cursor-pointer"
            >
              Reset filters
            </button>
          }
        />
      ) : viewMode === 'list' ? (
        <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#161a22] border-b border-slate-200 dark:border-zinc-800 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  <th className="py-2.5 px-4">Asset</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4 hidden md:table-cell">Location</th>
                  <th className="py-2.5 px-4 hidden sm:table-cell text-right">Runtime</th>
                  <th className="py-2.5 px-4 text-right">Health</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/70">
                {filtered.map((eq) => {
                  const cfg = equipmentConfig[eq.type];
                  const Icon = cfg?.icon ?? Cpu;
                  return (
                    <tr
                      key={eq.id}
                      className="hover:bg-slate-50 dark:hover:bg-zinc-800/30 transition-colors group"
                    >
                      <td className="py-3 px-4">
                        <Link to={`/equipment/${eq.id}`} className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-md bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 flex items-center justify-center text-slate-500 dark:text-zinc-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 flex-shrink-0">
                            <Icon size={15} />
                          </div>
                          <div>
                            <span className="font-medium text-slate-900 dark:text-zinc-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors block">
                              {eq.name}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-500">
                              {eq.id}
                            </span>
                          </div>
                        </Link>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-zinc-300">
                        {cfg?.displayName ?? eq.type}
                      </td>
                      <td className="py-3 px-4 text-slate-500 dark:text-zinc-400 hidden md:table-cell">
                        {eq.location}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-zinc-300 hidden sm:table-cell">
                        {eq.operatingHours.toLocaleString()} hrs
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span
                          className={clsx(
                            'font-mono font-semibold tabular-nums',
                            eq.healthScore >= 80
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : eq.healthScore >= 60
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-red-700 dark:text-red-400'
                          )}
                        >
                          {eq.healthScore.toFixed(1)}%
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={eq.status} size="sm" />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Link
                          to={`/equipment/${eq.id}`}
                          aria-label={`Inspect ${eq.name}`}
                          className="text-slate-400 group-hover:text-slate-700 dark:text-zinc-600 dark:group-hover:text-zinc-300"
                        >
                          <ChevronRight size={15} />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((eq) => {
            const cfg = equipmentConfig[eq.type];
            const Icon = cfg?.icon ?? Cpu;

            return (
              <Link
                key={eq.id}
                to={`/equipment/${eq.id}`}
                className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 rounded-lg p-4 transition-colors group block"
                aria-label={`${eq.name}, ${eq.status}, health ${eq.healthScore}%`}
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 flex items-center justify-center text-slate-500 dark:text-zinc-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 flex-shrink-0">
                      <Icon size={17} aria-hidden="true" />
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
                    <p className="text-xs text-slate-700 dark:text-zinc-300 truncate">{eq.location}</p>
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
    </div>
  );
}
