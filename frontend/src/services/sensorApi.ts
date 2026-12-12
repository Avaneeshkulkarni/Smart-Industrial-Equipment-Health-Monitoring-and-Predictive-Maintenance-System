import type { SensorReading } from '../types';
import type { TimeWindow } from '../utils/chartData';

const API = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api';

export async function fetchCurrentReadings(
  equipmentId: string,
  signal?: AbortSignal,
): Promise<SensorReading | null> {
  const res = await fetch(`${API}/equipment/${encodeURIComponent(equipmentId)}/readings?latest=true`, {
    signal,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch readings for ${equipmentId}: ${res.status}`);
  const readings: SensorReading[] = await res.json();
  return Array.isArray(readings) && readings.length > 0 ? readings[0] : null;
}

/**
 * Fetch the shared window reading history (up to backend 500-row cap) once per
 * equipmentId + window so multiple sensor charts reuse the same cached payload.
 */
export async function fetchWindowReadings(
  equipmentId: string,
  window: TimeWindow,
  signal?: AbortSignal,
): Promise<SensorReading[]> {
  const res = await fetch(
    `${API}/equipment/${encodeURIComponent(equipmentId)}/readings?window=${encodeURIComponent(window)}`,
    { signal },
  );
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Failed to fetch historical readings: ${res.status}`);
  const data: SensorReading[] = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function fetchHistoricalReadings(
  equipmentId: string,
  paramKey: string,
  window: TimeWindow,
  signal?: AbortSignal,
): Promise<SensorReading[]> {
  const res = await fetch(
    `${API}/equipment/${encodeURIComponent(equipmentId)}/readings?param=${encodeURIComponent(paramKey)}&window=${encodeURIComponent(window)}`,
    { signal },
  );
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Failed to fetch historical readings: ${res.status}`);
  const data: SensorReading[] = await res.json();
  return Array.isArray(data) ? data : [];
}
