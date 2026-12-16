import type {
  Equipment,
  EquipmentDataSource,
  EquipmentDataSourceType,
  EquipmentStatus,
  EquipmentType,
  LiveSensorProtocol,
  Plant,
  SensorReading,
} from '../types';
import type { CsvPredictionResponse } from './mlApi';
import { extractSafeApiErrorMessage } from '../utils/errorSanitizer';

const API = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');

export interface EquipmentFilters {
  type?: EquipmentType;
  status?: EquipmentStatus;
  plant?: string;
  search?: string;
}

export interface CreateEquipmentPayload {
  id?: string;
  name: string;
  type: EquipmentType;
  plant?: string;
  location: string;
  model?: string;
  manufacturer?: string;
  serialNumber?: string;
  ratedPower?: number;
  operatingHours?: number;
  tags?: string[];
  sourceType: EquipmentDataSourceType;
  sensorProtocol?: LiveSensorProtocol;
  sensorEndpointUrl?: string;
  pollIntervalSeconds?: number;
}

export interface UpdateDataSourcePayload {
  sourceType: EquipmentDataSourceType;
  sensorProtocol?: LiveSensorProtocol;
  sensorEndpointUrl?: string;
  pollIntervalSeconds?: number;
}

export interface EquipmentDatasetUploadResponse extends CsvPredictionResponse {
  equipmentId: string;
  dataSource: EquipmentDataSource;
}

export interface SensorPollResponse {
  equipmentId: string;
  timestamp: string;
  values: Record<string, number | string>;
  prediction: Record<string, unknown> | null;
  dataSource: EquipmentDataSource;
}

export async function fetchPlants(signal?: AbortSignal): Promise<Plant[]> {
  const res = await fetch(`${API}/equipment/plants`, { signal });
  if (!res.ok) throw new Error(`Failed to fetch plants: ${res.status}`);
  return res.json();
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

export async function createEquipment(payload: CreateEquipmentPayload): Promise<Equipment> {
  const res = await fetch(`${API}/equipment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await extractSafeApiErrorMessage(res, 'Failed to add equipment'));
  }
  return res.json();
}

export async function updateEquipmentDataSource(
  equipmentId: string,
  payload: UpdateDataSourcePayload,
): Promise<EquipmentDataSource> {
  const res = await fetch(
    `${API}/equipment/${encodeURIComponent(equipmentId)}/data-source`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw new Error(await extractSafeApiErrorMessage(res, 'Failed to update data source'));
  }
  return res.json();
}

export async function pollEquipmentSensor(
  equipmentId: string,
  sensorEndpointUrl?: string,
): Promise<SensorPollResponse> {
  const res = await fetch(
    `${API}/equipment/${encodeURIComponent(equipmentId)}/poll-sensor`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sensorEndpointUrl ? { sensorEndpointUrl } : {}),
    },
  );
  if (!res.ok) {
    throw new Error(await extractSafeApiErrorMessage(res, 'Failed to poll live sensor endpoint'));
  }
  return res.json();
}

export async function ingestEquipmentReading(
  equipmentId: string,
  values: Record<string, number | string>,
): Promise<SensorReading> {
  const res = await fetch(
    `${API}/equipment/${encodeURIComponent(equipmentId)}/readings`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
    },
  );
  if (!res.ok) {
    throw new Error(await extractSafeApiErrorMessage(res, 'Failed to ingest live sensor reading'));
  }
  return res.json();
}

export async function uploadEquipmentDataset(
  equipmentId: string,
  file: File,
  replace: boolean = true,
): Promise<EquipmentDatasetUploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await fetch(
    `${API}/equipment/${encodeURIComponent(equipmentId)}/upload-dataset?replace=${replace ? 'true' : 'false'}`,
    {
      method: 'POST',
      body: formData,
    },
  );
  if (!res.ok) {
    throw new Error(await extractSafeApiErrorMessage(res, 'Dataset upload failed'));
  }
  return res.json();
}

export function buildSampleEquipmentCsv(equipmentType: string): string {
  const header =
    'timestamp,machine_type,vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode,failure_within_24h';
  const rows: string[] = [header];
  const now = Date.now();

  for (let i = 0; i < 30; i++) {
    const ts = new Date(now - (29 - i) * 60_000).toISOString();
    const isDegrading = i >= 20;
    const progress = isDegrading ? (i - 19) / 10 : 0;
    const mode = i < 6 ? 'idle' : isDegrading ? 'peak' : 'normal';

    const vib = (1.42 + progress * 4.9 + Math.sin(i) * 0.12).toFixed(2);
    const temp = (48.5 + progress * 38.0 + Math.cos(i) * 0.6).toFixed(1);
    const curr = (13.4 + progress * 17.0 + Math.sin(i * 0.6) * 0.4).toFixed(2);
    const pres = (6.1 - progress * 3.2).toFixed(2);
    const rpm = Math.round(mode === 'idle' ? 940 : 1540 - progress * 380);
    const amb = (22.0 + progress * 6.0).toFixed(1);
    const hrs = (120 + i * 12).toFixed(0);
    const label = progress >= 0.7 ? 1 : 0;

    rows.push(
      `${ts},${equipmentType},${vib},${temp},${curr},${pres},${rpm},${amb},${hrs},${mode},${label}`,
    );
  }
  return rows.join('\n');
}
