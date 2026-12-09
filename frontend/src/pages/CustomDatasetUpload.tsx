import React, { useState, useMemo, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  Upload,
  FileSpreadsheet,
  Play,
  AlertTriangle,
  Download,
  Loader2,
  Info,
  Search,
  RotateCcw,
  TrendingUp,
  TrendingDown,
  Minus,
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
import { useAppStore } from '../store/appStore';
import type { Equipment, EquipmentType, Prediction } from '../types';

const MODEL_OPTIONS: Array<{ value: EquipmentType; label: string; desc: string }> = [
  {
    value: 'pump',
    label: 'Centrifugal Pump (pump_predictive_maintenance.pkl)',
    desc: 'Uses 7 numeric sensors, one-hot operating_mode, and trained SimpleImputer',
  },
  {
    value: 'cnc_machine',
    label: 'CNC Machine (cnc_complete_system.pkl)',
    desc: 'Uses rolling-5 + diff temporal features and trained SimpleImputer',
  },
  {
    value: 'compressor',
    label: 'Industrial Compressor (compressor_predictive_maintenance_model.pkl)',
    desc: 'Uses tri-signal weighted fusion, rolling-5 features, and trained SimpleImputer',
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
  healthy: {
    text: 'text-slate-900 dark:text-zinc-100',
    dot: 'bg-emerald-500',
    border: 'border-slate-200 bg-white dark:border-zinc-800 dark:bg-[#11141a]',
  },
  warning: {
    text: 'text-amber-700 dark:text-amber-400',
    dot: 'bg-amber-500',
    border: 'border-amber-300 bg-white dark:border-amber-500/40 dark:bg-[#11141a]',
  },
  critical: {
    text: 'text-red-700 dark:text-red-400',
    dot: 'bg-red-500',
    border: 'border-red-300 bg-white dark:border-red-500/40 dark:bg-[#11141a]',
  },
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
  const theme = useAppStore((s) => s.theme);
  const isLight = theme === 'light';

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

  const inspectedRow = useMemo(() => {
    if (!result || selectedRowIndex === null) return null;
    return result.predictions.find((r) => r.rowIndex === selectedRowIndex) ?? null;
  }, [result, selectedRowIndex]);

  const syntheticEquipment = useMemo<Equipment | null>(() => {
    if (!result) return null;
    const score = inspectedRow ? inspectedRow.healthScore : result.summary.avgHealthScore;
    const latestHours =
      inspectedRow?.sensors.hours_since_maintenance ??
      result.predictions[result.predictions.length - 1]?.sensors.hours_since_maintenance ??
      0;

    return {
      id: inspectedRow ? `ROW-${inspectedRow.rowIndex}` : 'CSV-BATCH',
      name: result.filename,
      type: (result.equipmentType as EquipmentType) || 'pump',
      status: toEquipmentStatus(score),
      healthScore: score,
      plant: 'custom-csv',
      location: inspectedRow
        ? `Row #${inspectedRow.rowIndex} · Mode: ${inspectedRow.operatingMode}`
        : `${result.rowCount.toLocaleString()} rows · ${result.predictedFailures} failures predicted`,
      installDate: '-',
      lastMaintenanceDate: `${result.normalCount} normal`,
      nextMaintenanceDate: `${result.predictedFailures} failures (${result.failureRate}%)`,
      model:
        MODEL_OPTIONS.find((m) => m.value === result.equipmentType)?.label.split(' (')[0] ??
        result.equipmentType,
      manufacturer: 'CSV Upload',
      serialNumber: `BATCH-${result.rowCount}`,
      operatingHours: Math.round(latestHours || 0),
      tags: ['custom-csv', result.equipmentType],
    };
  }, [result, inspectedRow]);

  const activePrediction = useMemo<Prediction | null>(() => {
    if (!result) return null;
    if (!inspectedRow) return result.prediction;

    const baseRul = result.prediction.rul;
    const rowScore = inspectedRow.healthScore;
    const estDays =
      rowScore >= 90
        ? Math.round(120 + (rowScore - 90) * 6)
        : rowScore >= 70
        ? Math.round(45 + (rowScore - 70) * 3.75)
        : rowScore >= 40
        ? Math.round(14 + (rowScore - 40))
        : Math.max(2, Math.round(rowScore * 0.3));

    return {
      ...result.prediction,
      equipmentId: `ROW-${inspectedRow.rowIndex}`,
      timestamp: inspectedRow.timestamp ?? result.prediction.timestamp,
      anomalyScore: Math.round((inspectedRow.signals.isolationForest.anomalyRisk / 100) * 1000) / 1000,
      riskScore: Math.round((100 - rowScore) * 10) / 10,
      healthScore: rowScore,
      healthStatus: inspectedRow.healthStatus,
      decisionRule: inspectedRow.decisionRule,
      signals: inspectedRow.signals,
      rul: {
        ...baseRul,
        equipmentId: `ROW-${inspectedRow.rowIndex}`,
        estimatedDays: estDays,
        lowerBound: Math.max(1, Math.round(estDays * 0.8)),
        upperBound: Math.round(estDays * 1.25),
      },
    };
  }, [result, inspectedRow]);

  const trajectoryData = useMemo(() => {
    if (!result) return [];
    return result.predictions.map((row) => ({
      time: row.timestamp ? row.timestamp.slice(11, 19) || `#${row.rowIndex}` : `#${row.rowIndex}`,
      rowIndex: row.rowIndex,
      healthScore: row.healthScore,
      anomalyRisk: Math.round((100 - row.healthScore) * 10) / 10,
      failureProbPct: Math.round(row.probability * 1000) / 10,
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
  const statusTone = currentScore >= 80 ? 'emerald' : currentScore >= 60 ? 'amber' : 'red';
  const statusLabel =
    currentScore >= 80
      ? 'Nominal Operation'
      : currentScore >= 60
      ? 'Degrading Performance'
      : 'Critical Condition';

  const activeSensorRow = useMemo(() => {
    if (!result || result.predictions.length === 0) return null;
    return inspectedRow ?? result.predictions[result.predictions.length - 1];
  }, [result, inspectedRow]);

  const visibleCharts = showAllCharts ? CSV_SENSOR_SPECS : CSV_SENSOR_SPECS.slice(0, 4);

  const gridStroke = isLight ? '#e2e8f0' : '#1e222c';
  const axisStroke = isLight ? '#cbd5e1' : '#27272a';
  const tickStroke = isLight ? '#475569' : '#71717a';

  return (
    <div className="space-y-6">
      {/* Upload Card */}
      <section className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-zinc-800">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 flex items-center justify-center text-slate-600 dark:text-zinc-300">
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                  Batch CSV Inference
                </h1>
                <span className="px-2 py-0.5 text-[11px] font-mono bg-slate-100 dark:bg-[#161a22] text-slate-600 dark:text-zinc-400 border border-slate-200 dark:border-zinc-800 rounded">
                  Up to 500 rows returned
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Upload telemetry CSV files to score rows with the trained preprocessing and tri-signal pipeline.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadSample}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-[#161a22] dark:hover:bg-zinc-800 text-slate-800 dark:text-zinc-200 border border-slate-200 dark:border-zinc-800 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <Download size={13} className="text-slate-500 dark:text-zinc-400" />
            Download Sample CSV
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* File Dropzone */}
          <div className="lg:col-span-7 space-y-2">
            <label
              htmlFor="csv-file-input"
              className="block text-xs font-medium text-slate-700 dark:text-zinc-300"
            >
              1. Telemetry CSV File
            </label>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={clsx(
                'rounded-md border border-dashed p-5 text-center cursor-pointer transition-colors',
                dragOver
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/5'
                  : selectedFile
                  ? 'border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-500/5'
                  : 'border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-[#0b0d11] hover:border-slate-400 dark:hover:border-zinc-600'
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
              <Upload
                size={20}
                className={clsx(
                  'mx-auto mb-2',
                  selectedFile
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-zinc-500'
                )}
              />
              {selectedFile ? (
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-zinc-100 font-mono">
                    {selectedFile.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono mt-0.5">
                    {(selectedFile.size / 1024).toFixed(1)} KB · Click to replace
                  </p>
                </div>
              ) : (
                <div>
                  <p className="text-xs font-medium text-slate-700 dark:text-zinc-200">
                    Click to select or drag a{' '}
                    <span className="font-mono text-blue-600 dark:text-blue-400">.csv</span> file
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-0.5">
                    Missing sensor cells are auto-imputed; extra columns are ignored
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Model & Action */}
          <div className="lg:col-span-5 space-y-3.5">
            <div>
              <label
                htmlFor="csv-model-select"
                className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-2"
              >
                2. Target Model
              </label>
              <select
                id="csv-model-select"
                value={equipmentType}
                onChange={(e) => setEquipmentType(e.target.value as EquipmentType)}
                className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs rounded-md px-3 py-2 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-white dark:bg-[#11141a]">
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-1.5">
                {MODEL_OPTIONS.find((m) => m.value === equipmentType)?.desc}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePredict}
                disabled={mutation.isPending || !selectedFile}
                className={clsx(
                  'flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-md text-xs font-medium transition-colors',
                  mutation.isPending || !selectedFile
                    ? 'bg-slate-200 text-slate-400 dark:bg-zinc-800 dark:text-zinc-500 cursor-not-allowed'
                    : 'bg-blue-600 hover:bg-blue-500 text-white cursor-pointer'
                )}
              >
                {mutation.isPending ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Scoring…
                  </>
                ) : (
                  <>
                    <Play size={13} />
                    Run Batch Prediction
                  </>
                )}
              </button>

              {(selectedFile || result || activeError) && (
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={mutation.isPending}
                  className="px-3 py-2 rounded-md text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#161a22] dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <RotateCcw size={13} />
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Required Columns */}
        <div className="rounded-md bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-slate-600 dark:text-zinc-400 mr-1">
              Required columns:
            </span>
            {REQUIRED_COLUMNS.map((col) => (
              <span
                key={col}
                className="px-1.5 py-0.5 rounded bg-white dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 font-mono text-slate-700 dark:text-zinc-300"
              >
                {col}
              </span>
            ))}
          </div>
          <span className="text-slate-500 dark:text-zinc-500">
            Ignored: timestamp, machine_type, failure_within_24h, failure_type
          </span>
        </div>

        {mutation.isPending && (
          <div
            role="status"
            className="rounded-md border border-blue-200 dark:border-blue-500/25 bg-blue-50 dark:bg-blue-500/10 p-3.5 flex items-center gap-3 text-xs text-slate-800 dark:text-zinc-200"
          >
            <Loader2 size={16} className="animate-spin text-blue-600 dark:text-blue-400 flex-shrink-0" />
            <div>
              <p className="font-medium">Evaluating dataset…</p>
              <p className="text-slate-600 dark:text-zinc-400 mt-0.5">
                Running SimpleImputer, operating_mode encoding, and XGBoost + Isolation Forest + LSTM.
              </p>
            </div>
          </div>
        )}

        {activeError && (
          <div
            role="alert"
            className="rounded-md border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3.5 flex items-start gap-2.5 text-xs text-red-700 dark:text-red-300"
          >
            <AlertTriangle size={16} className="text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">Validation / Inference Error</p>
              <p className="mt-0.5 font-mono text-red-600 dark:text-red-200/90">{activeError}</p>
            </div>
          </div>
        )}
      </section>

      {/* Results */}
      {result && syntheticEquipment && activePrediction && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
              <span>Batch Diagnostics</span>
              <span className="text-slate-300 dark:text-zinc-700">/</span>
              <span className="text-slate-800 dark:text-zinc-200 font-medium">{result.filename}</span>
              <span className="font-mono text-slate-400 dark:text-zinc-500">
                [{syntheticEquipment.id}]
              </span>
            </div>

            <div className="flex items-center gap-2">
              {inspectedRow && (
                <button
                  type="button"
                  onClick={() => setSelectedRowIndex(null)}
                  className="text-xs bg-blue-50 hover:bg-blue-100 dark:bg-blue-500/10 dark:hover:bg-blue-500/20 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30 px-2.5 py-1 rounded-md cursor-pointer"
                >
                  Inspecting row #{inspectedRow.rowIndex} · Reset to dataset overview
                </button>
              )}
              <span className="text-xs font-mono text-slate-600 dark:text-zinc-400 bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 px-2.5 py-1 rounded-md">
                {result.rowCount.toLocaleString()} rows evaluated
              </span>
            </div>
          </div>

          {result.truncated && (
            <div className="rounded-md border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-200">
              <Info size={15} className="text-amber-600 dark:text-amber-400 flex-shrink-0" />
              <span>
                Dataset has <strong className="font-mono">{result.rowCount.toLocaleString()}</strong> rows.
                Per-row charts and table display the first{' '}
                <strong className="font-mono">{result.returnedRows}</strong> rows; summary KPIs reflect all rows.
              </span>
            </div>
          )}

          <EquipmentHeader equipment={syntheticEquipment} />

          {/* Trajectory Card */}
          <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-zinc-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Health & Anomaly Trajectory{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-zinc-400 ml-1">
                    {inspectedRow ? `(Row #${inspectedRow.rowIndex})` : `(${result.returnedRows} pts)`}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Artifact:{' '}
                  <span className="font-mono text-slate-700 dark:text-zinc-300">
                    {activePrediction.modelArtifact}
                  </span>
                  {' · '}
                  Predicted failures:{' '}
                  <span className="font-mono text-slate-800 dark:text-zinc-200">
                    {result.predictedFailures} / {result.rowCount}
                  </span>
                </p>
              </div>

              <span
                className={clsx(
                  'text-xs font-medium px-2.5 py-1 rounded-md inline-flex items-center gap-1.5 border self-start sm:self-auto',
                  statusTone === 'emerald' &&
                    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25',
                  statusTone === 'amber' &&
                    'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25',
                  statusTone === 'red' &&
                    'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25'
                )}
              >
                <span
                  className={clsx(
                    'w-1.5 h-1.5 rounded-full',
                    statusTone === 'emerald'
                      ? 'bg-emerald-500'
                      : statusTone === 'amber'
                      ? 'bg-amber-500'
                      : 'bg-red-500'
                  )}
                />
                {statusLabel}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
                <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">
                  {inspectedRow ? 'Row Health' : 'Avg Health'}
                </span>
                <span
                  className={clsx(
                    'text-2xl font-semibold font-mono tabular-nums',
                    currentScore >= 80
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : currentScore >= 60
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-red-700 dark:text-red-400'
                  )}
                >
                  {currentScore.toFixed(1)}%
                </span>
                <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-0.5">Ensemble score</p>
              </div>

              <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
                <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">
                  Composite Risk
                </span>
                <span
                  className={clsx(
                    'text-2xl font-semibold font-mono tabular-nums',
                    currentRisk <= 20
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : currentRisk <= 40
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-red-700 dark:text-red-400'
                  )}
                >
                  {currentRisk.toFixed(1)}%
                </span>
                <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-0.5">
                  {result.predictedFailures} failures ({result.failureRate}%)
                </p>
              </div>

              <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
                <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">
                  Model Accuracy
                </span>
                <span className="text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100 tabular-nums">
                  {(activePrediction.predictionConfidence * 100).toFixed(0)}%
                </span>
                <p className="text-[11px] text-slate-500 dark:text-zinc-500 mt-0.5">
                  Mean prob: {(result.summary.avgProbability * 100).toFixed(1)}%
                </p>
              </div>

              <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-3.5">
                <span className="text-xs text-slate-500 dark:text-zinc-400 block mb-1">
                  Projected RUL
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100 tabular-nums">
                    {activePrediction.rul.estimatedDays}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400">days</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-500 font-mono mt-0.5">
                  [{activePrediction.rul.lowerBound}–{activePrediction.rul.upperBound} d]
                </p>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Dataset Health & Risk Trajectory ({result.returnedRows} rows)
                </span>
                <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 bg-emerald-500 inline-block" />
                    Health (%)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 bg-red-500 inline-block" />
                    Risk (%)
                  </span>
                </div>
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trajectoryData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="csvHealthGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={isLight ? 0.18 : 0.22} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="csvRiskGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={isLight ? 0.16 : 0.2} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="time"
                      stroke={tickStroke}
                      fontSize={10}
                      tickLine={false}
                      axisLine={{ stroke: axisStroke }}
                      interval="preserveStartEnd"
                      fontFamily="'JetBrains Mono', monospace"
                    />
                    <YAxis
                      domain={[0, 100]}
                      stroke={tickStroke}
                      fontSize={10}
                      tickLine={false}
                      axisLine={{ stroke: axisStroke }}
                      ticks={[0, 20, 40, 60, 80, 100]}
                      unit="%"
                      fontFamily="'JetBrains Mono', monospace"
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const pt = payload[0].payload;
                        return (
                          <div className="bg-white dark:bg-[#161a22] border border-slate-200 dark:border-zinc-700 rounded-md p-2.5 text-xs shadow-lg">
                            <p className="text-slate-500 dark:text-zinc-400 font-mono text-[11px] mb-1.5 border-b border-slate-100 dark:border-zinc-800 pb-1">
                              Row #{pt.rowIndex} ({pt.operatingMode}) · {pt.time}
                            </p>
                            <div className="space-y-1 font-mono">
                              <p className="text-emerald-700 dark:text-emerald-400 flex justify-between gap-4">
                                <span>Health:</span>
                                <span>{pt.healthScore}%</span>
                              </p>
                              <p className="text-red-700 dark:text-red-400 flex justify-between gap-4">
                                <span>Risk:</span>
                                <span>{pt.anomalyRisk}%</span>
                              </p>
                              <p className="text-amber-700 dark:text-amber-400 flex justify-between gap-4">
                                <span>Failure Prob:</span>
                                <span>{pt.failureProbPct}%</span>
                              </p>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <ReferenceLine y={80} stroke="#059669" strokeDasharray="3 3" strokeOpacity={0.4} />
                    <ReferenceLine y={60} stroke="#d97706" strokeDasharray="3 3" strokeOpacity={0.4} />
                    <Area
                      type="monotone"
                      dataKey="healthScore"
                      stroke={isLight ? '#059669' : '#10b981'}
                      strokeWidth={1.75}
                      fillOpacity={1}
                      fill="url(#csvHealthGrad)"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="anomalyRisk"
                      stroke={isLight ? '#dc2626' : '#ef4444'}
                      strokeWidth={1.5}
                      fillOpacity={1}
                      fill="url(#csvRiskGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 flex flex-col items-center justify-center text-center">
              <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-3">
                Health Index
              </p>
              <HealthScoreCard score={currentScore} size="lg" />
              <div className="mt-4 pt-3 border-t border-slate-200 dark:border-zinc-800 w-full flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-zinc-500">Status</span>
                <span
                  className={clsx(
                    'font-medium',
                    currentScore >= 80
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : currentScore >= 60
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-red-700 dark:text-red-400'
                  )}
                >
                  {activePrediction.healthStatus ??
                    (currentScore >= 80 ? 'Healthy' : currentScore >= 60 ? 'Warning' : 'Critical')}
                </span>
              </div>
            </div>

            <RULCard rul={activePrediction.rul} isRealModel={true} />

            <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 flex flex-col justify-between">
              <p className="text-xs font-semibold text-slate-700 dark:text-zinc-300 pb-2.5 border-b border-slate-200 dark:border-zinc-800">
                Dataset Summary
              </p>
              <div className="space-y-1.5 mt-2">
                <QuickStat
                  label="Flagged Alerts"
                  value={result.alerts.length}
                  danger={result.alerts.length > 0}
                />
                <QuickStat label="Rows Analyzed" value={result.rowCount.toLocaleString()} />
                <QuickStat
                  label="Predicted Failures"
                  value={`${result.predictedFailures} (${result.failureRate}%)`}
                  danger={result.predictedFailures > 0}
                />
                <QuickStat label="Normal Rows" value={result.normalCount.toLocaleString()} />
                <QuickStat
                  label="Ignored Columns"
                  value={result.ignoredColumns.length > 0 ? result.ignoredColumns.join(', ') : 'None'}
                />
              </div>
            </div>
          </div>

          {/* Alerts */}
          <section aria-label="Active alerts">
            <div className="flex items-center gap-2 mb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Flagged Failure Alerts
              </h2>
              {result.alerts.length > 0 && (
                <span className="px-1.5 py-0.5 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400 text-[11px] font-mono rounded border border-red-200 dark:border-red-500/25">
                  {result.alerts.length}
                </span>
              )}
            </div>
            <AlertPanel alerts={result.alerts} equipmentId="CSV-DATASET" showActions={false} />
          </section>

          {/* Sensor Cards */}
          {activeSensorRow && (
            <section aria-label="Sensor telemetry array">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  CSV Sensor Snapshot
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                  {inspectedRow
                    ? `Row #${inspectedRow.rowIndex}`
                    : `Latest row (#${activeSensorRow.rowIndex})`}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {CSV_SENSOR_SPECS.map((spec) => {
                  const series = result.predictions
                    .map((r) => r.sensors[spec.key])
                    .filter((v): v is number => v !== null && !Number.isNaN(v));
                  const val =
                    activeSensorRow.sensors[spec.key] ??
                    (series.length ? series[series.length - 1] : 0);
                  const status = getSensorStatus(val, {
                    warning: spec.warningThreshold,
                    critical: spec.criticalThreshold,
                  });
                  const colors = SENSOR_STATUS_COLORS[status];
                  const sparkColor =
                    status === 'healthy' ? '#2563eb' : status === 'warning' ? '#d97706' : '#dc2626';
                  const sparkData = series.slice(-24).map((v) => ({ v }));

                  let trend: 'up' | 'down' | 'stable' = 'stable';
                  if (series.length >= 10) {
                    const prev = series.slice(-10, -5).reduce((a, b) => a + b, 0) / 5;
                    const curr = series.slice(-5).reduce((a, b) => a + b, 0) / 5;
                    if (curr > prev * 1.02) trend = 'up';
                    else if (curr < prev * 0.98) trend = 'down';
                  }
                  const TrendIcon =
                    trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;

                  return (
                    <div
                      key={spec.key}
                      className={clsx(
                        'rounded-lg border p-3.5 flex flex-col justify-between transition-colors',
                        colors.border
                      )}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-xs text-slate-500 dark:text-zinc-400 font-medium truncate">
                            {spec.label}
                          </span>
                          <TrendIcon
                            size={13}
                            className={clsx(
                              trend === 'up'
                                ? status === 'healthy'
                                  ? 'text-slate-400 dark:text-zinc-400'
                                  : 'text-red-600 dark:text-red-400'
                                : trend === 'down'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-300 dark:text-zinc-600'
                            )}
                          />
                        </div>
                        <div className="flex items-baseline gap-1 my-1">
                          <span
                            className={clsx('text-xl font-semibold font-mono tabular-nums', colors.text)}
                          >
                            {val.toFixed(spec.decimalPlaces)}
                          </span>
                          <span className="text-xs font-mono text-slate-500 dark:text-zinc-500">
                            {spec.unit}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-zinc-500 mt-1">
                          <span>W: {spec.warningThreshold}</span>
                          <span className="text-slate-300 dark:text-zinc-700">·</span>
                          <span>C: {spec.criticalThreshold}</span>
                        </div>
                      </div>

                      <div>
                        {sparkData.length > 0 && (
                          <div className="h-7 -mx-1 my-2">
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={sparkData}>
                                <Line
                                  type="monotone"
                                  dataKey="v"
                                  stroke={sparkColor}
                                  strokeWidth={1.5}
                                  dot={false}
                                  isAnimationActive={false}
                                />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>
                        )}
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-zinc-800/80 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-400 capitalize">
                            <span className={clsx('w-1.5 h-1.5 rounded-full', colors.dot)} />
                            {status}
                          </span>
                          <span className="text-slate-400 dark:text-zinc-500 font-mono">CSV</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Sensor Trend Charts */}
          <section aria-label="Sensor trend charts">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Sensor Series
              </h2>
              <button
                type="button"
                onClick={() => setShowAllCharts((v) => !v)}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 cursor-pointer"
              >
                {showAllCharts ? 'Show top 4 channels' : `Show all ${CSV_SENSOR_SPECS.length} channels`}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {visibleCharts.map((spec) => {
                const values = result.predictions
                  .map((r) => r.sensors[spec.key])
                  .filter((v): v is number => v !== null && !Number.isNaN(v));
                const cur = values.length ? values[values.length - 1] : 0;
                const avg = values.length
                  ? +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)
                  : 0;
                const min = values.length ? +Math.min(...values).toFixed(2) : 0;
                const max = values.length ? +Math.max(...values).toFixed(2) : 0;
                const strokeColor =
                  cur >= spec.criticalThreshold
                    ? isLight ? '#dc2626' : '#ef4444'
                    : cur >= spec.warningThreshold
                    ? isLight ? '#d97706' : '#f59e0b'
                    : isLight ? '#2563eb' : '#3b82f6';

                const chartRows = result.predictions.map((r) => ({
                  displayTime: r.timestamp
                    ? r.timestamp.slice(11, 19) || `#${r.rowIndex}`
                    : `#${r.rowIndex}`,
                  value: r.sensors[spec.key],
                }));

                return (
                  <div
                    key={spec.key}
                    className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4"
                  >
                    <div className="mb-3">
                      <h3 className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                        {spec.label}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                        Cur{' '}
                        <span className="text-slate-900 dark:text-zinc-100 font-medium">
                          {cur.toFixed(spec.decimalPlaces)} {spec.unit}
                        </span>
                        {' · '}Avg {avg}
                        {' · '}Min {min}
                        {' · '}Max {max}
                      </p>
                    </div>

                    <div className="h-44">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartRows} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                          <XAxis
                            dataKey="displayTime"
                            tick={{ fontSize: 10, fill: tickStroke }}
                            tickLine={false}
                            axisLine={{ stroke: axisStroke }}
                            interval="preserveStartEnd"
                          />
                          <YAxis
                            tick={{ fontSize: 10, fill: tickStroke }}
                            tickLine={false}
                            axisLine={{ stroke: axisStroke }}
                            width={48}
                            tickFormatter={(v) => `${v}${spec.unit ? ` ${spec.unit}` : ''}`}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: isLight ? '#ffffff' : '#161a22',
                              border: `1px solid ${isLight ? '#cbd5e1' : '#27272a'}`,
                              borderRadius: '6px',
                              fontSize: 12,
                            }}
                            labelStyle={{ color: isLight ? '#475569' : '#a1a1aa' }}
                            itemStyle={{ color: isLight ? '#0f172a' : '#f4f4f5' }}
                            formatter={(v: unknown) => [`${v ?? 'imputed'} ${spec.unit}`, spec.label]}
                          />
                          <ReferenceLine
                            y={spec.warningThreshold}
                            stroke="#d97706"
                            strokeDasharray="4 4"
                            strokeWidth={1}
                            strokeOpacity={0.65}
                            label={{ value: 'Warn', position: 'insideTopRight', fontSize: 10, fill: '#d97706' }}
                          />
                          <ReferenceLine
                            y={spec.criticalThreshold}
                            stroke="#dc2626"
                            strokeDasharray="4 4"
                            strokeWidth={1}
                            strokeOpacity={0.65}
                            label={{ value: 'Crit', position: 'insideTopRight', fontSize: 10, fill: '#dc2626' }}
                          />
                          <Line
                            type="monotone"
                            dataKey="value"
                            stroke={strokeColor}
                            strokeWidth={1.75}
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

          {/* Fault Diagnostics */}
          <section aria-label="Anomaly detection and fault diagnosis">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-3">
              ML Diagnostics
            </h2>
            <PredictionPanel prediction={activePrediction} />
          </section>

          {/* Per-Row Table & Mode Breakdown */}
          <section aria-label="Per-row CSV predictions" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Per-Row Predictions
              </h2>
              <span className="text-xs text-slate-500 dark:text-zinc-500">
                Select any row to inspect above
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4 lg:col-span-4">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-4">
                  By Operating Mode
                </h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={result.summary.operatingModeBreakdown}
                      margin={{ top: 5, right: 8, left: -20, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis dataKey="mode" tick={{ fontSize: 10, fill: tickStroke }} />
                      <YAxis tick={{ fontSize: 10, fill: tickStroke }} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isLight ? '#ffffff' : '#161a22',
                          border: `1px solid ${isLight ? '#cbd5e1' : '#27272a'}`,
                          borderRadius: '6px',
                          fontSize: 12,
                        }}
                        labelStyle={{ color: isLight ? '#475569' : '#a1a1aa' }}
                        itemStyle={{ color: isLight ? '#0f172a' : '#f4f4f5' }}
                      />
                      <Legend />
                      <Bar dataKey="normal" stackId="a" name="Normal" fill="#10b981" isAnimationActive={false} />
                      <Bar
                        dataKey="failures"
                        stackId="a"
                        name="Failures"
                        fill="#ef4444"
                        radius={[3, 3, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4 space-y-3 lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Row Predictions ({filteredRows.length} / {result.returnedRows})
                  </h3>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search
                        size={13}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                      />
                      <input
                        type="search"
                        value={rowSearch}
                        onChange={(e) => setRowSearch(e.target.value)}
                        placeholder="Filter row, mode, rule…"
                        className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 rounded-md pl-8 pr-3 py-1 text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="flex bg-slate-100 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-0.5 text-[11px]">
                      {(['all', 'failures', 'normal'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setRowFilter(tab)}
                          className={clsx(
                            'px-2.5 py-1 rounded capitalize transition-colors cursor-pointer',
                            rowFilter === tab
                              ? 'bg-white text-slate-900 shadow-xs font-medium dark:bg-zinc-800 dark:text-zinc-100'
                              : 'text-slate-500 hover:text-slate-800 dark:text-zinc-500 dark:hover:text-zinc-300'
                          )}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[340px] overflow-y-auto rounded-md border border-slate-200 dark:border-zinc-800">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-[#161a22] sticky top-0 z-10 border-b border-slate-200 dark:border-zinc-800 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                      <tr>
                        <th className="py-2 px-3">Row</th>
                        <th className="py-2 px-3">Mode</th>
                        <th className="py-2 px-3">Health</th>
                        <th className="py-2 px-3">Prob</th>
                        <th className="py-2 px-3">Prediction</th>
                        <th className="py-2 px-3">Decision Rule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/70 font-mono">
                      {filteredRows.map((row) => {
                        const isSelected = selectedRowIndex === row.rowIndex;
                        return (
                          <tr
                            key={row.rowIndex}
                            onClick={() => setSelectedRowIndex(isSelected ? null : row.rowIndex)}
                            className={clsx(
                              'cursor-pointer transition-colors',
                              isSelected
                                ? 'bg-blue-50 dark:bg-blue-500/15'
                                : row.predictedFailure === 1
                                ? 'bg-red-50/70 hover:bg-red-50 dark:bg-red-500/5 dark:hover:bg-red-500/10'
                                : 'hover:bg-slate-50 dark:hover:bg-zinc-800/40'
                            )}
                          >
                            <td className="py-2 px-3 text-slate-700 dark:text-zinc-300">
                              #{row.rowIndex}
                              {row.timestamp && (
                                <span className="block text-[10px] text-slate-400 dark:text-zinc-500">
                                  {row.timestamp.slice(0, 19).replace('T', ' ')}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 text-[11px]">
                                {row.operatingMode}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <span
                                className={clsx(
                                  'font-medium tabular-nums',
                                  row.healthScore >= 80
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : row.healthScore >= 60
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-red-700 dark:text-red-400'
                                )}
                              >
                                {row.healthScore.toFixed(1)}%
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-700 dark:text-zinc-200 tabular-nums">
                              {(row.probability * 100).toFixed(1)}%
                            </td>
                            <td className="py-2 px-3">
                              {row.predictedFailure === 1 ? (
                                <span className="px-2 py-0.5 rounded bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-500/25 text-[11px] font-sans font-medium">
                                  Failure
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/25 text-[11px] font-sans font-medium">
                                  Normal
                                </span>
                              )}
                            </td>
                            <td
                              className="py-2 px-3 text-[11px] text-slate-600 dark:text-zinc-400 font-sans max-w-xs truncate"
                              title={row.decisionRule}
                            >
                              {row.decisionRule}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400 dark:text-zinc-500 font-sans">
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

function QuickStat({
  label,
  value,
  danger,
}: {
  label: string;
  value: string | number;
  danger?: boolean;
}) {
  return (
    <div className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-zinc-800/60 last:border-0 gap-3">
      <span className="text-slate-500 dark:text-zinc-400 flex-shrink-0">{label}</span>
      <span
        className={clsx(
          'font-mono font-medium tabular-nums text-right truncate',
          danger ? 'text-red-700 dark:text-red-400' : 'text-slate-800 dark:text-zinc-200'
        )}
      >
        {value}
      </span>
    </div>
  );
}

export default CustomDatasetUpload;
