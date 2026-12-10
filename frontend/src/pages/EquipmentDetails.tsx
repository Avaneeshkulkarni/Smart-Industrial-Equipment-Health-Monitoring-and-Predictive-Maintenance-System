import React, { useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Mail } from 'lucide-react';
import { fetchEquipmentById } from '../services/equipmentApi';
import { fetchCurrentReadings } from '../services/sensorApi';
import { fetchPredictions } from '../services/predictionApi';
import { fetchAlerts, acknowledgeAlert, resolveAlert } from '../services/alertApi';
import { fetchRecommendations, fetchMaintenanceHistory } from '../services/maintenanceApi';
import { EquipmentHeader } from '../components/shared/EquipmentHeader';
import { HealthScoreCard } from '../components/shared/HealthScoreCard';
import { SensorCard } from '../components/shared/SensorCard';
import { SensorChart } from '../components/shared/SensorChart';
import { PredictionPanel } from '../components/shared/PredictionPanel';
import { RULCard } from '../components/shared/RULCard';
import { AlertPanel } from '../components/shared/AlertPanel';
import { MaintenancePanel } from '../components/shared/MaintenancePanel';
import { MLModelPlayground } from '../components/shared/MLModelPlayground';
import { RealTimeHealthMonitor } from '../components/shared/RealTimeHealthMonitor';
import { LoadingSpinner, SkeletonCard, SkeletonSensorGrid, ErrorState } from '../components/shared/Feedback';
import { useWorkOrderStore } from '../store/workOrderStore';
import equipmentConfig from '../config/equipmentConfig';
import { clsx } from 'clsx';

