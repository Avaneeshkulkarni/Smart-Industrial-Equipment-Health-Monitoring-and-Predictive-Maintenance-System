import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, Plus, Search, ServerOff, X } from 'lucide-react';
import { fetchEquipment } from '../services/equipmentApi';
import { AddEquipmentDialog } from '../components/shared/AddEquipmentDialog';
import { StatusBadge } from '../components/shared/StatusBadge';
import { EmptyState, ErrorState, SkeletonCard, StaleDataBanner } from '../components/shared/Feedback';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '../components/ui/Select';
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
  CONDITION_PRIORITY,
  formatEquipmentHealthScore,
  formatEquipmentTypeLabel,
  getNumericHealthScore,
  normalizeEquipmentCondition,
  type NormalizedCondition,
} from '../utils/equipment';

type SortField = 'id' | 'type' | 'location' | 'healthScore' | 'condition' | 'operatingHours';
type SortDirection = 'asc' | 'desc';

const ALL_VALUE = '__all__';
const PAGE_SIZE = 10;

const BASE_TYPE_OPTIONS = ['cnc_machine', 'compressor', 'pump', 'robotic_arm'];

export function EquipmentList(): React.ReactElement {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>(ALL_VALUE);
  const [conditionFilter, setConditionFilter] = useState<string>(ALL_VALUE);
  const [sortBy, setSortBy] = useState<SortField>('condition');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [page, setPage] = useState(1);
  const [addOpen, setAddOpen] = useState(false);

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

  // Dynamically combine baseline known types and any extra/unknown types returned by backend
  const typeOptions = useMemo(() => {
    const seen = new Set<string>(BASE_TYPE_OPTIONS);
    for (const eq of fleet) {
      if (typeof eq.type === 'string' && eq.type.trim()) {
        seen.add(eq.type.trim().toLowerCase());
      }
    }
    return Array.from(seen).map((value) => ({
      value,
      label: formatEquipmentTypeLabel(value),
    }));
  }, [fleet]);

  const hasUnknownCondition = useMemo(
    () => fleet.some((eq) => normalizeEquipmentCondition(eq.status) === 'unknown'),
    [fleet]
  );

  const conditionOptions = useMemo(() => {
    const base: { value: NormalizedCondition; label: string }[] = [
      { value: 'healthy', label: 'Healthy' },
      { value: 'warning', label: 'Warning' },
      { value: 'degrading', label: 'Degrading' },
      { value: 'critical', label: 'Critical' },
      { value: 'offline', label: 'Offline' },
    ];
    if (hasUnknownCondition) {
      base.push({ value: 'unknown', label: 'Unknown' });
    }
    return base;
  }, [hasUnknownCondition]);

  const hasActiveFilters =
    search.trim().length > 0 || typeFilter !== ALL_VALUE || conditionFilter !== ALL_VALUE;

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();

    const filtered = fleet.filter((eq) => {
      if (typeFilter !== ALL_VALUE) {
        const eqType = typeof eq.type === 'string' ? eq.type.trim().toLowerCase() : '';
        if (eqType !== typeFilter) return false;
      }

      if (conditionFilter !== ALL_VALUE) {
        if (normalizeEquipmentCondition(eq.status) !== conditionFilter) return false;
      }

      if (q) {
        const idMatch = eq.id?.toLowerCase().includes(q) ?? false;
        const nameMatch = eq.name?.toLowerCase().includes(q) ?? false;
        const locMatch = eq.location?.toLowerCase().includes(q) ?? false;
        if (!idMatch && !nameMatch && !locMatch) return false;
      }

      return true;
    });

    return [...filtered].sort((a, b) => {
      let cmp = 0;

      if (sortBy === 'condition') {
        const cA = CONDITION_PRIORITY[normalizeEquipmentCondition(a.status)];
        const cB = CONDITION_PRIORITY[normalizeEquipmentCondition(b.status)];
        cmp = cA - cB;
        if (cmp === 0) {
          const sA = getNumericHealthScore(a);
          const sB = getNumericHealthScore(b);
          if (sA !== null && sB !== null) cmp = sA - sB;
          else if (sA !== null) cmp = -1;
          else if (sB !== null) cmp = 1;
        }
      } else if (sortBy === 'healthScore') {
        const sA = getNumericHealthScore(a);
        const sB = getNumericHealthScore(b);
        if (sA === null && sB === null) cmp = 0;
        else if (sA === null) return 1; // Always keep unavailable/offline health scores at the end
        else if (sB === null) return -1;
        else cmp = sA - sB;
      } else if (sortBy === 'id') {
        cmp = a.id.localeCompare(b.id);
      } else if (sortBy === 'type') {
        cmp = formatEquipmentTypeLabel(a.type).localeCompare(formatEquipmentTypeLabel(b.type));
      } else if (sortBy === 'location') {
        cmp = (a.location || '').localeCompare(b.location || '');
      } else if (sortBy === 'operatingHours') {
        const hA = typeof a.operatingHours === 'number' ? a.operatingHours : -1;
        const hB = typeof b.operatingHours === 'number' ? b.operatingHours : -1;
        cmp = hA - hB;
      }

      if (cmp === 0) cmp = a.id.localeCompare(b.id);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [fleet, search, typeFilter, conditionFilter, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedRows = filteredAndSorted.slice(startIndex, startIndex + PAGE_SIZE);

  function toggleSort(field: SortField) {
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir('asc');
    }
    setPage(1);
  }

  function clearFilters() {
    setSearch('');
    setTypeFilter(ALL_VALUE);
    setConditionFilter(ALL_VALUE);
    setPage(1);
  }

  function getAriaSort(field: SortField): 'ascending' | 'descending' | 'none' {
    if (sortBy !== field) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  }

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)]">
          Equipment inventory
        </h2>
        <Button type="button" onClick={() => setAddOpen(true)}>
          <Plus size={15} aria-hidden="true" />
          <span>Add equipment</span>
        </Button>
      </div>

      <AddEquipmentDialog open={addOpen} onOpenChange={setAddOpen} />

      {error && hasData && (
        <StaleDataBanner
          dataUpdatedAt={dataUpdatedAt}
          error={error}
          onRetry={() => refetch()}
          subject="equipment inventory"
        />
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-[320px]">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
            aria-hidden="true"
          />
          <Input
            id="equipment-search"
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search equipment…"
            aria-label="Search equipment by ID, name, or location"
            className="pl-9"
          />
        </div>

        <div className="w-full sm:w-[196px]">
          <Select
            value={typeFilter}
            onValueChange={(val) => {
              setTypeFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger id="type-filter" aria-label="Filter by equipment type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>All equipment types</SelectItem>
              {typeOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="w-full sm:w-[168px]">
          <Select
            value={conditionFilter}
            onValueChange={(val) => {
              setConditionFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger id="condition-filter" aria-label="Filter by condition">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>All conditions</SelectItem>
              {conditionOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <X size={14} aria-hidden="true" />
            <span>Clear filters</span>
          </Button>
        )}

        <span className="text-[13px] text-[var(--text-secondary)] tabular-nums sm:ml-auto">
          {!hasData
            ? '—'
            : hasActiveFilters
            ? `${filteredAndSorted.length} of ${fleet.length} equipment`
            : `${fleet.length} equipment`}
        </span>
      </div>

      {/* Table Content */}
      {isLoading && !hasData ? (
        <SkeletonCard className="h-72" />
      ) : error && !hasData ? (
        <ErrorState error={error} onRetry={() => refetch()} />
      ) : fleet.length === 0 ? (
        <EmptyState
          icon={ServerOff}
          title="No equipment registered"
          description="No equipment records were returned by the backend API."
        />
      ) : filteredAndSorted.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching equipment"
          description="Try broadening your search query or clearing active filters."
          action={
            <Button variant="secondary" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          <TableContainer>
            <Table aria-label="Equipment inventory table">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <SortableHead
                    label="Equipment"
                    active={sortBy === 'id'}
                    direction={sortDir}
                    ariaSort={getAriaSort('id')}
                    onClick={() => toggleSort('id')}
                  />
                  <SortableHead
                    label="Type"
                    active={sortBy === 'type'}
                    direction={sortDir}
                    ariaSort={getAriaSort('type')}
                    onClick={() => toggleSort('type')}
                  />
                  <SortableHead
                    label="Location"
                    active={sortBy === 'location'}
                    direction={sortDir}
                    ariaSort={getAriaSort('location')}
                    onClick={() => toggleSort('location')}
                  />
                  <SortableHead
                    label="Health score"
                    active={sortBy === 'healthScore'}
                    direction={sortDir}
                    ariaSort={getAriaSort('healthScore')}
                    onClick={() => toggleSort('healthScore')}
                  />
                  <SortableHead
                    label="Condition"
                    active={sortBy === 'condition'}
                    direction={sortDir}
                    ariaSort={getAriaSort('condition')}
                    onClick={() => toggleSort('condition')}
                  />
                  <SortableHead
                    label="Operating hours"
                    active={sortBy === 'operatingHours'}
                    direction={sortDir}
                    ariaSort={getAriaSort('operatingHours')}
                    onClick={() => toggleSort('operatingHours')}
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedRows.map((eq) => {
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

          {/* Footer & Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-[var(--text-secondary)] tabular-nums">
              {filteredAndSorted.length} of {fleet.length} assets · Page {safePage} of {totalPages}
            </p>

            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, Math.min(p, totalPages) - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, Math.min(p, totalPages) + 1))}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface SortableHeadProps {
  label: string;
  active: boolean;
  direction: SortDirection;
  ariaSort: 'ascending' | 'descending' | 'none';
  onClick: () => void;
}

function SortableHead({
  label,
  active,
  direction,
  ariaSort,
  onClick,
}: SortableHeadProps): React.ReactElement {
  const SortIcon = !active ? ArrowUpDown : direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <TableHead aria-sort={ariaSort}>
      <button
        type="button"
        onClick={onClick}
        className="inline-flex min-h-[24px] items-center gap-1.5 rounded-[4px] py-1 -my-1 text-[13px] font-medium text-[var(--text-primary)] hover:text-[var(--text-secondary-strong)] cursor-pointer"
      >
        <span>{label}</span>
        <SortIcon
          size={13}
          className={active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}
          aria-hidden="true"
        />
      </button>
    </TableHead>
  );
}
