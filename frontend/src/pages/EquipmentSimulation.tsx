import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Cpu,
  FlaskConical,
  Loader2,
  Play,
  RotateCcw,
} from 'lucide-react';
import { fetchEquipmentById } from '../services/equipmentApi';
import { fetchCurrentReadings } from '../services/sensorApi';
import {
  fetchMlStatus,
  fetchModelMetadata,
  runEquipmentInference,
  type MLModelStatusEntry,
  type MLPredictionResponse,
  type MLTelemetryInput,
} from '../services/mlApi';
import { getEquipmentConfigOrNull } from '../config/equipmentConfig';
import { formatEquipmentTypeLabel } from '../utils/equipment';
import { formatTimestampUtc, parseSensorTimestamp } from '../utils/chartData';
import type { Equipment, SensorReading } from '../types';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { EmptyState, ErrorState, SkeletonCard } from '../components/shared/Feedback';
import { sanitizeErrorMessage } from '../utils/errorSanitizer';

export const SIMULATION_DEBOUNCE_MS = 350;

type TelemetryKey = Exclude<keyof MLTelemetryInput, 'history'>;
type DraftInputs = Record<TelemetryKey, string>;

interface InputFieldSpec {
  key: TelemetryKey;
  label: string;
  unit: string;
  min?: number;
  sliderMin: number;
  sliderMax: number;
  step: number;
  description: string;
}

// Matches backend/app/api/ml.py EquipmentTelemetryInput Pydantic constraints strictly.
// Slider bounds serve as UI convenience ranges only, never engineering operating limits.
const TELEMETRY_FIELD_SPECS: InputFieldSpec[] = [
  {
    key: 'vibration_rms',
    label: 'Vibration RMS',
    unit: 'mm/s',
    min: 0,
    sliderMin: 0,
    sliderMax: 12,
    step: 0.05,
    description: 'Pydantic ge=0.0 required numeric model input',
  },
  {
    key: 'temperature_motor',
    label: 'Motor temperature',
    unit: '°C',
    sliderMin: -20,
    sliderMax: 140,
    step: 0.5,
    description: 'Signed numeric model input (°C)',
  },
  {
    key: 'current_phase_avg',
    label: 'Phase current',
    unit: 'A',
    min: 0,
    sliderMin: 0,
    sliderMax: 80,
    step: 0.5,
    description: 'Pydantic ge=0.0 required numeric model input',
  },
  {
    key: 'pressure_level',
    label: 'Pressure level',
    unit: 'bar',
    min: 0,
    sliderMin: 0,
    sliderMax: 30,
    step: 0.1,
    description: 'Pydantic ge=0.0 required numeric model input',
  },
  {
    key: 'rpm',
    label: 'Operating speed',
    unit: 'RPM',
    min: 0,
    sliderMin: 0,
    sliderMax: 5000,
    step: 25,
    description: 'Pydantic ge=0.0 required numeric model input',
  },
  {
    key: 'ambient_temp',
    label: 'Ambient temperature',
    unit: '°C',
    sliderMin: -20,
    sliderMax: 60,
    step: 0.5,
    description: 'Signed numeric model input (°C)',
  },
  {
    key: 'hours_since_maintenance',
    label: 'Hours since service',
    unit: 'hrs',
    min: 0,
    sliderMin: 0,
    sliderMax: 5000,
    step: 10,
    description: 'Pydantic ge=0.0 required numeric model input',
  },
];

interface ScenarioPreset {
  key: string;
  name: string;
  description: string;
  values: Omit<MLTelemetryInput, 'history'>;
}

