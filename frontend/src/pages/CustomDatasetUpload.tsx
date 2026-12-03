import React, { useState, useMemo, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AreaChart, Area, LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
  ResponsiveContainer, Legend,
} from 'recharts';
import {
  Upload, FileSpreadsheet, Play, AlertTriangle,
  Activity, Cpu, Radio, Sparkles, ShieldCheck,
  Download, Loader2, Info, Search, RotateCcw,
  AlertCircle, TrendingUp, TrendingDown, Minus, Clock,
} from 'lucide-react';
import { clsx } from 'clsx';
import {
  predictCsvDataset,
  type CsvPredictionResponse,
  type CsvRowPrediction,
} from '../services/mlApi';
import { EquipmentHeader } from '../components/shared/EquipmentHeader';
import { HealthScoreCard } from '../components/shared/HealthScoreCard';
import { RULCard } from '../components/shared/RULCard';
import { AlertPanel } from '../components/shared/AlertPanel';
import { PredictionPanel } from '../components/shared/PredictionPanel';
import { getSensorStatus } from '../utils/health';
import type { Equipment, EquipmentType, Prediction } from '../types';

const MODEL_OPTIONS: Array<{ value: EquipmentType; label: string; desc: string }> = [
  {
    value: 'pump',
    label: 'Centrifugal Pump (pump_predictive_maintenance.pkl)',
    desc: 'Uses all 7 numeric sensors + one-hot operating_mode + trained SimpleImputer',
  },
  {
    value: 'cnc_machine',
    label: 'CNC Machine (cnc_complete_system.pkl)',
    desc: 'Uses rolling-5 + diff temporal engineering + trained SimpleImputer',
  },
  {
    value: 'compressor',
    label: 'Industrial Compressor (compressor_predictive_maintenance_model.pkl)',
    desc: 'Uses tri-signal weighted fusion + rolling-5 + trained SimpleImputer',
  },
];

const REQUIRED_COLUMNS = [
  'vibration_rms',
  'temperature_motor',
  'current_phase_avg',
  'pressure_level',
  'rpm',
  'ambient_temp',
  'hours_since_maintenance',
  'operating_mode',
];

interface CsvSensorSpec {
  key: keyof CsvRowPrediction['sensors'];
  label: string;
  unit: string;
  warningThreshold: number;
  criticalThreshold: number;
  decimalPlaces: number;
}

const CSV_SENSOR_SPECS: CsvSensorSpec[] = [
  { key: 'vibration_rms', label: 'Vibration RMS', unit: 'mm/s', warningThreshold: 4.0, criticalThreshold: 6.0, decimalPlaces: 2 },
  { key: 'temperature_motor', label: 'Motor Temp', unit: '°C', warningThreshold: 70, criticalThreshold: 85, decimalPlaces: 1 },
  { key: 'current_phase_avg', label: 'Phase Current', unit: 'A', warningThreshold: 24, criticalThreshold: 30, decimalPlaces: 1 },
  { key: 'pressure_level', label: 'Pressure', unit: 'bar', warningThreshold: 15, criticalThreshold: 18, decimalPlaces: 2 },
  { key: 'rpm', label: 'Speed (RPM)', unit: 'RPM', warningThreshold: 2800, criticalThreshold: 2950, decimalPlaces: 0 },
  { key: 'ambient_temp', label: 'Ambient Temp', unit: '°C', warningThreshold: 35, criticalThreshold: 42, decimalPlaces: 1 },
];

const SENSOR_STATUS_COLORS = {
  healthy: { text: 'text-emerald-400', bg: 'bg-slate-900/80 border-slate-800/90 hover:border-slate-700' },
  warning: { text: 'text-amber-400', bg: 'bg-amber-950/20 border-amber-500/30 hover:border-amber-500/40' },
  critical: { text: 'text-red-400', bg: 'bg-red-950/20 border-red-500/30 hover:border-red-500/40' },
};

function generateSampleCsv(): string {
  const header =
    'timestamp,machine_type,vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode,failure_within_24h,failure_type';
  const rows: string[] = [header];
  const base = new Date('2026-10-01T08:00:00Z').getTime();

  for (let i = 0; i < 40; i++) {
    const ts = new Date(base + i * 15 * 60_000).toISOString();
    const isDegrading = i >= 26;
    const progress = isDegrading ? (i - 25) / 14 : 0;
    const mode = i < 8 ? 'idle' : isDegrading ? 'peak' : 'normal';

    const vib = i === 5 ? '' : (1.45 + progress * 5.2 + Math.sin(i) * 0.15).toFixed(2);
    const temp = (49.0 + progress * 42.0 + Math.cos(i) * 0.8).toFixed(1);
    const curr = i === 12 ? '' : (12.2 + progress * 19.5 + Math.sin(i * 0.7) * 0.4).toFixed(2);
    const pres = (6.1 - progress * 3.8).toFixed(2);
    const rpm = Math.round(mode === 'idle' ? 920 : 1480 - progress * 410);
    const amb = (22.0 + progress * 7.5).toFixed(1);
    const hrs = (110 + i * 24).toFixed(0);
    const label = progress >= 0.65 ? 1 : 0;
    const ftype = label ? 'cavitation' : 'none';

    rows.push(`${ts},pump,${vib},${temp},${curr},${pres},${rpm},${amb},${hrs},${mode},${label},${ftype}`);
  }
  return rows.join('\n');
}

function toEquipmentStatus(healthScore: number): Equipment['status'] {
  if (healthScore >= 80) return 'healthy';
  if (healthScore >= 60) return 'warning';
  return 'critical';
}

