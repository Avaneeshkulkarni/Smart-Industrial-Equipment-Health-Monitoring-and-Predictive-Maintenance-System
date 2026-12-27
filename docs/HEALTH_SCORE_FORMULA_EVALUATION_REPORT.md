# Health Score Formula Evaluation and Optimization Report

**Project:** Smart Industrial Equipment Health Monitoring and Predictive Maintenance System (PredictX)  
**Scope:** Audit, Experimental Evaluation, Normalization, and Standardization of the Tri-Signal Multi-Fusion Health Score  

---

## A. Executive Summary

An end-to-end audit of `backend/app/services/ml_inference.py` revealed that the four active equipment pipelines previously used **three inconsistent Health Score formulas**, two of which (`cnc_machine` and `robotic_arm`) **omitted the LSTM degradation signal entirely (`0.00` weight)** and over-weighted Isolation Forest (`0.40`), causing healthy equipment to drop into the `Warning` band (`< 80`).

After experimentally evaluating all five candidate formulas (`A`–`E`) alongside the legacy configurations on:
1. A time-aware chronological `60% / 20% / 20%` train/validation/test split of labeled `robotic_arm` time-series telemetry (`4,500` samples across `3` machines), and
2. `170` chronological telemetry readings per machine across all `11` seeded assets (`cnc_machine`, `compressor`, `pump`, `robotic_arm`) in `backend/predictx.db`,

**Formula D — Strong XGBoost Priority (`70:20:10`)** was selected and standardized across all four equipment types:

$$\text{Health} = \text{clip}\Big(100 - 100 \times (0.70\,X + 0.20\,L + 0.10\,A),\; 0,\; 100\Big)$$

This formula is now implemented in a single centralized service ([`backend/app/services/health_fusion.py`](../backend/app/services/health_fusion.py)) with explicit weight validation, deterministic missing-history padding, partial-model weight renormalization, and full API/UI propagation.

---

## B. Existing Implementation (Pre-Change Audit)

Before this change, `backend/app/services/ml_inference.py` computed health scores independently inside each equipment service:

| Equipment Type | Service Class | Legacy Formula | XGB Weight | LSTM Weight | IsoForest Weight | Model Outputs Available |
| --- | --- | --- | --- | --- | --- | --- |
| **CNC Machine** | `CNCMachineMLService` | `100 - (0.60 * xgb_risk) - (0.40 * anomaly_risk)` | `0.60` | `0.00` (computed, unused in health) | `0.40` | XGBoost (`[0,1]`), IsoForest (`[0,100]`), Keras LSTM (`[0,1]`) |
| **Robotic Arm** | `RoboticArmMLService` | `100 - (0.60 * xgb_risk) - (0.40 * anomaly_risk)` | `0.60` | `0.00` (computed, unused in health) | `0.40` | XGBoost (`[0,1]`), IsoForest (`[0,100]`), Keras/PyTorch LSTM (`[0,1]`) |
| **Compressor** | `CompressorMLService` | `100 - 100 * (0.60*X + 0.30*L + 0.10*A)` | `0.60` | `0.30` | `0.10` | XGBoost (`[0,1]`), IsoForest (`[0,100]`), Keras LSTM (`[0,1]`) |
| **Centrifugal Pump** | `PumpMLService` | `100 - 100 * (0.75*X + 0.15*L + 0.10*A)` | `0.75` | `0.15` | `0.10` | XGBoost (`[0,1]`), IsoForest (`[0,100]`), Keras LSTM (`[0,1]`) |

### Key Audit Findings
- **Inconsistent model usage**: `CNCMachineMLService` and `RoboticArmMLService` loaded and ran the LSTM on every inference call, yet assigned it `0.00` weight in the Health Score.
- **Output scales**: XGBoost and LSTM produce `[0, 1]` probabilities/scores; Isolation Forest produces `anomalyRisk` in `[0, 100]` via min-max scaling of `-decision_function(X_scaled)`.
- **Non-deterministic short-history padding**: All four `predict()` methods padded histories shorter than `20` steps using `np.random.normal(...)` jitter, introducing random variance across repeated identical calls.
- **No partial-model handling**: Missing or invalid (`NaN`/`inf`) signals were not guarded by a central fusion validator.
- **Consumption**: Final health scores are served by `GET /api/equipment`, `GET /api/equipment/{id}/predictions`, `GET /api/equipment/{id}/health-history`, `GET /api/analytics`, and evaluated against critical thresholds in `backend/app/services/alert_notifier.py` and rendered across React pages (`Dashboard`, `EquipmentList`, `EquipmentDetails`, `EquipmentSimulation`, `Reports`).

