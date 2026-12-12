import React from 'react';
import { MapPin, Cpu, Hash } from 'lucide-react';
import type { Equipment } from '../../types';
import { StatusBadge } from './StatusBadge';
import { getEquipmentConfigOrNull } from '../../config/equipmentConfig';
import { formatEquipmentTypeLabel, normalizeEquipmentCondition } from '../../utils/equipment';
import { Card } from '../ui/Card';
import { cn } from '../ui/cn';

interface EquipmentHeaderProps {
  equipment: Equipment;
  className?: string;
}

export function EquipmentHeader({ equipment, className }: EquipmentHeaderProps): React.ReactElement {
  const config = getEquipmentConfigOrNull(equipment.type);
  const Icon = config?.icon ?? Cpu;
  const condition = normalizeEquipmentCondition(equipment.status);
  const typeLabel = config?.displayName ?? formatEquipmentTypeLabel(equipment.type);

  return (
    <Card className={cn('p-5', className)}>
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex-shrink-0 w-10 h-10 rounded-[8px] bg-[var(--bg-subtle)] border border-[var(--border-default)] flex items-center justify-center text-[var(--text-secondary)]">
            <Icon size={18} aria-hidden="true" />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h1 className="text-[18px] font-semibold text-[var(--text-primary)] tracking-tight truncate">
                {equipment.name}
              </h1>
              <span className="text-[12px] font-mono px-2 py-0.5 rounded-[6px] bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-default)]">
                {equipment.id}
              </span>
              <StatusBadge status={condition} size="sm" />
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <Cpu size={13} aria-hidden="true" />
                <span>{typeLabel}</span>
              </span>
              {equipment.location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={13} aria-hidden="true" />
                  <span>{equipment.location}</span>
                </span>
              )}
              {(equipment.model || equipment.manufacturer) && (
                <span className="inline-flex items-center gap-1.5">
                  <Hash size={13} aria-hidden="true" />
                  <span className="font-mono">
                    {[equipment.model, equipment.manufacturer].filter(Boolean).join(' · ')}
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-stretch md:self-auto justify-end border-t md:border-t-0 pt-3 md:pt-0 border-[var(--border-default)]">
          <div className="px-3 py-1.5 rounded-[8px] bg-[var(--bg-subtle)] border border-[var(--border-default)] text-right">
            <span className="text-[11px] text-[var(--text-secondary)] block">Operating hours</span>
            <span className="text-[13px] font-semibold font-mono text-[var(--text-primary)] tabular-nums">
              {typeof equipment.operatingHours === 'number' && Number.isFinite(equipment.operatingHours)
                ? `${equipment.operatingHours.toLocaleString()} hrs`
                : '—'}
            </span>
          </div>

          <div className="px-3 py-1.5 rounded-[8px] bg-[var(--bg-subtle)] border border-[var(--border-default)] text-right">
            <span className="text-[11px] text-[var(--text-secondary)] block">Next service</span>
            <span className="text-[13px] font-mono text-[var(--text-primary)]">
              {equipment.nextMaintenanceDate || '—'}
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}
