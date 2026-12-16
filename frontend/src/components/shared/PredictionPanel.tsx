import React from 'react';
import { BarChart2, Cpu, Info } from 'lucide-react';
import type { Prediction } from '../../types';
import { Card } from '../ui/Card';
import { cn } from '../ui/cn';
import { sanitizeErrorMessage } from '../../utils/errorSanitizer';

interface PredictionPanelProps {
  prediction: Prediction;
  className?: string;
}

export function PredictionPanel({ prediction, className }: PredictionPanelProps): React.ReactElement {
  const isModelActive = Boolean(prediction.isRealModel) && prediction.available !== false;
  const anomalyPct =
    typeof prediction.anomalyScore === 'number' && Number.isFinite(prediction.anomalyScore)
      ? Math.round(prediction.anomalyScore * 100)
      : null;
  const derivedRiskIndex =
    typeof prediction.riskScore === 'number' && Number.isFinite(prediction.riskScore)
      ? Math.round(prediction.riskScore * 10) / 10
      : null;
  const compositeHealth =
    typeof prediction.healthScore === 'number' && Number.isFinite(prediction.healthScore)
      ? Math.round(prediction.healthScore * 10) / 10
      : null;

  const isFaultDiagnosisSupported = prediction.faultDiagnosisSupported === true;
  const rawFaults =
    isFaultDiagnosisSupported && Array.isArray(prediction.faultPredictions)
      ? prediction.faultPredictions
      : [];
  const validFaults = rawFaults.filter(
    (fault) =>
      Boolean(fault) &&
      typeof fault === 'object' &&
      typeof fault.failureMode === 'string' &&
      fault.failureMode.trim().length > 0 &&
      typeof fault.probability === 'number' &&
      Number.isFinite(fault.probability) &&
      fault.probability >= 0 &&
      fault.probability <= 1,
  );
  const sortedFaults = [...validFaults].sort((a, b) => b.probability - a.probability);
  const canRenderFaultDiagnosis = isFaultDiagnosisSupported && sortedFaults.length > 0;

  return (
    <Card className={cn('p-5 space-y-5', className)}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart2 size={16} className="text-[var(--text-secondary)]" aria-hidden="true" />
          <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
            Technical model diagnostics
          </h3>
        </div>

        {isModelActive ? (
          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--text-primary)]">
            <Cpu size={12} aria-hidden="true" />
            Active ML Pipeline
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--status-warning-text)]">
            <Info size={12} aria-hidden="true" />
            Model unavailable
          </span>
        )}
      </div>

      {/* Model provenance / availability explanation */}
      {isModelActive ? (
        <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5 space-y-2 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[var(--text-secondary)]">Pipeline:</span>
              <span className="font-medium text-[var(--text-primary)]">
                XGBoost + Isolation Forest + LSTM ensemble
              </span>
              {prediction.modelArtifact && (
                <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                  ({prediction.modelArtifact})
                </span>
              )}
            </div>
            {prediction.healthStatus && (
              <span className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-0.5 text-[12px] font-medium text-[var(--text-primary)]">
                {prediction.healthStatus}
              </span>
            )}
          </div>
          {prediction.decisionRule && (
            <p className="border-t border-[var(--border-default)] pt-2 text-[12px] font-mono text-[var(--text-secondary)]">
              Decision rule: {prediction.decisionRule}
            </p>
          )}
        </div>
      ) : (
        <div
          role="status"
          className="rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] px-3.5 py-3 text-[13px] text-[var(--status-warning-text)]"
        >
          <p className="font-medium">Model unavailable (fallback values shown)</p>
          <p className="mt-0.5 text-[12px]">
            {prediction.message
              ? sanitizeErrorMessage(
                  prediction.message,
                  'No trained machine learning model artifact is active for this equipment type.',
                )
              : 'No trained machine learning model artifact is active for this equipment type. Any displayed health score comes from stored database fallback state rather than live ML inference.'}
          </p>
        </div>
      )}

      {/* Individual model signals (clearly distinguished) */}
      {isModelActive && prediction.signals && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 space-y-1">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-primary)]">XGBoost classifier score</span>
              <span className="font-mono text-[var(--text-secondary)]">
                {prediction.signals.xgboost?.triggered ? 'Triggered' : 'Below threshold'}
              </span>
            </div>
            <p className="text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
              {typeof prediction.signals.xgboost?.probability === 'number'
                ? `${(prediction.signals.xgboost.probability * 100).toFixed(1)}%`
                : '—'}
            </p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Threshold{' '}
              {typeof prediction.signals.xgboost?.threshold === 'number'
                ? `${Math.round(prediction.signals.xgboost.threshold * 100)}%`
                : '—'}
            </p>
          </div>

          <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 space-y-1">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-primary)]">Isolation Forest</span>
              <span className="font-mono text-[var(--text-secondary)]">
                {prediction.signals.isolationForest?.triggered ? 'Out-of-distribution' : 'In-distribution'}
              </span>
            </div>
            <p className="text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
              {typeof prediction.signals.isolationForest?.anomalyRisk === 'number'
                ? `${Math.round(prediction.signals.isolationForest.anomalyRisk)}%`
                : '—'}
            </p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Anomaly threshold{' '}
              {typeof prediction.signals.isolationForest?.threshold === 'number'
                ? `${prediction.signals.isolationForest.threshold}%`
                : '—'}
            </p>
          </div>

          <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 space-y-1">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-primary)]">LSTM sequence output</span>
              <span className="font-mono text-[var(--text-secondary)]">
                {prediction.signals.lstm?.triggered ? 'Triggered' : 'Below threshold'}
              </span>
            </div>
            <p className="text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
              {typeof prediction.signals.lstm?.probability === 'number'
                ? `${(prediction.signals.lstm.probability * 100).toFixed(1)}%`
                : '—'}
            </p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Sequential output (thresh{' '}
              {typeof prediction.signals.lstm?.threshold === 'number'
                ? `${Math.round(prediction.signals.lstm.threshold * 100)}%`
                : '—'}
              ).
            </p>
          </div>
        </div>
      )}

      {/* Composite Health Score vs Arithmetic Derived Risk Index */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
          <p className="text-[12px] text-[var(--text-secondary)]">Composite health score</p>
          <p className="mt-1 text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
            {compositeHealth !== null ? `${compositeHealth}` : '—'}
            <span className="text-[12px] font-normal text-[var(--text-secondary)]"> / 100</span>
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {isModelActive ? 'Ensemble composite output' : 'Stored fallback value'}
          </p>
        </div>

        <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
          <p className="text-[12px] text-[var(--text-secondary)]">Derived risk index</p>
          <p className="mt-1 text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
            {derivedRiskIndex !== null ? `${derivedRiskIndex}` : '—'}
            <span className="text-[12px] font-normal text-[var(--text-secondary)]"> / 100</span>
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            Inverse of composite health (100 − score)
          </p>
        </div>

        <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
          <p className="text-[12px] text-[var(--text-secondary)]">Anomaly score</p>
          <p className="mt-1 text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
            {anomalyPct !== null ? `${anomalyPct}%` : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            Isolation Forest deviation index (0–100%)
          </p>
        </div>
      </div>

      {/* Calibration & Validated Uncertainty */}
      <div
        role="status"
        className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 space-y-1.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[13px] font-medium text-[var(--text-primary)]">
            Calibration &amp; prediction uncertainty
          </h4>
          {prediction.uncertaintyEstimate ? (
            <span className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-mono text-[var(--text-primary)]">
              95% CI: {(prediction.uncertaintyEstimate.confidenceInterval95[0] * 100).toFixed(1)}%–
              {(prediction.uncertaintyEstimate.confidenceInterval95[1] * 100).toFixed(1)}%
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
              <Info size={11} aria-hidden="true" />
              Unavailable
            </span>
          )}
        </div>
        {prediction.uncertaintyEstimate ? (
          <p className="text-[12px] text-[var(--text-secondary)]">
            Empirical failure rate in matching calibration bin:{' '}
            <span className="font-mono text-[var(--text-primary)]">
              {(prediction.uncertaintyEstimate.calibratedProbability * 100).toFixed(1)}%
            </span>{' '}
            (n={prediction.uncertaintyEstimate.binSampleCount}
            {typeof prediction.modelEvaluation?.brierScore === 'number'
              ? `, Brier=${prediction.modelEvaluation.brierScore.toFixed(4)}`
              : ''}
            ).
          </p>
        ) : (
          <p className="text-[12px] text-[var(--text-secondary)]">
            No validated calibration curve or Brier score is available for this model artifact; per-prediction confidence is withheld rather than substituting global accuracy.
          </p>
        )}
      </div>

      {/* Fault Mode Diagnosis (withheld when models are binary failure / anomaly predictors) */}
      {canRenderFaultDiagnosis ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[13px] font-medium text-[var(--text-primary)]">
              Failure mode breakdown
            </h4>
            <span className="text-[11px] text-[var(--text-secondary)]">
              Model-attributed probabilities
            </span>
          </div>
          <div className="space-y-2">
            {sortedFaults.map((fault, idx) => {
              const weightPct = Math.round(fault.probability * 100);
              return (
                <div
                  key={`${fault.failureMode}-${idx}`}
                  className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-2.5"
                >
                  <div className="flex items-center justify-between text-[13px] mb-1.5">
                    <span className="font-medium text-[var(--text-primary)]">
                      {fault.failureMode}
                    </span>
                    <span className="font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                      {weightPct}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--border-default)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--text-secondary)]"
                      style={{ width: `${Math.min(100, Math.max(0, weightPct))}%` }}
                      role="progressbar"
                      aria-valuenow={weightPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${fault.failureMode} probability: ${weightPct}%`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          role="status"
          className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 space-y-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[13px] font-medium text-[var(--text-primary)]">
              Fault mode diagnosis
            </h4>
            <span className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
              <Info size={11} aria-hidden="true" />
              Unavailable
            </span>
          </div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            {typeof prediction.faultDiagnosisMessage === 'string' &&
            prediction.faultDiagnosisMessage.trim().length > 0
              ? prediction.faultDiagnosisMessage
              : 'Active models predict overall binary failure risk and anomaly deviation only; no validated multi-class fault classifier is available to distinguish specific failure modes.'}
          </p>
        </div>
      )}
    </Card>
  );
}