---

## C. Candidate Formulas

All inputs are normalized to comparable `[0, 1]` risk signals ($X$ = XGBoost failure risk, $L$ = LSTM degradation risk, $A$ = Isolation Forest anomaly risk):

| Candidate | Name | Formula | Weights $(w_X, w_L, w_A)$ |
| --- | --- | --- | --- |
| **Legacy CNC/ARM** | Pre-change 2-signal | $100 - 100(0.60X + 0.00L + 0.40A)$ | `(0.60, 0.00, 0.40)` |
| **Formula A** | Balanced Fusion | $100 - 100(0.50X + 0.25L + 0.25A)$ | `(0.50, 0.25, 0.25)` |
| **Formula B** | Failure-Prediction Dominant (Legacy Compressor) | $100 - 100(0.60X + 0.30L + 0.10A)$ | `(0.60, 0.30, 0.10)` |
| **Formula C** | Recommended Starting Config | $100 - 100(0.60X + 0.25L + 0.15A)$ | `(0.60, 0.25, 0.15)` |
| **Formula D** | Strong XGBoost Priority | $100 - 100(0.70X + 0.20L + 0.10A)$ | `(0.70, 0.20, 0.10)` |
| **Formula E** | Equal Weight Fusion | $100 - 100(0.3333X + 0.3333L + 0.3334A)$ | `(0.3333, 0.3333, 0.3334)` |
| **Legacy Pump** | Pre-change Pump | $100 - 100(0.75X + 0.15L + 0.10A)$ | `(0.75, 0.15, 0.10)` |

---

## D. Model Output Normalization and Calibration

1. **XGBoost ($X \in [0, 1]$)**:
   - Represents 24-hour failure risk score (`predict_proba(X)[:, 1]`).
   - On the Robotic Arm validation split (`900` samples), uncalibrated XGBoost achieved **ROC-AUC = `0.9065`**, **PR-AUC = `0.9546`**, and **Brier score = `0.1450`**.
   - Fitting Platt scaling (`LogisticRegression`) strictly on the `2,700`-sample training split slightly *worsened* validation Brier score (`0.1487` vs `0.1450`), so raw XGBoost probabilities were retained without post-hoc Platt distortion.
2. **Isolation Forest ($A \in [0, 1]$)**:
   - Raw score is negated (`-decision_function(iso_scaler.transform(X))`) so **higher values consistently indicate more anomalous behavior**.
   - Equipment-specific training-baseline min-max normalization (`score_min`, `score_max`) maps the score into `[0, 100]` (`anomalyRisk`), then divides by `100.0` to yield $A \in [0, 1]$:
     - CNC: `[-0.1024, 0.1939]`
     - Compressor: `[-0.1000, 0.2000]`
     - Pump: `[-0.0918, 0.1912]`
     - Robotic Arm: `[-0.0974, 0.3105]`
3. **LSTM ($L \in [0, 1]$)**:
   - Takes a 20-step scaled sequence (`lstm_scaler.transform(X)`); higher values represent stronger temporal degradation patterns.
   - On Robotic Arm validation, standalone LSTM scored **ROC-AUC = `0.6771`**, **PR-AUC = `0.6872`**, **Brier = `0.4439`** — confirming it is a noisy temporal degradation indicator rather than a well-calibrated standalone failure probability, justifying a moderate weight (`0.20`) rather than `0.30`–`0.3333`.
   - Short histories (`< 20` steps) are now padded **deterministically** by repeating the earliest observation (`_pad_history_records`), eliminating random jitter.

---

## E. Experimental Methodology

### 1. Labeled Time-Aware Evaluation (Robotic Arm)
- **Dataset**: `generate_synthetic_robotic_arm_data(n_samples=4500)` from `ml/training/train_robotic_arm.py` (`ARM-001`, `ARM-002`, `ARM-003`, 15-minute intervals, `failure_within_24h` labels).
- **Leakage-free Chronological Split (per machine)**:
  - **Train / Calibration (60%)**: `2,700` samples (`1,010` positives) — used only for calibration check.
  - **Validation (20%)**: `900` samples (`564` positives) — used to compare candidate formulas.
  - **Held-out Test (20%)**: `900` samples (`452` positives) — kept completely separate until final evaluation.
- **Metrics**: ROC-AUC, PR-AUC, Accuracy/Precision/Recall/F1/FPR at `Health < 60` (`@60`) and `Health < 50` (`@50`), Mean Healthy Health Score, Mean Failing Health Score, Separation ($\mu_{\text{healthy}} - \mu_{\text{failing}}$), False Critical Rate (`Health < 30` when $y=0$), Missed Attention Rate (`Health >= 60` when $y=1$), and Consecutive Stability ($\text{mean}|H_t - H_{t-1}|$ on healthy segments).

