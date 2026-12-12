import { extractSafeApiErrorMessage } from '../utils/errorSanitizer';
import type { WorkOrder, MaintenanceRecommendation, MaintenanceRecord } from '../types';

const API = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');

export async function fetchRecommendations(equipmentId?: string): Promise<MaintenanceRecommendation[]> {
  const params = equipmentId ? `?equipmentId=${equipmentId}` : '';
  const res = await fetch(`${API}/maintenance/recommendations${params}`);
  if (!res.ok) throw new Error(await extractSafeApiErrorMessage(res, 'Failed to fetch recommendations'));
  return res.json();
}

export async function fetchWorkOrders(equipmentId?: string): Promise<WorkOrder[]> {
  const params = equipmentId ? `?equipmentId=${equipmentId}` : '';
  const res = await fetch(`${API}/maintenance/work-orders${params}`);
  if (!res.ok) throw new Error(await extractSafeApiErrorMessage(res, 'Failed to fetch work orders'));
  return res.json();
}

export async function fetchMaintenanceHistory(equipmentId?: string): Promise<MaintenanceRecord[]> {
  const params = equipmentId ? `?equipmentId=${equipmentId}` : '';
  const res = await fetch(`${API}/maintenance/history${params}`);
  if (!res.ok) throw new Error(await extractSafeApiErrorMessage(res, 'Failed to fetch maintenance history'));
  return res.json();
}
