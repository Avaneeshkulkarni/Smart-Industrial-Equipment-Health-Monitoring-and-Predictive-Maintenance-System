import type { Equipment, EquipmentType, EquipmentStatus } from '../types';

const API = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');

export interface EquipmentFilters {
  type?: EquipmentType;
  status?: EquipmentStatus;
  plant?: string;
  search?: string;
}

export async function fetchEquipment(
  filters?: EquipmentFilters,
  signal?: AbortSignal
): Promise<Equipment[]> {
  const params = new URLSearchParams();
  if (filters?.type) params.set('type', filters.type);
  if (filters?.status) params.set('status', filters.status);
  if (filters?.plant) params.set('plant', filters.plant);
  if (filters?.search) params.set('search', filters.search);

  const qs = params.toString();
  const res = await fetch(`${API}/equipment${qs ? `?${qs}` : ''}`, { signal });
  if (!res.ok) throw new Error(`Failed to fetch equipment: ${res.status}`);
  return res.json();
}

export async function fetchEquipmentById(
  id: string,
  signal?: AbortSignal
): Promise<Equipment | null> {
  const res = await fetch(`${API}/equipment/${encodeURIComponent(id)}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch equipment ${id}: ${res.status}`);
  return res.json();
}
