import type { Prediction } from '../types';

const API = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');

export async function fetchPredictions(
  equipmentId: string,
  signal?: AbortSignal,
): Promise<Prediction | null> {
  const res = await fetch(`${API}/equipment/${encodeURIComponent(equipmentId)}/predictions`, {
    signal,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch predictions for ${equipmentId}: ${res.status}`);
  return res.json();
}
