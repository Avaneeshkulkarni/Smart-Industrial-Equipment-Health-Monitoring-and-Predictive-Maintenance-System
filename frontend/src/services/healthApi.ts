const API = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');
const HEALTH_TIMEOUT_MS = 5000;

export interface ApiHealthResponse {
  status: string;
}

export interface HealthHistoryPoint {
  timestamp: string;
  healthScore: number;
  healthStatus: string;
  failureRisk?: number;
  anomalyRisk?: number;
}

export interface HealthHistoryResponse {
  equipmentId: string;
  available: boolean;
  reason?: string;
  points: HealthHistoryPoint[];
}

export async function fetchHealthHistory(
  equipmentId: string,
  window: string = '1H',
  signal?: AbortSignal,
): Promise<HealthHistoryResponse> {
  const res = await fetch(
    `${API}/equipment/${encodeURIComponent(equipmentId)}/health-history?window=${encodeURIComponent(window)}`,
    { signal },
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch health history (${res.status})`);
  }
  return res.json();
}

const EMPTY_POINTS: HealthHistoryPoint[] = [];
const livePointsMap = new Map<string, HealthHistoryPoint[]>();
const liveListeners = new Set<() => void>();

export function recordLiveHealthPoint(equipmentId: string, point: HealthHistoryPoint): void {
  const current = livePointsMap.get(equipmentId) ?? EMPTY_POINTS;
  if (current.some((p) => p.timestamp === point.timestamp)) return;
  livePointsMap.set(equipmentId, [...current, point].slice(-120));
  for (const listener of liveListeners) {
    listener();
  }
}

export function subscribeLiveHealth(listener: () => void): () => void {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
}

export function getLiveHealthPoints(equipmentId: string): HealthHistoryPoint[] {
  return livePointsMap.get(equipmentId) ?? EMPTY_POINTS;
}

export async function fetchApiHealth(signal?: AbortSignal): Promise<ApiHealthResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('API health check timed out')), HEALTH_TIMEOUT_MS);

  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      controller.abort(signal.reason);
    } else {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  try {
    const res = await fetch(`${API}/health`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      throw new Error(`API health check failed (${res.status})`);
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new Error('API health check returned invalid JSON');
    }

    if (
      typeof data !== 'object' ||
      data === null ||
      (data as { status?: unknown }).status !== 'ok'
    ) {
      throw new Error('API health check returned unexpected payload');
    }

    return data as ApiHealthResponse;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}
