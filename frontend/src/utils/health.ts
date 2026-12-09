import type { HealthStatus, EquipmentStatus, ParameterThresholds } from '../types';

// =============================================================================
// Health & Sensor Utilities
// Centralized logic — no repeated conditionals in components.
// =============================================================================

/**
 * Map a health score (0–100) to a status.
 * Thresholds: 90–100 = healthy, 70–89 = warning, 0–69 = critical.
 * These are prototype thresholds — not engineering standards.
 */
export function getHealthStatus(score: number): HealthStatus {
  if (score >= 90) return 'healthy';
  if (score >= 70) return 'warning';
  return 'critical';
}

/**
 * Determine sensor status based on current value and thresholds.
 * Returns 'critical', 'warning', or 'healthy'.
 * Handles both "high is bad" (most params) and "low is bad" (flow rate, voltage).
 */
export function getSensorStatus(
  value: number,
  thresholds: ParameterThresholds,
  lowIsBad: boolean = false,
): 'healthy' | 'warning' | 'critical' {
  if (lowIsBad) {
    if (value <= thresholds.critical) return 'critical';
    if (value <= thresholds.warning) return 'warning';
    return 'healthy';
  }
  if (value >= thresholds.critical) return 'critical';
  if (value >= thresholds.warning) return 'warning';
  return 'healthy';
}

/** Get background color class for health status badges */
export function getStatusBgClass(status: HealthStatus | EquipmentStatus | 'offline'): string {
  switch (status) {
    case 'healthy':  return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25';
    case 'warning':  return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25';
    case 'critical': return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25';
    case 'offline':  return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-zinc-500/10 dark:text-zinc-400 dark:border-zinc-700';
    default:         return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-zinc-500/10 dark:text-zinc-400 dark:border-zinc-700';
  }
}

/** Get color for Recharts (hex values for chart elements) */
export function getStatusColor(
  status: HealthStatus | EquipmentStatus | 'offline',
  theme: 'light' | 'dark' = 'dark',
): string {
  if (theme === 'light') {
    switch (status) {
      case 'healthy':  return '#059669'; // emerald-600
      case 'warning':  return '#d97706'; // amber-600
      case 'critical': return '#dc2626'; // red-600
      case 'offline':  return '#64748b'; // slate-500
      default:         return '#64748b';
    }
  }
  switch (status) {
    case 'healthy':  return '#34d399'; // emerald-400
    case 'warning':  return '#fbbf24'; // amber-400
    case 'critical': return '#f87171'; // red-400
    case 'offline':  return '#94a3b8'; // slate-400
    default:         return '#94a3b8';
  }
}

/** Work order priority order */
export const PRIORITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};
