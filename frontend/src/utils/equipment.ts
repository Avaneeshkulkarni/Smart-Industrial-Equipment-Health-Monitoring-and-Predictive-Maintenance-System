import type { Equipment } from '../types';

export type NormalizedCondition = 'healthy' | 'warning' | 'degrading' | 'critical' | 'offline' | 'unknown';

const TYPE_LABELS: Record<string, string> = {
  cnc_machine: 'CNC machine',
  pump: 'Centrifugal pump',
  compressor: 'Compressor',
  robotic_arm: 'Robotic arm',
};

export const CONDITION_PRIORITY: Record<NormalizedCondition, number> = {
  critical: 0,
  degrading: 1,
  warning: 2,
  unknown: 3,
  offline: 4,
  healthy: 5,
};

export function normalizeEquipmentCondition(status: unknown): NormalizedCondition {
  if (typeof status !== 'string') return 'unknown';
  const normalized = status.trim().toLowerCase();
  if (
    normalized === 'healthy' ||
    normalized === 'warning' ||
    normalized === 'degrading' ||
    normalized === 'critical' ||
    normalized === 'offline'
  ) {
    return normalized;
  }
  return 'unknown';
}

export function formatEquipmentTypeLabel(type: unknown): string {
  if (typeof type !== 'string' || !type.trim()) return 'Unknown type';
  const key = type.trim().toLowerCase();
  if (TYPE_LABELS[key]) return TYPE_LABELS[key];
  const spaced = key.replace(/[_-]+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function getNumericHealthScore(eq: Pick<Equipment, 'status' | 'healthScore'>): number | null {
  if (normalizeEquipmentCondition(eq.status) === 'offline') return null;
  if (typeof eq.healthScore !== 'number' || !Number.isFinite(eq.healthScore)) return null;
  return eq.healthScore;
}

export function formatEquipmentHealthScore(eq: Pick<Equipment, 'status' | 'healthScore'>): string {
  const score = getNumericHealthScore(eq);
  if (score === null) return '—';
  return Number.isInteger(score) ? `${score}%` : `${score.toFixed(1)}%`;
}

export interface FleetSummary {
  total: number;
  healthy: number;
  warning: number;
  degrading: number;
  critical: number;
  offline: number;
  unknown: number;
  attentionCount: number;
}

export function computeFleetSummary(equipment: Equipment[]): FleetSummary {
  let healthy = 0;
  let warning = 0;
  let degrading = 0;
  let critical = 0;
  let offline = 0;
  let unknown = 0;

  for (const eq of equipment) {
    const cond = normalizeEquipmentCondition(eq.status);
    if (cond === 'healthy') healthy += 1;
    else if (cond === 'warning') warning += 1;
    else if (cond === 'degrading') degrading += 1;
    else if (cond === 'critical') critical += 1;
    else if (cond === 'offline') offline += 1;
    else unknown += 1;
  }

  return {
    total: equipment.length,
    healthy,
    warning,
    degrading,
    critical,
    offline,
    unknown,
    attentionCount: critical + degrading + warning + unknown,
  };
}

export function sortEquipmentByPriority(equipment: Equipment[]): Equipment[] {
  return [...equipment].sort((a, b) => {
    const condA = normalizeEquipmentCondition(a.status);
    const condB = normalizeEquipmentCondition(b.status);
    const prioDiff = CONDITION_PRIORITY[condA] - CONDITION_PRIORITY[condB];
    if (prioDiff !== 0) return prioDiff;

    const scoreA = getNumericHealthScore(a);
    const scoreB = getNumericHealthScore(b);
    if (scoreA !== null && scoreB !== null && scoreA !== scoreB) {
      return scoreA - scoreB;
    }
    if (scoreA !== null && scoreB === null) return -1;
    if (scoreA === null && scoreB !== null) return 1;

    return a.id.localeCompare(b.id);
  });
}
