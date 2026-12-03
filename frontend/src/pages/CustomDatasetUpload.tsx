import React, { useState, useMemo, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AreaChart, Area, LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
  ResponsiveContainer, Legend, Cell,
} from 'recharts';
import {
  Upload, FileSpreadsheet, Play, AlertTriangle, CheckCircle2,
  XCircle, Activity, Cpu, Zap, Layers, ShieldCheck,
  Download, Loader2, Info, Search, RotateCcw,
} from 'lucide-react';
import { clsx } from 'clsx';
import {
  predictCsvDataset,
  type CsvPredictionResponse,
  type CsvRowPrediction,
} from '../services/mlApi';

const MODEL_OPTIONS = [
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

const SENSOR_CHART_SPECS: Array<{
  key: keyof CsvRowPrediction['sensors'];
  label: string;
  unit: string;
  color: string;
  warn?: number;
  crit?: number;
}> = [
  { key: 'vibration_rms', label: 'Vibration RMS', unit: 'mm/s', color: '#60a5fa', warn: 4.0, crit: 6.0 },
  { key: 'temperature_motor', label: 'Motor Temperature', unit: '°C', color: '#f59e0b', warn: 70, crit: 85 },
  { key: 'current_phase_avg', label: 'Phase Current Avg', unit: 'A', color: '#a78bfa', warn: 24, crit: 30 },
  { key: 'pressure_level', label: 'Pressure Level', unit: 'bar', color: '#34d399' },
  { key: 'rpm', label: 'Operating Speed', unit: 'RPM', color: '#38bdf8' },
  { key: 'ambient_temp', label: 'Ambient Temperature', unit: '°C', color: '#fb7185' },
];

const STATUS_BAR_COLORS: Record<string, string> = {
  Healthy: '#10b981',
  Warning: '#f59e0b',
  Degrading: '#f97316',
  Critical: '#ef4444',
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

export function CustomDatasetUpload(): React.ReactElement {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [equipmentType, setEquipmentType] = useState<string>('pump');
  const [dragOver, setDragOver] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [rowFilter, setRowFilter] = useState<'all' | 'failures' | 'normal'>('all');
  const [rowSearch, setRowSearch] = useState('');
  const [showAllSensors, setShowAllSensors] = useState(false);

  const mutation = useMutation<CsvPredictionResponse, Error, { file: File; equipmentType: string }>({
    mutationFn: ({ file, equipmentType: eqType }) => predictCsvDataset(file, eqType),
  });

  const result = mutation.data ?? null;
  const activeError = clientError || mutation.error?.message || null;

  function validateAndSetFile(file: File | null) {
    setClientError(null);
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

  // Transform returned rows for Recharts visualizations
  const trajectoryData = useMemo(() => {
    if (!result) return [];
    return result.predictions.map((row) => ({
      label: row.timestamp ? row.timestamp.slice(11, 19) || `#${row.rowIndex}` : `#${row.rowIndex}`,
      rowIndex: row.rowIndex,
      healthScore: row.healthScore,
      failureProbabilityPct: Math.round(row.probability * 1000) / 10,
      anomalyRisk: row.signals.isolationForest.anomalyRisk,
      xgbRisk: row.signals.xgboost.riskScore,
      lstmPct: Math.round(row.signals.lstm.probability * 1000) / 10,
      predictedFailure: row.predictedFailure,
      operatingMode: row.operatingMode,
    }));
  }, [result]);

  const statusChartData = useMemo(() => {
    if (!result) return [];
    return Object.entries(result.summary.healthStatusCounts).map(([status, count]) => ({
      status,
      count,
      fill: STATUS_BAR_COLORS[status] ?? '#60a5fa',
    }));
  }, [result]);

  const signalAverages = useMemo(() => {
    if (!result || result.predictions.length === 0) {
      return { xgbAvg: 0, isoAvg: 0, lstmAvg: 0, xgbTriggered: 0, isoTriggered: 0, lstmTriggered: 0 };
    }
    const rows = result.predictions;
    const n = rows.length;
    return {
      xgbAvg: Math.round((rows.reduce((s, r) => s + r.signals.xgboost.riskScore, 0) / n) * 10) / 10,
      isoAvg: Math.round((rows.reduce((s, r) => s + r.signals.isolationForest.anomalyRisk, 0) / n) * 10) / 10,
      lstmAvg: Math.round((rows.reduce((s, r) => s + r.signals.lstm.probability * 100, 0) / n) * 10) / 10,
      xgbTriggered: rows.filter((r) => r.signals.xgboost.triggered).length,
      isoTriggered: rows.filter((r) => r.signals.isolationForest.triggered).length,
      lstmTriggered: rows.filter((r) => r.signals.lstm.triggered).length,
    };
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

  const visibleSensorSpecs = showAllSensors ? SENSOR_CHART_SPECS : SENSOR_CHART_SPECS.slice(0, 4);

  return (
    <div className="space-y-6">
      {/* ─── 1. Page Header Banner ─────────────────────────────────────────── */}
      <section className="industrial-card rounded-2xl p-5 border border-slate-800/90 shadow-2xl relative overflow-hidden">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shadow-lg shadow-indigo-500/10">
              <FileSpreadsheet size={20} className="text-indigo-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base md:text-lg font-bold text-slate-100 tracking-tight">
                  Upload Custom Dataset — Batch ML Inference
                </h1>
                <span className="px-2 py-0.5 text-[10px] font-bold font-mono bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 rounded">
                  TRAINED PIPELINE · CAPPED AT 500 ROWS
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Upload telemetry CSV logs to run the trained imputer, operating-mode encoder, and tri-signal ML models with visual diagnostics.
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
      </section>

      {/* ─── 2. Upload Controls & Schema Validation Card ───────────────────── */}
      <section className="industrial-card rounded-2xl p-5 md:p-6 border border-slate-800/90 shadow-xl space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: File Picker & Drop Zone */}
          <div className="lg:col-span-7 space-y-3">
            <label
              htmlFor="csv-file-input"
              className="block text-xs font-mono font-bold uppercase tracking-wider text-slate-300"
            >
              1. Select Telemetry CSV File (.csv only)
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
                'rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-all',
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

              <Upload
                size={28}
                className={clsx(
                  'mx-auto mb-2.5',
                  selectedFile ? 'text-emerald-400' : 'text-slate-400',
                )}
              />

              {selectedFile ? (
                <div className="space-y-1">
                  <p className="text-sm font-bold text-emerald-300 font-mono">{selectedFile.name}</p>
                  <p className="text-xs text-slate-400 font-mono">
                    {(selectedFile.size / 1024).toFixed(1)} KB · Ready for ML inference (click to replace)
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-200">
                    Click to browse or drag & drop your <span className="text-cyan-400 font-mono">.csv</span> file
                  </p>
                  <p className="text-xs text-slate-500">
                    Maximum 500 prediction rows returned per response
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right: Target Model & Predict Action */}
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label
                htmlFor="csv-model-select"
                className="block text-xs font-mono font-bold uppercase tracking-wider text-slate-300 mb-2"
              >
                2. Target Trained ML Model
              </label>
              <select
                id="csv-model-select"
                value={equipmentType}
                onChange={(e) => setEquipmentType(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700/80 text-slate-200 text-xs font-medium rounded-lg px-3 py-2.5 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-400 mt-1.5">
                {MODEL_OPTIONS.find((m) => m.value === equipmentType)?.desc}
              </p>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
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
                  aria-label="Reset upload"
                >
                  <RotateCcw size={13} />
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Required / Ignored Columns Guide */}
        <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 p-3.5 flex flex-wrap items-center justify-between gap-3 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono font-bold text-slate-400 uppercase mr-1">Required Columns:</span>
            {REQUIRED_COLUMNS.map((col) => (
              <span
                key={col}
                className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700/80 font-mono text-cyan-300"
              >
                {col}
              </span>
            ))}
          </div>
          <span className="text-slate-500 font-mono">
            Extra columns (timestamp, machine_type, failure_within_24h, failure_type) are safely ignored.
          </span>
        </div>

        {/* Loading Progress State */}
        {mutation.isPending && (
          <div
            role="status"
            className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 flex items-center gap-3 text-xs text-blue-200"
          >
            <Loader2 size={18} className="animate-spin text-blue-400 flex-shrink-0" />
            <div>
              <p className="font-bold">Preprocessing & Evaluating Dataset…</p>
              <p className="text-blue-300/80 mt-0.5">
                Applying trained SimpleImputer, operating_mode encoding, and running XGBoost + Isolation Forest + LSTM inference.
              </p>
            </div>
          </div>
        )}

        {/* Error Alert */}
        {activeError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex items-start gap-3 text-xs text-rose-200"
          >
            <AlertTriangle size={18} className="text-rose-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-rose-300 uppercase tracking-wider">Validation / Inference Error</p>
              <p className="mt-1 font-mono text-rose-200">{activeError}</p>
            </div>
          </div>
        )}
      </section>

      {/* ─── 3. Batch Prediction Results & Graphs ──────────────────────────── */}
      {result && (
        <div className="space-y-6">
          {/* Truncation Notice */}
          {result.truncated && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-200">
              <Info size={16} className="text-amber-400 flex-shrink-0" />
              <span>
                Dataset contains <strong className="font-mono">{result.rowCount.toLocaleString()}</strong> rows.
                Per-row predictions and charts below show the first <strong className="font-mono">{result.returnedRows}</strong> rows (response cap: {result.maxRowsCap}), while summary totals reflect all {result.rowCount.toLocaleString()} rows.
              </span>
            </div>
          )}

          {/* KPI Summary Cards */}
          <section aria-label="CSV prediction summary KPIs" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="industrial-card rounded-xl p-4 border border-slate-800/80">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Rows Analyzed</span>
                <FileSpreadsheet size={15} className="text-blue-400" />
              </div>
              <p className="text-3xl font-black font-mono text-blue-400 tabular-nums">{result.rowCount}</p>
              <p className="text-[11px] text-slate-400 mt-1 truncate font-mono">{result.filename}</p>
            </div>

            <div className="industrial-card rounded-xl p-4 border border-slate-800/80">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Predicted Failures</span>
                {result.predictedFailures > 0 ? (
                  <XCircle size={15} className="text-rose-400" />
                ) : (
                  <CheckCircle2 size={15} className="text-emerald-400" />
                )}
              </div>
              <div className="flex items-baseline gap-2">
                <p
                  className={clsx(
                    'text-3xl font-black font-mono tabular-nums',
                    result.predictedFailures > 0 ? 'text-rose-400' : 'text-emerald-400',
                  )}
                >
                  {result.predictedFailures}
                </p>
                <span className="text-xs font-mono text-slate-400">({result.failureRate}%)</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1 font-mono">
                {result.normalCount} normal · {result.equipmentType}
              </p>
            </div>

            <div className="industrial-card rounded-xl p-4 border border-slate-800/80">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Avg Health Index</span>
                <Activity size={15} className="text-emerald-400" />
              </div>
              <p
                className={clsx(
                  'text-3xl font-black font-mono tabular-nums',
                  result.summary.avgHealthScore >= 80
                    ? 'text-emerald-400'
                    : result.summary.avgHealthScore >= 60
                    ? 'text-amber-400'
                    : 'text-rose-400',
                )}
              >
                {result.summary.avgHealthScore.toFixed(1)}%
              </p>
              <p className="text-[11px] text-slate-400 mt-1">Mean composite ML health</p>
            </div>

            <div className="industrial-card rounded-xl p-4 border border-slate-800/80">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Avg Failure Prob / Risk</span>
                <ShieldCheck size={15} className="text-indigo-400" />
              </div>
              <div className="flex items-baseline gap-2">
                <p className="text-3xl font-black font-mono text-indigo-400 tabular-nums">
                  {(result.summary.avgProbability * 100).toFixed(1)}%
                </p>
                <span className="text-xs font-mono text-slate-400">
                  Iso: {result.summary.avgAnomalyRisk.toFixed(1)}%
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                {result.ignoredColumns.length > 0
                  ? `Ignored ${result.ignoredColumns.length} extra col(s)`
                  : 'No extra columns'}
              </p>
            </div>
          </section>

          {/* ─── Main ML Health & Failure Risk Trajectory Graph ─────────────── */}
          <section className="industrial-card rounded-2xl p-5 md:p-6 border border-slate-800/90 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Cpu size={16} className="text-blue-400" />
                <h2 className="text-xs md:text-sm font-bold text-slate-100 uppercase tracking-wider">
                  Dataset ML Health Index & Failure Probability Trajectory
                </h2>
              </div>
              <div className="flex items-center gap-5 text-xs font-mono">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-1.5 rounded-full bg-emerald-400" />
                  <span className="text-slate-300">Health Index (%)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-1.5 rounded-full bg-rose-400" />
                  <span className="text-slate-300">Failure Probability (%)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-1.5 rounded-full bg-amber-400" />
                  <span className="text-slate-300">Anomaly Risk (%)</span>
                </div>
              </div>
            </div>

            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trajectoryData} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="csvHealthGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="csvProbGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis
                    dataKey="label"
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
                        <div className="bg-[#0b101d] border border-slate-700 rounded-xl p-3 shadow-2xl text-xs font-mono">
                          <p className="text-slate-300 border-b border-slate-800 pb-1 mb-2">
                            Row #{pt.rowIndex} ({pt.label}) · Mode: <span className="text-cyan-300">{pt.operatingMode}</span>
                          </p>
                          <div className="space-y-1">
                            <p className="text-emerald-400 flex justify-between gap-4">
                              <span>Health Index:</span>
                              <span>{pt.healthScore}%</span>
                            </p>
                            <p className="text-rose-400 flex justify-between gap-4">
                              <span>Failure Prob:</span>
                              <span>{pt.failureProbabilityPct}%</span>
                            </p>
                            <p className="text-amber-400 flex justify-between gap-4">
                              <span>Anomaly Risk:</span>
                              <span>{pt.anomalyRisk}%</span>
                            </p>
                            <p className={pt.predictedFailure === 1 ? 'text-rose-300 font-bold pt-1' : 'text-emerald-300 font-bold pt-1'}>
                              Prediction: {pt.predictedFailure === 1 ? 'FAILURE (1)' : 'NORMAL (0)'}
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
                    dataKey="failureProbabilityPct"
                    stroke="#f43f5e"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#csvProbGrad)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="anomalyRisk"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    fillOpacity={0}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* Tri-Signal Consensus Cards */}
            <div className="mt-5 pt-4 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
              <div className="industrial-card rounded-xl p-3 border border-slate-800">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="font-bold text-[11px] uppercase flex items-center gap-1.5">
                    <Zap size={13} className="text-amber-400" />
                    1. XGBoost Mean Risk
                  </span>
                  <span className="font-mono text-amber-300 font-bold">{signalAverages.xgbAvg}%</span>
                </div>
                <p className="text-[11px] text-slate-400 font-mono">
                  Triggered in <strong className="text-slate-200">{signalAverages.xgbTriggered}</strong> / {result.returnedRows} rows
                </p>
              </div>

              <div className="industrial-card rounded-xl p-3 border border-slate-800">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="font-bold text-[11px] uppercase flex items-center gap-1.5">
                    <Activity size={13} className="text-cyan-400" />
                    2. IsoForest Mean Anomaly
                  </span>
                  <span className="font-mono text-cyan-300 font-bold">{signalAverages.isoAvg}%</span>
                </div>
                <p className="text-[11px] text-slate-400 font-mono">
                  Outliers in <strong className="text-slate-200">{signalAverages.isoTriggered}</strong> / {result.returnedRows} rows
                </p>
              </div>

              <div className="industrial-card rounded-xl p-3 border border-slate-800">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="font-bold text-[11px] uppercase flex items-center gap-1.5">
                    <Layers size={13} className="text-purple-400" />
                    3. LSTM Temporal Mean
                  </span>
                  <span className="font-mono text-purple-300 font-bold">{signalAverages.lstmAvg}%</span>
                </div>
                <p className="text-[11px] text-slate-400 font-mono">
                  Sequence warnings in <strong className="text-slate-200">{signalAverages.lstmTriggered}</strong> / {result.returnedRows} rows
                </p>
              </div>
            </div>
          </section>

          {/* ─── Tri-Signal Trajectory + Distributions ─────────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Tri-Signal Line Chart */}
            <div className="industrial-card rounded-2xl border border-slate-800/80 p-5 shadow-lg lg:col-span-6">
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200 mb-4">
                Tri-Signal Model Outputs Across Rows (%)
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trajectoryData} margin={{ top: 5, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} interval="preserveStartEnd" />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#64748b' }} unit="%" />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '8px', fontSize: 12 }}
                    />
                    <Legend />
                    <Line type="monotone" dataKey="xgbRisk" name="XGBoost Risk %" stroke="#f59e0b" strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="anomalyRisk" name="IsoForest Anomaly %" stroke="#22d3ee" strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="lstmPct" name="LSTM Prob %" stroke="#a855f7" strokeWidth={2} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Health Status & Operating Mode Breakdown */}
            <div className="industrial-card rounded-2xl border border-slate-800/80 p-5 shadow-lg lg:col-span-3">
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200 mb-4">
                Health Status Distribution
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusChartData} margin={{ top: 5, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis dataKey="status" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '8px', fontSize: 12 }}
                    />
                    <Bar dataKey="count" name="Rows" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                      {statusChartData.map((entry) => (
                        <Cell key={entry.status} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Operating Mode Breakdown */}
            <div className="industrial-card rounded-2xl border border-slate-800/80 p-5 shadow-lg lg:col-span-3">
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200 mb-4">
                By Operating Mode
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={result.summary.operatingModeBreakdown} margin={{ top: 5, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis dataKey="mode" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '8px', fontSize: 12 }}
                    />
                    <Legend />
                    <Bar dataKey="normal" stackId="a" name="Normal" fill="#10b981" isAnimationActive={false} />
                    <Bar dataKey="failures" stackId="a" name="Failures" fill="#ef4444" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* ─── Uploaded Sensor Telemetry Charts (matching SensorChart) ───── */}
          <section aria-label="Uploaded sensor channel graphs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-cyan-400 font-bold">// TELEMETRY</span>
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                  Uploaded Sensor Channel Trends
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAllSensors((v) => !v)}
                className="text-xs font-mono text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                {showAllSensors ? 'Show Top 4 Channels' : `Show All ${SENSOR_CHART_SPECS.length} Channels`}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {visibleSensorSpecs.map((spec) => {
                const values = result.predictions
                  .map((r) => r.sensors[spec.key])
                  .filter((v): v is number => v !== null && !Number.isNaN(v));
                const avg = values.length ? (values.reduce((a, b) => a + b, 0) / values.length).toFixed(2) : '--';
                const min = values.length ? Math.min(...values).toFixed(2) : '--';
                const max = values.length ? Math.max(...values).toFixed(2) : '--';

                const chartRows = result.predictions.map((r) => ({
                  label: r.timestamp ? r.timestamp.slice(11, 19) || `#${r.rowIndex}` : `#${r.rowIndex}`,
                  value: r.sensors[spec.key],
                }));

                return (
                  <div key={spec.key} className="industrial-card rounded-2xl border border-slate-800/80 p-5 shadow-lg">
                    <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                            {spec.label}
                          </h3>
                          <span className="text-[10px] font-mono text-cyan-400 bg-cyan-950/40 border border-cyan-800/50 rounded px-1.5 py-0.2">
                            CSV INPUT
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-400 mt-1">
                          AVG: <span className="text-slate-200">{avg} {spec.unit}</span>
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
                            dataKey="label"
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
                            contentStyle={{
                              backgroundColor: '#0f172a',
                              border: '1px solid #334155',
                              borderRadius: '8px',
                              fontSize: 12,
                            }}
                            formatter={(v: any) => [`${v ?? 'imputed'} ${spec.unit}`, spec.label]}
                          />
                          {spec.warn !== undefined && (
                            <ReferenceLine
                              y={spec.warn}
                              stroke="#fbbf24"
                              strokeDasharray="4 4"
                              strokeWidth={1}
                              label={{ value: 'Warn', position: 'insideTopRight', fontSize: 10, fill: '#fbbf24' }}
                            />
                          )}
                          {spec.crit !== undefined && (
                            <ReferenceLine
                              y={spec.crit}
                              stroke="#f87171"
                              strokeDasharray="4 4"
                              strokeWidth={1}
                              label={{ value: 'Crit', position: 'insideTopRight', fontSize: 10, fill: '#f87171' }}
                            />
                          )}
                          <Line
                            type="monotone"
                            dataKey="value"
                            stroke={spec.color}
                            strokeWidth={2}
                            dot={false}
                            connectNulls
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

          {/* ─── Per-Row Predictions Table ─────────────────────────────────── */}
          <section className="industrial-card rounded-2xl border border-slate-800/90 p-5 shadow-xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200">
                  Per-Row ML Predictions ({filteredRows.length} shown)
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Every row scored through trained imputer + operating_mode encoding + tri-signal fusion
                </p>
              </div>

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

            <div className="overflow-x-auto max-h-[420px] overflow-y-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800 text-[10px] font-mono uppercase text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3">Row</th>
                    <th className="py-2.5 px-3">Mode</th>
                    <th className="py-2.5 px-3">Vib</th>
                    <th className="py-2.5 px-3">Temp</th>
                    <th className="py-2.5 px-3">Curr</th>
                    <th className="py-2.5 px-3">Press</th>
                    <th className="py-2.5 px-3">RPM</th>
                    <th className="py-2.5 px-3">Health</th>
                    <th className="py-2.5 px-3">Prob</th>
                    <th className="py-2.5 px-3">Prediction</th>
                    <th className="py-2.5 px-3">Decision Rule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {filteredRows.map((row) => (
                    <tr
                      key={row.rowIndex}
                      className={clsx(
                        'hover:bg-slate-900/60 transition-colors',
                        row.predictedFailure === 1 && 'bg-rose-950/15',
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
                      <td className="py-2 px-3 text-slate-300">{row.sensors.vibration_rms ?? <span className="text-amber-400">imp</span>}</td>
                      <td className="py-2 px-3 text-slate-300">{row.sensors.temperature_motor ?? <span className="text-amber-400">imp</span>}</td>
                      <td className="py-2 px-3 text-slate-300">{row.sensors.current_phase_avg ?? <span className="text-amber-400">imp</span>}</td>
                      <td className="py-2 px-3 text-slate-300">{row.sensors.pressure_level ?? <span className="text-amber-400">imp</span>}</td>
                      <td className="py-2 px-3 text-slate-300">{row.sensors.rpm ?? <span className="text-amber-400">imp</span>}</td>
                      <td className="py-2 px-3">
                        <span
                          className={clsx(
                            'font-bold',
                            row.healthScore >= 80
                              ? 'text-emerald-400'
                              : row.healthScore >= 60
                              ? 'text-amber-400'
                              : 'text-rose-400',
                          )}
                        >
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
                  ))}
                  {filteredRows.length === 0 && (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-slate-500 font-sans">
                        No rows match the active filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default CustomDatasetUpload;
