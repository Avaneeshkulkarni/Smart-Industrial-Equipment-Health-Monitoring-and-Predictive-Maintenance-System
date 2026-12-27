import type {
  Alert,
  CalibrationBin,
  ModelEvaluationMetrics,
  Prediction,
  UncertaintyEstimate,
} from '../types';
import { extractSafeApiErrorMessage } from '../utils/errorSanitizer';

const API = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');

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

export interface MLModelStatusEntry {
  available: boolean;
  status: string;
  modelType?: string;
  artifact?: string;
  description?: string;
  reason?: string;
}

export interface MLStatusResponse {
  models: Record<string, MLModelStatusEntry>;
}

export interface MLMetadataResponse {
  loaded: boolean;
  equipmentType: string;
  message?: string;
  metadata?: {
    features?: string[];
    threshold?: number;
    weights?: Record<string, unknown>;
    [key: string]: unknown;
  };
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
  partialModelAvailability?: boolean;
  availableSignals?: string[];
  missingSignals?: string[];
  effectiveWeights?: Record<string, number>;
  modelMetadata?: {
    accuracy?: number | null;
    precision?: number | null;
    recall?: number | null;
    f1?: number | null;
    rocAuc?: number | null;
    brierScore?: number | null;
    calibrationCurve?: CalibrationBin[] | null;
    [key: string]: unknown;
  };
  equipmentId?: string;
  equipmentName?: string;
  equipmentType?: string;
  normalizedType?: string;
}

export async function fetchMlStatus(signal?: AbortSignal): Promise<MLStatusResponse> {
  const res = await fetch(`${API}/ml/status`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch ML model status: ${res.status}`);
  }
  return res.json();
}

export async function fetchModelMetadata(
  equipmentType: string,
  signal?: AbortSignal,
): Promise<MLMetadataResponse> {
  const res = await fetch(`${API}/ml/${encodeURIComponent(equipmentType)}/metadata`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch model metadata: ${res.status}`);
  }
  return res.json();
}

export async function runEquipmentInference(
  equipmentType: string,
  telemetry: MLTelemetryInput,
  signal?: AbortSignal,
): Promise<MLPredictionResponse> {
  const res = await fetch(`${API}/ml/predict/${encodeURIComponent(equipmentType)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(telemetry),
    signal,
  });
  if (!res.ok) {
    throw new Error(await extractSafeApiErrorMessage(res, 'ML inference failed'));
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
  uncertaintyEstimate?: UncertaintyEstimate | null;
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
  evaluation?: ModelEvaluationMetrics | null;
  alerts: Alert[];
  ignoredColumns: string[];
  predictions: CsvRowPrediction[];
}

export async function predictCsvDataset(
  file: File,
  equipmentType: string = 'pump',
  signal?: AbortSignal,
): Promise<CsvPredictionResponse> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('equipment_type', equipmentType);

  const res = await fetch(
    `${API}/ml/predict-csv?equipment_type=${encodeURIComponent(equipmentType)}`,
    {
      method: 'POST',
      body: formData,
      signal,
    },
  );

  if (!res.ok) {
    throw new Error(await extractSafeApiErrorMessage(res, 'CSV prediction failed'));
  }

  return res.json();
}
