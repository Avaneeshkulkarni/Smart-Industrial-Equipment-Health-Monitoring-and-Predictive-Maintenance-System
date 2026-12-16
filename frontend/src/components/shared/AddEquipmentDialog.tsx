import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Radio,
  Upload,
} from 'lucide-react';
import {
  buildSampleEquipmentCsv,
  createEquipment,
  fetchPlants,
  pollEquipmentSensor,
  uploadEquipmentDataset,
} from '../../services/equipmentApi';
import { fetchMlStatus } from '../../services/mlApi';
import {
  formatFileSize,
  REQUIRED_CSV_COLUMNS,
  validateCsvFileBeforeUpload,
  type CsvValidationResult,
} from '../../utils/csvValidation';
import type {
  EquipmentDataSourceType,
  EquipmentType,
  LiveSensorProtocol,
} from '../../types';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../ui/Dialog';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/Select';
import { cn } from '../ui/cn';

interface AddEquipmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TYPE_OPTIONS: Array<{ value: EquipmentType; label: string }> = [
  { value: 'cnc_machine', label: 'CNC machine' },
  { value: 'pump', label: 'Centrifugal pump' },
  { value: 'compressor', label: 'Compressor' },
  { value: 'robotic_arm', label: 'Robotic arm' },
  { value: 'electric_motor', label: 'Electric motor' },
];

