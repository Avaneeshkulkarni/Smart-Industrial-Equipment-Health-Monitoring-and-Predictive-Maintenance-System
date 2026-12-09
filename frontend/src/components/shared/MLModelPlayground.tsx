import React, { useState, useEffect, useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Cpu,
  Activity,
  AlertTriangle,
  CheckCircle2,
  Sliders,
  ShieldCheck,
  AlertCircle,
  FileQuestion,
} from 'lucide-react';
import {
  runEquipmentInference,
  type MLTelemetryInput,
  type MLPredictionResponse,
} from '../../services/mlApi';
import { clsx } from 'clsx';

interface MLModelPlaygroundProps {
  equipmentType?: string;
  equipmentName?: string;
  initialValues?: Partial<MLTelemetryInput>;
  onInferenceChange?: (result: MLPredictionResponse) => void;
}

type PresetSeverity = 'healthy' | 'warning' | 'degrading' | 'critical';

interface EquipmentPresets {
  title: string;
  subtitle: string;
  badge: string;
  accuracy: string;
  f1: string;
  presets: Record<
    string,
    { name: string; desc: string; severity: PresetSeverity; values: MLTelemetryInput }
  >;
}

const SEVERITY_DOT: Record<PresetSeverity, string> = {
  healthy: 'bg-emerald-500',
  warning: 'bg-amber-500',
  degrading: 'bg-orange-500',
  critical: 'bg-red-500',
};

