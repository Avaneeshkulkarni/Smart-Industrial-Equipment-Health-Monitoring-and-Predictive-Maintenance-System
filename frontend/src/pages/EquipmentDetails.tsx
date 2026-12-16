import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Cpu,
  FlaskConical,
  Mail,
} from 'lucide-react';
import { fetchEquipmentById } from '../services/equipmentApi';
import { fetchCurrentReadings, fetchWindowReadings } from '../services/sensorApi';
import { fetchPredictions } from '../services/predictionApi';
import { fetchHealthHistory, recordLiveHealthPoint } from '../services/healthApi';
import { fetchAlerts, acknowledgeAlert, resolveAlert } from '../services/alertApi';
import { fetchRecommendations, fetchMaintenanceHistory } from '../services/maintenanceApi';
import { getEquipmentConfigOrNull } from '../config/equipmentConfig';
import type { SensorParameter, SensorReading } from '../types';
import {
  formatEquipmentHealthScore,
  formatEquipmentTypeLabel,
  getNumericHealthScore,
  normalizeEquipmentCondition,
} from '../utils/equipment';
import { TIME_WINDOW_OPTIONS, type TimeWindow } from '../utils/chartData';
import { sanitizeErrorMessage } from '../utils/errorSanitizer';
import { useWorkOrderStore } from '../store/workOrderStore';
import { StatusBadge } from '../components/shared/StatusBadge';
import { AlertPanel } from '../components/shared/AlertPanel';
import { EquipmentDataSourcePanel } from '../components/shared/EquipmentDataSourcePanel';
import { PredictionPanel } from '../components/shared/PredictionPanel';
import { MaintenancePanel } from '../components/shared/MaintenancePanel';
import { OverallHealthChart } from '../components/charts/OverallHealthChart';
import { SensorTrendChart } from '../components/charts/SensorTrendChart';
import {
  EmptyState,
  ErrorState,
  SkeletonCard,
  SkeletonSensorGrid,
  StaleDataBanner,
} from '../components/shared/Feedback';
import { Card, MetricCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/Select';

function formatDynamicParameterLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function discoverDynamicParameters(
  latest: SensorReading | null | undefined,
  historical: SensorReading[] | undefined,
): SensorParameter[] {
  const keys = new Set<string>();
  if (latest?.values && typeof latest.values === 'object') {
    for (const k of Object.keys(latest.values)) keys.add(k);
  }
  if (Array.isArray(historical)) {
    for (const row of historical) {
      if (row?.values && typeof row.values === 'object') {
        for (const k of Object.keys(row.values)) keys.add(k);
      }
    }
  }
  return Array.from(keys).map((key) => ({
    key,
    label: formatDynamicParameterLabel(key),
    unit: '',
    category: 'process',
    decimalPlaces: 2,
  }));
}

export function EquipmentDetails(): React.ReactElement {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [windowOverride, setWindowOverride] = useState<{ equipmentId: string; window: TimeWindow } | null>(null);
  const [pendingAlertId, setPendingAlertId] = useState<string | null>(null);
  const [alertErrorState, setAlertErrorState] = useState<{
    equipmentId: string | undefined;
    message: string;
  } | null>(null);
  const diagnosticsRef = useRef<HTMLElement | null>(null);

  const { workOrders, updateStatus, initialize } = useWorkOrderStore();

  useEffect(() => {
    initialize();
  }, [initialize]);

  const alertActionError =
    alertErrorState && alertErrorState.equipmentId === id ? alertErrorState.message : null;

  const {
    data: equipment,
    isLoading: eqLoading,
    error: eqError,
    dataUpdatedAt: eqUpdatedAt,
    refetch: refetchEquipment,
  } = useQuery({
    queryKey: ['equipment', id],
    queryFn: ({ signal }) => fetchEquipmentById(id!, signal),
    enabled: !!id,
  });

  const equipmentExists = Boolean(equipment);
  const defaultWindow: TimeWindow =
    equipment?.dataSource?.sourceType === 'dataset_upload' ? 'ALL' : '1H';
  const timeWindow: TimeWindow =
    windowOverride && windowOverride.equipmentId === id ? windowOverride.window : defaultWindow;
  const setTimeWindow = (next: TimeWindow) => {
    if (id) setWindowOverride({ equipmentId: id, window: next });
  };

  const {
    data: latestReadingRaw,
    error: latestError,
    dataUpdatedAt: latestUpdatedAt,
    refetch: refetchLatest,
  } = useQuery({
    queryKey: ['currentReadings', id],
    queryFn: ({ signal }) => fetchCurrentReadings(id!, signal),
    enabled: !!id && equipmentExists,
    refetchInterval: 2500,
  });

  // Identity guard ensures machine A's telemetry never renders under machine B
  const latestReading =
    latestReadingRaw && (!latestReadingRaw.equipmentId || latestReadingRaw.equipmentId === id)
      ? latestReadingRaw
      : null;

  // Single shared window query reused by all sensor charts (eliminates per-chart duplicate requests)
  // Scope placeholder retention strictly to the same equipment ID so switching machines clears prior data.
  const {
    data: windowReadingsRaw,
    isLoading: historyLoading,
    isPlaceholderData: isWindowPlaceholderData,
    error: historyError,
    dataUpdatedAt: historyUpdatedAt,
    refetch: refetchHistory,
  } = useQuery({
    queryKey: ['sensorWindowReadings', id, timeWindow],
    queryFn: ({ signal }) => fetchWindowReadings(id!, timeWindow, signal),
    enabled: !!id && equipmentExists,
    refetchInterval: 2500,
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey?.[1] === id ? previousData : undefined,
  });

  const windowReadings = useMemo(
    () =>
      windowReadingsRaw?.filter((r) => !r?.equipmentId || r.equipmentId === id),
    [windowReadingsRaw, id],
  );

  const {
    data: predictionRaw,
    isLoading: predLoading,
    error: predError,
    dataUpdatedAt: predUpdatedAt,
    refetch: refetchPredictions,
  } = useQuery({
    queryKey: ['predictions', id],
    queryFn: async ({ signal }) => {
      const pred = await fetchPredictions(id!, signal);
      if (
        pred &&
        (!pred.equipmentId || pred.equipmentId === id) &&
        pred.available !== false &&
        typeof pred.healthScore === 'number' &&
        Number.isFinite(pred.healthScore) &&
        pred.timestamp
      ) {
        const xgbProb = pred.signals?.xgboost?.probability;
        recordLiveHealthPoint(id!, {
          timestamp: pred.timestamp,
          healthScore: Math.round(pred.healthScore * 10) / 10,
          healthStatus: pred.healthStatus ?? '',
          failureRisk:
            typeof xgbProb === 'number' && Number.isFinite(xgbProb)
              ? Math.round(xgbProb * 1000) / 10
              : undefined,
        });
      }
      return pred;
    },
    enabled: !!id && equipmentExists,
    refetchInterval: 2500,
  });

  const prediction =
    predictionRaw && (!predictionRaw.equipmentId || predictionRaw.equipmentId === id)
      ? predictionRaw
      : undefined;

  const {
    data: healthHistory,
    isLoading: healthHistLoading,
    error: healthHistError,
    refetch: refetchHealthHistory,
  } = useQuery({
    queryKey: ['healthHistory', id, timeWindow],
    queryFn: ({ signal }) => fetchHealthHistory(id!, timeWindow, signal),
    enabled: !!id && equipmentExists,
    refetchInterval: 10_000,
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey?.[1] === id ? previousData : undefined,
  });

  const {
    data: allAlertsRaw,
    isLoading: alertsLoading,
    error: alertsError,
    dataUpdatedAt: alertsUpdatedAt,
    refetch: refetchAlerts,
  } = useQuery({
    queryKey: ['alerts'],
    queryFn: () => fetchAlerts(),
    enabled: equipmentExists,
    refetchInterval: 15000,
  });

  const {
    data: recommendationsRaw,
    isLoading: recsLoading,
    error: recsError,
    dataUpdatedAt: recsUpdatedAt,
    refetch: refetchRecs,
  } = useQuery({
    queryKey: ['recommendations', id],
    queryFn: () => fetchRecommendations(id),
    enabled: !!id && equipmentExists,
  });

  const {
    data: maintenanceHistoryRaw,
    isLoading: maintHistLoading,
    error: maintHistError,
    dataUpdatedAt: maintHistUpdatedAt,
    refetch: refetchMaintHistory,
  } = useQuery({
    queryKey: ['maintenanceHistory', id],
    queryFn: () => fetchMaintenanceHistory(id),
    enabled: !!id && equipmentExists,
  });

  const hasAlertsData = Array.isArray(allAlertsRaw);
  const allAlerts = useMemo(() => (hasAlertsData ? allAlertsRaw : []), [hasAlertsData, allAlertsRaw]);
  const hasRecsData = Array.isArray(recommendationsRaw);
  const recommendations = useMemo(
    () => (hasRecsData ? recommendationsRaw : []),
    [hasRecsData, recommendationsRaw],
  );
  const hasMaintHistData = Array.isArray(maintenanceHistoryRaw);
  const history = useMemo(
    () => (hasMaintHistData ? maintenanceHistoryRaw : []),
    [hasMaintHistData, maintenanceHistoryRaw],
  );

  const ackMutation = useMutation({
    mutationFn: (alertId: string) => acknowledgeAlert(alertId, 'Current User'),
    onMutate: (alertId) => {
      setAlertErrorState(null);
      setPendingAlertId(alertId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['alerts'] });
    },
    onError: (err) => {
      setAlertErrorState({
        equipmentId: id,
        message: sanitizeErrorMessage(err, 'Failed to acknowledge alert.'),
      });
    },
    onSettled: () => setPendingAlertId(null),
  });

  const resolveMutation = useMutation({
    mutationFn: (alertId: string) => resolveAlert(alertId),
    onMutate: (alertId) => {
      setAlertErrorState(null);
      setPendingAlertId(alertId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['alerts'] });
    },
    onError: (err) => {
      setAlertErrorState({
        equipmentId: id,
        message: sanitizeErrorMessage(err, 'Failed to resolve alert.'),
      });
    },
    onSettled: () => setPendingAlertId(null),
  });

  const config = useMemo(
    () => (equipment ? getEquipmentConfigOrNull(equipment.type) : null),
    [equipment],
  );

  const parameters = useMemo<SensorParameter[]>(() => {
    if (config) return config.parameters;
    return discoverDynamicParameters(latestReading, windowReadings);
  }, [config, latestReading, windowReadings]);

  const activeAlerts = useMemo(
    () =>
      allAlerts.filter((a) => a.equipmentId === id && a.status === 'active').sort((a, b) => {
        const order = { critical: 0, warning: 1, info: 2 };
        return (order[a.severity] ?? 3) - (order[b.severity] ?? 3);
      }),
    [allAlerts, id],
  );

  const equipmentWorkOrders = useMemo(
    () => workOrders.filter((wo) => wo.equipmentId === id && wo.status !== 'completed'),
    [workOrders, id],
  );

  // Loading skeleton state on initial fetch
  if (eqLoading) {
    return (
      <div className="space-y-6">
        <SkeletonCard className="h-16" />
        <div className="grid grid-cols-1 @md/workspace:grid-cols-2 @4xl/workspace:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonCard key={i} className="h-[164px]" />
          ))}
        </div>
        <SkeletonSensorGrid count={4} />
      </div>
    );
  }

  // Distinct API failure vs confirmed 404 Not Found state
  if (eqError && !equipment) {
    return (
      <div className="space-y-4">
        <Link
          to="/equipment"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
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
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to equipment inventory</span>
        </Link>
        <EmptyState
          icon={AlertCircle}
          title="Equipment not found"
          description={`No equipment record with ID "${id ?? ''}" was returned by the backend API.`}
          action={
            <Link
              to="/equipment"
              className="inline-flex h-9 items-center justify-center rounded-[8px] border border-[var(--border-input)] bg-[var(--btn-secondary-bg)] px-3 text-[13px] font-medium text-[var(--btn-secondary-fg)] hover:bg-[var(--btn-secondary-hover)]"
            >
              Return to equipment list
            </Link>
          }
        />
      </div>
    );
  }

  const condition = normalizeEquipmentCondition(equipment.status);
  const typeLabel = config?.displayName ?? formatEquipmentTypeLabel(equipment.type);

  const equipmentHealth = getNumericHealthScore(equipment);
  const predictionHealth =
    condition !== 'offline' &&
    typeof prediction?.healthScore === 'number' &&
    Number.isFinite(prediction.healthScore)
      ? prediction.healthScore
      : null;
  const displayedHealthNumeric = predictionHealth ?? equipmentHealth;
  const displayedHealthText =
    displayedHealthNumeric !== null
      ? `${Math.round(displayedHealthNumeric)}%`
      : formatEquipmentHealthScore(equipment);

  const isModelActive = Boolean(prediction?.isRealModel) && prediction?.available !== false;
  const xgbSignal = prediction?.signals?.xgboost;
  const xgbProbability =
    condition !== 'offline' &&
    isModelActive &&
    typeof xgbSignal?.probability === 'number' &&
    Number.isFinite(xgbSignal.probability)
      ? xgbSignal.probability
      : null;
  const failureRiskValue =
    xgbProbability !== null ? `${(xgbProbability * 100).toFixed(1)}%` : '—';
  const failureRiskSummary =
    condition === 'offline'
      ? 'Equipment offline'
      : predError && !prediction
      ? 'Unavailable'
      : !prediction
      ? 'Loading…'
      : !isModelActive || xgbProbability === null
      ? 'Unavailable'
      : xgbSignal?.triggered
      ? 'Threshold exceeded'
      : 'Within threshold';
  const failureRiskContext =
    condition === 'offline'
      ? 'Asset not streaming'
      : !isModelActive || xgbProbability === null
      ? 'No verified probability model'
      : `XGBoost score (thresh ${
          typeof xgbSignal?.threshold === 'number'
            ? `${Math.round(xgbSignal.threshold * 100)}%`
            : '—'
        })`;
  const healthSummaryText = predError && !prediction
    ? 'Stored asset score'
    : !prediction
    ? 'Loading score'
    : isModelActive
    ? 'ML composite score'
    : 'Stored asset score';
  const healthContextText = predError && !prediction
    ? 'Prediction refresh unavailable'
    : !prediction
    ? 'Fetching prediction output'
    : isModelActive
    ? 'XGBoost + IsoForest'
    : 'Rule-based monitoring';

  // Background refresh failure detection: pair the specific failing query with its own cache timestamp
  const staleTelemetryFailure = latestError
    ? { error: latestError, updatedAt: latestUpdatedAt, subject: 'latest sensor snapshot' }
    : historyError
    ? { error: historyError, updatedAt: historyUpdatedAt, subject: 'sensor history' }
    : predError
    ? { error: predError, updatedAt: predUpdatedAt, subject: 'prediction output' }
    : eqError
    ? { error: eqError, updatedAt: eqUpdatedAt, subject: 'equipment metadata' }
    : null;

  const leadAlert = activeAlerts[0] ?? null;
  const syncGroupId = `sensor-${id}-${timeWindow}`;

  const handleJumpToDiagnostics = () => {
    diagnosticsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-6">
      {/* Subtle return breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/equipment"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Equipment inventory</span>
        </Link>

        <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-secondary)]">
          {typeof equipment.operatingHours === 'number' && Number.isFinite(equipment.operatingHours) && (
            <span className="font-mono tabular-nums">
              Operating hours: {equipment.operatingHours.toLocaleString()} hrs
            </span>
          )}
          {equipment.nextMaintenanceDate && (
            <span className="font-mono">Next service: {equipment.nextMaintenanceDate}</span>
          )}
        </div>
      </div>

      {/* Stale cached data disclosure if background polling failed after prior success */}
      {staleTelemetryFailure && (
        <StaleDataBanner
          dataUpdatedAt={staleTelemetryFailure.updatedAt}
          error={staleTelemetryFailure.error}
          onRetry={() => {
            refetchEquipment();
            refetchLatest();
            refetchHistory();
            refetchPredictions();
          }}
          subject={staleTelemetryFailure.subject}
        />
      )}

      {/* Title Row (V4.1 Figma hierarchy: ID + Condition Badge + Type · Location · Simulation) */}
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)] font-mono">
            {equipment.id}
          </h2>
          <StatusBadge status={condition} size="sm" />
          <p className="text-[14px] text-[var(--text-secondary)]">
            {[typeLabel, equipment.location].filter(Boolean).join(' · ')}
          </p>
        </div>

        {(equipment.name || equipment.model || equipment.manufacturer || equipment.serialNumber) && (
          <p className="text-[13px] text-[var(--text-secondary)]">
            {[
              equipment.name,
              [equipment.model, equipment.manufacturer].filter(Boolean).join(' · '),
              equipment.serialNumber ? `S/N ${equipment.serialNumber}` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </header>

      {/* Unsupported equipment type notice (non-blocking) */}
      {!config && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-3.5 py-2.5 text-[13px] text-[var(--status-warning-text)]"
        >
          <Cpu size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <span className="font-medium">
              Unsupported equipment configuration ({equipment.type || 'unknown'}):
            </span>{' '}
            No validated sensor profile or threshold table is defined for this equipment type.
            Available metadata, dynamically discovered sensor keys, and active alerts remain shown
            without synthetic operating ranges.
          </div>
        </div>
      )}

      {/* Four V4.1 Summary Metric Cards */}
      <section aria-label="Machine summary metrics">
        <div className="grid grid-cols-1 @md/workspace:grid-cols-2 @4xl/workspace:grid-cols-4 gap-4">
          <MetricCard
            label="Health score"
            value={displayedHealthText}
            summary={healthSummaryText}
            context={healthContextText}
          />
          <MetricCard
            label="Failure risk"
            value={failureRiskValue}
            summary={failureRiskSummary}
            context={failureRiskContext}
          />
          <MetricCard
            label="Remaining useful life"
            value="—"
            summary="Unavailable"
            context="No validated RUL model"
          />
          <MetricCard
            label="Data source"
            value={
              equipment.dataSource?.sourceType === 'dataset_upload'
                ? 'Dataset'
                : isModelActive
                ? 'Live'
                : 'Awaiting'
            }
            summary={
              equipment.dataSource?.sourceType === 'dataset_upload'
                ? equipment.dataSource.datasetFilename || 'Uploaded CSV'
                : equipment.dataSource?.sensorProtocol === 'http_poll'
                ? 'HTTP sensor feed'
                : isModelActive
                ? 'Live sensor stream'
                : 'Live sensor push'
            }
            context={`${parameters.length} sensor channels`}
          />
        </div>
      </section>

      {/* Prediction Data Source Controls (Live Sensor vs Dataset Upload) */}
      <section aria-label="Prediction data source">
        <EquipmentDataSourcePanel
          equipment={equipment}
          onDatasetUploaded={() => setTimeWindow('ALL')}
        />
      </section>

      {/* Prominent Active Alert Banner + Preserved Acknowledge / Resolve Controls */}
      <section aria-label="Active alerts" className="space-y-3">
        {alertsError && hasAlertsData && (
          <StaleDataBanner
            dataUpdatedAt={alertsUpdatedAt}
            error={alertsError}
            onRetry={() => refetchAlerts()}
            subject="active alerts"
          />
        )}

        {alertsLoading && !hasAlertsData ? (
          <SkeletonCard className="h-16" />
        ) : alertsError && !hasAlertsData ? (
          <ErrorState error={alertsError} onRetry={() => refetchAlerts()} />
        ) : leadAlert ? (
          <div
            role="alert"
            className={`flex flex-wrap items-center justify-between gap-3 rounded-[8px] border px-4 py-3 text-[14px] font-medium ${
              leadAlert.severity === 'critical'
                ? 'border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]'
                : 'border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                {leadAlert.title} · {leadAlert.message}
              </span>
            </div>
            <Link
              to={`/alert-settings?equipmentId=${encodeURIComponent(equipment.id)}`}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-input)] bg-[var(--btn-secondary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-secondary-fg)] hover:bg-[var(--btn-secondary-hover)]"
            >
              <Mail size={13} aria-hidden="true" />
              <span>Email alerts</span>
            </Link>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5 text-[13px] text-[var(--text-secondary)]">
            <span>No active alerts for {equipment.id}</span>
            <Link
              to={`/alert-settings?equipmentId=${encodeURIComponent(equipment.id)}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-input)] bg-[var(--btn-secondary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-secondary-fg)] hover:bg-[var(--btn-secondary-hover)]"
            >
              <Mail size={13} aria-hidden="true" />
              <span>Configure email alerts</span>
            </Link>
          </div>
        )}

        {alertActionError && (
          <div
            role="alert"
            className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] px-3.5 py-2 text-[13px] text-[var(--status-critical-text)]"
          >
            Alert action failed: {alertActionError}
          </div>
        )}

        {activeAlerts.length > 0 && (
          <AlertPanel
            alerts={activeAlerts}
            equipmentId={id}
            pendingAlertId={pendingAlertId}
            onAcknowledge={(alertId) => ackMutation.mutate(alertId)}
            onResolve={(alertId) => resolveMutation.mutate(alertId)}
          />
        )}
      </section>

      {/* Live Overall Equipment Health Trend */}
      <section aria-label="Overall equipment health" className="space-y-3">
        <OverallHealthChart
          equipmentId={equipment.id}
          window={timeWindow}
          history={healthHistory}
          isLoading={healthHistLoading}
          error={healthHistError}
          onRetry={() => refetchHealthHistory()}
          syncId={syncGroupId}
        />
      </section>

      {/* Sensor Trends + Shared Window Selector */}
      <section aria-label="Sensor trends" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[18px] font-semibold leading-6 text-[var(--text-primary)]">
              Sensor trends
            </h3>
            <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
              {parameters.length} monitored channels
            </p>
          </div>

          <div className="w-full sm:w-[196px]">
            <Select
              value={timeWindow}
              onValueChange={(value) => setTimeWindow(value as TimeWindow)}
            >
              <SelectTrigger id="sensor-window-select" aria-label="Select sensor history time range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIME_WINDOW_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {historyLoading && !windowReadings ? (
          <SkeletonSensorGrid count={Math.max(parameters.length, 4)} />
        ) : parameters.length === 0 ? (
          <EmptyState
            icon={Cpu}
            title="No sensor channels available"
            description="No configured sensor parameters or historical observations were returned for this equipment."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {parameters.map((param) => (
              <SensorTrendChart
                key={param.key}
                equipmentId={equipment.id}
                parameter={param}
                window={timeWindow}
                historicalReadings={windowReadings}
                latestMergedReading={latestReading}
                isLoading={historyLoading}
                isPlaceholderWindow={isWindowPlaceholderData}
                error={historyError}
                onRetry={() => refetchHistory()}
                syncId={syncGroupId}
              />
            ))}
          </div>
        )}
      </section>

      {/* Primary Machine Action Controls matching Figma V4.1 */}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Link
          to={`/equipment/${encodeURIComponent(equipment.id)}/simulation`}
          className="inline-flex h-9 items-center justify-center gap-2 rounded-[8px] border border-[var(--border-input)] bg-[var(--btn-secondary-bg)] px-3.5 text-[14px] font-medium text-[var(--btn-secondary-fg)] hover:bg-[var(--btn-secondary-hover)] transition-colors"
        >
          <FlaskConical size={15} aria-hidden="true" />
          <span>Open simulation</span>
        </Link>

        <Button variant="secondary" onClick={handleJumpToDiagnostics}>
          <span>Technical diagnostics</span>
        </Button>
      </div>

      {/* Technical Model Diagnostics */}
      <section
        id="technical-diagnostics"
        ref={diagnosticsRef}
        aria-label="Technical model diagnostics"
        className="space-y-3"
      >
        {predLoading && !prediction ? (
          <SkeletonCard className="h-56" />
        ) : prediction ? (
          <PredictionPanel prediction={prediction} />
        ) : (
          <EmptyState
            icon={Cpu}
            title="Technical diagnostics unavailable"
            description="No model diagnostic payload was returned for this equipment."
          />
        )}
      </section>

      {/* Maintenance & Work Orders + Service History */}
      <section aria-label="Maintenance and service history" className="space-y-4">
        <h3 className="text-[18px] font-semibold leading-6 text-[var(--text-primary)]">
          Maintenance & work orders
        </h3>

        {recsError && hasRecsData && (
          <StaleDataBanner
            dataUpdatedAt={recsUpdatedAt}
            error={recsError}
            onRetry={() => refetchRecs()}
            subject="maintenance recommendations"
          />
        )}

        {recsLoading && !hasRecsData ? (
          <SkeletonCard className="h-28" />
        ) : recsError && !hasRecsData ? (
          <ErrorState error={recsError} onRetry={() => refetchRecs()} />
        ) : (
          <MaintenancePanel
            recommendations={recommendations}
            workOrders={equipmentWorkOrders}
            onUpdateStatus={updateStatus}
          />
        )}

        <div className="space-y-2.5 pt-2">
          <h4 className="text-[13px] font-medium text-[var(--text-secondary)]">
            Service history
          </h4>

          {maintHistError && hasMaintHistData && (
            <StaleDataBanner
              dataUpdatedAt={maintHistUpdatedAt}
              error={maintHistError}
              onRetry={() => refetchMaintHistory()}
              subject="service history"
            />
          )}

          {maintHistLoading && !hasMaintHistData ? (
            <SkeletonCard className="h-24" />
          ) : maintHistError && !hasMaintHistData ? (
            <ErrorState error={maintHistError} onRetry={() => refetchMaintHistory()} />
          ) : history.length === 0 ? (
            <EmptyState
              icon={Cpu}
              title="No service history recorded"
              description={`No historical maintenance records were returned for ${equipment.id}.`}
            />
          ) : (
            <div className="space-y-2.5">
              {history.map((record) => (
                <Card key={record.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-1.5">
                    <span className="text-[14px] font-medium text-[var(--text-primary)]">
                      {record.description}
                    </span>
                    <span className="text-[12px] font-mono text-[var(--text-secondary)]">
                      {record.date}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[12px] text-[var(--text-secondary)]">
                    <span className="capitalize">{record.type}</span>
                    <span>·</span>
                    <span>{record.performedBy}</span>
                    <span>·</span>
                    <span className="font-mono">{record.duration}h</span>
                    {record.cost !== undefined && (
                      <>
                        <span>·</span>
                        <span className="font-mono text-[var(--text-primary)]">
                          ${record.cost}
                        </span>
                      </>
                    )}
                  </div>
                  {record.findings && (
                    <p className="text-[12px] text-[var(--text-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-default)] rounded-[6px] p-2.5 mt-2.5">
                      {record.findings}
                    </p>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
