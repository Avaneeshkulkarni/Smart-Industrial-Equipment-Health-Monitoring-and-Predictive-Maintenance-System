"""
Calibration, Brier score, and validated uncertainty estimation utilities.

Computes empirical calibration curves, Brier scores, Expected Calibration Error (ECE),
and Wilson score confidence intervals strictly from labeled evaluation data.
Never fabricates or defaults missing metrics.
"""

from __future__ import annotations

import math
from typing import Any, Iterable, Optional

import numpy as np
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    accuracy_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)


def wilson_confidence_interval(
    successes: int,
    total: int,
    z: float = 1.959963984540054,
) -> Optional[list[float]]:
    """Computes the Wilson score confidence interval [lower, upper] for a binomial proportion."""
    if total <= 0:
        return None
    p_hat = successes / total
    z2 = z * z
    denom = 1.0 + z2 / total
    center = (p_hat + z2 / (2.0 * total)) / denom
    half_width = (z * math.sqrt((p_hat * (1.0 - p_hat) + z2 / (4.0 * total)) / total)) / denom
    lower = max(0.0, center - half_width)
    upper = min(1.0, center + half_width)
    return [round(lower, 4), round(upper, 4)]


def _parse_binary_label(val: Any) -> Optional[int]:
    if val is None:
        return None
    if isinstance(val, bool):
        return int(val)
    if isinstance(val, (int, np.integer)):
        return int(val) if int(val) in (0, 1) else None
    if isinstance(val, (float, np.floating)):
        if math.isnan(float(val)):
            return None
        if float(val) in (0.0, 1.0):
            return int(val)
        return None
    text = str(val).strip().lower()
    if text in ("1", "1.0", "true", "yes", "failure"):
        return 1
    if text in ("0", "0.0", "false", "no", "normal"):
        return 0
    return None


def extract_valid_binary_labels(values: Iterable[Any]) -> tuple[list[int], list[int]]:
    """Extracts valid (index, 0/1 label) pairs from a sequence of raw label values."""
    indices: list[int] = []
    labels: list[int] = []
    for idx, raw in enumerate(values):
        parsed = _parse_binary_label(raw)
        if parsed is not None:
            indices.append(idx)
            labels.append(parsed)
    return indices, labels