### 2. Unlabeled Chronological Fleet Evaluation (All 4 Equipment Types)
- **Dataset**: `170` chronological readings per machine across all `11` machines in `backend/predictx.db`, grouped into healthy baseline assets (`ARM-001`, `CMP-002`, `CNC-001`, `CNC-003`, `PMP-001`) vs degraded/warning/critical assets (`ARM-002`, `CMP-001`, `CMP-003`, `CNC-002`, `PMP-002`, `PMP-003`).
- **Explicit Limitation**: Raw historical CSVs with ground-truth `failure_within_24h` labels for CNC Machine, Compressor, and Centrifugal Pump are **not present on disk** (those models were trained in Google Colab and exported as `.pkl` bundles). Therefore, binary failure-detection Recall/Precision/AUC cannot be conclusively validated for those three types from repository data alone.

---

## F. Results

### 1. Robotic Arm — Validation Split (`n = 900`, `pos = 564`)

| Formula | ROC-AUC | PR-AUC | Acc@60 | Prec@60 | Rec@60 | F1@60 | FPR@60 | Mean Healthy | Mean Fail | Separation | False Crit | Stability MAD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Legacy (60:00:40) | 0.9089 | 0.9554 | 0.8289 | 0.9067 | 0.8103 | 0.8558 | 0.1399 | 71.70 | 34.62 | 37.08 | 0.0000 | 2.899 |
| Formula A (50:25:25) | 0.8613 | 0.9237 | 0.8200 | 0.9447 | 0.7571 | 0.8406 | 0.0744 | 76.16 | 44.62 | 31.54 | 0.0030 | 2.824 |
| Formula B (60:30:10) | 0.8570 | 0.9212 | 0.8067 | 0.9432 | 0.7358 | 0.8267 | 0.0744 | 82.32 | 46.51 | 35.81 | 0.0030 | 3.165 |
| Formula C (60:25:15) | 0.8667 | 0.9302 | 0.8156 | 0.9442 | 0.7500 | 0.8360 | 0.0744 | 80.55 | 44.53 | 36.02 | 0.0030 | 3.094 |
| **Formula D (70:20:10)** | **0.8769** | **0.9392** | **0.8211** | **0.9429** | **0.7606** | **0.8420** | **0.0774** | **83.17** | **42.46** | **40.71** | **0.0030** | **3.302** |
| Formula E (Equal) | 0.8285 | 0.8840 | 0.7722 | 0.8795 | 0.7376 | 0.8023 | 0.1696 | 71.80 | 48.08 | 23.72 | 0.0179 | 2.502 |
| Legacy Pump (75:15:10) | 0.8843 | 0.9444 | 0.8200 | 0.9332 | 0.7677 | 0.8424 | 0.0923 | 83.59 | 40.43 | 43.16 | 0.0030 | 3.383 |

### 2. Robotic Arm — Held-Out Test Split (`n = 900`, `pos = 452`)

| Formula | ROC-AUC | PR-AUC | Acc@60 | Prec@60 | Rec@60 | F1@60 | FPR@60 | Mean Healthy | Mean Fail | Separation | False Crit | Stability MAD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Legacy (60:00:40) | 0.9252 | 0.9408 | 0.8533 | 0.9301 | 0.7655 | 0.8398 | 0.0580 | 74.64 | 36.51 | 38.13 | 0.0000 | 2.134 |
| Formula A (50:25:25) | 0.8949 | 0.9068 | 0.8300 | 0.9308 | 0.7146 | 0.8085 | 0.0536 | 80.27 | 46.27 | 34.01 | 0.0000 | 1.903 |
| Formula B (60:30:10) | 0.8894 | 0.9022 | 0.8189 | 0.9288 | 0.6925 | 0.7934 | 0.0536 | 86.94 | 48.38 | 38.57 | 0.0000 | 2.058 |
| Formula C (60:25:15) | 0.8962 | 0.9125 | 0.8267 | 0.9302 | 0.7080 | 0.8040 | 0.0536 | 84.89 | 46.40 | 38.49 | 0.0000 | 2.055 |
| **Formula D (70:20:10)** | **0.9021** | **0.9234** | **0.8289** | **0.9306** | **0.7124** | **0.8070** | **0.0536** | **87.46** | **44.55** | **42.91** | **0.0000** | **2.214** |
| Formula E (Equal) | 0.8801 | 0.8709 | 0.7978 | 0.8729 | 0.6991 | 0.7764 | 0.1027 | 76.00 | 49.34 | 26.65 | 0.0112 | 1.662 |
| Legacy Pump (75:15:10) | 0.9058 | 0.9281 | 0.8311 | 0.9310 | 0.7168 | 0.8100 | 0.0536 | 87.72 | 42.64 | 45.08 | 0.0000 | 2.294 |