export function EquipmentDetails(): React.ReactElement {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { workOrders, updateStatus, initialize } = useWorkOrderStore();

  useEffect(() => {
    initialize();
  }, [initialize]);

  const { data: equipment, isLoading: eqLoading, error: eqError } = useQuery({
    queryKey: ['equipment', id],
    queryFn: () => fetchEquipmentById(id!),
    enabled: !!id,
  });

  const { data: readings, isLoading: readingsLoading } = useQuery({
    queryKey: ['currentReadings', id],
    queryFn: () => fetchCurrentReadings(id!),
    enabled: !!id,
    refetchInterval: 2500,
  });

  const { data: prediction, isLoading: predLoading } = useQuery({
    queryKey: ['predictions', id],
    queryFn: () => fetchPredictions(id!),
    enabled: !!id,
    refetchInterval: 2500,
  });

  const { data: allAlerts = [] } = useQuery({
    queryKey: ['alerts'],
    queryFn: () => fetchAlerts(),
    refetchInterval: 15000,
  });

  const { data: recommendations = [] } = useQuery({
    queryKey: ['recommendations', id],
    queryFn: () => fetchRecommendations(id),
    enabled: !!id,
  });

  const { data: history = [] } = useQuery({
    queryKey: ['maintenanceHistory', id],
    queryFn: () => fetchMaintenanceHistory(id),
    enabled: !!id,
  });

  const ackMutation = useMutation({
    mutationFn: (alertId: string) => acknowledgeAlert(alertId, 'Current User'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['alerts'] }),
  });

  const resolveMutation = useMutation({
    mutationFn: (alertId: string) => resolveAlert(alertId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['alerts'] }),
  });

  if (eqLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <LoadingSpinner size={28} />
      </div>
    );
  }

  if (eqError || !equipment) {
    return (
      <div>
        <button
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200 mb-4 cursor-pointer"
        >
          <ArrowLeft size={14} /> Back
        </button>
        <ErrorState
          error={eqError ?? new Error('Equipment not found')}
          onRetry={() => queryClient.invalidateQueries({ queryKey: ['equipment', id] })}
        />
      </div>
    );
  }

  const config = equipmentConfig[equipment.type];
  const activeAlerts = allAlerts.filter((a) => a.equipmentId === id && a.status === 'active');
  const equipmentWorkOrders = workOrders.filter(
    (wo) => wo.equipmentId === id && wo.status !== 'completed'
  );
  const parameters = config.parameters;

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          aria-label="Go back"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Equipment Fleet</span>
          <span className="text-slate-300 dark:text-zinc-700">/</span>
          <span className="text-slate-800 dark:text-zinc-200 font-medium">{equipment.name}</span>
          <span className="font-mono text-slate-400 dark:text-zinc-500">({equipment.id})</span>
        </button>
      </div>

      {/* Equipment Header */}
      <EquipmentHeader equipment={equipment} />

      {/* Live Health & Anomaly Stream */}
      <RealTimeHealthMonitor
        equipment={equipment}
        prediction={prediction ?? null}
        isLoading={predLoading}
      />

      {/* Health Score, RUL & Asset Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 flex flex-col items-center justify-center text-center">
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-3">Health Index</p>
          <HealthScoreCard score={prediction?.healthScore ?? equipment.healthScore} size="lg" />
          <div className="mt-4 pt-3 border-t border-slate-200 dark:border-zinc-800 w-full flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-zinc-500">Status</span>
            <span
              className={clsx(
                'font-medium',
                (prediction?.healthScore ?? equipment.healthScore) >= 80
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : (prediction?.healthScore ?? equipment.healthScore) >= 60
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-red-700 dark:text-red-400'
              )}
            >
              {prediction?.healthStatus ??
                ((prediction?.healthScore ?? equipment.healthScore) >= 80
                  ? 'Healthy'
                  : (prediction?.healthScore ?? equipment.healthScore) >= 60
                  ? 'Warning'
                  : 'Critical')}
            </span>
          </div>
        </div>

        {predLoading ? (
          <SkeletonCard />
        ) : prediction ? (
          <RULCard rul={prediction.rul} isRealModel={prediction.isRealModel} />
        ) : (
          <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 flex items-center justify-center text-slate-400 dark:text-zinc-500 text-xs">
            RUL estimate unavailable
          </div>
        )}

        <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 flex flex-col justify-between">
          <p className="text-xs font-semibold text-slate-700 dark:text-zinc-300 pb-2.5 border-b border-slate-200 dark:border-zinc-800">
            Asset Summary
          </p>
          <div className="space-y-1.5 mt-2">
            <QuickStat label="Active Alerts" value={activeAlerts.length} danger={activeAlerts.length > 0} />
            <QuickStat label="Open Work Orders" value={equipmentWorkOrders.length} />
            <QuickStat
              label="Operating Runtime"
              value={`${equipment.operatingHours.toLocaleString()} hrs`}
            />
            <QuickStat label="Last Service" value={equipment.lastMaintenanceDate} />
            <QuickStat label="Next Service" value={equipment.nextMaintenanceDate} />
          </div>
        </div>
      </div>

      {/* Active Alerts */}
      <section aria-label="Active alerts">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Active Alerts
            </h2>
            {activeAlerts.length > 0 && (
              <span className="px-1.5 py-0.5 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400 text-[11px] font-mono rounded border border-red-200 dark:border-red-500/25">
                {activeAlerts.length}
              </span>
            )}
          </div>
          <Link
            to={`/alert-settings?equipmentId=${encodeURIComponent(equipment.id)}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-white dark:bg-[#111317] text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-900 transition-colors"
          >
            <Mail className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            Configure Email Alerts
          </Link>
        </div>
        <AlertPanel
          alerts={activeAlerts}
          equipmentId={id}
          onAcknowledge={(alertId) => ackMutation.mutate(alertId)}
          onResolve={(alertId) => resolveMutation.mutate(alertId)}
        />
      </section>

      {/* Live Sensor Readings */}
      <section aria-label="Current sensor readings">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
            Live Sensor Telemetry
          </h2>
          <span className="text-xs text-slate-400 dark:text-zinc-500 font-mono">2.5s interval</span>
        </div>
        {readingsLoading ? (
          <SkeletonSensorGrid count={parameters.length} />
        ) : readings ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {parameters.map((param) => {
              const value = readings.values[param.key];
              if (value === undefined) return null;
              return (
                <SensorCard
                  key={param.key}
                  parameter={param}
                  value={value}
                  equipmentId={id!}
                  showSparkline
                />
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-zinc-500">No sensor readings available.</p>
        )}
      </section>

      {/* Historical Trends */}
      <section aria-label="Historical sensor trends">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
            Historical Sensor Trends
          </h2>
          <span className="text-xs text-slate-400 dark:text-zinc-500">Primary 4 channels</span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {parameters.slice(0, 4).map((param) => (
            <SensorChart key={param.key} equipmentId={id!} parameter={param} />
          ))}
        </div>
      </section>

      {/* Fault Diagnostics */}
      <section aria-label="Anomaly detection and fault diagnosis">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-3">
          Fault Diagnosis & Attribution
        </h2>
        {predLoading ? (
          <SkeletonCard className="h-64" />
        ) : prediction ? (
          <PredictionPanel prediction={prediction} />
        ) : (
          <p className="text-xs text-slate-500 dark:text-zinc-500">Inference data unavailable.</p>
        )}
      </section>

      {/* Interactive ML Simulation */}
      <section aria-label="Machine Learning Simulation">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-3">
          Interactive Model Simulator
        </h2>
        <MLModelPlayground
          equipmentType={equipment.type}
          equipmentName={equipment.name}
          initialValues={{
            vibration_rms: readings?.values?.vibration_rms ?? readings?.values?.vibration ?? 1.4,
            temperature_motor:
              readings?.values?.temperature_motor ??
              readings?.values?.temperature ??
              readings?.values?.spindleTemperature ??
              48.0,
            current_phase_avg:
              readings?.values?.current_phase_avg ??
              readings?.values?.current ??
              readings?.values?.motorCurrent ??
              14.5,
            pressure_level: readings?.values?.pressure_level ?? readings?.values?.pressure ?? 6.2,
            rpm:
              readings?.values?.rpm ??
              readings?.values?.speed ??
              readings?.values?.spindleSpeed ??
              1600,
            ambient_temp: readings?.values?.ambient_temp ?? 22.0,
            hours_since_maintenance:
              readings?.values?.hours_since_maintenance ?? equipment?.operatingHours ?? 100,
          }}
        />
      </section>

      {/* Maintenance & History */}
      <section aria-label="Maintenance">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-3">
          Maintenance & Work Orders
        </h2>
        <MaintenancePanel
          recommendations={recommendations}
          workOrders={equipmentWorkOrders}
          onUpdateStatus={updateStatus}
        />

        {history.length > 0 && (
          <div className="mt-6">
            <h3 className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2.5">
              Service History
            </h3>
            <div className="space-y-2.5">
              {history.map((record) => (
                <div
                  key={record.id}
                  className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-1.5">
                    <span className="text-sm font-medium text-slate-900 dark:text-zinc-200">
                      {record.description}
                    </span>
                    <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                      {record.date}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs text-slate-500 dark:text-zinc-400">
                    <span className="capitalize">{record.type}</span>
                    <span className="text-slate-300 dark:text-zinc-700">·</span>
                    <span>{record.performedBy}</span>
                    <span className="text-slate-300 dark:text-zinc-700">·</span>
                    <span className="font-mono">{record.duration}h</span>
                    {record.cost !== undefined && (
                      <>
                        <span className="text-slate-300 dark:text-zinc-700">·</span>
                        <span className="font-mono text-slate-700 dark:text-zinc-300">
                          ${record.cost}
                        </span>
                      </>
                    )}
                  </div>
                  {record.findings && (
                    <p className="text-xs text-slate-600 dark:text-zinc-400 bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 rounded-md p-2.5 mt-2.5">
                      {record.findings}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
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
    <div className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-zinc-800/60 last:border-0">
      <span className="text-slate-500 dark:text-zinc-400">{label}</span>
      <span
        className={clsx(
          'font-mono font-medium tabular-nums',
          danger ? 'text-red-700 dark:text-red-400' : 'text-slate-800 dark:text-zinc-200'
        )}
      >
        {value}
      </span>
    </div>
  );
}