const HYPOTHETICAL_PRESETS: ScenarioPreset[] = [
  {
    key: 'nominal',
    name: 'Nominal baseline (hypothetical)',
    description: 'Schema baseline values',
    values: {
      vibration_rms: 1.4,
      temperature_motor: 48.0,
      current_phase_avg: 14.5,
      pressure_level: 6.2,
      rpm: 1600,
      ambient_temp: 22.0,
      hours_since_maintenance: 120,
    },
  },
  {
    key: 'warning',
    name: 'Moderate wear stress (hypothetical)',
    description: 'Elevated vibration and temperature scenario',
    values: {
      vibration_rms: 3.6,
      temperature_motor: 68.0,
      current_phase_avg: 21.0,
      pressure_level: 5.4,
      rpm: 1510,
      ambient_temp: 25.0,
      hours_since_maintenance: 480,
    },
  },
  {
    key: 'critical',
    name: 'Severe fault scenario (hypothetical)',
    description: 'High thermal and mechanical stress scenario',
    values: {
      vibration_rms: 7.0,
      temperature_motor: 93.0,
      current_phase_avg: 34.0,
      pressure_level: 2.4,
      rpm: 1050,
      ambient_temp: 32.0,
      hours_since_maintenance: 1050,
    },
  },
];

function valuesToDrafts(vals: Omit<MLTelemetryInput, 'history'>): DraftInputs {
  return {
    vibration_rms: String(vals.vibration_rms),
    temperature_motor: String(vals.temperature_motor),
    current_phase_avg: String(vals.current_phase_avg),
    pressure_level: String(vals.pressure_level),
    rpm: String(vals.rpm),
    ambient_temp: String(vals.ambient_temp),
    hours_since_maintenance: String(vals.hours_since_maintenance),
  };
}

function validateDrafts(drafts: DraftInputs): {
  valid: boolean;
  errors: Partial<Record<TelemetryKey, string>>;
  parsed: Omit<MLTelemetryInput, 'history'> | null;
} {
  const errors: Partial<Record<TelemetryKey, string>> = {};
  const result: Partial<Omit<MLTelemetryInput, 'history'>> = {};

  for (const spec of TELEMETRY_FIELD_SPECS) {
    const raw = drafts[spec.key].trim();
    if (!raw) {
      errors[spec.key] = `${spec.label} is required (empty fields are not coerced to 0).`;
      continue;
    }
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      errors[spec.key] = `${spec.label} must be a finite number.`;
      continue;
    }
    if (typeof spec.min === 'number' && num < spec.min) {
      errors[spec.key] = `${spec.label} must be >= ${spec.min}.`;
      continue;
    }
    result[spec.key] = num;
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, parsed: null };
  }
  return { valid: true, errors: {}, parsed: result as Omit<MLTelemetryInput, 'history'> };
}

function normalizeModelLookupKey(rawType: string): string {
  const lower = rawType.trim().toLowerCase();
  if (lower.includes('cnc')) return 'cnc_machine';
  if (lower.includes('compressor')) return 'compressor';
  if (lower.includes('pump')) return 'pump';
  if (lower.includes('robot') || lower.includes('arm')) return 'robotic_arm';
  if (lower.includes('motor')) return 'electric_motor';
  return lower;
}

interface SimulationWorkspaceProps {
  equipment: Equipment;
  modelStatusEntry: MLModelStatusEntry | undefined;
  modelStatusLoading: boolean;
  modelStatusError: unknown;
  onRetryStatus: () => void;
  metadataFeatures: string[] | undefined;
  latestReading: SensorReading | null | undefined;
  onRefreshReadings: () => Promise<{ data?: SensorReading | null }>;
}