const EQUIPMENT_CONFIGS: Record<string, EquipmentPresets> = {
  robotic_arm: {
    title: 'Robotic Arm Multi-Signal Model',
    subtitle: 'XGBoost (24h risk) + Isolation Forest (anomaly) + Temporal LSTM',
    badge: 'xgb_model.pkl',
    accuracy: '93.9%',
    f1: '0.956',
    presets: {
      nominal: {
        name: 'Nominal Baseline',
        desc: 'Standard pick-and-place operating cycle',
        severity: 'healthy',
        values: {
          vibration_rms: 1.35,
          temperature_motor: 48.0,
          current_phase_avg: 14.5,
          pressure_level: 6.2,
          rpm: 1600,
          ambient_temp: 22.0,
          hours_since_maintenance: 80,
        },
      },
      bearingWear: {
        name: 'Joint Bearing Wear',
        desc: 'Elevated mechanical friction in joint bearings',
        severity: 'warning',
        values: {
          vibration_rms: 3.6,
          temperature_motor: 68.0,
          current_phase_avg: 21.0,
          pressure_level: 5.8,
          rpm: 1520,
          ambient_temp: 24.5,
          hours_since_maintenance: 450,
        },
      },
      pressureLeak: {
        name: 'Pneumatic Leak & Drag',
        desc: 'Line pressure drop with actuator compensation',
        severity: 'degrading',
        values: {
          vibration_rms: 4.8,
          temperature_motor: 76.0,
          current_phase_avg: 26.5,
          pressure_level: 3.8,
          rpm: 1380,
          ambient_temp: 28.0,
          hours_since_maintenance: 720,
        },
      },
      criticalSpike: {
        name: 'Imminent Breakdown',
        desc: 'Severe joint friction, overheating, and vibration',
        severity: 'critical',
        values: {
          vibration_rms: 6.8,
          temperature_motor: 89.0,
          current_phase_avg: 33.0,
          pressure_level: 2.9,
          rpm: 1150,
          ambient_temp: 31.0,
          hours_since_maintenance: 950,
        },
      },
    },
  },
  cnc_machine: {
    title: 'CNC Machine Multi-Signal Model',
    subtitle: 'XGBoost (thresh 0.15) + Isolation Forest + Keras 2-Layer LSTM',
    badge: 'cnc_complete_system.pkl',
    accuracy: '94.2%',
    f1: '0.948',
    presets: {
      nominal: {
        name: 'Precision Milling',
        desc: 'Normal cutting load and spindle speed',
        severity: 'healthy',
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
      toolDegradation: {
        name: 'Progressive Tool Wear',
        desc: 'Flank wear increasing spindle chatter and load',
        severity: 'warning',
        values: {
          vibration_rms: 3.4,
          temperature_motor: 64.0,
          current_phase_avg: 20.5,
          pressure_level: 5.6,
          rpm: 1540,
          ambient_temp: 23.5,
          hours_since_maintenance: 480,
        },
      },
      chatterResonance: {
        name: 'Spindle Resonance',
        desc: 'Harmonic vibration affecting surface finish',
        severity: 'degrading',
        values: {
          vibration_rms: 5.2,
          temperature_motor: 78.5,
          current_phase_avg: 28.0,
          pressure_level: 4.2,
          rpm: 1420,
          ambient_temp: 27.0,
          hours_since_maintenance: 780,
        },
      },
      catastrophicBreak: {
        name: 'Bearing Seizure',
        desc: 'Thermal runaway and mechanical overload',
        severity: 'critical',
        values: {
          vibration_rms: 7.2,
          temperature_motor: 94.0,
          current_phase_avg: 35.0,
          pressure_level: 2.4,
          rpm: 980,
          ambient_temp: 32.0,
          hours_since_maintenance: 1100,
        },
      },
    },
  },
  compressor: {
    title: 'Industrial Compressor Tri-Signal Model',
    subtitle: 'Weighted ensemble: 60% XGBoost + 30% LSTM + 10% Isolation Forest (thresh 0.56)',
    badge: 'compressor_predictive_maintenance_model.pkl',
    accuracy: '95.1%',
    f1: '0.962',
    presets: {
      nominal: {
        name: 'Continuous Compression',
        desc: 'Balanced pressures and stable oil temperature',
        severity: 'healthy',
        values: {
          vibration_rms: 1.45,
          temperature_motor: 48.0,
          current_phase_avg: 14.5,
          pressure_level: 6.2,
          rpm: 1600,
          ambient_temp: 22.0,
          hours_since_maintenance: 90,
        },
      },
      valveLeak: {
        name: 'Discharge Valve Leak',
        desc: 'Pressure bleedback causing cyclic heating',
        severity: 'warning',
        values: {
          vibration_rms: 3.8,
          temperature_motor: 70.0,
          current_phase_avg: 22.5,
          pressure_level: 5.1,
          rpm: 1510,
          ambient_temp: 25.0,
          hours_since_maintenance: 520,
        },
      },
      intercoolerFouling: {
        name: 'Intercooler Fouling',
        desc: 'Thermal buildup and airflow restriction',
        severity: 'degrading',
        values: {
          vibration_rms: 4.9,
          temperature_motor: 82.0,
          current_phase_avg: 27.8,
          pressure_level: 3.9,
          rpm: 1390,
          ambient_temp: 29.5,
          hours_since_maintenance: 810,
        },
      },
      criticalOverheat: {
        name: 'Rotor Surge Overheat',
        desc: 'Vibration runaway and high casing temperature',
        severity: 'critical',
        values: {
          vibration_rms: 6.9,
          temperature_motor: 96.0,
          current_phase_avg: 34.5,
          pressure_level: 2.3,
          rpm: 1100,
          ambient_temp: 33.0,
          hours_since_maintenance: 1050,
        },
      },
    },
  },
  pump: {
    title: 'Centrifugal Pump Tri-Signal Model',
    subtitle: 'Weighted ensemble: 75% XGBoost + 15% LSTM + 10% Isolation Forest (thresh 0.57)',
    badge: 'pump_predictive_maintenance.pkl',
    accuracy: '95.0%',
    f1: '0.960',
    presets: {
      nominal: {
        name: 'Rated Flow',
        desc: 'Nominal discharge pressure and vibration',
        severity: 'healthy',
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
      cavitation: {
        name: 'Impeller Cavitation',
        desc: 'High-frequency casing vibration from vapor collapse',
        severity: 'warning',
        values: {
          vibration_rms: 3.5,
          temperature_motor: 62.0,
          current_phase_avg: 19.5,
          pressure_level: 4.8,
          rpm: 1520,
          ambient_temp: 24.0,
          hours_since_maintenance: 420,
        },
      },
      sealLeak: {
        name: 'Mechanical Seal Friction',
        desc: 'Thermal rise with localized pressure drop',
        severity: 'degrading',
        values: {
          vibration_rms: 4.6,
          temperature_motor: 74.0,
          current_phase_avg: 24.0,
          pressure_level: 3.6,
          rpm: 1410,
          ambient_temp: 27.5,
          hours_since_maintenance: 750,
        },
      },
      bearingSeizure: {
        name: 'Critical Bearing Fault',
        desc: 'Hydraulic instability and thermal runaway',
        severity: 'critical',
        values: {
          vibration_rms: 6.8,
          temperature_motor: 92.0,
          current_phase_avg: 32.5,
          pressure_level: 2.1,
          rpm: 1050,
          ambient_temp: 31.0,
          hours_since_maintenance: 1020,
        },
      },
    },
  },
};

export const MLModelPlayground: React.FC<MLModelPlaygroundProps> = ({
  equipmentType = 'cnc_machine',
  equipmentName,
  initialValues,
  onInferenceChange,
}) => {
  const normalizedType = useMemo(() => {
    const t = equipmentType.toLowerCase();
    if (t.includes('robotic') || t.includes('arm')) return 'robotic_arm';
    if (t.includes('cnc')) return 'cnc_machine';
    if (t.includes('compressor') || t.includes('cmp')) return 'compressor';
    if (t.includes('pump') || t.includes('pmp')) return 'pump';
    return t;
  }, [equipmentType]);

  const isModelAvailable = ['cnc_machine', 'compressor', 'pump'].includes(normalizedType);
  const activeConfig = EQUIPMENT_CONFIGS[normalizedType] || EQUIPMENT_CONFIGS.cnc_machine;

  const [telemetry, setTelemetry] = useState<MLTelemetryInput>({
    vibration_rms: initialValues?.vibration_rms ?? 1.4,
    temperature_motor: initialValues?.temperature_motor ?? 48.0,
    current_phase_avg: initialValues?.current_phase_avg ?? 14.5,
    pressure_level: initialValues?.pressure_level ?? 6.2,
    rpm: initialValues?.rpm ?? 1600,
    ambient_temp: initialValues?.ambient_temp ?? 22.0,
    hours_since_maintenance: initialValues?.hours_since_maintenance ?? 100,
  });

  const [activePreset, setActivePreset] = useState<string>('nominal');

  const { mutate, data: result } = useMutation({
    mutationFn: (data: MLTelemetryInput) => runEquipmentInference(normalizedType, data),
    onSuccess: (data) => {
      if (onInferenceChange) {
        onInferenceChange(data);
      }
    },
  });

  useEffect(() => {
    if (isModelAvailable) {
      mutate(telemetry);
    }
  }, [telemetry, normalizedType, isModelAvailable, mutate]);

  const handleSliderChange = (key: keyof MLTelemetryInput, val: number) => {
    setActivePreset('custom');
    setTelemetry((prev) => ({ ...prev, [key]: val }));
  };

  const applyPreset = (presetKey: string) => {
    setActivePreset(presetKey);
    const p = activeConfig.presets[presetKey];
    if (p) {
      setTelemetry(p.values);
    }
  };

  const getStatusColor = (status?: string) => {
    switch (status) {
      case 'Healthy':
        return 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/25';
      case 'Warning':
        return 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/25';
      case 'Degrading':
        return 'text-orange-700 bg-orange-50 border-orange-200 dark:text-orange-400 dark:bg-orange-500/10 dark:border-orange-500/25';
      case 'Critical':
        return 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-500/10 dark:border-red-500/25';
      default:
        return 'text-slate-600 bg-slate-100 border-slate-200 dark:text-zinc-400 dark:bg-zinc-800 dark:border-zinc-700';
    }
  };

  if (!isModelAvailable) {
    return (
      <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-amber-600 dark:text-amber-400">
            <FileQuestion className="h-5 w-5" />
          </div>
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {normalizedType === 'robotic_arm'
                  ? 'Robotic Arm Model Disabled'
                  : `Model Unavailable for ${equipmentName || equipmentType}`}
              </h2>
              <span className="rounded bg-amber-50 dark:bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/25">
                {normalizedType === 'robotic_arm' ? 'Disabled by config' : 'Awaiting artifact'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
              {normalizedType === 'robotic_arm'
                ? 'Robotic Arm simulation is disabled in this configuration. Active models are available for CNC Machine, Industrial Compressor, and Centrifugal Pump.'
                : `No trained ML model artifact is present on disk for ${normalizedType}. PredictX does not synthesize fallback predictions.`}
            </p>
            <div className="mt-3 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#0b0d11] p-3 text-xs text-slate-600 dark:text-zinc-400 space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-zinc-300 mb-1">
                <AlertCircle className="h-3.5 w-3.5 text-slate-400 dark:text-zinc-400" />
                Active model bundles
              </div>
              <p>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">CNC Machine:</span>{' '}
                <code className="text-slate-800 dark:text-zinc-300">cnc_complete_system.pkl</code>
              </p>
              <p>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">Compressor:</span>{' '}
                <code className="text-slate-800 dark:text-zinc-300">
                  compressor_predictive_maintenance_model.pkl
                </code>
              </p>
              <p>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  Centrifugal Pump:
                </span>{' '}
                <code className="text-slate-800 dark:text-zinc-300">
                  pump_predictive_maintenance.pkl
                </code>
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-zinc-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-slate-100 dark:bg-[#161a22] border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300">
            <Cpu className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {activeConfig.title}
              </h2>
              <span className="rounded bg-slate-100 dark:bg-[#161a22] px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-zinc-400 border border-slate-200 dark:border-zinc-800">
                {activeConfig.badge}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">{activeConfig.subtitle}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#0b0d11] px-3 py-1.5 text-xs text-slate-500 dark:text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            Accuracy:{' '}
            <span className="font-mono font-medium text-slate-800 dark:text-zinc-200">
              {activeConfig.accuracy}
            </span>
          </span>
          <span className="text-slate-300 dark:text-zinc-700">|</span>
          <span>
            F1:{' '}
            <span className="font-mono font-medium text-slate-800 dark:text-zinc-200">
              {activeConfig.f1}
            </span>
          </span>
        </div>
      </div>

      {/* Presets */}
      <div>
        <span className="text-xs font-medium text-slate-500 dark:text-zinc-400 block mb-2">
          Scenario presets
        </span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Object.entries(activeConfig.presets).map(([key, p]) => (
            <button
              key={key}
              type="button"
              onClick={() => applyPreset(key)}
              className={clsx(
                'flex flex-col items-start rounded-md border p-2.5 text-left transition-colors cursor-pointer',
                activePreset === key
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
                  : 'border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#0b0d11] hover:border-slate-300 dark:hover:border-zinc-700'
              )}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-900 dark:text-zinc-100">
                <span className={clsx('w-1.5 h-1.5 rounded-full', SEVERITY_DOT[p.severity])} />
                <span>{p.name}</span>
              </div>
              <span className="mt-1 line-clamp-1 text-[11px] text-slate-500 dark:text-zinc-500">
                {p.desc}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Controls & Output */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Sliders */}
        <div className="space-y-4 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#0b0d11] p-4 lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 pb-2.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-zinc-300">
              <Sliders className="h-3.5 w-3.5 text-slate-500 dark:text-zinc-400" />
              Telemetry Inputs
            </span>
            <span className="text-[11px] text-slate-500 dark:text-zinc-500">
              Live inference on change
            </span>
          </div>

          <SliderControl
            label="Vibration RMS"
            value={telemetry.vibration_rms}
            display={`${telemetry.vibration_rms.toFixed(2)} mm/s`}
            min={0.4}
            max={8.0}
            step={0.05}
            hints={['0.4 mm/s', '4.0 warn', '6.0+ crit']}
            onChange={(v) => handleSliderChange('vibration_rms', v)}
          />

          <SliderControl
            label="Operating Temperature"
            value={telemetry.temperature_motor}
            display={`${telemetry.temperature_motor.toFixed(1)} °C`}
            min={30}
            max={110}
            step={0.5}
            hints={['30 °C', '75 °C warn', '85 °C+ crit']}
            onChange={(v) => handleSliderChange('temperature_motor', v)}
          />

          <SliderControl
            label="Phase Current"
            value={telemetry.current_phase_avg}
            display={`${telemetry.current_phase_avg.toFixed(1)} A`}
            min={5}
            max={38}
            step={0.5}
            hints={['5 A', '24 A warn', '30 A+ crit']}
            onChange={(v) => handleSliderChange('current_phase_avg', v)}
          />

          <SliderControl
            label="Pressure Level"
            value={telemetry.pressure_level}
            display={`${telemetry.pressure_level.toFixed(2)} bar`}
            min={1.5}
            max={8.0}
            step={0.1}
            hints={['1.5 bar low', '4.5 warn', '6.2 nominal']}
            onChange={(v) => handleSliderChange('pressure_level', v)}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SliderControl
              label="Speed (RPM)"
              value={telemetry.rpm}
              display={`${Math.round(telemetry.rpm)} RPM`}
              min={500}
              max={2200}
              step={25}
              onChange={(v) => handleSliderChange('rpm', v)}
            />
            <SliderControl
              label="Operating Hours"
              value={telemetry.hours_since_maintenance}
              display={`${Math.round(telemetry.hours_since_maintenance)} hrs`}
              min={0}
              max={1200}
              step={10}
              onChange={(v) => handleSliderChange('hours_since_maintenance', v)}
            />
          </div>
        </div>

        {/* Output */}
        <div className="flex flex-col justify-between space-y-4 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#0b0d11] p-4 lg:col-span-5">
          <div className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#11141a] p-4 text-center">
            <span className="text-xs text-slate-500 dark:text-zinc-400">Composite Health Score</span>
            <div className="mt-2 flex items-center justify-center gap-3">
              <span className="text-3xl font-semibold text-slate-900 dark:text-zinc-100 font-mono tabular-nums">
                {result?.healthScore !== undefined ? result.healthScore.toFixed(1) : '--'}
              </span>
              <span className="text-sm text-slate-400 dark:text-zinc-500 font-mono">/ 100</span>
              <span
                className={clsx(
                  'rounded-md border px-2.5 py-0.5 text-xs font-medium',
                  getStatusColor(result?.healthStatus)
                )}
              >
                {result?.healthStatus || 'Evaluating…'}
              </span>
            </div>
            <p className="mt-2 text-[11px] font-mono text-slate-500 dark:text-zinc-500 truncate">
              {result?.formula || 'Multi-signal ensemble'}
            </p>
          </div>

          <div className="space-y-2.5">
            <span className="text-xs font-medium text-slate-500 dark:text-zinc-400 block">
              Signal Outputs
            </span>

            <SignalMeter
              label="XGBoost (24h risk)"
              valueText={result?.signals ? `${result.signals.xgboost.riskScore.toFixed(1)}%` : '--'}
              pct={Math.min(100, result?.signals?.xgboost?.riskScore ?? 0)}
              triggered={!!result?.signals?.xgboost?.triggered}
              meta={`Threshold: ${result?.signals?.xgboost?.threshold ?? 0.32}`}
              statusText={result?.signals?.xgboost?.triggered ? 'Exceeded' : 'Normal'}
            />

            <SignalMeter
              label="Isolation Forest"
              valueText={
                result?.signals ? `${result.signals.isolationForest.anomalyRisk.toFixed(1)}%` : '--'
              }
              pct={Math.min(100, result?.signals?.isolationForest?.anomalyRisk ?? 0)}
              triggered={!!result?.signals?.isolationForest?.triggered}
              meta={`Threshold: ${result?.signals?.isolationForest?.threshold ?? 70}%`}
              statusText={result?.signals?.isolationForest?.triggered ? 'Outlier' : 'Nominal'}
            />

            <SignalMeter
              label="Temporal LSTM"
              valueText={
                result?.signals ? `${(result.signals.lstm.probability * 100).toFixed(1)}%` : '--'
              }
              pct={Math.min(100, (result?.signals?.lstm?.probability ?? 0) * 100)}
              triggered={!!result?.signals?.lstm?.triggered}
              meta={`Threshold: ${
                result?.signals ? `${(result.signals.lstm.threshold * 100).toFixed(0)}%` : '60%'
              }`}
              statusText={result?.signals?.lstm?.triggered ? 'Warning' : 'Stable'}
            />
          </div>

          <div
            className={clsx(
              'rounded-md border p-3',
              result?.predictedFailure === 1
                ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300'
            )}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              {result?.predictedFailure === 1 ? (
                <>
                  <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                  <span>Failure Gated (Alert Triggered)</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Normal Operation</span>
                </>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-700 dark:text-zinc-300">
              {result?.decisionRule || 'Normal Operating Boundary'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

function SliderControl({
  label,
  value,
  display,
  min,
  max,
  step,
  hints,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  hints?: [string, string, string];
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span className="text-slate-700 dark:text-zinc-300 font-medium">{label}</span>
        <span className="font-mono text-blue-600 dark:text-blue-400 tabular-nums">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 dark:bg-zinc-800 accent-blue-600 dark:accent-blue-500"
      />
      {hints && (
        <div className="flex justify-between text-[10px] text-slate-500 dark:text-zinc-500 mt-0.5">
          <span>{hints[0]}</span>
          <span>{hints[1]}</span>
          <span>{hints[2]}</span>
        </div>
      )}
    </div>
  );
}

function SignalMeter({
  label,
  valueText,
  pct,
  triggered,
  meta,
  statusText,
}: {
  label: string;
  valueText: string;
  pct: number;
  triggered: boolean;
  meta: string;
  statusText: string;
}) {
  return (
    <div className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#11141a] p-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
          <Activity className="h-3 w-3 text-slate-400 dark:text-zinc-500" />
          {label}
        </span>
        <span className="font-mono font-medium text-slate-900 dark:text-zinc-200 tabular-nums">
          {valueText}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-800">
        <div
          className={clsx(
            'h-full transition-all duration-200',
            triggered ? 'bg-red-500' : 'bg-blue-600 dark:bg-blue-500'
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-500">
        <span>{meta}</span>
        <span
          className={
            triggered
              ? 'text-red-700 dark:text-red-400 font-medium'
              : 'text-emerald-700 dark:text-emerald-400'
          }
        >
          {statusText}
        </span>
      </div>
    </div>
  );
}

export default MLModelPlayground;
