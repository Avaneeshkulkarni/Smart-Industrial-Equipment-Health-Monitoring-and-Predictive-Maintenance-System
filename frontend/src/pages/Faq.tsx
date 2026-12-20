import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, HelpCircle, Search } from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { cn } from '../components/ui/cn';

type FaqCategory = 'all' | 'formulas' | 'models' | 'data';

interface FaqItem {
  id: string;
  category: Exclude<FaqCategory, 'all'>;
  categoryLabel: string;
  question: string;
  answer: string;
  formulas?: Array<{ label: string; expression: string }>;
  notes?: string[];
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'health-score',
    category: 'formulas',
    categoryLabel: 'Formulas & Scoring',
    question: 'How is the Health Score calculated?',
    answer:
      'PredictX computes a composite Health Score on a 0–100 scale by combining supervised failure probability from XGBoost, unsupervised anomaly deviation from Isolation Forest, and (for Compressor and Pump) temporal sequence risk from the LSTM. Values are clipped to [0, 100].',
    formulas: [
      {
        label: 'CNC Machine & Robotic Arm',
        expression: 'Health Score = clip(100 − 0.60 × R_XGB − 0.40 × R_anom, 0, 100)',
      },
      {
        label: 'where R_XGB',
        expression: 'R_XGB = 100 × p_XGB   (XGBoost 24h failure probability × 100)',
      },
      {
        label: 'Compressor',
        expression:
          'Composite Risk = 0.60 × p_XGB + 0.30 × p_LSTM + 0.10 × (R_anom / 100)\nHealth Score = clip(100 − 100 × Composite Risk, 0, 100)',
      },
      {
        label: 'Centrifugal Pump',
        expression:
          'Composite Risk = 0.75 × p_XGB + 0.15 × p_LSTM + 0.10 × (R_anom / 100)\nHealth Score = clip(100 − 100 × Composite Risk, 0, 100)',
      },
    ],
    notes: [
      'Status bands: Healthy (>= 80), Warning (60–79.9), Degrading (30–59.9), Critical (< 30).',
    ],
  },
  {
    id: 'anomaly-risk',
    category: 'formulas',
    categoryLabel: 'Formulas & Scoring',
    question: 'How is Isolation Forest Anomaly Risk (R_anom) calculated?',
    answer:
      'The Isolation Forest evaluates how far the current standardized telemetry vector deviates from the normal operating baseline. Its negated decision_function score is min-max normalized against training-time bounds [score_min, score_max] and scaled to 0–100%.',
    formulas: [
      {
        label: 'Anomaly Risk (%)',
        expression:
          'R_anom = clip(((-decision_function(X_scaled) − score_min) / (score_max − score_min)) × 100, 0, 100)',
      },
    ],
    notes: [
      'An anomaly warning triggers when R_anom >= 70%.',
      'R_anom measures out-of-distribution deviation, not a direct probability of failure.',
    ],
  },
  {
    id: 'risk-vs-probability',
    category: 'formulas',
    categoryLabel: 'Formulas & Scoring',
    question: 'What is the difference between Failure Probability and Failure Risk?',
    answer:
      'Failure Probability (p_XGB or p_LSTM, 0–100%) is the direct binary classifier score estimating whether the telemetry matches labeled failure_within_24h = 1 cases. Derived Risk Index (riskScore, 0–100) is the complement of the composite Health Score, blending failure probability with unsupervised anomaly deviation.',
    formulas: [
      {
        label: 'Derived Risk Index',
        expression: 'riskScore = round(100.0 − Health Score, 1)',
      },
    ],
    notes: [
      'A machine can have low XGBoost failure probability (e.g. 3.7%) yet a higher Derived Risk Index (e.g. 16.3 / 100) if Isolation Forest detects unusual operating conditions.',
    ],
  },
  {
    id: 'failure-gating',
    category: 'formulas',
    categoryLabel: 'Formulas & Scoring',
    question: 'How does the system decide when to trigger a Failure Prediction (predictedFailure = 1)?',
    answer:
      'Each equipment type uses a decision-gating rule combining individual signal thresholds so transient noise does not trigger false alarms.',
    formulas: [
      {
        label: 'CNC Machine & Robotic Arm',
        expression:
          'predictedFailure = 1  if  (p_XGB >= 0.45)  OR  (p_XGB >= τ_XGB AND (R_anom >= 50% OR p_LSTM >= τ_LSTM))',
      },
      {
        label: 'Compressor & Centrifugal Pump',
        expression:
          'predictedFailure = 1  if  (Composite Risk >= τ_comp)  OR  (p_XGB >= 0.45)',
      },
    ],
    notes: [
      'CNC thresholds: τ_XGB = 0.15, τ_LSTM = 0.61. Robotic Arm: τ_XGB = 0.32, τ_LSTM = 0.74.',
      'Compressor composite threshold: τ_comp = 0.56. Pump composite threshold: τ_comp = 0.57.',
    ],
  },
  {
    id: 'calibration-brier',
    category: 'formulas',
    categoryLabel: 'Formulas & Scoring',
    question: 'How are Brier Score, Calibration Error (ECE), and 95% Uncertainty Intervals calculated?',
    answer:
      'When you upload a CSV or run evaluation with ground-truth binary labels (failure_within_24h), PredictX isolates labels from model inputs and computes proper scoring and calibration metrics across uniform probability bins.',
    formulas: [
      {
        label: 'Brier Score',
        expression: 'Brier = (1 / N) × Σ (p_i − y_i)²   (lower is better; 0 is perfect)',
      },
      {
        label: 'Expected Calibration Error (ECE)',
        expression: 'ECE = Σ_b (n_b / N) × |observed_freq_b − mean_pred_prob_b|',
      },
      {
        label: '95% Wilson Score Interval (per bin)',
        expression:
          'CI_95 = (p̂ + z²/(2n) ± z × sqrt((p̂(1 − p̂) + z²/(4n)) / n)) / (1 + z²/n),   z = 1.96',
      },
    ],
    notes: [
      'When no labeled evaluation data is available, per-prediction confidence is returned as null/Unavailable rather than substituting global accuracy.',
    ],
  },
  {
    id: 'rul-unavailable',
    category: 'models',
    categoryLabel: 'Models & Integrity',
    question: 'Why does Remaining Useful Life (RUL) show "Unavailable"?',
    answer:
      'The trained models currently on disk are 24-hour binary failure classifiers (failure_within_24h) and an anomaly detector—not longitudinal run-to-failure survival or regression models. A 24-hour failure probability cannot authentically determine whether a healthy machine has 15 days or 250 days remaining, so heuristic day estimates are withheld.',
  },
  {
    id: 'fault-diagnosis-unavailable',
    category: 'models',
    categoryLabel: 'Models & Integrity',
    question: 'Why does Fault Mode Diagnosis show "Unavailable"?',
    answer:
      'All four active XGBoost models are binary classifiers (classes [0, 1]) rather than multi-class fault classifiers. Because multiple failure modes (such as pump cavitation, bearing wear, and flow blockage) can raise the same vibration or temperature signals, a binary predictor cannot attribute risk to a specific named fault.',
  },
  {
    id: 'imputation-features',
    category: 'models',
    categoryLabel: 'Models & Integrity',
    question: 'Which sensor features and missing-value imputation method are used?',
    answer:
      'Models ingest 7 base telemetry channels: vibration_rms, temperature_motor, current_phase_avg, pressure_level, rpm, ambient_temp, and hours_since_maintenance. Missing numeric values are imputed using scikit-learn SimpleImputer(strategy="median") fitted during training.',
    notes: [
      'CNC Machine, Compressor, and Robotic Arm add 5-step rolling means and 1-step diffs (17 total features).',
      'Centrifugal Pump uses the 7 numeric channels plus 3 one-hot operating_mode flags (idle, normal, peak) for 10 total features.',
      'LSTM models consume a 20-step sliding sequence window (sequence_length = 20).',
    ],
  },
  {
    id: 'add-equipment-sources',
    category: 'data',
    categoryLabel: 'Data & Sensors',
    question: 'How do I add new equipment and connect a live sensor or upload a dataset?',
    answer:
      'On the Equipment inventory page, click "Add equipment", enter the machine details, and choose one of two data sources: (1) Connect to live sensor—either push JSON telemetry via REST (POST /api/equipment/{id}/readings) or configure an external HTTP JSON endpoint for polling—or (2) Upload dataset (CSV) to ingest historical telemetry rows and generate ML predictions and charts immediately.',
    notes: [
      'You can switch between Live sensor and Upload dataset at any time from the Prediction data source card on the Machine details page.',
      'For uploaded CSVs with historical timestamps, select the "All recorded" (ALL) time window to view all rows.',
    ],
  },
];

