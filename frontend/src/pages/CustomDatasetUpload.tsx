import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Upload,
} from 'lucide-react';
import {
  fetchMlStatus,
  predictCsvDataset,
  type CsvPredictionResponse,
  type CsvRowPrediction,
} from '../services/mlApi';
import { getChartPalette, getSeriesColorForKey } from '../config/theme';
import { useAppStore } from '../store/appStore';
import { parseSensorTimestamp, formatTimestampUtc } from '../utils/chartData';
import { sanitizeErrorMessage } from '../utils/errorSanitizer';
import {
  CSV_SIZE_CONFIG_WARNING,
  formatFileSize,
  MAX_CSV_FILE_MB,
  REQUIRED_CSV_COLUMNS,
  serializeCsvRow,
  validateCsvFileBeforeUpload,
  type CsvValidationResult,
} from '../utils/csvValidation';
import { RULCard } from '../components/shared/RULCard';
import { AlertPanel } from '../components/shared/AlertPanel';
import { PredictionPanel } from '../components/shared/PredictionPanel';
import { Card, MetricCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/Table';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/Tabs';
import type { EquipmentType } from '../types';

// Only equipment services implementing predict_batch in ml_inference.py accept CSV batch uploads.
// robotic_arm implements single-observation predict() only and must not be exposed as CSV-ready.
const CSV_BATCH_SUPPORTED_TYPES = new Set<EquipmentType>([
  'pump',
  'cnc_machine',
  'compressor',
]);

const EQUIPMENT_TYPE_OPTIONS: Array<{ value: EquipmentType; label: string }> = [
  { value: 'pump', label: 'Centrifugal pump' },
  { value: 'cnc_machine', label: 'CNC machine' },
  { value: 'compressor', label: 'Compressor' },
  { value: 'robotic_arm', label: 'Robotic arm' },
  { value: 'electric_motor', label: 'Electric motor' },
];

interface CsvSensorSpec {
  key: keyof CsvRowPrediction['sensors'];
  label: string;
  unit: string;
  decimalPlaces: number;
}

const CSV_SENSOR_SPECS: CsvSensorSpec[] = [
  { key: 'vibration_rms', label: 'Vibration RMS', unit: 'mm/s', decimalPlaces: 2 },
  { key: 'temperature_motor', label: 'Motor Temp', unit: '°C', decimalPlaces: 1 },
  { key: 'current_phase_avg', label: 'Phase Current', unit: 'A', decimalPlaces: 1 },
  { key: 'pressure_level', label: 'Pressure', unit: 'bar', decimalPlaces: 2 },
  { key: 'rpm', label: 'Speed', unit: 'RPM', decimalPlaces: 0 },
  { key: 'ambient_temp', label: 'Ambient Temp', unit: '°C', decimalPlaces: 1 },
  { key: 'hours_since_maintenance', label: 'Hours Since Service', unit: 'hrs', decimalPlaces: 0 },
];

function generateSampleCsv(equipmentType: string): string {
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
    const ftype = label ? 'degradation_sample' : 'none';

    rows.push(
      `${ts},${equipmentType},${vib},${temp},${curr},${pres},${rpm},${amb},${hrs},${mode},${label},${ftype}`,
    );
  }
  return rows.join('\n');
}

function formatCsvValue(val: number | null | undefined, unit: string, decimalPlaces: number): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 'Unavailable';
  return `${val.toFixed(decimalPlaces)} ${unit}`;
}

