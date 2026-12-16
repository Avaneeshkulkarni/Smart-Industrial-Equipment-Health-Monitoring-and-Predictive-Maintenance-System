import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Loader2,
  Radio,
  RefreshCw,
  Send,
  Upload,
} from 'lucide-react';
import {
  buildSampleEquipmentCsv,
  ingestEquipmentReading,
  pollEquipmentSensor,
  updateEquipmentDataSource,
  uploadEquipmentDataset,
  type EquipmentDatasetUploadResponse,
} from '../../services/equipmentApi';
import { formatFileSize, REQUIRED_CSV_COLUMNS } from '../../utils/csvValidation';
import type { Equipment, EquipmentDataSourceType, LiveSensorProtocol } from '../../types';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { cn } from '../ui/cn';

interface EquipmentDataSourcePanelProps {
  equipment: Equipment;
  onDatasetUploaded?: () => void;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api').replace(/\/+$/, '');

export function EquipmentDataSourcePanel({
  equipment,
  onDatasetUploaded,
}: EquipmentDataSourcePanelProps): React.ReactElement {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const initialSource: EquipmentDataSourceType =
    equipment.dataSource?.sourceType ?? 'live_sensor';
  const initialProtocol: LiveSensorProtocol =
    equipment.dataSource?.sensorProtocol ?? 'http_push';

  const [activeTab, setActiveTab] = useState<EquipmentDataSourceType>(initialSource);
  const [sensorProtocol, setSensorProtocol] = useState<LiveSensorProtocol>(initialProtocol);
  const [endpointUrl, setEndpointUrl] = useState(
    equipment.dataSource?.sensorEndpointUrl ?? '',
  );
  const [pollInterval, setPollInterval] = useState(
    String(equipment.dataSource?.pollIntervalSeconds ?? 5),
  );

  // Live sensor quick-push telemetry inputs
  const [vibrationRms, setVibrationRms] = useState('1.45');
  const [temperatureMotor, setTemperatureMotor] = useState('49.5');
  const [currentPhaseAvg, setCurrentPhaseAvg] = useState('14.8');
  const [pressureLevel, setPressureLevel] = useState('6.1');
  const [rpm, setRpm] = useState('1600');
  const [ambientTemp, setAmbientTemp] = useState('22.5');
  const [hoursSinceMaint, setHoursSinceMaint] = useState(
    String(equipment.operatingHours ?? 120),
  );

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [lastUploadSummary, setLastUploadSummary] =
    useState<EquipmentDatasetUploadResponse | null>(null);

  const ingestUrl = `${API_BASE}/equipment/${encodeURIComponent(equipment.id)}/readings`;
  const curlSnippet = `curl -X POST "${ingestUrl}" -H "Content-Type: application/json" -d '{"values":{"vibration_rms":1.5,"temperature_motor":52.0,"current_phase_avg":15.0,"pressure_level":6.2,"rpm":1600,"ambient_temp":22.5,"hours_since_maintenance":120}}'`;

  async function refreshEquipmentQueries() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['equipment'] }),
      queryClient.invalidateQueries({ queryKey: ['equipment', equipment.id] }),
      queryClient.invalidateQueries({ queryKey: ['currentReadings', equipment.id] }),
      queryClient.invalidateQueries({ queryKey: ['sensorWindowReadings', equipment.id] }),
      queryClient.invalidateQueries({ queryKey: ['predictions', equipment.id] }),
      queryClient.invalidateQueries({ queryKey: ['healthHistory', equipment.id] }),
    ]);
  }

  async function handleSaveAndPollSensor(pollNow: boolean) {
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const intervalNum = Math.min(3600, Math.max(1, Number.parseInt(pollInterval || '5', 10) || 5));
      await updateEquipmentDataSource(equipment.id, {
        sourceType: 'live_sensor',
        sensorProtocol,
        sensorEndpointUrl: sensorProtocol === 'http_poll' ? endpointUrl.trim() : undefined,
        pollIntervalSeconds: intervalNum,
      });
      if (pollNow && sensorProtocol === 'http_poll') {
        const res = await pollEquipmentSensor(equipment.id, endpointUrl.trim());
        setStatusMessage(`Polled sensor feed at ${res.timestamp} and refreshed predictions.`);
      } else {
        setStatusMessage('Live sensor connection settings saved.');
      }
      await refreshEquipmentQueries();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update sensor connection.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePushLiveReading(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const vib = Number.parseFloat(vibrationRms);
      const temp = Number.parseFloat(temperatureMotor);
      const curr = Number.parseFloat(currentPhaseAvg);
      const pres = Number.parseFloat(pressureLevel);
      const speed = Number.parseFloat(rpm);
      const amb = Number.parseFloat(ambientTemp);
      const hrs = Number.parseFloat(hoursSinceMaint);

      if ([vib, temp, curr, pres, speed, amb, hrs].some((v) => !Number.isFinite(v))) {
        setErrorMessage('All live sensor reading inputs must be valid numbers.');
        setBusy(false);
        return;
      }

      await updateEquipmentDataSource(equipment.id, {
        sourceType: 'live_sensor',
        sensorProtocol,
        sensorEndpointUrl: sensorProtocol === 'http_poll' ? endpointUrl.trim() : undefined,
      });

      await ingestEquipmentReading(equipment.id, {
        vibration_rms: vib,
        temperature_motor: temp,
        current_phase_avg: curr,
        pressure_level: pres,
        rpm: speed,
        ambient_temp: amb,
        hours_since_maintenance: hrs,
        vibration: vib,
        temperature: temp,
        spindleTemperature: temp,
        current: curr,
        motorCurrent: curr,
        pressure: pres,
        speed,
        spindleSpeed: speed,
      });

      setStatusMessage('Live sensor reading ingested and ML predictions updated.');
      await refreshEquipmentQueries();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to ingest live reading.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadDataset() {
    if (!selectedFile) {
      setErrorMessage('Choose a CSV dataset file first.');
      return;
    }
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await uploadEquipmentDataset(equipment.id, selectedFile, true);
      setLastUploadSummary(res);
      setStatusMessage(
        `Ingested ${res.rowCount} rows from ${res.filename} and updated predictions for ${equipment.id}.`,
      );
      await refreshEquipmentQueries();
      onDatasetUploaded?.();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Dataset upload failed.');
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadSample() {
    const csv = buildSampleEquipmentCsv(equipment.type);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${equipment.id.toLowerCase()}_sample_telemetry.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopyCurl() {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 2000);
    } catch {
      // Clipboard API may be unavailable
    }
  }

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
            Prediction data source
          </h3>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Active mode:{' '}
            <span className="font-medium text-[var(--text-primary)]">
              {equipment.dataSource?.sourceType === 'dataset_upload'
                ? `Uploaded dataset${equipment.dataSource?.datasetFilename ? ` (${equipment.dataSource.datasetFilename})` : ''}`
                : 'Live sensor'}
            </span>
            {equipment.dataSource?.lastIngestedAt
              ? ` · Last ingested ${equipment.dataSource.lastIngestedAt}`
              : ''}
          </p>
        </div>

        <div className="inline-flex rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-1 gap-1">
          <button
            type="button"
            onClick={() => {
              setActiveTab('live_sensor');
              setErrorMessage(null);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer',
              activeTab === 'live_sensor'
                ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            <Radio size={13} aria-hidden="true" />
            <span>Connect to live sensor</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('dataset_upload');
              setErrorMessage(null);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer',
              activeTab === 'dataset_upload'
                ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            <FileSpreadsheet size={13} aria-hidden="true" />
            <span>Upload dataset</span>
          </button>
        </div>
      </div>

      {activeTab === 'live_sensor' ? (
        <div className="space-y-4">
          {/* API Push endpoint + Optional HTTP Poll URL */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[var(--text-primary)]">
                  REST ingestion endpoint (HTTP push)
                </span>
                <Button type="button" size="sm" variant="secondary" onClick={handleCopyCurl}>
                  <Copy size={12} aria-hidden="true" />
                  <span>{copiedCurl ? 'Copied' : 'Copy cURL'}</span>
                </Button>
              </div>
              <p className="font-mono text-[11px] break-all text-[var(--text-secondary)]">
                POST {ingestUrl}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Any IoT gateway, PLC bridge, or Python script can POST JSON readings here to update live predictions.
              </p>
            </div>

            <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[var(--text-primary)]">
                  External HTTP JSON feed (optional polling)
                </span>
                <button
                  type="button"
                  className="text-[11px] underline text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  onClick={() =>
                    setSensorProtocol((p) => (p === 'http_poll' ? 'http_push' : 'http_poll'))
                  }
                >
                  {sensorProtocol === 'http_poll' ? 'Switch to push-only' : 'Enable URL polling'}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={endpointUrl}
                  onChange={(e) => {
                    setEndpointUrl(e.target.value);
                    if (e.target.value.trim()) setSensorProtocol('http_poll');
                  }}
                  placeholder="http://192.168.1.50:9000/telemetry"
                  className="flex-1 min-w-[200px]"
                  aria-label="External sensor HTTP URL"
                />
                <Input
                  type="number"
                  min={1}
                  max={3600}
                  value={pollInterval}
                  onChange={(e) => setPollInterval(e.target.value)}
                  className="w-20"
                  aria-label="Poll interval in seconds"
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => handleSaveAndPollSensor(Boolean(endpointUrl.trim()))}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>{endpointUrl.trim() ? 'Save & poll' : 'Save'}</span>
                </Button>
              </div>
            </div>
          </div>

          {/* Push a live sensor reading directly */}
          <form
            onSubmit={handlePushLiveReading}
            className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Send live sensor reading
              </span>
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Send size={13} aria-hidden="true" />
                )}
                <span>Send reading &amp; score</span>
              </Button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Vibration (mm/s)</label>
                <Input value={vibrationRms} onChange={(e) => setVibrationRms(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Motor temp (°C)</label>
                <Input value={temperatureMotor} onChange={(e) => setTemperatureMotor(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Current (A)</label>
                <Input value={currentPhaseAvg} onChange={(e) => setCurrentPhaseAvg(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Pressure (bar)</label>
                <Input value={pressureLevel} onChange={(e) => setPressureLevel(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">RPM</label>
                <Input value={rpm} onChange={(e) => setRpm(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Ambient (°C)</label>
                <Input value={ambientTemp} onChange={(e) => setAmbientTemp(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Hours svc</label>
                <Input value={hoursSinceMaint} onChange={(e) => setHoursSinceMaint(e.target.value)} />
              </div>
            </div>
          </form>
        </div>
      ) : (
        <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-[var(--text-secondary)]">
              Upload a CSV dataset for <strong className="text-[var(--text-primary)]">{equipment.id}</strong> with columns:{' '}
              <span className="font-mono text-[11px] text-[var(--text-primary)]">
                {REQUIRED_CSV_COLUMNS.join(', ')}
              </span>
            </p>
            <Button type="button" size="sm" variant="secondary" onClick={handleDownloadSample}>
              <Download size={13} aria-hidden="true" />
              <span>Sample CSV</span>
            </Button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              setSelectedFile(e.target.files?.[0] ?? null);
              setErrorMessage(null);
            }}
          />

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} aria-hidden="true" />
              <span>{selectedFile ? 'Choose another CSV' : 'Select CSV file'}</span>
            </Button>
            {selectedFile && (
              <span className="text-[12px] font-medium text-[var(--text-primary)]">
                {selectedFile.name} ({formatFileSize(selectedFile.size)})
              </span>
            )}
            <Button
              type="button"
              disabled={busy || !selectedFile}
              onClick={handleUploadDataset}
            >
              {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
              <span>Upload &amp; run predictions</span>
            </Button>
          </div>

          {lastUploadSummary && (
            <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-card)] p-3 text-[12px] text-[var(--text-secondary)] flex flex-wrap gap-4">
              <span>
                Rows ingested: <strong className="text-[var(--text-primary)]">{lastUploadSummary.rowCount}</strong>
              </span>
              <span>
                Predicted failures:{' '}
                <strong className="text-[var(--text-primary)]">
                  {lastUploadSummary.predictedFailures} ({lastUploadSummary.failureRate}%)
                </strong>
              </span>
              {lastUploadSummary.evaluation && typeof lastUploadSummary.evaluation.brierScore === 'number' && (
                <span>
                  Brier score:{' '}
                  <strong className="font-mono text-[var(--text-primary)]">
                    {lastUploadSummary.evaluation.brierScore.toFixed(4)}
                  </strong>
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {statusMessage && (
        <p className="text-[12px] text-[var(--status-healthy-text)] flex items-center gap-1.5">
          <CheckCircle2 size={14} aria-hidden="true" />
          <span>{statusMessage}</span>
        </p>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] text-[var(--status-critical-text)]"
        >
          {errorMessage}
        </div>
      )}
    </Card>
  );
}