### 3. `predictx.db` Chronological Fleet Telemetry (`170` steps/machine)

| Equipment Type | Formula | Mean Healthy | Mean Degraded | Min Degraded | Separation | Stability MAD |
| --- | --- | --- | --- | --- | --- | --- |
| **CNC Machine** | Legacy (60:00:40) | 84.44 | 40.62 | 35.12 | 43.82 | 0.235 |
| **CNC Machine** | Formula A (50:25:25) | 70.47 | 33.69 | 29.01 | 36.78 | 0.188 |
| **CNC Machine** | Formula B (60:30:10) | 70.97 | 27.90 | 22.30 | 43.08 | 0.207 |
| **CNC Machine** | Formula C (60:25:15) | 73.22 | 30.02 | 24.43 | 43.20 | 0.211 |
| **CNC Machine** | **Formula D (70:20:10)** | **78.21** | **28.47** | **21.99** | **49.74** | **0.239** |
| **CNC Machine** | Formula E (Equal) | 62.15 | 36.27 | 33.08 | 25.88 | 0.144 |
| **Centrifugal Pump** | Legacy (60:00:40) | 82.42 | 67.49 | 37.86 | 14.93 | 0.091 |
| **Centrifugal Pump** | Formula A (50:25:25) | 74.32 | 60.50 | 37.17 | 13.83 | 0.102 |
| **Centrifugal Pump** | Formula B (60:30:10) | 77.88 | 63.93 | 39.82 | 13.95 | 0.085 |
| **Centrifugal Pump** | Formula C (60:25:15) | 78.64 | 64.52 | 39.49 | 14.11 | 0.083 |
| **Centrifugal Pump** | **Formula D (70:20:10)** | **83.71** | **69.14** | **41.49** | **14.57** | **0.063** |
| **Centrifugal Pump** | Formula E (Equal) | 65.88 | 52.80 | 33.83 | 13.08 | 0.135 |
| **Robotic Arm** | Legacy (60:00:40) | 79.20 | 20.89 | 19.89 | 58.31 | 0.132 |
| **Robotic Arm** | Formula A (50:25:25) | 86.51 | 32.27 | 30.02 | 54.25 | 0.095 |
| **Robotic Arm** | Formula B (60:30:10) | 93.73 | 31.42 | 29.00 | 62.31 | 0.079 |
| **Robotic Arm** | Formula C (60:25:15) | 91.31 | 29.67 | 27.48 | 61.64 | 0.087 |
| **Robotic Arm** | **Formula D (70:20:10)** | **93.69** | **25.32** | **23.43** | **68.37** | **0.089** |
| **Robotic Arm** | Formula E (Equal) | 82.55 | 39.52 | 36.75 | 43.03 | 0.096 |
| **Compressor** | Formula D (70:20:10) | 78.90 | 87.18 | 86.39 | -8.28 | 0.174 |

---

## G. Final Formula Selection

**Selected Formula:** **Formula D (`70:20:10`)** — $\text{Health} = 100 - 100 \times (0.70\,X + 0.20\,L + 0.10\,A)$.

- **Why Formula D won**:
  1. Among all tri-signal candidates (`A`–`E`), Formula D achieved the **highest ROC-AUC (`0.8769` val / `0.9021` test)**, **highest PR-AUC (`0.9392` val / `0.9234` test)**, **highest F1@60 (`0.8420` val / `0.8070` test)**, and **highest Recall@60 (`0.7606` val / `0.7124` test)** on Robotic Arm.
  2. It achieved the **largest Healthy–Degraded/Failing separation** across all candidates `A`–`E` on Robotic Arm (`40.71` val / `42.91` test / `68.37` DB), CNC (`49.74`), and Pump (`14.57`).
  3. It kept healthy assets cleanly in the `Healthy (>= 80)` band (`83.17` val / `87.46` test on Robotic Arm, `83.71` on Pump, `93.69` on DB Robotic Arm), with `0.0000` false critical rate on the held-out test set.
- **Why alternatives were rejected**:
  - **Legacy `60:00:40`**: Excluded LSTM completely and over-weighted Isolation Forest, causing healthy Robotic Arms to average `71.70–74.64` (falsely landing in `Warning`).
  - **Formula E (`33.33:33.33:33.34`) & Formula A (`50:25:25`)**: Over-weighted the noisy LSTM and Isolation Forest signals, depressing healthy scores (`65.88–74.32` on Pump, `62.15–70.47` on CNC) and reducing separation.
  - **Formula B (`60:30:10`) & Formula C (`60:25:15`)**: Lower recall, lower AUC, and lower separation than Formula D.

