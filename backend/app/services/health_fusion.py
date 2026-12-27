"""
Centralized Tri-Signal Multi-Fusion Health Score Service.

Standardized Formula (Formula D — Strong XGBoost Priority, 70:20:10):
    Health = 100 - 100 * (0.70 * X + 0.20 * L + 0.10 * A)

Where all inputs are normalized into [0.0, 1.0] risk scores:
    - X: XGBoost 24h failure risk probability in [0, 1]
    - L: LSTM temporal degradation risk score in [0, 1]
    - A: Isolation Forest normalized anomaly risk in [0, 1]

Missing / invalid / NaN / Inf model outputs are never replaced with zero risk;
instead, remaining available model weights are renormalized to sum to 1.0 and
`partialModelAvailability` is flagged explicitly.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Dict, List, Optional


@dataclass(frozen=True)
class HealthFusionConfig:
    """Centralized configuration for Tri-Signal Multi-Fusion weights."""

    xgboost_weight: float = 0.70
    lstm_weight: float = 0.20
    isolation_forest_weight: float = 0.10

    def __post_init__(self) -> None:
        self.validate()

    def validate(self) -> None:
        weights = (
            ("xgboost_weight", self.xgboost_weight),
            ("lstm_weight", self.lstm_weight),
            ("isolation_forest_weight", self.isolation_forest_weight),
        )
        for name, val in weights:
            if not isinstance(val, (int, float)) or isinstance(val, bool):
                raise ValueError(f"{name} must be numeric, got {type(val).__name__}")
            if not math.isfinite(float(val)):
                raise ValueError(f"{name} must be finite, got {val}")
            if float(val) < 0.0:
                raise ValueError(f"{name} must be non-negative, got {val}")

        total = float(self.xgboost_weight) + float(self.lstm_weight) + float(self.isolation_forest_weight)
        if abs(total - 1.0) > 1e-6:
            raise ValueError(
                f"Complete 3-model fusion weights must sum to 1.0, got {total:.6f}"
            )

    def as_dict(self) -> Dict[str, float]:
        return {
            "xgboost": round(float(self.xgboost_weight), 4),
            "lstm": round(float(self.lstm_weight), 4),
            "isolationForest": round(float(self.isolation_forest_weight), 4),
        }


DEFAULT_HEALTH_FUSION_CONFIG = HealthFusionConfig()


def classify_health_status(health_score: Optional[float]) -> str:
    """Maps a 0-100 health score to its standard status category."""
    if health_score is None or not isinstance(health_score, (int, float)) or not math.isfinite(float(health_score)):
        return "Unknown"
    score = float(health_score)
    if score >= 80.0:
        return "Healthy"
    if score >= 60.0:
        return "Warning"
    if score >= 30.0:
        return "Degrading"
    return "Critical"


def _sanitize_signal(value: Any, *, scale_100: bool = False) -> Optional[float]:
    """Converts a raw signal value to a finite float in [0.0, 1.0], or None if invalid/missing."""
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    if scale_100:
        num = num / 100.0
    return max(0.0, min(1.0, num))


def compute_tri_signal_health_score(
    xgb_prob: Any = None,
    lstm_score: Any = None,
    isolation_risk: Any = None,
    *,
    isolation_is_percent: bool = True,
    config: HealthFusionConfig = DEFAULT_HEALTH_FUSION_CONFIG,
) -> Dict[str, Any]:
    """
    Computes the standardized Tri-Signal Multi-Fusion health score with safe handling
    of missing/invalid model outputs and weight renormalization on partial availability.
    """
    config.validate()

    signals_map = {
        "xgboost": (_sanitize_signal(xgb_prob, scale_100=False), float(config.xgboost_weight), "X"),
        "lstm": (_sanitize_signal(lstm_score, scale_100=False), float(config.lstm_weight), "L"),
        "isolationForest": (
            _sanitize_signal(isolation_risk, scale_100=isolation_is_percent),
            float(config.isolation_forest_weight),
            "A",
        ),
    }

    available_signals: List[str] = []
    missing_signals: List[str] = []
    active_entries: List[tuple[str, float, float, str]] = []

    for name, (val, weight, symbol) in signals_map.items():
        if val is None:
            missing_signals.append(name)
        else:
            available_signals.append(name)
            active_entries.append((name, val, weight, symbol))

    if not active_entries:
        return {
            "healthScore": None,
            "healthStatus": "Unknown",
            "compositeRisk": None,
            "partialModelAvailability": True,
            "availableSignals": [],
            "missingSignals": missing_signals,
            "effectiveWeights": {},
            "configuredWeights": config.as_dict(),
            "formula": "Unavailable (no valid model signals)",
        }

    total_active_weight = sum(w for _, _, w, _ in active_entries)
    if total_active_weight <= 0.0:
        # All active signals had configured weight 0; fall back to uniform over available signals
        norm_weights = {name: 1.0 / len(active_entries) for name, _, _, _ in active_entries}
    else:
        norm_weights = {name: w / total_active_weight for name, _, w, _ in active_entries}

    composite_risk = sum(norm_weights[name] * val for name, val, _, _ in active_entries)
    composite_risk = max(0.0, min(1.0, composite_risk))
    health_score = max(0.0, min(100.0, 100.0 - 100.0 * composite_risk))
    health_score_rounded = round(health_score, 1)

    terms = [f"{norm_weights[name]:.2f}*{sym}" for name, _, _, sym in active_entries]
    partial = len(missing_signals) > 0
    suffix = " [partial]" if partial else ""
    formula_str = f"100 - 100 * ({' + '.join(terms)}){suffix}"

    return {
        "healthScore": health_score_rounded,
        "healthStatus": classify_health_status(health_score_rounded),
        "compositeRisk": round(composite_risk, 4),
        "partialModelAvailability": partial,
        "availableSignals": available_signals,
        "missingSignals": missing_signals,
        "effectiveWeights": {k: round(v, 4) for k, v in norm_weights.items()},
        "configuredWeights": config.as_dict(),
        "formula": formula_str,
    }