export function CustomDatasetUpload(): React.ReactElement {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [equipmentType, setEquipmentType] = useState<EquipmentType>('pump');
  const [dragOver, setDragOver] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [rowFilter, setRowFilter] = useState<'all' | 'failures' | 'normal'>('all');
  const [rowSearch, setRowSearch] = useState('');
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [showAllCharts, setShowAllCharts] = useState(false);

  const mutation = useMutation<CsvPredictionResponse, Error, { file: File; equipmentType: EquipmentType }>({
    mutationFn: ({ file, equipmentType: eqType }) => predictCsvDataset(file, eqType),
    onSuccess: () => {
      setSelectedRowIndex(null);
    },
  });

  const result = mutation.data ?? null;
  const activeError = clientError || mutation.error?.message || null;

  function validateAndSetFile(file: File | null) {
    setClientError(null);
    setSelectedRowIndex(null);
    mutation.reset();
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setSelectedFile(null);
      setClientError(`Invalid file "${file.name}". Please select a .csv file.`);
      return;
    }
    setSelectedFile(file);
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    validateAndSetFile(file);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    validateAndSetFile(file);
  }

  function handlePredict() {
    if (!selectedFile) {
      setClientError('Please select a .csv file before running predictions.');
      return;
    }
    setClientError(null);
    mutation.mutate({ file: selectedFile, equipmentType });
  }

  function handleReset() {
    setSelectedFile(null);
    setClientError(null);
    setRowFilter('all');
    setRowSearch('');
    setSelectedRowIndex(null);
    mutation.reset();
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function handleDownloadSample() {
    const csv = generateSampleCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sample_pump_telemetry.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  // Row currently inspected (null = aggregate dataset overview)
  const inspectedRow = useMemo(() => {
    if (!result || selectedRowIndex === null) return null;
    return result.predictions.find((r) => r.rowIndex === selectedRowIndex) ?? null;
  }, [result, selectedRowIndex]);

  // Build Monitored-Asset-compatible Equipment object for EquipmentHeader
  const syntheticEquipment = useMemo<Equipment | null>(() => {
    if (!result) return null;
    const score = inspectedRow ? inspectedRow.healthScore : result.summary.avgHealthScore;
    const latestHours =
      inspectedRow?.sensors.hours_since_maintenance ??
      result.predictions[result.predictions.length - 1]?.sensors.hours_since_maintenance ??
      0;

    return {
      id: inspectedRow ? `CSV-ROW-${inspectedRow.rowIndex}` : 'CSV-DATASET',
      name: result.filename,
      type: (result.equipmentType as EquipmentType) || 'pump',
      status: toEquipmentStatus(score),
      healthScore: score,
      plant: 'custom-csv',
      location: inspectedRow
        ? `Row #${inspectedRow.rowIndex} · Mode: ${inspectedRow.operatingMode}`
        : `${result.rowCount.toLocaleString()} Rows · ${result.predictedFailures} Failure(s) Predicted`,
      installDate: '-',
      lastMaintenanceDate: `${result.normalCount} Normal Rows`,
      nextMaintenanceDate: `${result.predictedFailures} Failures (${result.failureRate}%)`,
      model: MODEL_OPTIONS.find((m) => m.value === result.equipmentType)?.label.split(' (')[0] ?? result.equipmentType,
      manufacturer: 'Custom CSV Upload',
      serialNumber: `BATCH-${result.rowCount}`,
      operatingHours: Math.round(latestHours || 0),
      tags: ['custom-csv', result.equipmentType],
    };
  }, [result, inspectedRow]);

  // Build Monitored-Asset-compatible Prediction object for PredictionPanel & RULCard
  const activePrediction = useMemo<Prediction | null>(() => {
    if (!result) return null;
    if (!inspectedRow) return result.prediction;

    const baseRul = result.prediction.rul;
    const rowScore = inspectedRow.healthScore;
    const estDays =
      rowScore >= 90 ? Math.round(120 + (rowScore - 90) * 6) :
      rowScore >= 70 ? Math.round(45 + (rowScore - 70) * 3.75) :
      rowScore >= 40 ? Math.round(14 + (rowScore - 40)) :
      Math.max(2, Math.round(rowScore * 0.3));

    return {
      ...result.prediction,
      equipmentId: `CSV-ROW-${inspectedRow.rowIndex}`,
      timestamp: inspectedRow.timestamp ?? result.prediction.timestamp,
      anomalyScore: Math.round((inspectedRow.signals.isolationForest.anomalyRisk / 100) * 1000) / 1000,
      riskScore: Math.round((100 - rowScore) * 10) / 10,
      healthScore: rowScore,
      healthStatus: inspectedRow.healthStatus,
      decisionRule: inspectedRow.decisionRule,
      signals: inspectedRow.signals,
      rul: {
        ...baseRul,
        equipmentId: `CSV-ROW-${inspectedRow.rowIndex}`,
        estimatedDays: estDays,
        lowerBound: Math.max(1, Math.round(estDays * 0.8)),
        upperBound: Math.round(estDays * 1.25),
      },
    };
  }, [result, inspectedRow]);

  // Trajectory points for RealTimeHealthMonitor-style AreaChart
  const trajectoryData = useMemo(() => {
    if (!result) return [];
    return result.predictions.map((row) => ({
      time: row.timestamp ? row.timestamp.slice(11, 19) || `#${row.rowIndex}` : `#${row.rowIndex}`,
      rowIndex: row.rowIndex,
      healthScore: row.healthScore,
      anomalyRisk: Math.round((100 - row.healthScore) * 10) / 10,
      failureProbPct: Math.round(row.probability * 1000) / 10,
      isoRisk: row.signals.isolationForest.anomalyRisk,
      predictedFailure: row.predictedFailure,
      operatingMode: row.operatingMode,
    }));
  }, [result]);

  const filteredRows = useMemo(() => {
    if (!result) return [];
    return result.predictions.filter((row) => {
      if (rowFilter === 'failures' && row.predictedFailure !== 1) return false;
      if (rowFilter === 'normal' && row.predictedFailure !== 0) return false;
      if (rowSearch.trim()) {
        const q = rowSearch.trim().toLowerCase();
        return (
          String(row.rowIndex).includes(q) ||
          row.operatingMode.toLowerCase().includes(q) ||
          row.healthStatus.toLowerCase().includes(q) ||
          row.decisionRule.toLowerCase().includes(q) ||
          (row.timestamp?.toLowerCase().includes(q) ?? false)
        );
      }
      return true;
    });
  }, [result, rowFilter, rowSearch]);

  const currentScore = activePrediction?.healthScore ?? 0;
  const currentRisk = activePrediction?.riskScore ?? 0;
  const statusColor = currentScore >= 80 ? 'emerald' : currentScore >= 60 ? 'amber' : 'red';
  const statusLabel =
    currentScore >= 80 ? 'Nominal Operation' :
    currentScore >= 60 ? 'Operational Degradation' : 'Critical Fault Condition';

  // Active sensor reference row (inspected row, or latest row in CSV)
  const activeSensorRow = useMemo(() => {
    if (!result || result.predictions.length === 0) return null;
    return inspectedRow ?? result.predictions[result.predictions.length - 1];
  }, [result, inspectedRow]);

  const visibleCharts = showAllCharts ? CSV_SENSOR_SPECS : CSV_SENSOR_SPECS.slice(0, 4);

  return (
    <div className="space-y-6">
      {/* ─── Upload Control Card ───────────────────────────────────────────── */}
      <section className="industrial-card rounded-2xl p-5 md:p-6 border border-slate-800/90 shadow-xl space-y-5">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shadow-lg shadow-indigo-500/10">
              <FileSpreadsheet size={20} className="text-indigo-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base md:text-lg font-bold text-slate-100 tracking-tight">
                  Upload Custom Dataset
                </h1>
                <span className="px-2 py-0.5 text-[10px] font-bold font-mono bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 rounded">
                  BATCH CSV INFERENCE · MAX 500 ROWS
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Upload a CSV file to run the trained ML preprocessing and tri-signal pipeline in the Monitored Asset instrument layout.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadSample}
            className="flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-lg bg-slate-800/90 hover:bg-slate-700/90 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
          >
            <Download size={14} className="text-cyan-400" />
            Download Sample CSV
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* File Picker */}
          <div className="lg:col-span-7 space-y-2.5">
            <label htmlFor="csv-file-input" className="block text-xs font-mono font-bold uppercase tracking-wider text-slate-300">
              1. Select Telemetry CSV File (.csv only)
            </label>
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={clsx(
                'rounded-xl border-2 border-dashed p-5 text-center cursor-pointer transition-all',
                dragOver
                  ? 'border-blue-400 bg-blue-500/10'
                  : selectedFile
                  ? 'border-emerald-500/50 bg-emerald-500/5 hover:border-emerald-400/70'
                  : 'border-slate-700/80 bg-slate-950/50 hover:border-slate-600 hover:bg-slate-900/60',
              )}
            >
              <input
                ref={fileInputRef}
                id="csv-file-input"
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileInputChange}
                className="hidden"
                aria-label="Upload CSV dataset"
              />
              <Upload size={24} className={clsx('mx-auto mb-2', selectedFile ? 'text-emerald-400' : 'text-slate-400')} />
              {selectedFile ? (
                <div>
                  <p className="text-sm font-bold text-emerald-300 font-mono">{selectedFile.name}</p>
                  <p className="text-xs text-slate-400 font-mono mt-0.5">
                    {(selectedFile.size / 1024).toFixed(1)} KB · Click to replace file
                  </p>
                </div>
              ) : (
                <div>
                  <p className="text-sm font-semibold text-slate-200">
                    Click to browse or drag & drop a <span className="text-cyan-400 font-mono">.csv</span> file
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">Supports missing values (auto-imputed) and extra metadata columns</p>
                </div>
              )}
            </div>
          </div>

          {/* Target Model & Predict Button */}
          <div className="lg:col-span-5 space-y-3.5">
            <div>
              <label htmlFor="csv-model-select" className="block text-xs font-mono font-bold uppercase tracking-wider text-slate-300 mb-2">
                2. Target Trained Model
              </label>
              <select
                id="csv-model-select"
                value={equipmentType}
                onChange={(e) => setEquipmentType(e.target.value as EquipmentType)}
                className="w-full bg-slate-950 border border-slate-700/80 text-slate-200 text-xs font-medium rounded-lg px-3 py-2.5 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <p className="text-[11px] text-slate-400 mt-1.5">
                {MODEL_OPTIONS.find((m) => m.value === equipmentType)?.desc}
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handlePredict}
                disabled={mutation.isPending || !selectedFile}
                className={clsx(
                  'flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all shadow-lg',
                  mutation.isPending || !selectedFile
                    ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                    : 'bg-blue-600 hover:bg-blue-500 text-white shadow-blue-600/25 cursor-pointer',
                )}
              >
                {mutation.isPending ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Running Predictions…
                  </>
                ) : (
                  <>
                    <Play size={14} />
                    Predict
                  </>
                )}
              </button>

              {(selectedFile || result || activeError) && (
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={mutation.isPending}
                  className="px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  <RotateCcw size={13} />
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Schema Banner */}
        <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono font-bold text-slate-400 uppercase mr-1">Required:</span>
            {REQUIRED_COLUMNS.map((col) => (
              <span key={col} className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700/80 font-mono text-cyan-300">
                {col}
              </span>
            ))}
          </div>
          <span className="text-slate-500 font-mono">
            Ignored: timestamp, machine_type, failure_within_24h, failure_type
          </span>
        </div>

        {mutation.isPending && (
          <div role="status" className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 flex items-center gap-3 text-xs text-blue-200">
            <Loader2 size={18} className="animate-spin text-blue-400 flex-shrink-0" />
            <div>
              <p className="font-bold">Evaluating Dataset with Trained ML Pipeline…</p>
              <p className="text-blue-300/80 mt-0.5">
                Running saved SimpleImputer, operating_mode encoding, and XGBoost + Isolation Forest + Keras LSTM scoring.
              </p>
            </div>
          </div>
        )}

        {activeError && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex items-start gap-3 text-xs text-rose-200">
            <AlertTriangle size={18} className="text-rose-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-rose-300 uppercase tracking-wider">Validation / Inference Error</p>
              <p className="mt-1 font-mono text-rose-200">{activeError}</p>
            </div>
          </div>
        )}
      </section>

      {/* ─── Monitored-Asset-Format Instrument Output ──────────────────────── */}
      {result && syntheticEquipment && activePrediction && (
        <div className="space-y-6">
          {/* Supervisory Breadcrumb & Row Inspection Indicator */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
              <span>CUSTOM DATASET</span>
              <span className="text-slate-600">/</span>
              <span>BATCH INSTRUMENT DIAGNOSTICS</span>
              <span className="text-slate-600">/</span>
              <span className="text-slate-200 font-semibold">{result.filename}</span>
              <span className="text-cyan-400">[{syntheticEquipment.id}]</span>
            </div>

            <div className="flex items-center gap-2">
              {inspectedRow && (
                <button
                  type="button"
                  onClick={() => setSelectedRowIndex(null)}
                  className="text-[11px] font-mono bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 px-2.5 py-1 rounded-full cursor-pointer"
                >
                  Inspecting Row #{inspectedRow.rowIndex} · Reset to Dataset Overview
                </button>
              )}
              <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                ROWS EVALUATED: {result.rowCount.toLocaleString()}
              </span>
            </div>
          </div>

          {result.truncated && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-200">
              <Info size={16} className="text-amber-400 flex-shrink-0" />
              <span>
                Dataset contains <strong className="font-mono">{result.rowCount.toLocaleString()}</strong> rows.
                Per-row predictions and charts show the first <strong className="font-mono">{result.returnedRows}</strong> rows (capped at {result.maxRowsCap}); summary totals reflect all {result.rowCount.toLocaleString()} rows.
              </span>
            </div>
          )}

          {/* ── 1. Equipment Header (exact Monitored Asset component) ──────── */}
          <EquipmentHeader equipment={syntheticEquipment} />

          {/* ── 2. ML Health & Anomaly Stream (matching RealTimeHealthMonitor) */}
          <div className="industrial-card rounded-2xl p-5 md:p-6 border border-slate-800/90 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 -mr-20 -mt-20 w-80 h-80 bg-blue-500/5 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute bottom-0 left-0 -ml-20 -mb-20 w-80 h-80 bg-emerald-500/5 rounded-full blur-3xl pointer-events-none" />

            {/* Top Bar */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-800/80">
              <div className="flex items-center gap-3.5">
                <div className="relative flex items-center justify-center w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/15 to-teal-500/15 border border-emerald-500/30 shadow-lg shadow-emerald-500/10">
                  <Radio size={18} className="text-emerald-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-sm md:text-base font-extrabold text-slate-100 tracking-tight uppercase">
                      ML Health & Anomaly Trajectory
                    </h2>
                    <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-blue-500/15 text-blue-400 border border-blue-500/30 rounded">
                      {inspectedRow ? `ROW #${inspectedRow.rowIndex}` : `BATCH INFERENCE (${result.returnedRows} PTS)`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 flex items-center gap-2 mt-0.5 flex-wrap">
                    <span>Model Artifact: <span className="text-slate-300 font-mono font-semibold">{activePrediction.modelArtifact}</span></span>
                    <span>•</span>
                    <span className="flex items-center gap-1">
                      <Clock size={12} className="text-slate-500" />
                      <span>Predicted Failures: <span className="text-slate-200 font-mono font-semibold">{result.predictedFailures} / {result.rowCount}</span></span>
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 self-stretch sm:self-auto justify-end">
                <div className="text-right">
                  <span className="text-[10px] text-slate-400 font-mono uppercase tracking-wider block">Decision State</span>
                  <span className={clsx(
                    'text-xs font-bold font-mono px-3 py-1 rounded-full inline-flex items-center gap-1.5 border shadow-sm',
                    statusColor === 'emerald' && 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
                    statusColor === 'amber' && 'bg-amber-500/10 text-amber-400 border-amber-500/30',
                    statusColor === 'red' && 'bg-red-500/10 text-red-400 border-red-500/30',
                  )}>
                    <span className={clsx('w-2 h-2 rounded-full', statusColor === 'emerald' ? 'bg-emerald-400' : statusColor === 'amber' ? 'bg-amber-400' : 'bg-red-400')} />
                    {statusLabel}
                  </span>
                </div>
              </div>
            </div>

            {/* 4 Key Metrics Cards (exact RealTimeHealthMonitor structure) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-6">
              <div className="industrial-card rounded-xl p-4 border border-slate-800 relative overflow-hidden">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="font-semibold uppercase tracking-wider text-[10px]">
                    {inspectedRow ? 'Row Health Index' : 'Avg Health Index'}
                  </span>
                  <Activity size={15} className="text-emerald-400" />
                </div>
                <div className="flex items-baseline gap-2.5">
                  <span className={clsx(
                    'text-3xl font-black font-mono tracking-tight tabular-nums',
                    currentScore >= 80 ? 'text-emerald-400' : currentScore >= 60 ? 'text-amber-400' : 'text-red-400',
                  )}>
                    {currentScore.toFixed(1)}%
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 font-medium">Consensus model ensemble</p>
              </div>

              <div className="industrial-card rounded-xl p-4 border border-slate-800 relative overflow-hidden">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="font-semibold uppercase tracking-wider text-[10px]">Composite Risk Index</span>
                  <AlertCircle size={15} className="text-rose-400" />
                </div>
                <div className="flex items-baseline gap-2.5">
                  <span className={clsx(
                    'text-3xl font-black font-mono tracking-tight tabular-nums',
                    currentRisk <= 20 ? 'text-emerald-400' : currentRisk <= 40 ? 'text-amber-400' : 'text-rose-400',
                  )}>
                    {currentRisk.toFixed(1)}%
                  </span>
                  <span className="text-xs font-mono font-semibold text-slate-400">
                    {currentRisk <= 20 ? 'Nominal' : currentRisk <= 40 ? 'Elevated' : 'High Risk'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 font-medium">
                  {result.predictedFailures} failure(s) · {result.failureRate}% rate
                </p>
              </div>

              <div className="industrial-card rounded-xl p-4 border border-slate-800 relative overflow-hidden">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="font-semibold uppercase tracking-wider text-[10px]">Model F1 / Confidence</span>
                  <ShieldCheck size={15} className="text-blue-400" />
                </div>
                <div className="flex items-baseline gap-2.5">
                  <span className="text-3xl font-black font-mono text-blue-400 tracking-tight tabular-nums">
                    {(activePrediction.predictionConfidence * 100).toFixed(0)}%
                  </span>
                  <span className="text-xs font-mono text-slate-400 font-semibold">Confidence</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 font-medium">
                  Mean Prob: {(result.summary.avgProbability * 100).toFixed(1)}%
                </p>
              </div>

              <div className="industrial-card rounded-xl p-4 border border-slate-800 relative overflow-hidden">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="font-semibold uppercase tracking-wider text-[10px]">Projected RUL</span>
                  <Sparkles size={15} className="text-indigo-400" />
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black font-mono text-indigo-400 tracking-tight tabular-nums">
                    {activePrediction.rul.estimatedDays}
                  </span>
                  <span className="text-xs text-slate-300 font-bold font-mono">days</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 font-mono">
                  Interval: [{activePrediction.rul.lowerBound} – {activePrediction.rul.upperBound} d]
                </p>
              </div>
            </div>

            {/* AreaChart Trajectory (exact RealTimeHealthMonitor chart) */}
            <div className="bg-[#090e1a] rounded-xl border border-slate-800/90 p-4 md:p-5 shadow-inner">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <Cpu size={15} className="text-blue-400" />
                  <span className="text-xs font-bold text-slate-200 uppercase tracking-wide">
                    Dataset Health & Anomaly Trajectory ({result.returnedRows} Evaluated Rows)
                  </span>
                </div>
                <div className="flex items-center gap-5 text-xs font-mono">
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-1.5 rounded-full bg-emerald-400" />
                    <span className="text-slate-300 font-medium">Health Index (%)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-1.5 rounded-full bg-rose-400" />
                    <span className="text-slate-300 font-medium">Anomaly / Risk (%)</span>
                  </div>
                </div>
              </div>

              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trajectoryData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="csvHealthGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="csvRiskGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis
                      dataKey="time"
                      stroke="#64748b"
                      fontSize={10}
                      tickLine={false}
                      axisLine={{ stroke: '#334155' }}
                      interval="preserveStartEnd"
                      fontFamily="'JetBrains Mono', monospace"
                    />
                    <YAxis
                      domain={[0, 100]}
                      stroke="#64748b"
                      fontSize={10}
                      tickLine={false}
                      axisLine={{ stroke: '#334155' }}
                      ticks={[0, 20, 40, 60, 80, 100]}
                      unit="%"
                      fontFamily="'JetBrains Mono', monospace"
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const pt = payload[0].payload;
                        return (
                          <div className="bg-[#0b101d] border border-slate-700 rounded-xl p-3 shadow-2xl text-xs backdrop-blur-md">
                            <p className="text-slate-400 mb-2 font-mono text-[11px] border-b border-slate-800 pb-1 flex items-center justify-between gap-4">
                              <span>ROW #{pt.rowIndex} ({pt.operatingMode}):</span>
                              <span className="text-slate-200">{pt.time}</span>
                            </p>
                            <div className="space-y-1.5 font-mono">
                              <p className="text-emerald-400 font-bold flex items-center justify-between gap-5">
                                <span>Health Index:</span>
                                <span>{pt.healthScore}%</span>
                              </p>
                              <p className="text-rose-400 font-bold flex items-center justify-between gap-5">
                                <span>Risk Index:</span>
                                <span>{pt.anomalyRisk}%</span>
                              </p>
                              <p className="text-amber-400 font-bold flex items-center justify-between gap-5">
                                <span>Failure Prob:</span>
                                <span>{pt.failureProbPct}%</span>
                              </p>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <ReferenceLine y={80} stroke="#10b981" strokeDasharray="3 3" strokeOpacity={0.4} />
                    <ReferenceLine y={60} stroke="#f59e0b" strokeDasharray="3 3" strokeOpacity={0.4} />
                    <Area
                      type="monotone"
                      dataKey="healthScore"
                      stroke="#10b981"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#csvHealthGrad)"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="anomalyRisk"
                      stroke="#f43f5e"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#csvRiskGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Tri-Signal Consensus Indicators (exact RealTimeHealthMonitor cards) */}
              {activePrediction.signals && (
                <div className="mt-5 pt-4 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                  <div className="industrial-card rounded-xl p-3 border border-slate-800">
                    <div className="flex items-center justify-between text-slate-400 mb-1.5">
                      <span className="font-bold text-[11px] uppercase tracking-wide">1. Feature Classifier (XGBoost)</span>
                      <span className="text-[10px] text-blue-400 font-mono font-semibold">SIGNAL</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-200 font-bold">
                        {activePrediction.signals.xgboost?.triggered ? 'Anomaly Triggered' : 'Healthy Operation'}
                      </span>
                      <span className="text-slate-400 font-mono text-[11px]">
                        p = {activePrediction.signals.xgboost?.probability?.toFixed(3)}
                      </span>
                    </div>
                    <div className="w-full bg-slate-800 rounded-full h-1.5 mt-2.5 overflow-hidden">
                      <div
                        className="bg-blue-500 h-1.5 rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(5, (1 - (activePrediction.signals.xgboost?.probability ?? 0.05)) * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="industrial-card rounded-xl p-3 border border-slate-800">
                    <div className="flex items-center justify-between text-slate-400 mb-1.5">
                      <span className="font-bold text-[11px] uppercase tracking-wide">2. Outlier Signal (IsoForest)</span>
                      <span className="text-[10px] text-amber-400 font-mono font-semibold">ANOMALY</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-200 font-bold">
                        {activePrediction.signals.isolationForest?.triggered ? 'Outlier Detected' : 'Nominal Distribution'}
                      </span>
                      <span className="text-slate-400 font-mono text-[11px]">
                        risk = {activePrediction.signals.isolationForest?.anomalyRisk?.toFixed(1)}%
                      </span>
                    </div>
                    <div className="w-full bg-slate-800 rounded-full h-1.5 mt-2.5 overflow-hidden">
                      <div
                        className="bg-amber-500 h-1.5 rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(5, activePrediction.signals.isolationForest?.anomalyRisk ?? 12))}%` }}
                      />
                    </div>
                  </div>

                  <div className="industrial-card rounded-xl p-3 border border-slate-800">
                    <div className="flex items-center justify-between text-slate-400 mb-1.5">
                      <span className="font-bold text-[11px] uppercase tracking-wide">3. Temporal Error (Bi-LSTM)</span>
                      <span className="text-[10px] text-emerald-400 font-mono font-semibold">RECON</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-200 font-bold">
                        {activePrediction.signals.lstm?.triggered ? 'Temporal Drift' : 'Stable Dynamics'}
                      </span>
                      <span className="text-slate-400 font-mono text-[11px]">
                        p = {activePrediction.signals.lstm?.probability?.toFixed(3)}
                      </span>
                    </div>
                    <div className="w-full bg-slate-800 rounded-full h-1.5 mt-2.5 overflow-hidden">
                      <div
                        className="bg-emerald-500 h-1.5 rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(5, (1 - (activePrediction.signals.lstm?.probability ?? 0.03)) * 100)}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ── 3. Health Score + RUL + Operational Telemetry Stats (exact EquipmentDetails 3-col grid) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="industrial-card rounded-2xl border border-slate-800/80 p-5 flex flex-col items-center justify-center text-center shadow-lg">
              <div className="flex items-center gap-1.5 mb-3">
                <p className="text-xs font-mono font-bold text-slate-400 uppercase tracking-wider">
                  Telemetry Health Index
                </p>
                <span className="text-[10px] font-mono font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded px-1.5 py-0.5">
                  AI MODEL
                </span>
              </div>
              <HealthScoreCard score={currentScore} size="lg" />
              <div className="mt-4 pt-3 border-t border-slate-800/80 w-full flex items-center justify-between text-xs font-mono">
                <span className="text-slate-500">OPERATIONAL STATE:</span>
                <span className={clsx(
                  currentScore >= 80 ? 'text-emerald-400' :
                  currentScore >= 60 ? 'text-amber-400' : 'text-rose-400',
                  'font-bold uppercase tracking-wider',
                )}>
                  {activePrediction.healthStatus ?? (currentScore >= 80 ? 'Optimal' : currentScore >= 60 ? 'Warning' : 'Critical')}
                </span>
              </div>
            </div>

            <RULCard rul={activePrediction.rul} isRealModel={true} />

            <div className="industrial-card rounded-2xl border border-slate-800/80 p-5 space-y-3 shadow-lg flex flex-col justify-between">
              <p className="text-xs font-mono font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800/80 pb-2">
                Operational Telemetry Stats
              </p>
              <div className="space-y-2.5">
                <QuickStat label="Active Alarm Flags" value={result.alerts.length} danger={result.alerts.length > 0} />
                <QuickStat label="Total Rows Analyzed" value={result.rowCount.toLocaleString()} />
                <QuickStat label="Predicted Failures" value={`${result.predictedFailures} (${result.failureRate}%)`} danger={result.predictedFailures > 0} />
                <QuickStat label="Normal Operations" value={result.normalCount.toLocaleString()} />
                <QuickStat
                  label="Ignored Extra Columns"
                  value={result.ignoredColumns.length > 0 ? result.ignoredColumns.join(', ') : 'None'}
                />
              </div>
            </div>
          </div>

          {/* ── // 01 Active Alerts & Safety Flags (exact AlertPanel component) */}
          <section aria-label="Active alerts">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-cyan-400 font-bold">// 01</span>
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                  Active Alerts & Safety Flags
                </h2>
                {result.alerts.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 bg-rose-500/20 text-rose-400 text-[10px] font-mono font-bold rounded border border-rose-500/30">
                    {result.alerts.length} FLAGGED
                  </span>
                )}
              </div>
            </div>
            <AlertPanel alerts={result.alerts} equipmentId="CSV-DATASET" showActions={false} />
          </section>

          {/* ── // 02 Sensor Telemetry Array (6-col SensorCard-style with sparklines) */}
          {activeSensorRow && (
            <section aria-label="Sensor telemetry array">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-cyan-400 font-bold">// 02</span>
                  <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                    CSV Sensor Telemetry Array
                  </h2>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  SOURCE: <span className="text-emerald-400">{inspectedRow ? `ROW #${inspectedRow.rowIndex}` : `LATEST ROW (#${activeSensorRow.rowIndex})`}</span>
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {CSV_SENSOR_SPECS.map((spec) => {
                  const series = result.predictions
                    .map((r) => r.sensors[spec.key])
                    .filter((v): v is number => v !== null && !Number.isNaN(v));
                  const val = activeSensorRow.sensors[spec.key] ?? (series.length ? series[series.length - 1] : 0);
                  const status = getSensorStatus(val, {
                    warning: spec.warningThreshold,
                    critical: spec.criticalThreshold,
                  });
                  const colors = SENSOR_STATUS_COLORS[status];
                  const sparkColor = status === 'healthy' ? '#10b981' : status === 'warning' ? '#f59e0b' : '#ef4444';
                  const sparkData = series.slice(-24).map((v) => ({ v }));

                  let trend: 'up' | 'down' | 'stable' = 'stable';
                  if (series.length >= 10) {
                    const prev = series.slice(-10, -5).reduce((a, b) => a + b, 0) / 5;
                    const curr = series.slice(-5).reduce((a, b) => a + b, 0) / 5;
                    if (curr > prev * 1.02) trend = 'up';
                    else if (curr < prev * 0.98) trend = 'down';
                  }
                  const TrendIcon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;

                  return (
                    <div
                      key={spec.key}
                      className={clsx(
                        'industrial-card rounded-xl border p-4 flex flex-col justify-between transition-all duration-200 shadow-md',
                        colors.bg,
                      )}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-[11px] text-slate-400 font-bold uppercase tracking-wider truncate">
                            {spec.label}
                          </span>
                          <TrendIcon
                            size={13}
                            className={clsx(
                              trend === 'up' ? (status === 'healthy' ? 'text-emerald-400' : 'text-red-400') :
                              trend === 'down' ? 'text-emerald-400' : 'text-slate-500',
                            )}
                          />
                        </div>
                        <div className="flex items-baseline gap-1.5 my-1">
                          <span className={clsx('text-2xl font-black font-mono tracking-tight tabular-nums', colors.text)}>
                            {val.toFixed(spec.decimalPlaces)}
                          </span>
                          <span className="text-xs font-mono text-slate-400 font-semibold">{spec.unit}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400 mt-1">
                          <span>Warn: {spec.warningThreshold}</span>
                          <span className="text-slate-700">|</span>
                          <span>Crit: {spec.criticalThreshold}</span>
                        </div>
                      </div>

                      <div>
                        {sparkData.length > 0 && (
                          <div className="h-8 -mx-1 my-2">
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={sparkData}>
                                <Line type="monotone" dataKey="v" stroke={sparkColor} strokeWidth={1.5} dot={false} isAnimationActive={false} />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>
                        )}
                        <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-[10px]">
                          <span className={clsx('flex items-center gap-1 font-semibold uppercase font-mono', colors.text)}>
                            <span className={clsx('w-1.5 h-1.5 rounded-full', {
                              'bg-emerald-400': status === 'healthy',
                              'bg-amber-400': status === 'warning',
                              'bg-red-400': status === 'critical',
                            })} />
                            {status}
                          </span>
                          <span className="text-slate-400 font-mono">CSV</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── // 03 Historical Sensor Trends & Tolerance Envelopes (matching SensorChart) */}
          <section aria-label="Sensor trend charts">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-cyan-400 font-bold">// 03</span>
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                  Sensor Trends & Tolerance Envelopes
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAllCharts((v) => !v)}
                className="text-[11px] font-mono text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                {showAllCharts ? 'PARAM METRIC CHANNELS (TOP 4)' : `SHOW ALL ${CSV_SENSOR_SPECS.length} CHANNELS`}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {visibleCharts.map((spec) => {
                const values = result.predictions
                  .map((r) => r.sensors[spec.key])
                  .filter((v): v is number => v !== null && !Number.isNaN(v));
                const cur = values.length ? values[values.length - 1] : 0;
                const avg = values.length ? +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2) : 0;
                const min = values.length ? +Math.min(...values).toFixed(2) : 0;
                const max = values.length ? +Math.max(...values).toFixed(2) : 0;
                const strokeColor =
                  cur >= spec.criticalThreshold ? '#f87171' :
                  cur >= spec.warningThreshold ? '#fbbf24' : '#60a5fa';

                const chartRows = result.predictions.map((r) => ({
                  displayTime: r.timestamp ? r.timestamp.slice(11, 19) || `#${r.rowIndex}` : `#${r.rowIndex}`,
                  value: r.sensors[spec.key],
                }));

                return (
                  <div key={spec.key} className="industrial-card rounded-2xl border border-slate-800/80 p-5 shadow-lg">
                    <div className="flex items-center justify-between mb-4 gap-4 flex-wrap">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">{spec.label}</h3>
                          <span className="text-[10px] font-mono text-cyan-400 bg-cyan-950/40 border border-cyan-800/50 rounded px-1.5 py-0.2">
                            CSV SERIES
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-400 mt-1">
                          CUR: <span className="text-slate-100 font-semibold">{cur.toFixed(spec.decimalPlaces)} {spec.unit}</span>
                          {' '}· AVG: <span className="text-slate-300">{avg}</span>
                          {' '}· MIN: <span className="text-slate-300">{min}</span>
                          {' '}· MAX: <span className="text-slate-300">{max}</span>
                        </p>
                      </div>
                    </div>

                    <div className="h-44">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartRows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                          <XAxis
                            dataKey="displayTime"
                            tick={{ fontSize: 10, fill: '#64748b' }}
                            tickLine={false}
                            axisLine={{ stroke: '#1e293b' }}
                            interval="preserveStartEnd"
                          />
                          <YAxis
                            tick={{ fontSize: 10, fill: '#64748b' }}
                            tickLine={false}
                            axisLine={{ stroke: '#1e293b' }}
                            width={48}
                            tickFormatter={(v) => `${v}${spec.unit ? ` ${spec.unit}` : ''}`}
                          />
                          <Tooltip
                            contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '8px', fontSize: 12 }}
                            labelStyle={{ color: '#94a3b8' }}
                            itemStyle={{ color: '#e2e8f0' }}
                            formatter={(v: any) => [`${v ?? 'imputed'} ${spec.unit}`, spec.label]}
                          />
                          <ReferenceLine
                            y={spec.warningThreshold}
                            stroke="#fbbf24"
                            strokeDasharray="4 4"
                            strokeWidth={1}
                            label={{ value: 'Warn', position: 'insideTopRight', fontSize: 10, fill: '#fbbf24' }}
                          />
                          <ReferenceLine
                            y={spec.criticalThreshold}
                            stroke="#f87171"
                            strokeDasharray="4 4"
                            strokeWidth={1}
                            label={{ value: 'Crit', position: 'insideTopRight', fontSize: 10, fill: '#f87171' }}
                          />
                          <Line
                            type="monotone"
                            dataKey="value"
                            stroke={strokeColor}
                            strokeWidth={2}
                            dot={false}
                            connectNulls
                            activeDot={{ r: 3, fill: strokeColor }}
                            isAnimationActive={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* ── // 04 Inference Engine & Fault Diagnostic (exact PredictionPanel) */}
          <section aria-label="Anomaly detection and fault diagnosis">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-cyan-400 font-bold">// 04</span>
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                  Inference Engine & Fault Diagnostic
                </h2>
              </div>
            </div>
            <PredictionPanel prediction={activePrediction} />
          </section>

          {/* ── // 05 Per-Row Batch Predictions & Operating Mode Breakdown ── */}
          <section aria-label="Per-row CSV predictions" className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-cyan-400 font-bold">// 05</span>
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                  Per-Row Predictions & Operating Mode Matrix
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                Click any row to inspect its instrument readings above
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Operating Mode Breakdown */}
              <div className="industrial-card rounded-2xl border border-slate-800/80 p-5 shadow-lg lg:col-span-4">
                <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200 mb-4">
                  Predictions by Operating Mode
                </h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={result.summary.operatingModeBreakdown} margin={{ top: 5, right: 8, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                      <XAxis dataKey="mode" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} />
                      <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '8px', fontSize: 12 }} />
                      <Legend />
                      <Bar dataKey="normal" stackId="a" name="Normal" fill="#10b981" isAnimationActive={false} />
                      <Bar dataKey="failures" stackId="a" name="Failures" fill="#ef4444" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Per-Row Predictions Table */}
              <div className="industrial-card rounded-2xl border border-slate-800/90 p-5 shadow-xl space-y-4 lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                    Row Predictions ({filteredRows.length} / {result.returnedRows})
                  </h3>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={rowSearch}
                        onChange={(e) => setRowSearch(e.target.value)}
                        placeholder="Filter row, mode, rule…"
                        className="bg-slate-950 border border-slate-700/80 text-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="flex bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px] font-mono">
                      {(['all', 'failures', 'normal'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setRowFilter(tab)}
                          className={clsx(
                            'px-2.5 py-1 rounded-md capitalize transition-colors cursor-pointer',
                            rowFilter === tab
                              ? 'bg-blue-600 text-white font-bold'
                              : 'text-slate-400 hover:text-slate-200',
                          )}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[340px] overflow-y-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800 text-[10px] font-mono uppercase text-slate-400">
                      <tr>
                        <th className="py-2.5 px-3">Row</th>
                        <th className="py-2.5 px-3">Mode</th>
                        <th className="py-2.5 px-3">Health</th>
                        <th className="py-2.5 px-3">Prob</th>
                        <th className="py-2.5 px-3">Prediction</th>
                        <th className="py-2.5 px-3">Decision Rule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono">
                      {filteredRows.map((row) => {
                        const isSelected = selectedRowIndex === row.rowIndex;
                        return (
                          <tr
                            key={row.rowIndex}
                            onClick={() => setSelectedRowIndex(isSelected ? null : row.rowIndex)}
                            className={clsx(
                              'cursor-pointer transition-colors',
                              isSelected
                                ? 'bg-indigo-500/20'
                                : row.predictedFailure === 1
                                ? 'bg-rose-950/15 hover:bg-rose-950/30'
                                : 'hover:bg-slate-900/60',
                            )}
                          >
                            <td className="py-2 px-3 text-slate-300">
                              #{row.rowIndex}
                              {row.timestamp && (
                                <span className="block text-[10px] text-slate-500">
                                  {row.timestamp.slice(0, 19).replace('T', ' ')}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3">
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] uppercase">
                                {row.operatingMode}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <span className={clsx(
                                'font-bold',
                                row.healthScore >= 80 ? 'text-emerald-400' : row.healthScore >= 60 ? 'text-amber-400' : 'text-rose-400',
                              )}>
                                {row.healthScore.toFixed(1)}%
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-200">{(row.probability * 100).toFixed(1)}%</td>
                            <td className="py-2 px-3">
                              {row.predictedFailure === 1 ? (
                                <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                  FAILURE (1)
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                                  NORMAL (0)
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-[11px] text-slate-400 font-sans max-w-xs truncate" title={row.decisionRule}>
                              {row.decisionRule}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-500 font-sans">
                            No rows match the active filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function QuickStat({ label, value, danger }: { label: string; value: string | number; danger?: boolean }) {
  return (
    <div className="flex items-center justify-between text-xs py-1 border-b border-slate-800/40 last:border-0 gap-3">
      <span className="font-mono text-slate-400 flex-shrink-0">{label}</span>
      <span className={clsx('font-mono font-bold tabular-nums text-right truncate', danger ? 'text-rose-400' : 'text-slate-200')}>
        {value}
      </span>
    </div>
  );
}

export default CustomDatasetUpload;
