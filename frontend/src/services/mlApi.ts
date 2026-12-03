import type { Alert, Prediction } from '../types';

const API = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api';

export interface MLTelemetryInput {
  vibration_rms: number;
  temperature_motor: number;
  current_phase_avg: number;
  pressure_level: number;
  rpm: number;
  ambient_temp: number;
  hours_since_maintenance: number;
  history?: Array<Record<string, number>>;
}

export interface MLPredictionResponse {
  available?: boolean;
  message?: string;
  healthScore?: number;
  healthStatus?: 'Healthy' | 'Warning' | 'Degrading' | 'Critical';
  predictedFailure?: number;
  decisionRule?: string;
  anomalyWarning?: boolean;
  temporalWarning?: boolean;
  signals?: {
    xgboost: {
      probability: number;
      riskScore: number;
      threshold: number;
      triggered: boolean;
    };
    isolationForest: {
      anomalyRisk: number;
      threshold: number;
      triggered: boolean;
    };
    lstm: {
      probability: number;
      threshold: number;
      triggered: boolean;
    };
  };
  formula?: string;
  modelMetadata?: {
    accuracy?: number;
    precision?: number;
    recall?: number;
    f1?: number;
    [key: string]: any;
  };
  equipmentId?: string;
  equipmentName?: string;
  equipmentType?: string;
  normalizedType?: string;
}

export interface MLModelStatusItem {
  available: boolean;
  status: 'ready' | 'blocked' | 'unavailable';
  modelType?: string;
  description?: string;
  reason?: string;
}

export async function fetchMLStatus(): Promise<{ models: Record<string, MLModelStatusItem> }> {
  const res = await fetch(`${API}/ml/status`);
  if (!res.ok) {
    throw new Error(`Failed to fetch ML status: ${res.status}`);
  }
  return res.json();
}

export async function runEquipmentInference(
  equipmentType: string,
  telemetry: MLTelemetryInput
): Promise<MLPredictionResponse> {
  const res = await fetch(`${API}/ml/predict/${equipmentType}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(telemetry),
  });
  if (!res.ok) {
    throw new Error(`ML inference failed: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

export async function runRoboticArmInference(telemetry: MLTelemetryInput): Promise<MLPredictionResponse> {
  return runEquipmentInference('robotic_arm', telemetry);
}

export async function fetchModelMetadata(equipmentType: string = 'robotic_arm'): Promise<{ loaded: boolean; metadata: any }> {
  const res = await fetch(`${API}/ml/${equipmentType}/metadata`);
  if (!res.ok) {
    throw new Error(`Failed to fetch ML metadata: ${res.status}`);
  }
  return res.json();
}

export async function fetchEquipmentMLInference(equipmentId: string): Promise<MLPredictionResponse> {
  const res = await fetch(`${API}/ml/equipment/${equipmentId}/inference`);
  if (!res.ok) {
    throw new Error(`Failed to fetch live ML inference: ${res.status}`);
  }
  return res.json();
}

export interface CsvRowPrediction {
  rowIndex: number;
  timestamp?: string;
  predictedFailure: number;
  probability: number;
  healthScore: number;
  healthStatus: 'Healthy' | 'Warning' | 'Degrading' | 'Critical';
  decisionRule: string;
  anomalyWarning: boolean;
  temporalWarning: boolean;
  operatingMode: string;
  sensors: {
    vibration_rms: number | null;
    temperature_motor: number | null;
    current_phase_avg: number | null;
    pressure_level: number | null;
    rpm: number | null;
    ambient_temp: number | null;
    hours_since_maintenance: number | null;
  };
  signals: {
    xgboost: {
      probability: number;
      riskScore: number;
      threshold: number;
      triggered: boolean;
    };
    isolationForest: {
      anomalyRisk: number;
      threshold: number;
      triggered: boolean;
    };
    lstm: {
      probability: number;
      threshold: number;
      triggered: boolean;
    };
  };
}

export interface CsvPredictionResponse {
  filename: string;
  equipmentType: string;
  rowCount: number;
  returnedRows: number;
  truncated: boolean;
  maxRowsCap: number;
  predictedFailures: number;
  normalCount: number;
  failureRate: number;
  summary: {
    avgHealthScore: number;
    avgProbability: number;
    avgAnomalyRisk: number;
    healthStatusCounts: Record<string, number>;
    operatingModeBreakdown: Array<{
      mode: string;
      total: number;
      failures: number;
      normal: number;
    }>;
  };
  prediction: Prediction;
  alerts: Alert[];
  ignoredColumns: string[];
  predictions: CsvRowPrediction[];
}

export async function predictCsvDataset(
  file: File,
  equipmentType: string = 'pump'
): Promise<CsvPredictionResponse> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('equipment_type', equipmentType);

  const res = await fetch(
    `${API}/ml/predict-csv?equipment_type=${encodeURIComponent(equipmentType)}`,
    {
      method: 'POST',
      body: formData,
    }
  );

  if (!res.ok) {
    let message = `CSV prediction failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) {
        message = typeof errBody.detail === 'string' ? errBody.detail : JSON.stringify(errBody.detail);
      }
    } catch {
      // Fallback to status text if response is not JSON
      message = `CSV prediction failed: ${res.status} ${res.statusText}`;
    }
    throw new Error(message);
  }

  return res.json();
}
