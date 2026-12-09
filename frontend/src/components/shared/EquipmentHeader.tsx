import React from 'react';
import { MapPin, Cpu, Hash } from 'lucide-react';
import type { Equipment } from '../../types';
import { StatusBadge } from './StatusBadge';
import equipmentConfig from '../../config/equipmentConfig';
import { clsx } from 'clsx';

interface EquipmentHeaderProps {
  equipment: Equipment;
  className?: string;
}

export function EquipmentHeader({ equipment, className }: EquipmentHeaderProps): React.ReactElement {
  const config = equipmentConfig[equipment.type];
  const Icon = config?.icon ?? Cpu;

  return (
    <div
      className={clsx(
        'bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5',
        className
      )}
    >
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        {/* Identity */}
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex-shrink-0 w-11 h-11 rounded-lg bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 flex items-center justify-center text-slate-600 dark:text-zinc-300">
            <Icon size={20} aria-hidden="true" />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h1 className="text-lg font-semibold text-slate-900 dark:text-zinc-100 tracking-tight truncate">
                {equipment.name}
              </h1>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-[#161a22] text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800">
                {equipment.id}
              </span>
              <StatusBadge status={equipment.status} size="sm" />
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-zinc-400">
              <span className="flex items-center gap-1.5">
                <Cpu size={12} className="text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                <span>{config?.displayName ?? equipment.type}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <MapPin size={12} className="text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                <span>{equipment.location}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <Hash size={12} className="text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                <span className="font-mono text-slate-600 dark:text-zinc-400">
                  {equipment.model} · {equipment.manufacturer}
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Metadata */}
        <div className="flex flex-wrap items-center gap-3 self-stretch md:self-auto justify-end border-t md:border-t-0 pt-3 md:pt-0 border-slate-200 dark:border-zinc-800">
          <div className="px-3 py-1.5 rounded-md bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-right">
            <span className="text-[11px] text-slate-500 dark:text-zinc-500 block">Runtime</span>
            <span className="text-xs font-semibold font-mono text-slate-800 dark:text-zinc-200 tabular-nums">
              {equipment.operatingHours.toLocaleString()} hrs
            </span>
          </div>

          <div className="px-3 py-1.5 rounded-md bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-right">
            <span className="text-[11px] text-slate-500 dark:text-zinc-500 block">Next Service</span>
            <span className="text-xs font-mono text-slate-700 dark:text-zinc-300">
              {equipment.nextMaintenanceDate}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