const CATEGORY_OPTIONS: Array<{ value: FaqCategory; label: string }> = [
  { value: 'all', label: 'All topics' },
  { value: 'formulas', label: 'Formulas & Scoring' },
  { value: 'models', label: 'Models & Integrity' },
  { value: 'data', label: 'Data & Sensors' },
];

export function Faq(): React.ReactElement {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<FaqCategory>('all');
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set(['health-score', 'risk-vs-probability']));

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return FAQ_ITEMS.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      const inQuestion = item.question.toLowerCase().includes(q);
      const inAnswer = item.answer.toLowerCase().includes(q);
      const inFormula = item.formulas?.some(
        (f) => f.label.toLowerCase().includes(q) || f.expression.toLowerCase().includes(q),
      );
      return inQuestion || inAnswer || Boolean(inFormula);
    });
  }, [search, category]);

  function toggleItem(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function expandAll() {
    setOpenIds(new Set(filteredItems.map((i) => i.id)));
  }

  function collapseAll() {
    setOpenIds(new Set());
  }

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <HelpCircle size={20} className="text-[var(--text-secondary)]" aria-hidden="true" />
            <h2 className="text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)]">
              Frequently asked questions
            </h2>
          </div>
          <p className="text-[14px] text-[var(--text-secondary)]">
            Formulas, model behavior, and data ingestion guides for PredictX.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={expandAll}>
            Expand all
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={collapseAll}>
            Collapse all
          </Button>
        </div>
      </div>

      {/* Search & Category Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-[320px]">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search questions or formulas…"
            aria-label="Search FAQ"
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="FAQ categories">
          {CATEGORY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setCategory(opt.value)}
              className={cn(
                'rounded-[6px] border px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer',
                category === opt.value
                  ? 'border-[var(--text-primary)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                  : 'border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* FAQ Accordion List */}
      {filteredItems.length === 0 ? (
        <Card className="p-6 text-center text-[14px] text-[var(--text-secondary)]">
          No FAQ entries matched &ldquo;{search}&rdquo;.
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const isOpen = openIds.has(item.id);
            return (
              <Card key={item.id} className="overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleItem(item.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                >
                  <div className="space-y-1 min-w-0">
                    <span className="inline-block rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                      {item.categoryLabel}
                    </span>
                    <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                      {item.question}
                    </h3>
                  </div>
                  {isOpen ? (
                    <ChevronDown size={18} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                  ) : (
                    <ChevronRight size={18} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                  )}
                </button>

                {isOpen && (
                  <div className="border-t border-[var(--border-default)] px-4 py-4 space-y-3 text-[13px] leading-6 text-[var(--text-secondary)]">
                    <p className="text-[var(--text-primary)]">{item.answer}</p>

                    {item.formulas && item.formulas.length > 0 && (
                      <div className="space-y-2">
                        {item.formulas.map((f) => (
                          <div
                            key={f.label}
                            className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3"
                          >
                            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-secondary)] mb-1">
                              {f.label}
                            </p>
                            <pre className="whitespace-pre-wrap font-mono text-[12px] text-[var(--text-primary)]">
                              {f.expression}
                            </pre>
                          </div>
                        ))}
                      </div>
                    )}

                    {item.notes && item.notes.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1 text-[12px] text-[var(--text-secondary)]">
                        {item.notes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
export default Faq;