export function CustomDatasetUpload(): React.ReactElement {
  const theme = useAppStore((s) => s.theme);
  const palette = useMemo(() => getChartPalette(theme), [theme]);
  const isDark = theme === 'dark';

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const validationSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const [equipmentType, setEquipmentType] = useState<EquipmentType>('pump');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [validatingFile, setValidatingFile] = useState(false);
  const [validation, setValidation] = useState<CsvValidationResult | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<CsvPredictionResponse | null>(null);

  const [rowFilter, setRowFilter] = useState<'all' | 'failures' | 'normal'>('all');
  const [rowSearch, setRowSearch] = useState('');
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [selectedChartSensor, setSelectedChartSensor] =
    useState<keyof CsvRowPrediction['sensors']>('vibration_rms');

  const { data: mlStatus, error: mlStatusError } = useQuery({
    queryKey: ['mlStatus'],
    queryFn: ({ signal }) => fetchMlStatus(signal),
    staleTime: 30_000,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      validationSeqRef.current += 1;
      requestSeqRef.current += 1;
      activeAbortRef.current?.abort();
    };
  }, []);

  const selectedModelStatus = mlStatus?.models?.[equipmentType];
  const supportsBatchCsv = CSV_BATCH_SUPPORTED_TYPES.has(equipmentType);
  const isModelBlocked = !supportsBatchCsv || Boolean(selectedModelStatus && !selectedModelStatus.available);

  const cancelPendingRequest = () => {
    requestSeqRef.current += 1;
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    setIsSubmitting(false);
  };

  async function handleSelectFile(file: File | null) {
    cancelPendingRequest();
    const valSeq = ++validationSeqRef.current;
    setSubmitError(null);
    setResult(null);
    setSelectedRowIndex(null);
    setValidation(null);

    if (!file) {
      setSelectedFile(null);
      setValidatingFile(false);
      return;
    }

    setSelectedFile(file);
    setValidatingFile(true);
    try {
      const checkResult = await validateCsvFileBeforeUpload(file);
      if (!mountedRef.current || validationSeqRef.current !== valSeq) return;
      setValidation(checkResult);
    } catch (err) {
      if (!mountedRef.current || validationSeqRef.current !== valSeq) return;
      setValidation({
        valid: false,
        errors: [sanitizeErrorMessage(err, 'Unable to inspect selected CSV file.')],
        warnings: [],
        headers: [],
        duplicateHeaders: [],
        ignoredColumns: [],
        missingColumns: [],
        encoding: null,
        bomDetected: false,
        scannedDataRows: 0,
        missingNumericCellsInScan: 0,
        malformedRowNumbers: [],
        fullyScanned: false,
        truncatedMidRecord: false,
        truncatedByRecordCap: false,
      });
    } finally {
      if (mountedRef.current && validationSeqRef.current === valSeq) {
        setValidatingFile(false);
      }
    }
  }

  function handleEquipmentTypeChange(nextType: EquipmentType) {
    cancelPendingRequest();
    setEquipmentType(nextType);
    setSubmitError(null);
    setResult(null);
    setSelectedRowIndex(null);
  }

  function handleReset() {
    cancelPendingRequest();
    validationSeqRef.current += 1;
    setValidatingFile(false);
    setSelectedFile(null);
    setValidation(null);
    setSubmitError(null);
    setResult(null);
    setSelectedRowIndex(null);
    setRowSearch('');
    setRowFilter('all');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  async function handleRunAnalysis() {
    if (!selectedFile || !validation?.valid || isSubmitting || isModelBlocked) return;

    cancelPendingRequest();
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setSubmitError(null);
    setResult(null);
    setSelectedRowIndex(null);
    setIsSubmitting(true);

    try {
      const response = await predictCsvDataset(selectedFile, equipmentType, controller.signal);
      if (requestSeqRef.current !== seq) return;
      setResult(response);
    } catch (err) {
      if (controller.signal.aborted || requestSeqRef.current !== seq) return;
      setSubmitError(sanitizeErrorMessage(err, 'Batch CSV analysis failed.'));
    } finally {
      if (requestSeqRef.current === seq) {
        activeAbortRef.current = null;
        setIsSubmitting(false);
      }
    }
  }

  function handleDownloadSample() {
    const csv = generateSampleCsv(equipmentType);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `predictx_sample_${equipmentType}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleExportReturnedCsv() {
    if (!result) return;
    const subsetScope = result.truncated
      ? `returned_subset_${result.returnedRows}_of_${result.rowCount}_rows`
      : `complete_${result.returnedRows}_of_${result.rowCount}_rows`;
    const header = serializeCsvRow([
      'rowIndex',
      'timestamp',
      'operatingMode',
      'healthScore',
      'predictedFailure',
      'decisionRule',
      'vibration_rms',
      'temperature_motor',
      'current_phase_avg',
      'pressure_level',
      'rpm',
      'ambient_temp',
      'hours_since_maintenance',
      'exportScope',
    ]);
    const lines = result.predictions.map((r) =>
      serializeCsvRow([
        r.rowIndex,
        r.timestamp ?? '',
        r.operatingMode,
        r.healthScore,
        r.predictedFailure,
        r.decisionRule ?? '',
        r.sensors.vibration_rms,
        r.sensors.temperature_motor,
        r.sensors.current_phase_avg,
        r.sensors.pressure_level,
        r.sensors.rpm,
        r.sensors.ambient_temp,
        r.sensors.hours_since_maintenance,
        subsetScope,
      ]),
    );
    const csvContent = [header, ...lines].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = result.filename.replace(/[^\w.-]/g, '_');
    a.download = `predictx_returned_subset_${result.returnedRows}of${result.rowCount}_${baseName}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filteredRows = useMemo(() => {
    if (!result) return [];
    const q = rowSearch.trim().toLowerCase();
    return result.predictions.filter((row) => {
      if (rowFilter === 'failures' && row.predictedFailure !== 1) return false;
      if (rowFilter === 'normal' && row.predictedFailure !== 0) return false;
      if (!q) return true;
      return (
        String(row.rowIndex).includes(q) ||
        row.operatingMode.toLowerCase().includes(q) ||
        row.decisionRule.toLowerCase().includes(q) ||
        row.healthStatus.toLowerCase().includes(q)
      );
    });
  }, [result, rowFilter, rowSearch]);

  const inspectedRow = useMemo(() => {
    if (!result || selectedRowIndex === null) return null;
    return result.predictions.find((r) => r.rowIndex === selectedRowIndex) ?? null;
  }, [result, selectedRowIndex]);

  const activeSensorSpec = useMemo(
    () => CSV_SENSOR_SPECS.find((s) => s.key === selectedChartSensor) ?? CSV_SENSOR_SPECS[0],
    [selectedChartSensor],
  );

  const sensorSeriesData = useMemo(() => {
    if (!result) return [];
    return result.predictions.map((row) => {
      const rawVal = row.sensors?.[selectedChartSensor];
      const val = typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : null;
      const parsedTs = row.timestamp ? parseSensorTimestamp(row.timestamp) : null;
      return {
        rowIndex: row.rowIndex,
        xLabel: parsedTs?.ok
          ? formatTimestampUtc(parsedTs.ms).slice(11, 16)
          : `Row ${row.rowIndex}`,
        timestampLabel: parsedTs?.ok ? formatTimestampUtc(parsedTs.ms) : `Row #${row.rowIndex} (no timestamp)`,
        value: val,
        healthScore: row.healthScore,
        operatingMode: row.operatingMode,
      };
    });
  }, [result, selectedChartSensor]);

  const sensorColor = useMemo(
    () => getSeriesColorForKey(selectedChartSensor, theme),
    [selectedChartSensor, theme],
  );

  const canRun = Boolean(selectedFile && validation?.valid && !validatingFile && !isSubmitting && !isModelBlocked);

  return (
    <div className="space-y-6">
      {/* Upload Dataset Card (V4.1 Figma hierarchy) */}
      <Card className="p-6 space-y-5 max-w-4xl">
        <div>
          <h2 className="text-[18px] font-semibold leading-6 text-[var(--text-primary)]">
            Upload dataset
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Select a model and upload a historical CSV file (max {MAX_CSV_FILE_MB} MB) to run batch ML inference.
          </p>
          {CSV_SIZE_CONFIG_WARNING && (
            <p role="status" className="mt-1 text-[12px] text-[var(--status-warning-text)]">
              {CSV_SIZE_CONFIG_WARNING}
            </p>
          )}
        </div>

        {/* Equipment Type Selector */}
        <div className="space-y-1.5">
          <label
            htmlFor="dataset-equipment-type"
            className="block text-[13px] font-medium text-[var(--text-primary)]"
          >
            Equipment type
          </label>
          <Select
            value={equipmentType}
            onValueChange={(val) => handleEquipmentTypeChange(val as EquipmentType)}
          >
            <SelectTrigger id="dataset-equipment-type" aria-label="Select target equipment model">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EQUIPMENT_TYPE_OPTIONS.map((opt) => {
                const status = mlStatus?.models?.[opt.value];
                const batchUnsupported = !CSV_BATCH_SUPPORTED_TYPES.has(opt.value);
                const unavailable = status && !status.available;
                return (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                    {unavailable
                      ? ' (Model unavailable)'
                      : batchUnsupported
                      ? ' (Single-observation only · CSV unsupported)'
                      : ''}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>

          {mlStatusError && (
            <p className="text-[12px] text-[var(--status-warning-text)]">
              Unable to reach model status endpoint — submission will rely on backend validation.
            </p>
          )}
          {!supportsBatchCsv && (
            <p role="status" className="text-[12px] text-[var(--status-warning-text)]">
              Batch CSV prediction (<span className="font-mono">predict_batch</span>) is not supported for{' '}
              <span className="font-mono">{equipmentType}</span> on the backend (single-observation simulation/monitoring only).
            </p>
          )}
          {supportsBatchCsv && selectedModelStatus && (
            <p
              className={`text-[12px] ${
                selectedModelStatus.available
                  ? 'text-[var(--text-secondary)]'
                  : 'text-[var(--status-warning-text)]'
              }`}
            >
              {selectedModelStatus.available
                ? `${selectedModelStatus.modelType ?? 'Model available'}`
                : selectedModelStatus.reason ??
                  `No trained model artifact is active for ${equipmentType} on the backend.`}
            </p>
          )}
        </div>

        {/* CSV Dropzone */}
        <div
          role="region"
          aria-label="CSV file dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const dropped = e.dataTransfer.files?.[0] ?? null;
            void handleSelectFile(dropped);
          }}
          className={`rounded-[12px] border border-dashed p-5 transition-colors ${
            dragOver
              ? 'border-[var(--ring-focus)] bg-[var(--bg-hover)]'
              : 'border-[var(--border-input)] bg-[var(--bg-subtle)]'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)]">
                {selectedFile ? <FileSpreadsheet size={18} /> : <Upload size={18} />}
              </div>
              <div className="space-y-0.5 min-w-0">
                <p className="text-[14px] font-medium text-[var(--text-primary)]">
                  {selectedFile ? selectedFile.name : 'Choose a CSV dataset'}
                </p>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {selectedFile
                    ? `${formatFileSize(selectedFile.size)}${
                        validation?.encoding
                          ? ` · ${validation.encoding.toUpperCase()}${
                              validation.bomDetected ? ' BOM' : ''
                            }`
                          : ''
                      }${
                        validation
                          ? ` · ${validation.scannedDataRows} data row${
                              validation.scannedDataRows === 1 ? '' : 's'
                            }${validation.fullyScanned ? '' : ' scanned in preview slice'}`
                          : ''
                      }`
                    : 'Drag and drop or select a .csv file.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                id="csv-file-input"
                type="file"
                accept=".csv,text/csv"
                aria-label="Choose CSV dataset file"
                onChange={(e) => void handleSelectFile(e.target.files?.[0] ?? null)}
                className="sr-only"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Choose file
              </Button>
            </div>
          </div>
        </div>

        {/* Action Row matching Figma V4.1 */}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="primary"
            disabled={!canRun}
            onClick={handleRunAnalysis}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                <span>Analysing…</span>
              </>
            ) : (
              <>
                <Play size={14} aria-hidden="true" />
                <span>Run analysis</span>
              </>
            )}
          </Button>

          <Button type="button" variant="secondary" onClick={handleDownloadSample}>
            <Download size={14} aria-hidden="true" />
            <span>Download sample CSV</span>
          </Button>

          {(selectedFile || result || submitError) && (
            <Button
              type="button"
              variant="ghost"
              onClick={handleReset}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Clear</span>
            </Button>
          )}
        </div>

        {/* Required Columns Contract */}
        <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 space-y-1.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-[var(--text-primary)] mr-1">
              Required CSV columns:
            </span>
            {REQUIRED_CSV_COLUMNS.map((col) => (
              <span
                key={col}
                className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
              >
                {col}
              </span>
            ))}
          </div>
          <p className="text-[var(--text-secondary)]">
            Extra columns (such as <span className="font-mono">timestamp</span> or labels) are ignored by the model; empty numeric cells are handled automatically.
          </p>
        </div>

        {/* Pre-upload validation messages */}
        {validatingFile && (
          <div role="status" className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            <span>Validating CSV headers and column structure…</span>
          </div>
        )}

        {validation && !validation.valid && (
          <div
            role="alert"
            className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] p-3.5 text-[13px] text-[var(--status-critical-text)] space-y-1"
          >
            <p className="font-medium flex items-center gap-2">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>CSV validation failed</span>
            </p>
            <ul className="list-disc pl-5 space-y-0.5 text-[12px]">
              {validation.errors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        {validation?.valid && (
          <div
            role="status"
            className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 text-[12px] text-[var(--text-secondary)] space-y-1"
          >
            <p className="font-medium text-[var(--status-healthy-text)] flex items-center gap-1.5">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>
                {validation.fullyScanned
                  ? `Complete-file CSV validation passed (${validation.scannedDataRows} rows inspected)`
                  : `Prefix validation passed (${validation.scannedDataRows} complete rows inspected; remaining rows unvalidated client-side)`}
              </span>
            </p>
            {validation.warnings.map((w, i) => (
              <p key={i}>{w}</p>
            ))}
          </div>
        )}

        {isSubmitting && (
          <div
            role="status"
            className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5 flex items-center gap-3 text-[13px] text-[var(--text-primary)]"
          >
            <Loader2 size={16} className="animate-spin shrink-0" aria-hidden="true" />
            <div>
              <p className="font-medium">Uploading CSV & awaiting backend batch inference…</p>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Processing time depends on uploaded row count; individual predictions returned are
                capped at 500 rows.
              </p>
            </div>
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] p-3.5 text-[13px] text-[var(--status-critical-text)] flex items-start gap-2.5"
          >
            <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-medium">Dataset inference failed</p>
              <p className="text-[12px] mt-0.5">{submitError}</p>
            </div>
          </div>
        )}
      </Card>

      {/* Empty Analysis Results Card (matches Figma V4.1 before run) */}
      {!result && (
        <Card className="p-6 max-w-4xl">
          <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
            Analysis results
          </h3>
          <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
            No dataset analysed yet.
          </p>
        </Card>
      )}

      {/* Analysis Results */}
      {result && (
        <div className="space-y-6">
          {/* Historical Analysis Provenance & Truncation Notices */}
          <div className="space-y-2.5">
            <div
              role="note"
              className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5 text-[13px] text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                Analysis complete for <strong className="font-mono text-[var(--text-primary)]">{result.filename}</strong> ({result.equipmentType})
              </span>
              <Button variant="secondary" size="sm" onClick={handleExportReturnedCsv}>
                <Download size={13} aria-hidden="true" />
                <span>Export returned rows ({result.returnedRows})</span>
              </Button>
            </div>

            {result.truncated && (
              <div
                role="status"
                className="rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-4 py-2.5 flex items-start gap-2.5 text-[13px] text-[var(--status-warning-text)]"
              >
                <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  Dataset processed <strong className="font-mono">{result.rowCount.toLocaleString()}</strong> total rows, exceeding the backend per-row response cap (<strong className="font-mono">{result.maxRowsCap}</strong>). Aggregate KPIs and operating-mode counts cover all {result.rowCount.toLocaleString()} rows; sensor plots and row search/filtering below inspect only the first <strong className="font-mono">{result.returnedRows}</strong> returned rows.
                </span>
              </div>
            )}

            {result.ignoredColumns.length > 0 && (
              <p className="text-[12px] text-[var(--text-secondary)]">
                Ignored non-model columns: <span className="font-mono">{result.ignoredColumns.join(', ')}</span>.
              </p>
            )}
          </div>

          {/* 4 Summary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <MetricCard
              label="Total processed rows"
              value={result.rowCount.toLocaleString()}
              summary={
                result.truncated
                  ? `Showing ${result.returnedRows} returned rows`
                  : `All ${result.returnedRows} rows returned`
              }
              context="Uploaded CSV rows"
            />
            <MetricCard
              label="Predicted failures"
              value={result.predictedFailures.toLocaleString()}
              summary={`${result.failureRate}% of processed rows`}
              context="Failure gating triggered"
            />
            <MetricCard
              label="Normal rows"
              value={result.normalCount.toLocaleString()}
              summary={`${Math.max(0, 100 - result.failureRate).toFixed(1).replace(/\.0$/, '')}% of processed rows`}
              context="Within normal bounds"
            />
            <MetricCard
              label="Mean composite health"
              value={`${result.summary.avgHealthScore}%`}
              summary="Dataset average"
              context="Composite ML health"
            />
          </div>

          {/* Visualizations: Returned-Subset Sensor Trends + Full-Dataset Operating Mode Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Card className="p-5 lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    Returned-subset sensor trace
                  </h3>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Showing returned rows 1–{result.returnedRows} of {result.rowCount.toLocaleString()} · missing observations appear as gaps
                  </p>
                </div>
                <div className="w-full sm:w-[196px]">
                  <Select
                    value={selectedChartSensor}
                    onValueChange={(val) =>
                      setSelectedChartSensor(val as keyof CsvRowPrediction['sensors'])
                    }
                  >
                    <SelectTrigger aria-label="Select sensor parameter to plot">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CSV_SENSOR_SPECS.map((spec) => (
                        <SelectItem key={spec.key} value={spec.key}>
                          {spec.label} ({spec.unit})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height={220}>
                  <AreaChart data={sensorSeriesData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="csvSensorGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={sensorColor} stopOpacity={palette.areaTopOpacity} />
                        <stop offset="100%" stopColor={sensorColor} stopOpacity={palette.areaBottomOpacity} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                    <XAxis
                      dataKey="xLabel"
                      tick={{ fontSize: 11, fill: palette.tick }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={28}
                    />
                    <YAxis
                      width={44}
                      tick={{ fontSize: 11, fill: palette.tick }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      isAnimationActive={false}
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const pt = payload[0].payload as (typeof sensorSeriesData)[number];
                        return (
                          <div
                            className="rounded-[8px] border px-3 py-2 text-[12px] shadow-md"
                            style={{
                              backgroundColor: palette.tooltipBg,
                              borderColor: palette.tooltipBorder,
                              color: palette.tooltipText,
                            }}
                          >
                            <p className="font-mono text-[11px] opacity-80">
                              Row #{pt.rowIndex} · {pt.timestampLabel}
                            </p>
                            <p className="mt-1 font-medium">
                              {activeSensorSpec.label}:{' '}
                              <span className="font-mono tabular-nums" style={{ color: sensorColor }}>
                                {pt.value !== null
                                  ? formatCsvValue(pt.value, activeSensorSpec.unit, activeSensorSpec.decimalPlaces)
                                  : 'Missing (null)'}
                              </span>
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="linear"
                      dataKey="value"
                      stroke={sensorColor}
                      strokeWidth={2}
                      fill="url(#csvSensorGrad)"
                      connectNulls={false}
                      isAnimationActive={false}
                      dot={false}
                      activeDot={{ r: 4, fill: sensorColor, stroke: palette.tooltipBg, strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-5 lg:col-span-5 space-y-4">
              <div>
                <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                  Operating-mode breakdown
                </h3>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Full processed dataset ({result.rowCount.toLocaleString()} rows) by operating_mode
                </p>
              </div>
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart
                    data={result.summary.operatingModeBreakdown}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                    <XAxis
                      dataKey="mode"
                      tick={{ fontSize: 11, fill: palette.tick }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      width={36}
                      tick={{ fontSize: 11, fill: palette.tick }}
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      isAnimationActive={false}
                      contentStyle={{
                        backgroundColor: palette.tooltipBg,
                        borderColor: palette.tooltipBorder,
                        color: palette.tooltipText,
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="normal"
                      stackId="mode"
                      name="Model normal"
                      fill={isDark ? '#4ade80' : '#16a34a'}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="failures"
                      stackId="mode"
                      name="Model failure"
                      fill={palette.critical}
                      radius={[4, 4, 0, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Dataset Technical Diagnostics + Explicitly Unvalidated RUL Slot */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4">
              <RULCard isRealModel={false} />
            </div>
            <div className="lg:col-span-8">
              <PredictionPanel prediction={result.prediction} />
            </div>
          </div>

          {/* Calibration & Brier Evaluation (only shown when ground-truth labels are present in CSV) */}
          {result.evaluation && (
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    Calibration &amp; Brier evaluation
                  </h3>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Computed from {result.evaluation.sampleCount ?? result.rowCount} labeled evaluation rows ({result.evaluation.positiveCount ?? 0} positive failures). Ground-truth labels were isolated from model inputs.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
                  <p className="text-[11px] text-[var(--text-secondary)]">Brier score</p>
                  <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                    {typeof result.evaluation.brierScore === 'number'
                      ? result.evaluation.brierScore.toFixed(4)
                      : 'Unavailable'}
                  </p>
                </div>
                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
                  <p className="text-[11px] text-[var(--text-secondary)]">Expected calibration error</p>
                  <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                    {typeof result.evaluation.expectedCalibrationError === 'number'
                      ? result.evaluation.expectedCalibrationError.toFixed(4)
                      : 'Unavailable'}
                  </p>
                </div>
                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
                  <p className="text-[11px] text-[var(--text-secondary)]">F1 score</p>
                  <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                    {typeof result.evaluation.f1 === 'number'
                      ? result.evaluation.f1.toFixed(4)
                      : 'Unavailable'}
                  </p>
                </div>
                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
                  <p className="text-[11px] text-[var(--text-secondary)]">ROC AUC</p>
                  <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                    {typeof result.evaluation.rocAuc === 'number'
                      ? result.evaluation.rocAuc.toFixed(4)
                      : 'Unavailable'}
                  </p>
                </div>
              </div>

              {result.evaluation.calibrationCurve && result.evaluation.calibrationCurve.length > 0 && (
                <TableContainer>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Prob. bin</TableHead>
                        <TableHead className="text-right">Samples</TableHead>
                        <TableHead className="text-right">Mean predicted</TableHead>
                        <TableHead className="text-right">Observed rate</TableHead>
                        <TableHead className="text-right">95% Wilson CI</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.evaluation.calibrationCurve.map((bin) => (
                        <TableRow key={`${bin.binLower}-${bin.binUpper}`}>
                          <TableCell className="font-mono text-[12px]">
                            {bin.binLower.toFixed(1)}–{bin.binUpper.toFixed(1)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-[12px]">
                            {bin.count} ({bin.positiveCount}+)
                          </TableCell>
                          <TableCell className="text-right font-mono text-[12px]">
                            {(bin.meanPredictedProbability * 100).toFixed(1)}%
                          </TableCell>
                          <TableCell className="text-right font-mono text-[12px]">
                            {(bin.observedFrequency * 100).toFixed(1)}%
                          </TableCell>
                          <TableCell className="text-right font-mono text-[12px]">
                            {bin.confidenceInterval95
                              ? `${(bin.confidenceInterval95[0] * 100).toFixed(1)}%–${(bin.confidenceInterval95[1] * 100).toFixed(1)}%`
                              : 'Unavailable'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Card>
          )}

          {/* Dataset Analysis Findings (Explicitly separated from live machine alerts) */}
          <section aria-label="Dataset analysis findings" className="space-y-3">
            <div>
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Dataset analysis findings ({result.alerts.length})
              </h3>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Generated from historical CSV rows during analysis — these are not live alerts on physical equipment.
              </p>
            </div>
            <AlertPanel alerts={result.alerts} equipmentId="CSV-DATASET" showActions={false} />
          </section>

          {/* Returned Row Inspector + Table */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                  Returned prediction rows ({filteredRows.length} matching within first {result.returnedRows} returned rows)
                </h3>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {result.truncated
                    ? `Search/filter applies only to the ${result.returnedRows} returned rows, not the full ${result.rowCount.toLocaleString()}-row file.`
                    : `Select any row to inspect preserved sensor readings (missing values remain marked Unavailable).`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-56">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    value={rowSearch}
                    onChange={(e) => setRowSearch(e.target.value)}
                    placeholder="Filter returned rows…"
                    aria-label="Filter returned dataset prediction rows"
                    className="pl-8 h-9"
                  />
                </div>

                <Tabs
                  value={rowFilter}
                  onValueChange={(v) => setRowFilter(v as 'all' | 'failures' | 'normal')}
                >
                  <TabsList aria-label="Filter rows by model classification">
                    <TabsTrigger value="all">All</TabsTrigger>
                    <TabsTrigger value="failures">Model failures</TabsTrigger>
                    <TabsTrigger value="normal">Normal</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            </div>

            {inspectedRow && (
              <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold font-mono text-[var(--text-primary)]">
                    Row #{inspectedRow.rowIndex}
                    {inspectedRow.timestamp ? ` · ${inspectedRow.timestamp}` : ''}
                    {' · '}mode: {inspectedRow.operatingMode}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedRowIndex(null)}>
                    Clear row selection
                  </Button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-[12px]">
                  {CSV_SENSOR_SPECS.map((spec) => (
                    <div
                      key={spec.key}
                      className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 py-2"
                    >
                      <span className="text-[11px] text-[var(--text-secondary)] block truncate">
                        {spec.label}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatCsvValue(inspectedRow.sensors[spec.key], spec.unit, spec.decimalPlaces)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <TableContainer className="max-h-[380px] overflow-y-auto">
              <Table aria-label="Returned CSV row predictions">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Row</TableHead>
                    <TableHead>Timestamp</TableHead>
                    <TableHead>Mode</TableHead>
                    <TableHead>Composite health</TableHead>
                    <TableHead>Model class</TableHead>
                    <TableHead>Decision rule</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-8 text-[var(--text-secondary)]">
                        No returned rows match the current filter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredRows.map((row) => {
                      const isSelected = selectedRowIndex === row.rowIndex;
                      return (
                        <TableRow
                          key={row.rowIndex}
                          onClick={() => setSelectedRowIndex(isSelected ? null : row.rowIndex)}
                          className={`cursor-pointer ${
                            isSelected ? 'bg-[var(--bg-selected)]' : ''
                          }`}
                        >
                          <TableCell className="font-mono">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedRowIndex(isSelected ? null : row.rowIndex);
                              }}
                              aria-pressed={isSelected}
                              aria-label={`Inspect returned row #${row.rowIndex}`}
                              className="font-mono font-medium text-[var(--text-primary)] underline-offset-2 hover:underline focus-visible:underline cursor-pointer"
                            >
                              #{row.rowIndex}
                            </button>
                          </TableCell>
                          <TableCell className="font-mono text-[12px] text-[var(--text-secondary)]">
                            {row.timestamp || '—'}
                          </TableCell>
                          <TableCell className="font-mono text-[12px]">{row.operatingMode}</TableCell>
                          <TableCell className="font-mono tabular-nums">
                            {row.healthScore.toFixed(1)}%
                          </TableCell>
                          <TableCell>
                            <span
                              className={`inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${
                                row.predictedFailure === 1
                                  ? 'border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]'
                                  : 'border-[var(--status-healthy-border)] bg-[var(--status-healthy-surface)] text-[var(--status-healthy-text)]'
                              }`}
                            >
                              {row.predictedFailure === 1 ? 'Failure class' : 'Normal'}
                            </span>
                          </TableCell>
                          <TableCell className="text-[12px] text-[var(--text-secondary)] max-w-xs truncate">
                            {row.decisionRule}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Card>
        </div>
      )}
    </div>
  );
}

export default CustomDatasetUpload;