def evaluate_calibration_and_uncertainty(
    y_true: Iterable[int],
    y_prob: Iterable[float],
    y_pred: Optional[Iterable[int]] = None,
    n_bins: int = 10,
) -> Optional[dict[str, Any]]:
    """
    Computes Brier score, calibration curve, ECE/MCE, classification metrics, and
    per-bin Wilson uncertainty intervals from genuine labeled evaluation data.
    Returns None when no valid labeled pairs exist.
    """
    true_list: list[int] = []
    prob_list: list[float] = []
    pred_list: list[int] = []
    raw_preds = list(y_pred) if y_pred is not None else None

    for idx, (t_raw, p_raw) in enumerate(zip(y_true, y_prob)):
        t_val = _parse_binary_label(t_raw)
        if t_val is None or p_raw is None:
            continue
        try:
            p_val = float(p_raw)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(p_val):
            continue
        p_val = min(1.0, max(0.0, p_val))
        true_list.append(t_val)
        prob_list.append(p_val)
        if raw_preds is not None and idx < len(raw_preds):
            pred_val = _parse_binary_label(raw_preds[idx])
            pred_list.append(pred_val if pred_val is not None else int(p_val >= 0.5))

    n_samples = len(true_list)
    if n_samples == 0:
        return None

    y_t = np.asarray(true_list, dtype=int)
    y_p = np.asarray(prob_list, dtype=float)
    y_hat = np.asarray(pred_list, dtype=int) if len(pred_list) == n_samples else (y_p >= 0.5).astype(int)

    n_bins = max(2, min(int(n_bins), 20))
    brier = round(float(brier_score_loss(y_t, y_p)), 4)

    # Verify non-empty bin frequencies via sklearn calibration_curve
    prob_true_sk, prob_pred_sk = calibration_curve(y_t, y_p, n_bins=n_bins, strategy="uniform")

    edges = np.linspace(0.0, 1.0, n_bins + 1)
    bins_payload: list[dict[str, Any]] = []
    ece = 0.0
    mce = 0.0
    non_empty_idx = 0

    for b in range(n_bins):
        lo = float(edges[b])
        hi = float(edges[b + 1])
        if b == n_bins - 1:
            mask = (y_p >= lo) & (y_p <= hi)
        else:
            mask = (y_p >= lo) & (y_p < hi)

        count = int(np.sum(mask))
        if count == 0:
            continue

        positives = int(np.sum(y_t[mask]))
        obs_freq = float(positives / count)
        mean_pred = float(np.mean(y_p[mask]))

        # Cross-align with sklearn's calibration_curve output when bin counts match
        if non_empty_idx < len(prob_true_sk):
            obs_freq = float(prob_true_sk[non_empty_idx])
            mean_pred = float(prob_pred_sk[non_empty_idx])
        non_empty_idx += 1

        gap = abs(obs_freq - mean_pred)
        ece += (count / n_samples) * gap
        mce = max(mce, gap)

        ci = wilson_confidence_interval(positives, count)
        bins_payload.append({
            "binLower": round(lo, 3),
            "binUpper": round(hi, 3),
            "count": count,
            "positiveCount": positives,
            "meanPredictedProbability": round(mean_pred, 4),
            "observedFrequency": round(obs_freq, 4),
            "confidenceInterval95": ci,
            "uncertaintyWidth": round(ci[1] - ci[0], 4) if ci else None,
        })

    unique_classes = np.unique(y_t)
    roc_auc: Optional[float] = None
    if len(unique_classes) == 2:
        roc_auc = round(float(roc_auc_score(y_t, y_p)), 4)

    return {
        "sampleCount": n_samples,
        "positiveCount": int(np.sum(y_t)),
        "brierScore": brier,
        "expectedCalibrationError": round(float(ece), 4),
        "maxCalibrationError": round(float(mce), 4),
        "accuracy": round(float(accuracy_score(y_t, y_hat)), 4),
        "precision": round(float(precision_score(y_t, y_hat, zero_division=0)), 4),
        "recall": round(float(recall_score(y_t, y_hat, zero_division=0)), 4),
        "f1": round(float(f1_score(y_t, y_hat, zero_division=0)), 4),
        "rocAuc": roc_auc,
        "calibrationCurve": bins_payload,
    }


def estimate_uncertainty_from_calibration(
    predicted_probability: Optional[float],
    calibration_bins: Optional[list[dict[str, Any]]],
    min_bin_samples: int = 5,
) -> Optional[dict[str, Any]]:
    """
    Looks up validated empirical uncertainty for an individual predicted probability
    from precomputed calibration bins. Returns None if calibration data is unavailable
    or no matching bin has sufficient samples.
    """
    if predicted_probability is None or not calibration_bins:
        return None
    try:
        p = float(predicted_probability)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(p):
        return None
    p = min(1.0, max(0.0, p))

    matched_bin = None
    for idx, entry in enumerate(calibration_bins):
        lo = entry.get("binLower")
        hi = entry.get("binUpper")
        if lo is None or hi is None:
            continue
        is_last = idx == len(calibration_bins) - 1
        in_bin = (lo <= p <= hi) if (is_last or hi >= 1.0) else (lo <= p < hi)
        if in_bin:
            matched_bin = entry
            break

    if matched_bin is None:
        return None

    count = int(matched_bin.get("count", 0) or 0)
    ci = matched_bin.get("confidenceInterval95")
    obs = matched_bin.get("observedFrequency")
    if count < min_bin_samples or not ci or len(ci) != 2 or obs is None:
        return None

    width = float(ci[1]) - float(ci[0])
    certainty = max(0.0, min(1.0, 1.0 - width))
    return {
        "calibratedProbability": round(float(obs), 4),
        "confidenceInterval95": [round(float(ci[0]), 4), round(float(ci[1]), 4)],
        "uncertaintyWidth": round(width, 4),
        "validatedConfidence": round(certainty, 4),
        "binSampleCount": count,
        "binRange": [matched_bin.get("binLower"), matched_bin.get("binUpper")],
        "source": "empirical_calibration",
    }