function SimulationWorkspace({
  equipment,
  modelStatusEntry,
  modelStatusLoading,
  modelStatusError,
  onRetryStatus,
  metadataFeatures,
  latestReading,
  onRefreshReadings,
}: SimulationWorkspaceProps): React.ReactElement {
  const config = getEquipmentConfigOrNull(equipment.type);
  const typeLabel = config?.displayName ?? formatEquipmentTypeLabel(equipment.type);

  const [drafts, setDrafts] = useState<DraftInputs>(() =>
    valuesToDrafts(HYPOTHETICAL_PRESETS[0].values),
  );
  const [activePreset, setActivePreset] = useState<string>('nominal');
  const [inputOriginNote, setInputOriginNote] = useState<string>(
    'Hypothetical preset values loaded — not live physical sensor readings.',
  );

  const [isPending, setIsPending] = useState(false);
  const [inferenceError, setInferenceError] = useState<string | null>(null);
  const [inferenceResult, setInferenceResult] = useState<{
    signature: string;
    payload: MLPredictionResponse;
  } | null>(null);

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const lastSubmittedSignatureRef = useRef<string | null>(null);
  const currentEquipmentIdRef = useRef(equipment.id);

  const modelAvailable = Boolean(modelStatusEntry?.available);

  const validation = useMemo(() => validateDrafts(drafts), [drafts]);
  const currentSignature = useMemo(
    () =>
      validation.parsed ? `${equipment.type}::${JSON.stringify(validation.parsed)}` : null,
    [equipment.type, validation.parsed],
  );

  const cancelPendingRefs = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    requestSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    lastSubmittedSignatureRef.current = null;
  }, []);

  const cancelPendingInference = useCallback(() => {
    cancelPendingRefs();
    setIsPending(false);
  }, [cancelPendingRefs]);

  useEffect(() => {
    currentEquipmentIdRef.current = equipment.id;
    return () => {
      cancelPendingRefs();
    };
  }, [equipment.id, cancelPendingRefs]);

  // Abort any in-flight refs if model becomes unavailable mid-session
  useEffect(() => {
    if (!modelStatusLoading && !modelAvailable) {
      cancelPendingRefs();
    }
  }, [modelAvailable, modelStatusLoading, cancelPendingRefs]);

  const executeInference = useCallback(
    (payload: Omit<MLTelemetryInput, 'history'>, signature: string, force = false) => {
      if (!modelAvailable) return;
      if (!force && lastSubmittedSignatureRef.current === signature) return;

      cancelPendingRefs();

      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++requestSeqRef.current;
      const eqIdAtCall = equipment.id;
      lastSubmittedSignatureRef.current = signature;

      setIsPending(true);
      setInferenceError(null);

      runEquipmentInference(equipment.type, payload, controller.signal)
        .then((res) => {
          // Strict latest-request-wins and cross-machine guard
          if (
            controller.signal.aborted ||
            requestSeqRef.current !== seq ||
            currentEquipmentIdRef.current !== eqIdAtCall
          ) {
            return;
          }
          if (res.available === false) {
            setInferenceError(
              sanitizeErrorMessage(res.message, `Model unavailable for ${equipment.type}.`),
            );
            setInferenceResult(null);
          } else {
            setInferenceResult({ signature, payload: res });
          }
        })
        .catch((err) => {
          if (
            controller.signal.aborted ||
            requestSeqRef.current !== seq ||
            currentEquipmentIdRef.current !== eqIdAtCall
          ) {
            return;
          }
          setInferenceError(sanitizeErrorMessage(err, 'Simulation inference failed.'));
        })
        .finally(() => {
          if (requestSeqRef.current === seq && currentEquipmentIdRef.current === eqIdAtCall) {
            setIsPending(false);
          }
        });
    },
    [modelAvailable, equipment.id, equipment.type, cancelPendingRefs],
  );

  // Debounce automatic inference when valid inputs change for an available model
  useEffect(() => {
    if (!modelAvailable || !validation.valid || !validation.parsed || !currentSignature) {
      cancelPendingRefs();
      return;
    }

    if (lastSubmittedSignatureRef.current === currentSignature) {
      return;
    }

    const payload = validation.parsed;
    const sig = currentSignature;
    debounceTimerRef.current = window.setTimeout(() => {
      executeInference(payload, sig, false);
    }, SIMULATION_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [modelAvailable, validation, currentSignature, executeInference, cancelPendingRefs]);

  function updateFieldDraft(key: TelemetryKey, value: string) {
    cancelPendingInference();
    setActivePreset('custom');
    setInputOriginNote('Custom hypothetical simulation values.');
    setDrafts((prev) => ({ ...prev, [key]: value }));
  }

  function applyPreset(preset: ScenarioPreset) {
    cancelPendingInference();
    setActivePreset(preset.key);
    setInputOriginNote(`Loaded hypothetical preset: ${preset.name}.`);
    setDrafts(valuesToDrafts(preset.values));
  }

  async function handleInitializeFromReadings() {
    cancelPendingInference();
    const refreshed = await onRefreshReadings();
    const reading = refreshed?.data ?? latestReading;
    if (!reading?.values) {
      setInputOriginNote(
        'No verified latest sensor readings were available from the backend; existing hypothetical inputs kept.',
      );
      return;
    }
    const vals = reading.values;
    const pick = (candidates: string[]): number | null => {
      for (const k of candidates) {
        const v = vals[k];
        if (typeof v === 'number' && Number.isFinite(v)) return v;
      }
      return null;
    };

    const next = { ...drafts };
    const matchedKeys: string[] = [];
    const mapping: Array<[TelemetryKey, string[]]> = [
      ['vibration_rms', ['vibration_rms', 'vibration']],
      ['temperature_motor', ['temperature_motor', 'temperature', 'spindleTemperature']],
      ['current_phase_avg', ['current_phase_avg', 'current', 'motorCurrent']],
      ['pressure_level', ['pressure_level', 'pressure']],
      ['rpm', ['rpm', 'spindleSpeed', 'speed']],
      ['ambient_temp', ['ambient_temp']],
      ['hours_since_maintenance', ['hours_since_maintenance']],
    ];

    for (const [targetKey, candidates] of mapping) {
      const found = pick(candidates);
      if (found !== null) {
        next[targetKey] = String(found);
        matchedKeys.push(targetKey);
      }
    }
    setDrafts(next);
    setActivePreset('custom');
    const parsedTs = parseSensorTimestamp(reading.timestamp);
    const tsLabel = parsedTs.ok ? formatTimestampUtc(parsedTs.ms) : 'timestamp unavailable';
    setInputOriginNote(
      matchedKeys.length > 0
        ? `Initialized ${matchedKeys.length} of 7 fields from latest backend snapshot (${tsLabel}); remaining fields unchanged.`
        : `Latest snapshot (${tsLabel}) had no matching model feature keys; existing inputs kept.`,
    );
  }

  const activePrediction = modelAvailable ? (inferenceResult?.payload ?? null) : null;
  const visibleInferenceError = modelAvailable ? inferenceError : null;
  const showPending = modelAvailable && validation.valid && isPending;
  const resultStale =
    Boolean(activePrediction) &&
    (currentSignature === null ||
      inferenceResult?.signature !== currentSignature ||
      Boolean(visibleInferenceError));

  return (
    <div className="space-y-6">
      {/* Mandatory Simulation Isolation Banner (matches Figma V4.1 top bar) */}
      <div
        role="note"
        className="rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-4 py-3 text-[13px] font-medium text-[var(--status-warning-text)] flex items-start gap-2.5"
      >
        <FlaskConical size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          Simulation only — hypothetical inputs do not control physical equipment, alter telemetry,
          acknowledge alerts, create work orders, or trigger email notifications.
        </span>
      </div>

      {/* Equipment Identity + Live Model Availability Status */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[24px] font-semibold leading-8 tracking-tight font-mono text-[var(--text-primary)]">
            {equipment.id}
          </h2>
          <span className="text-[14px] text-[var(--text-secondary)]">
            {equipment.name} · {typeLabel}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-0.5 text-[12px] font-medium ${
              modelStatusLoading
                ? 'border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                : modelAvailable
                ? 'border-[var(--status-healthy-border)] bg-[var(--status-healthy-surface)] text-[var(--status-healthy-text)]'
                : 'border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]'
            }`}
          >
            <Cpu size={12} aria-hidden="true" />
            <span>
              {modelStatusLoading
                ? 'Checking model availability…'
                : modelAvailable
                ? 'Model available'
                : 'Model unavailable'}
            </span>
          </span>
        </div>

        <Link
          to={`/equipment/${encodeURIComponent(equipment.id)}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-input)] bg-[var(--btn-secondary-bg)] px-3 text-[13px] font-medium text-[var(--btn-secondary-fg)] hover:bg-[var(--btn-secondary-hover)]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to machine</span>
        </Link>
      </div>

      {/* Backend /api/ml/status failure or explicit model unavailability */}
      {modelStatusError ? (
        <ErrorState error={modelStatusError} onRetry={onRetryStatus} />
      ) : !modelStatusLoading && !modelAvailable ? (
        <div
          role="status"
          className="rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-4 py-3 text-[13px] text-[var(--status-warning-text)] space-y-1"
        >
          <p className="font-medium">
            Simulation inference unavailable for {typeLabel} ({equipment.type})
          </p>
          <p className="text-[12px]">
            {modelStatusEntry?.reason
              ? sanitizeErrorMessage(
                  modelStatusEntry.reason,
                  `Backend /api/ml/status reports no loaded ML model artifact for '${equipment.type}'.`,
                )
              : `Backend /api/ml/status reports no loaded ML model artifact for '${equipment.type}'. Hypothetical prediction results are not synthesized.`}
          </p>
        </div>
      ) : null}

      {/* Hypothetical Presets + Initialize Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Hypothetical simulation presets">
          {HYPOTHETICAL_PRESETS.map((preset) => (
            <Button
              key={preset.key}
              type="button"
              variant={activePreset === preset.key ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => applyPreset(preset)}
            >
              {preset.name}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={handleInitializeFromReadings}>
            <RotateCcw size={13} aria-hidden="true" />
            <span>Load last available readings</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!modelAvailable || !validation.valid || isPending}
            onClick={() => {
              if (validation.parsed && currentSignature) {
                executeInference(validation.parsed, currentSignature, true);
              }
            }}
          >
            {isPending ? (
              <>
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                <span>Running…</span>
              </>
            ) : (
              <>
                <Play size={13} aria-hidden="true" />
                <span>Run simulation</span>
              </>
            )}
          </Button>
        </div>
      </div>

      <p className="text-[12px] text-[var(--text-secondary)]">
        {inputOriginNote}{' '}
        {metadataFeatures && metadataFeatures.length > 0
          ? `Model features: ${metadataFeatures.join(', ')}.`
          : ''}
      </p>

      {/* Main Two-Column V4.1 Grid: Sensor Inputs (left) & Simulated Results (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Sensor Inputs */}
        <Card className="p-5 lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Sensor inputs
            </h3>
            <span className="text-[11px] font-mono text-[var(--text-secondary)]">
              Debounced ({SIMULATION_DEBOUNCE_MS}ms)
            </span>
          </div>

          <div className="space-y-4">
            {TELEMETRY_FIELD_SPECS.map((spec) => {
              const draftVal = drafts[spec.key];
              const fieldError = validation.errors[spec.key];
              const numericVal = Number(draftVal);
              const clampedSlider =
                draftVal.trim() !== '' && Number.isFinite(numericVal)
                  ? Math.min(spec.sliderMax, Math.max(spec.sliderMin, numericVal))
                  : spec.sliderMin;

              return (
                <div key={spec.key} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`sim-input-${spec.key}`}
                      className="text-[13px] font-medium text-[var(--text-primary)]"
                    >
                      {spec.label}{' '}
                      <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                        ({spec.unit})
                      </span>
                    </label>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {spec.description}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="w-28 shrink-0">
                      <Input
                        id={`sim-input-${spec.key}`}
                        type="number"
                        step={spec.step}
                        min={spec.min}
                        value={draftVal}
                        onChange={(e) => updateFieldDraft(spec.key, e.target.value)}
                        aria-invalid={Boolean(fieldError)}
                        className="font-mono tabular-nums"
                      />
                    </div>
                    <input
                      id={`sim-slider-${spec.key}`}
                      type="range"
                      min={spec.sliderMin}
                      max={spec.sliderMax}
                      step={spec.step}
                      value={clampedSlider}
                      onChange={(e) => updateFieldDraft(spec.key, e.target.value)}
                      aria-label={`${spec.label} adjustment slider (${spec.sliderMin} to ${spec.sliderMax} ${spec.unit} UI control bounds)`}
                      className="min-w-0 flex-1 accent-[var(--btn-primary-bg)] cursor-pointer"
                    />
                  </div>

                  {fieldError && (
                    <p role="alert" className="text-[12px] text-[var(--status-critical-text)]">
                      {fieldError}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {/* Right: Simulated Results */}
        <Card className="p-5 lg:col-span-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Simulated results
            </h3>
            {showPending && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[12px] text-[var(--text-primary)]"
              >
                <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                <span>Pending inference…</span>
              </span>
            )}
          </div>

          {resultStale && (
            <p
              role="status"
              className="rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-3 py-2 text-[12px] text-[var(--status-warning-text)]"
            >
              {currentSignature === null
                ? 'Current inputs contain validation errors — retained previous simulated result below is stale and does not apply to current fields.'
                : visibleInferenceError
                ? 'Latest inference failed — retained previous simulated score and diagnostics below are stale and do not reflect current inputs.'
                : 'Inputs updated — retained previous simulated result below is stale until refreshed inference completes.'}
            </p>
          )}

          {visibleInferenceError && (
            <div
              role="alert"
              className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] p-3 text-[13px] text-[var(--status-critical-text)] space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{visibleInferenceError}</span>
              </div>
              {validation.valid && validation.parsed && currentSignature && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => executeInference(validation.parsed!, currentSignature, true)}
                >
                  Retry inference
                </Button>
              )}
            </div>
          )}

          {/* V4.1 Stack: Health score / Failure risk / RUL */}
          <div className="space-y-4">
            <div className="border-b border-[var(--border-default)] pb-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Health score{resultStale ? ' (stale previous result)' : ''}
              </p>
              <p className="mt-1 text-[24px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                {!modelAvailable
                  ? 'Unavailable'
                  : activePrediction && typeof activePrediction.healthScore === 'number'
                  ? `${activePrediction.healthScore.toFixed(1)}%`
                  : showPending
                  ? 'Running inference…'
                  : 'Awaiting inference'}
              </p>
              {modelAvailable && activePrediction && resultStale && (
                <p className="mt-0.5 text-[12px] text-[var(--status-warning-text)]">
                  Previous simulated score retained from earlier inputs — not verified for current fields.
                </p>
              )}
              {modelAvailable && activePrediction?.healthStatus && !resultStale && (
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  Classification: <strong className="text-[var(--text-primary)]">{activePrediction.healthStatus}</strong>
                  {activePrediction.decisionRule ? ` · ${activePrediction.decisionRule}` : ''}
                </p>
              )}
            </div>

            <div className="border-b border-[var(--border-default)] pb-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Failure risk{resultStale ? ' (stale previous result)' : ''}
              </p>
              <p className="mt-1 text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                {!modelAvailable
                  ? 'Unavailable'
                  : activePrediction?.signals?.xgboost &&
                    typeof activePrediction.signals.xgboost.probability === 'number'
                  ? `${(activePrediction.signals.xgboost.probability * 100).toFixed(1)}%`
                  : showPending
                  ? 'Running inference…'
                  : 'Awaiting inference'}
              </p>
              {!modelAvailable ? (
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  Model unavailable for this equipment type.
                </p>
              ) : activePrediction?.signals?.xgboost ? (
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  XGBoost classifier score ·{' '}
                  <strong className="text-[var(--text-primary)]">
                    {activePrediction.signals.xgboost.triggered ? 'Triggered' : 'Below threshold'}
                  </strong>{' '}
                  (thresh {Math.round(activePrediction.signals.xgboost.threshold * 100)}%)
                </p>
              ) : (
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  Adjust telemetry inputs or run simulation to compute failure risk.
                </p>
              )}
            </div>

            <div>
              <p className="text-[13px] text-[var(--text-secondary)]">RUL</p>
              <p className="mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                Unavailable
              </p>
              <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                No validated RUL model is currently available.
              </p>
            </div>
          </div>

          {/* Technical Signal Diagnostics (honest, distinct quantities, no static accuracy/F1) */}
          {activePrediction?.signals && (
            <div className="border-t border-[var(--border-default)] pt-4 space-y-3">
              <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">
                Technical signal diagnostics ({resultStale ? 'stale previous result' : 'hypothetical simulation'})
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-2.5">
                  <span className="text-[var(--text-secondary)] block">XGBoost score</span>
                  <span className="font-mono font-semibold text-[15px] tabular-nums text-[var(--text-primary)]">
                    {(activePrediction.signals.xgboost.probability * 100).toFixed(1)}%
                  </span>
                  <span className="block text-[11px] text-[var(--text-secondary)]">
                    {activePrediction.signals.xgboost.triggered ? 'Triggered' : 'Below threshold'} (uncalibrated)
                  </span>
                </div>

                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-2.5">
                  <span className="text-[var(--text-secondary)] block">Isolation Forest</span>
                  <span className="font-mono font-semibold text-[15px] tabular-nums text-[var(--text-primary)]">
                    {Math.round(activePrediction.signals.isolationForest.anomalyRisk)}%
                  </span>
                  <span className="block text-[11px] text-[var(--text-secondary)]">
                    {activePrediction.signals.isolationForest.triggered ? 'Anomaly' : 'In-distribution'}
                  </span>
                </div>

                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-2.5">
                  <span className="text-[var(--text-secondary)] block">LSTM output</span>
                  <span className="font-mono font-semibold text-[15px] tabular-nums text-[var(--text-primary)]">
                    {(activePrediction.signals.lstm.probability * 100).toFixed(1)}%
                  </span>
                  <span className="block text-[11px] text-[var(--text-secondary)]">
                    {activePrediction.signals.lstm.triggered ? 'Triggered' : 'Below threshold'}
                  </span>
                </div>
              </div>

              {activePrediction.formula && (
                <p className="text-[11px] font-mono text-[var(--text-secondary)]">
                  Formula: {activePrediction.formula}
                </p>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

export function EquipmentSimulation(): React.ReactElement {
  const { id } = useParams<{ id: string }>();

  const {
    data: equipment,
    isLoading: eqLoading,
    error: eqError,
    refetch: refetchEquipment,
  } = useQuery({
    queryKey: ['equipment', id],
    queryFn: ({ signal }) => fetchEquipmentById(id!, signal),
    enabled: !!id,
  });

  const {
    data: mlStatus,
    isLoading: statusLoading,
    error: statusError,
    refetch: refetchStatus,
  } = useQuery({
    queryKey: ['mlStatus'],
    queryFn: ({ signal }) => fetchMlStatus(signal),
    staleTime: 30_000,
  });

  const normalizedModelKey = equipment ? normalizeModelLookupKey(equipment.type) : '';
  const modelStatusEntry = normalizedModelKey ? mlStatus?.models?.[normalizedModelKey] : undefined;

  const { data: metadata } = useQuery({
    queryKey: ['mlMetadata', normalizedModelKey],
    queryFn: ({ signal }) => fetchModelMetadata(normalizedModelKey, signal),
    enabled: Boolean(normalizedModelKey && modelStatusEntry?.available),
    staleTime: 60_000,
  });

  const { data: latestReading, refetch: refetchLatest } = useQuery({
    queryKey: ['simulationSeedReading', id],
    queryFn: ({ signal }) => fetchCurrentReadings(id!, signal),
    enabled: Boolean(id && equipment),
    staleTime: 60_000,
  });

  if (eqLoading) {
    return (
      <div className="space-y-4">
        <SkeletonCard className="h-14" />
        <SkeletonCard className="h-80" />
      </div>
    );
  }

  if (eqError && !equipment) {
    return (
      <div className="space-y-4">
        <Link
          to="/equipment"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to equipment inventory</span>
        </Link>
        <ErrorState error={eqError} onRetry={() => refetchEquipment()} />
      </div>
    );
  }

  if (!equipment) {
    return (
      <div className="space-y-4">
        <Link
          to="/equipment"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to equipment inventory</span>
        </Link>
        <EmptyState
          icon={AlertCircle}
          title="Equipment not found"
          description={`Cannot open simulation: no equipment record with ID "${id ?? ''}" exists.`}
        />
      </div>
    );
  }

  return (
    <SimulationWorkspace
      key={equipment.id}
      equipment={equipment}
      modelStatusEntry={modelStatusEntry}
      modelStatusLoading={statusLoading}
      modelStatusError={statusError}
      onRetryStatus={() => refetchStatus()}
      metadataFeatures={metadata?.metadata?.features}
      latestReading={latestReading}
      onRefreshReadings={refetchLatest}
    />
  );
}

export default EquipmentSimulation;