export function AddEquipmentDialog({
  open,
  onOpenChange,
}: AddEquipmentDialogProps): React.ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState('');
  const [equipmentId, setEquipmentId] = useState('');
  const [type, setType] = useState<EquipmentType>('pump');
  const [plant, setPlant] = useState('plant-1');
  const [location, setLocation] = useState('');
  const [model, setModel] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [operatingHours, setOperatingHours] = useState('0');

  const [sourceType, setSourceType] = useState<EquipmentDataSourceType>('live_sensor');
  const [sensorProtocol, setSensorProtocol] = useState<LiveSensorProtocol>('http_push');
  const [sensorEndpointUrl, setSensorEndpointUrl] = useState('');
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState('5');

  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvValidation, setCsvValidation] = useState<CsvValidationResult | null>(null);
  const [validatingCsv, setValidatingCsv] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: plants } = useQuery({
    queryKey: ['plants'],
    queryFn: ({ signal }) => fetchPlants(signal),
    enabled: open,
  });

  const { data: mlStatus } = useQuery({
    queryKey: ['mlStatus'],
    queryFn: ({ signal }) => fetchMlStatus(signal),
    enabled: open,
  });

  const effectivePlant =
    plants && plants.length > 0 && !plants.some((p) => p.id === plant)
      ? plants[0].id
      : plant;

  const modelEntry = mlStatus?.models?.[type];
  const modelReady = Boolean(modelEntry?.available);

  function resetForm() {
    setName('');
    setEquipmentId('');
    setType('pump');
    setLocation('');
    setModel('');
    setManufacturer('');
    setOperatingHours('0');
    setSourceType('live_sensor');
    setSensorProtocol('http_push');
    setSensorEndpointUrl('');
    setPollIntervalSeconds('5');
    setCsvFile(null);
    setCsvValidation(null);
    setErrorMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleFileSelect(file: File | null) {
    setErrorMsg(null);
    setCsvFile(file);
    setCsvValidation(null);
    if (!file) return;

    setValidatingCsv(true);
    try {
      const validation = await validateCsvFileBeforeUpload(file);
      setCsvValidation(validation);
    } catch {
      setCsvValidation(null);
    } finally {
      setValidatingCsv(false);
    }
  }

  function handleDownloadSampleCsv() {
    const content = buildSampleEquipmentCsv(type);
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${type}_sample_telemetry.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (!name.trim()) {
      setErrorMsg('Equipment name is required.');
      return;
    }
    if (!location.trim()) {
      setErrorMsg('Location is required.');
      return;
    }
    if (sourceType === 'live_sensor' && sensorProtocol === 'http_poll') {
      if (!/^https?:\/\//i.test(sensorEndpointUrl.trim())) {
        setErrorMsg('Enter a valid http:// or https:// sensor feed URL to poll.');
        return;
      }
    }
    if (sourceType === 'dataset_upload') {
      if (!csvFile) {
        setErrorMsg('Select a CSV dataset file, or switch to Connect to live sensor.');
        return;
      }
      if (csvValidation && !csvValidation.valid) {
        setErrorMsg(csvValidation.errors[0] || 'Selected CSV file failed validation.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const parsedHours = Math.max(0, Number.parseInt(operatingHours || '0', 10) || 0);
      const parsedInterval = Math.min(
        3600,
        Math.max(1, Number.parseInt(pollIntervalSeconds || '5', 10) || 5),
      );

      const created = await createEquipment({
        id: equipmentId.trim() || undefined,
        name: name.trim(),
        type,
        plant: effectivePlant,
        location: location.trim(),
        model: model.trim() || undefined,
        manufacturer: manufacturer.trim() || undefined,
        operatingHours: parsedHours,
        sourceType,
        sensorProtocol: sourceType === 'live_sensor' ? sensorProtocol : undefined,
        sensorEndpointUrl:
          sourceType === 'live_sensor' && sensorProtocol === 'http_poll'
            ? sensorEndpointUrl.trim()
            : undefined,
        pollIntervalSeconds:
          sourceType === 'live_sensor' && sensorProtocol === 'http_poll'
            ? parsedInterval
            : undefined,
      });

      if (sourceType === 'dataset_upload' && csvFile) {
        await uploadEquipmentDataset(created.id, csvFile, true);
      } else if (
        sourceType === 'live_sensor' &&
        sensorProtocol === 'http_poll' &&
        sensorEndpointUrl.trim()
      ) {
        try {
          await pollEquipmentSensor(created.id, sensorEndpointUrl.trim());
        } catch {
          // Non-fatal: equipment is created and background poller / manual retry remain available
        }
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['equipment'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] }),
      ]);

      resetForm();
      onOpenChange(false);
      navigate(`/equipment/${encodeURIComponent(created.id)}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add equipment.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) {
          if (!next) resetForm();
          onOpenChange(next);
        }
      }}
    >
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="space-y-1 pr-8">
          <DialogTitle>Add equipment</DialogTitle>
          <DialogDescription>
            Register a new machine and choose whether predictions are driven by a live sensor feed or an uploaded CSV dataset.
          </DialogDescription>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-5">
          {/* Basic Equipment Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label htmlFor="add-eq-name" className="text-[12px] font-medium text-[var(--text-primary)]">
                Equipment name *
              </label>
              <Input
                id="add-eq-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Coolant Pump #4"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="add-eq-type" className="text-[12px] font-medium text-[var(--text-primary)]">
                Equipment type *
              </label>
              <Select value={type} onValueChange={(v) => setType(v as EquipmentType)}>
                <SelectTrigger id="add-eq-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {modelReady
                  ? 'Trained ML model active for real-time & batch predictions.'
                  : 'Telemetry supported; no trained ML artifact on disk yet for this type.'}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="add-eq-location" className="text-[12px] font-medium text-[var(--text-primary)]">
                Location *
              </label>
              <Input
                id="add-eq-location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Bay 2, Line B"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="add-eq-plant" className="text-[12px] font-medium text-[var(--text-primary)]">
                Plant
              </label>
              <Select value={effectivePlant} onValueChange={setPlant}>
                <SelectTrigger id="add-eq-plant">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(plants && plants.length > 0
                    ? plants
                    : [{ id: 'plant-1', name: 'Primary Plant', location: 'Main', timezone: 'UTC' }]
                  ).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="add-eq-id" className="text-[12px] font-medium text-[var(--text-primary)]">
                Equipment ID (optional)
              </label>
              <Input
                id="add-eq-id"
                value={equipmentId}
                onChange={(e) => setEquipmentId(e.target.value.toUpperCase())}
                placeholder="Auto-generated (e.g. PMP-004)"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="add-eq-hours" className="text-[12px] font-medium text-[var(--text-primary)]">
                Operating hours
              </label>
              <Input
                id="add-eq-hours"
                type="number"
                min={0}
                value={operatingHours}
                onChange={(e) => setOperatingHours(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="add-eq-mfg" className="text-[12px] font-medium text-[var(--text-primary)]">
                Manufacturer (optional)
              </label>
              <Input
                id="add-eq-mfg"
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
                placeholder="e.g. FlowServe"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="add-eq-model" className="text-[12px] font-medium text-[var(--text-primary)]">
                Model (optional)
              </label>
              <Input
                id="add-eq-model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. FS-900"
              />
            </div>
          </div>

          {/* Data Source Choice: Live Sensor vs Dataset Upload */}
          <div className="space-y-2.5">
            <label className="text-[13px] font-semibold text-[var(--text-primary)] block">
              Prediction data source
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Prediction data source">
              <button
                type="button"
                role="radio"
                aria-checked={sourceType === 'live_sensor'}
                onClick={() => {
                  setSourceType('live_sensor');
                  setErrorMsg(null);
                }}
                className={cn(
                  'flex flex-col items-start gap-1.5 rounded-[10px] border p-3.5 text-left transition-colors cursor-pointer',
                  sourceType === 'live_sensor'
                    ? 'border-[var(--text-primary)] bg-[var(--bg-subtle)]'
                    : 'border-[var(--border-default)] bg-[var(--bg-card)] hover:bg-[var(--bg-subtle)]',
                )}
              >
                <div className="flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
                  <Radio size={15} aria-hidden="true" />
                  <span>Connect to live sensor</span>
                </div>
                <p className="text-[12px] text-[var(--text-secondary)] leading-4">
                  Stream telemetry via REST API push or poll an external HTTP sensor JSON feed for live predictions.
                </p>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={sourceType === 'dataset_upload'}
                onClick={() => {
                  setSourceType('dataset_upload');
                  setErrorMsg(null);
                }}
                className={cn(
                  'flex flex-col items-start gap-1.5 rounded-[10px] border p-3.5 text-left transition-colors cursor-pointer',
                  sourceType === 'dataset_upload'
                    ? 'border-[var(--text-primary)] bg-[var(--bg-subtle)]'
                    : 'border-[var(--border-default)] bg-[var(--bg-card)] hover:bg-[var(--bg-subtle)]',
                )}
              >
                <div className="flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
                  <FileSpreadsheet size={15} aria-hidden="true" />
                  <span>Upload dataset (CSV)</span>
                </div>
                <p className="text-[12px] text-[var(--text-secondary)] leading-4">
                  Upload a CSV telemetry file directly for this equipment to populate charts and ML predictions.
                </p>
              </button>
            </div>

            {sourceType === 'live_sensor' ? (
              <div className="rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5 space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={sensorProtocol === 'http_push' ? 'primary' : 'secondary'}
                    onClick={() => setSensorProtocol('http_push')}
                  >
                    Live API push / manual stream
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={sensorProtocol === 'http_poll' ? 'primary' : 'secondary'}
                    onClick={() => setSensorProtocol('http_poll')}
                  >
                    Poll external HTTP sensor URL
                  </Button>
                </div>

                {sensorProtocol === 'http_push' ? (
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    After creation, send live readings to{' '}
                    <code className="font-mono text-[11px] text-[var(--text-primary)]">
                      POST /api/equipment/&lt;id&gt;/readings
                    </code>{' '}
                    or push readings directly from the equipment&apos;s Live Sensor panel.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2 space-y-1">
                      <label htmlFor="add-sensor-url" className="text-[12px] font-medium text-[var(--text-primary)]">
                        Sensor JSON endpoint URL *
                      </label>
                      <Input
                        id="add-sensor-url"
                        value={sensorEndpointUrl}
                        onChange={(e) => setSensorEndpointUrl(e.target.value)}
                        placeholder="http://192.168.1.50:9000/telemetry"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="add-poll-sec" className="text-[12px] font-medium text-[var(--text-primary)]">
                        Poll interval (s)
                      </label>
                      <Input
                        id="add-poll-sec"
                        type="number"
                        min={1}
                        max={3600}
                        value={pollIntervalSeconds}
                        onChange={(e) => setPollIntervalSeconds(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Required CSV columns:{' '}
                    <span className="font-mono text-[11px] text-[var(--text-primary)]">
                      {REQUIRED_CSV_COLUMNS.join(', ')}
                    </span>
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleDownloadSampleCsv}
                  >
                    <Download size={13} aria-hidden="true" />
                    <span>Sample CSV</span>
                  </Button>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
                />

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>{csvFile ? 'Change CSV file' : 'Choose CSV file'}</span>
                  </Button>
                  {csvFile && (
                    <span className="text-[12px] text-[var(--text-primary)] font-medium">
                      {csvFile.name} ({formatFileSize(csvFile.size)})
                    </span>
                  )}
                </div>

                {validatingCsv && (
                  <p className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    Validating CSV schema…
                  </p>
                )}

                {csvValidation && csvValidation.valid && (
                  <p className="text-[12px] text-[var(--status-healthy-text)] flex items-center gap-1.5">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    Valid CSV ({csvValidation.scannedDataRows} rows scanned) — ready for ML predictions.
                  </p>
                )}

                {csvValidation && !csvValidation.valid && (
                  <p className="text-[12px] text-[var(--status-critical-text)] flex items-center gap-1.5">
                    <AlertCircle size={14} aria-hidden="true" />
                    {csvValidation.errors[0]}
                  </p>
                )}
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] px-3.5 py-2.5 text-[13px] text-[var(--status-critical-text)]"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2.5 pt-2 border-t border-[var(--border-default)]">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || validatingCsv}>
              {submitting && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
              <span>
                {sourceType === 'dataset_upload'
                  ? 'Add equipment & predict'
                  : 'Add equipment & connect'}
              </span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