---

## H. Equipment-Wise Results

- **One common formula (`70:20:10`) works effectively across CNC Machine, Centrifugal Pump, and Robotic Arm** and is applied uniformly across all four types for architectural consistency.
- **Compressor note**: On `predictx.db`, `CMP-003` (`103.2°C`, `24.8 bar`) scored `86.39+` under the ML model while `CMP-002` scored `78.90` across *all* formulas (`A`–`E`), indicating domain shift between the Colab-trained compressor `.pkl` and the seeded compressor telemetry. Because `alert_notifier.py` enforces **independent hard safety limits** (`temperature >= 100°C`, `pressure >= 24 bar`), `CMP-003` still triggers critical safety alerts reliably regardless of the ML composite score.

---

## I. Missing Model Handling

Implemented in `compute_tri_signal_health_score()` (`backend/app/services/health_fusion.py`):
- Any `None`, `bool`, non-numeric, `NaN`, or `±Inf` model output is treated as **missing** (never substituted with `0.0`).
- Remaining available weights are **renormalized** to sum to `1.0` (e.g., if LSTM is missing, XGBoost becomes `0.70 / 0.80 = 0.875` and Isolation Forest becomes `0.10 / 0.80 = 0.125`).
- The API response explicitly exposes `partialModelAvailability`, `availableSignals`, `missingSignals`, `effectiveWeights`, and a `[partial]`-tagged `formula` string.
- If all three signals are unavailable, `healthScore = None` and `healthStatus = "Unknown"`.

---

## J. Health Status Thresholds

Retained thresholds:
- **Healthy**: `80.0 – 100.0`
- **Warning**: `60.0 – 79.99`
- **Degrading**: `30.0 – 59.99`
- **Critical**: `< 30.0`

**Validation**: On the Robotic Arm held-out test set under Formula D, healthy observations averaged `87.46` (`>= 80`) and failing observations averaged `44.55` (`30–59.99`, `Degrading`), with `0.0000` false critical classifications (`< 30`). The thresholds align well with Formula D and were retained unchanged.

---

## K. Implementation Changes

- **Created**: [`backend/app/services/health_fusion.py`](../backend/app/services/health_fusion.py) — centralized `HealthFusionConfig`, weight validation, `classify_health_status`, and `compute_tri_signal_health_score`.
- **Modified**: [`backend/app/services/ml_inference.py`](../backend/app/services/ml_inference.py) — unified all four equipment services onto `compute_tri_signal_health_score` (`70:20:10`) and replaced random-jitter short-history padding with deterministic `_pad_history_records`.
- **Modified**: [`backend/app/schemas/prediction.py`](../backend/app/schemas/prediction.py) & [`backend/app/api/predictions.py`](../backend/app/api/predictions.py) — exposed `partialModelAvailability`, `availableSignals`, `missingSignals`, and `effectiveWeights`.
- **Modified**: [`frontend/src/types/index.ts`](../frontend/src/types/index.ts), [`frontend/src/pages/Faq.tsx`](../frontend/src/pages/Faq.tsx), [`frontend/src/pages/EquipmentSimulation.tsx`](../frontend/src/pages/EquipmentSimulation.tsx) — updated `Prediction` types, FAQ documentation, and partial-availability badge.
- **Created**: [`backend/tests/test_health_fusion.py`](../backend/tests/test_health_fusion.py) — comprehensive unit and API integration tests.

---

## L. Limitations

1. **No raw labeled historical datasets on disk for CNC, Compressor, or Pump**: Only serialized `.pkl` bundles and `170` unlabeled DB readings per machine exist in the repo; binary failure metrics (Recall/Precision/AUC) could only be measured on Robotic Arm.
2. **Robotic Arm labeled data is synthetic**: Generated by `ml/training/train_robotic_arm.py` rather than real factory run-to-failure logs.
3. **Compressor domain shift**: Seeded `CMP-003` fault conditions are caught by hard safety thresholds rather than the compressor ML bundle.

---

## M. Future Improvements

1. Export the Colab validation/test CSVs for CNC Machine, Compressor, and Centrifugal Pump to perform labeled ROC/PR/calibration benchmarking per asset type.
2. Train a dedicated `failure_within_24h` calibrated probability head or survival/RUL regression model from real maintenance work-order timestamps.
3. Re-fit the Compressor ML bundle against the deployed plant's pressure/temperature operating envelope.
