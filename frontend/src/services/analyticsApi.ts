import type { AnalyticsSummary, EquipmentTypeMetric, HealthDistributionPoint } from '../types';

const API = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');

interface AnalyticsResponse {
  summary: AnalyticsSummary;
  typeMetrics: EquipmentTypeMetric[];
  healthDistribution: HealthDistributionPoint[];
}

let _inFlightAnalytics: Promise<AnalyticsResponse> | null = null;

async function fetchAnalyticsPayload(signal?: AbortSignal): Promise<AnalyticsResponse> {
  if (_inFlightAnalytics && !signal) {
    return _inFlightAnalytics;
  }

  const req = (async () => {
    const res = await fetch(`${API}/analytics`, { signal });
    if (!res.ok) throw new Error(`Failed to fetch analytics: ${res.status}`);
    return (await res.json()) as AnalyticsResponse;
  })();

  if (!signal) {
    _inFlightAnalytics = req.finally(() => {
      _inFlightAnalytics = null;
    });
    return _inFlightAnalytics;
  }

  return req;
}

export async function fetchAnalyticsSummary(): Promise<AnalyticsSummary> {
  const data = await fetchAnalyticsPayload();
  return data.summary;
}

export async function fetchEquipmentTypeMetrics(): Promise<EquipmentTypeMetric[]> {
  const data = await fetchAnalyticsPayload();
  return data.typeMetrics;
}
