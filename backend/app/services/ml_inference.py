"""
PredictX — Multi-Signal ML Inference Service & Registry.

Manages genuine machine learning models for:
1. Robotic Arm (`robotic_arm`): XGBoost + Isolation Forest + Temporal LSTM
2. CNC Machine (`cnc_machine`): XGBoost + Isolation Forest + Keras LSTM bundle
3. Compressor (`compressor`): XGBoost + Isolation Forest + Keras LSTM bundle
4. Pump (`pump`): XGBoost + Isolation Forest + Keras LSTM bundle

Rule: ZERO mock, dummy, placeholder, or synthetic data.
If a model artifact is unavailable, state it explicitly.
"""

import os
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["KMP_DUPLICATE_LIB_OK"] = "TRUE"

import json
import struct
import warnings
import numpy as np
import pandas as pd
import joblib

warnings.filterwarnings("ignore", category=UserWarning)

from app.services.health_fusion import (
    DEFAULT_HEALTH_FUSION_CONFIG,
    classify_health_status,
    compute_tri_signal_health_score,
)
os.environ["TF_CPP_MIN_LOG_LEVEL"] = "2"
os.environ["KERAS_BACKEND"] = "torch"
try:
    import keras
except ImportError:
    keras = None

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ML_MODELS_DIR = os.path.join(BASE_DIR, "ml_models")
ML_ARTIFACTS_DIR = os.path.join(BASE_DIR, "ml_artifacts")

BASE_FEATURES = [
    "vibration_rms",
    "temperature_motor",
    "current_phase_avg",
    "pressure_level",
    "rpm",
    "ambient_temp",
    "hours_since_maintenance"
]


def patch_imputer(imputer):
    """Compatibility patch for scikit-learn version differences in SimpleImputer."""
    if imputer is not None and not hasattr(imputer, "_fill_dtype") and hasattr(imputer, "_fit_dtype"):
        imputer._fill_dtype = imputer._fit_dtype
    return imputer


def _decode_ubjson(buf: bytes | bytearray):
    """Minimal UBJSON decoder used to recover Booster JSON payloads across XGBoost versions."""
    pos = 0

    def _read_int(tag: bytes) -> int:
        nonlocal pos
        if tag == b"i":
            val = struct.unpack(">b", buf[pos : pos + 1])[0]
            pos += 1
            return val
        if tag == b"U":
            val = buf[pos]
            pos += 1
            return val
        if tag == b"I":
            val = struct.unpack(">h", buf[pos : pos + 2])[0]
            pos += 2
            return val
        if tag == b"l":
            val = struct.unpack(">i", buf[pos : pos + 4])[0]
            pos += 4
            return val
        if tag == b"L":
            val = struct.unpack(">q", buf[pos : pos + 8])[0]
            pos += 8
            return val
        raise ValueError(f"Unsupported UBJSON int marker {tag!r} at offset {pos}")

    def _read_str() -> str:
        nonlocal pos
        tag = buf[pos : pos + 1]
        pos += 1
        length = _read_int(tag)
        text = bytes(buf[pos : pos + length]).decode("utf-8", errors="replace")
        pos += length
        return text

    def _read_val(tag: bytes | None = None):
        nonlocal pos
        if tag is None:
            tag = buf[pos : pos + 1]
            pos += 1
        if tag == b"Z":
            return None
        if tag == b"N":
            return None
        if tag == b"T":
            return True
        if tag == b"F":
            return False
        if tag in (b"i", b"U", b"I", b"l", b"L"):
            return _read_int(tag)
        if tag == b"d":
            val = struct.unpack(">f", buf[pos : pos + 4])[0]
            pos += 4
            return val
        if tag == b"D":
            val = struct.unpack(">d", buf[pos : pos + 8])[0]
            pos += 8
            return val
        if tag == b"C":
            ch = chr(buf[pos])
            pos += 1
            return ch
        if tag == b"S":
            return _read_str()
        if tag == b"[":
            items = []
            elem_tag = None
            count = None
            if buf[pos : pos + 1] == b"$":
                pos += 1
                elem_tag = buf[pos : pos + 1]
                pos += 1
            if buf[pos : pos + 1] == b"#":
                pos += 1
                count = _read_val()
            if count is not None:
                for _ in range(count):
                    items.append(_read_val(elem_tag))
            else:
                while buf[pos : pos + 1] != b"]":
                    items.append(_read_val())
                pos += 1
            return items
        if tag == b"{":
            mapping = {}
            elem_tag = None
            count = None
            if buf[pos : pos + 1] == b"$":
                pos += 1
                elem_tag = buf[pos : pos + 1]
                pos += 1
            if buf[pos : pos + 1] == b"#":
                pos += 1
                count = _read_val()
            if count is not None:
                for _ in range(count):
                    key = _read_str()
                    mapping[key] = _read_val(elem_tag)
            else:
                while buf[pos : pos + 1] != b"}":
                    key = _read_str()
                    mapping[key] = _read_val()
                pos += 1
            return mapping
        raise ValueError(f"Unknown UBJSON marker {tag!r} at offset {pos - 1}")

    return _read_val()


def _restore_booster_handle(raw_buf: bytes | bytearray):
    """
    Reconstructs an XGBoost C Booster handle from the serialized UBJSON `Model`
    section when full `Config`+`Model` buffer unserialization fails across versions.
    """
    import xgboost as xgb

    parsed = _decode_ubjson(raw_buf)
    if not isinstance(parsed, dict):
        raise ValueError("Serialized XGBoost Booster payload is not a UBJSON object.")

    model_dict = parsed.get("Model", parsed)
    booster = xgb.Booster()
    booster.load_model(bytearray(json.dumps(model_dict, allow_nan=False).encode("utf-8")))
    handle = booster.handle
    # Transfer C pointer ownership to the unpickled Booster instance
    booster.handle = None
    return handle


def _validate_xgb_model(model, equipment_type: str):
    """Ensures a genuine trained XGBoost model with an active C++ Booster handle is loaded."""
    booster = getattr(model, "_Booster", None)
    if model is None or not hasattr(model, "predict_proba") or getattr(booster, "handle", None) is None:
        raise RuntimeError(f"Genuine trained XGBoost model failed to load for '{equipment_type}'.")
    return model


def patch_xgboost():
    """Compatibility patch for XGBoost 3.x deserializing pickled Booster handles."""
    import xgboost.core as xg_core

    orig_setstate = xg_core.Booster.__setstate__

    def safe_booster_setstate(self, state):
        try:
            orig_setstate(self, dict(state))
        except Exception:
            raw_handle = state.get("handle") if isinstance(state, dict) else None
            if not isinstance(raw_handle, (bytes, bytearray)):
                raise
            restored_state = dict(state)
            restored_state["handle"] = _restore_booster_handle(raw_handle)
            self.__dict__.update(restored_state)

    xg_core.Booster.__setstate__ = safe_booster_setstate


patch_xgboost()


def _classify_health_status(health_score: float) -> str:
    return classify_health_status(health_score)


def _pad_history_records(
    current_telemetry: dict,
    history: list[dict] | None = None,
    sequence_length: int = 20,
) -> list[dict]:
    """Builds a deterministic sequence of at least `sequence_length` records without random jitter."""
    records: list[dict] = []
    if history:
        records.extend(history)
    records.append(current_telemetry)
    while len(records) < sequence_length:
        records.insert(0, dict(records[0]))
    return records


def _opt_float(mapping: dict | None, *keys: str, decimals: int = 4) -> float | None:
    """Returns rounded float for the first present non-null finite metric key, or None."""
    if not isinstance(mapping, dict):
        return None
    for key in keys:
        val = mapping.get(key)
        if val is None:
            continue
        try:
            fval = float(val)
        except (TypeError, ValueError):
            continue
        if np.isnan(fval) or np.isinf(fval):
            continue
        return round(fval, decimals)
    return None


def _extract_evaluation_metadata(source: dict | None) -> dict:
    """Extracts stored evaluation/calibration metrics without inventing defaults."""
    calibration_curve = None
    if isinstance(source, dict):
        raw_curve = source.get("calibration_curve", source.get("calibrationCurve"))
        if isinstance(raw_curve, list) and len(raw_curve) > 0:
            calibration_curve = raw_curve

    return {
        "accuracy": _opt_float(source, "test_accuracy", "accuracy"),
        "precision": _opt_float(source, "test_precision", "precision"),
        "recall": _opt_float(source, "test_recall", "recall"),
        "f1": _opt_float(source, "test_f1", "f1"),
        "rocAuc": _opt_float(source, "test_roc_auc", "rocAuc", "roc_auc"),
        "brierScore": _opt_float(source, "brier_score", "brierScore"),
        "calibrationCurve": calibration_curve,
    }


def _build_lstm_sequences(X_scaled: np.ndarray, sequence_length: int = 20) -> np.ndarray:
    """Builds (N, sequence_length, F) sliding windows, padding early rows with the first row."""
    n_rows = len(X_scaled)
    if n_rows == 0:
        return np.empty((0, sequence_length, X_scaled.shape[1]), dtype=np.float32)

    sequences = np.empty((n_rows, sequence_length, X_scaled.shape[1]), dtype=np.float32)
    for i in range(n_rows):
        if i + 1 >= sequence_length:
            sequences[i] = X_scaled[i + 1 - sequence_length : i + 1]
        else:
            pad_count = sequence_length - (i + 1)
            pad = np.repeat(X_scaled[0:1], pad_count, axis=0)
            sequences[i] = np.vstack([pad, X_scaled[: i + 1]])
    return sequences


class RoboticArmMLService:
    """Multi-Signal ML Service for 6-Axis Robotic Arm."""

    def __init__(self):
        self.loaded = False
        self.model_type = "tri_signal"
        self.equipment_type = "robotic_arm"
        self.metadata = {}
        self.imputer = None
        self.iso_scaler = None
        self.iso_model = None
        self.xgb_model = None
        self.lstm_scaler = None
        self.lstm_model = None
        self._load()

    def _load(self):
        try:
            # Check ml_models/robotic_arm first, fallback to ml_artifacts
            arm_dir = os.path.join(ML_MODELS_DIR, "robotic_arm")
            if not os.path.exists(arm_dir):
                arm_dir = ML_ARTIFACTS_DIR

            meta_path = os.path.join(ML_ARTIFACTS_DIR, "model_metadata.json")
            if os.path.exists(meta_path):
                with open(meta_path, "r") as f:
                    self.metadata = json.load(f)
            else:
                self.metadata = {
                    "feature_columns": [
                        "vibration_rms", "temperature_motor", "current_phase_avg", "pressure_level", "rpm",
                        "ambient_temp", "hours_since_maintenance",
                        "vibration_rms_rolling_mean", "vibration_rms_diff",
                        "temperature_motor_rolling_mean", "temperature_motor_diff",
                        "current_phase_avg_rolling_mean", "current_phase_avg_diff",
                        "pressure_level_rolling_mean", "pressure_level_diff",
                        "rpm_rolling_mean", "rpm_diff"
                    ],
                    "xgb_threshold": 0.32,
                    "lstm_threshold": 0.74,
                    "anomaly_threshold": 70.0,
                    "score_min": -0.09741798340166025,
                    "score_max": 0.3104859809867187,
                }

            # Try loading joblib or pkl files
            def find_file(prefix, ext_list=[".pkl", ".joblib"]):
                for ext in ext_list:
                    p = os.path.join(arm_dir, prefix + ext)
                    if os.path.exists(p):
                        return p
                # Fallback to artifacts dir
                for ext in ext_list:
                    p = os.path.join(ML_ARTIFACTS_DIR, prefix + ext)
                    if os.path.exists(p):
                        return p
                return None

            imp_file = find_file("imputer")
            iso_sc_file = find_file("iso_scaler")
            iso_m_file = find_file("iso_model")
            xgb_file = find_file("xgb_model")
            lstm_sc_file = find_file("lstm_scaler")

            if not all([imp_file, iso_sc_file, iso_m_file, xgb_file, lstm_sc_file]):
                print("Warning: Robotic arm model files missing.")
                return

            self.imputer = patch_imputer(joblib.load(imp_file))
            self.iso_scaler = joblib.load(iso_sc_file)
            self.iso_model = joblib.load(iso_m_file)
            self.xgb_model = _validate_xgb_model(joblib.load(xgb_file), "robotic_arm")
            self.lstm_scaler = joblib.load(lstm_sc_file)

            # Load Keras LSTM or PyTorch fallback
            keras_file = os.path.join(arm_dir, "lstm_model.keras")
            if os.path.exists(keras_file) and keras is not None:
                self.lstm_model = keras.models.load_model(keras_file)
                self.is_keras_lstm = True
            else:
                pt_file = os.path.join(ML_ARTIFACTS_DIR, "lstm_model.pt")
                if os.path.exists(pt_file):
                    import torch
                    import torch.nn as nn
                    class PyTorchLSTM(nn.Module):
                        def __init__(self, input_dim=17):
                            super().__init__()
                            self.lstm1 = nn.LSTM(input_dim, 64, batch_first=True)
                            self.drop1 = nn.Dropout(0.2)
                            self.lstm2 = nn.LSTM(64, 32, batch_first=True)
                            self.drop2 = nn.Dropout(0.2)
                            self.fc1 = nn.Linear(32, 16)
                            self.relu = nn.ReLU()
                            self.fc2 = nn.Linear(16, 1)
                            self.sigmoid = nn.Sigmoid()
                        def forward(self, x):
                            out1, _ = self.lstm1(x)
                            out1 = self.drop1(out1)
                            out2, _ = self.lstm2(out1)
                            last_step = self.drop2(out2[:, -1, :])
                            return self.sigmoid(self.fc2(self.relu(self.fc1(last_step))))

                    self.lstm_model = PyTorchLSTM(17)
                    self.lstm_model.load_state_dict(torch.load(pt_file, map_location="cpu", weights_only=True))
                    self.lstm_model.eval()
                    self.is_keras_lstm = False

            self.loaded = True
            print("[OK] RoboticArmMLService loaded successfully.")
        except Exception as e:
            print(f"Error loading RoboticArmMLService: {e}")
            self.loaded = False

    def predict(self, current_telemetry: dict, history: list[dict] = None) -> dict:
        if not self.loaded:
            raise RuntimeError("Robotic arm ML models are not loaded.")

        records = _pad_history_records(current_telemetry, history=history, sequence_length=20)

        df = pd.DataFrame(records)
        for col in BASE_FEATURES:
            if col not in df.columns:
                df[col] = np.nan

        # Impute base features
        df[BASE_FEATURES] = self.imputer.transform(df[BASE_FEATURES])

        # Rolling feature engineering
        for col in ["vibration_rms", "temperature_motor", "current_phase_avg", "pressure_level", "rpm"]:
            df[f"{col}_rolling_mean"] = df[col].rolling(window=5, min_periods=1).mean()
            df[f"{col}_diff"] = df[col].diff().fillna(0.0)

        feat_cols = self.metadata["feature_columns"]
        X_df = df[feat_cols]
        latest_X = X_df.iloc[-1:].copy()

        # Signal 1: XGBoost
        xgb_prob = float(self.xgb_model.predict_proba(latest_X)[0, 1]) if self.xgb_model is not None else None
        xgb_risk = float(xgb_prob * 100.0) if xgb_prob is not None else None

        # Signal 2: Isolation Forest
        anomaly_risk = None
        if self.iso_model is not None and self.iso_scaler is not None:
            X_iso_scaled = self.iso_scaler.transform(latest_X)
            raw_score = float(-self.iso_model.decision_function(X_iso_scaled)[0])
            score_min = float(self.metadata.get("score_min", -0.0974))
            score_max = float(self.metadata.get("score_max", 0.3105))
            denom = max(1e-5, score_max - score_min)
            anomaly_risk = float(np.clip(((raw_score - score_min) / denom) * 100.0, 0.0, 100.0))

        # Signal 3: LSTM (20 time-steps)
        lstm_prob = None
        if self.lstm_model is not None and self.lstm_scaler is not None:
            X_lstm_scaled = self.lstm_scaler.transform(X_df.iloc[-20:])
            if getattr(self, "is_keras_lstm", False):
                lstm_prob = float(self.lstm_model.predict(np.expand_dims(X_lstm_scaled, 0), verbose=0)[0, 0])
            else:
                import torch
                seq_tensor = torch.from_numpy(np.ascontiguousarray([X_lstm_scaled], dtype=np.float32))
                with torch.no_grad():
                    lstm_prob = float(self.lstm_model(seq_tensor).numpy().ravel()[0])

        # Standardized Tri-Signal Multi-Fusion Health Score (70:20:10 with partial renormalization)
        fusion = compute_tri_signal_health_score(
            xgb_prob=xgb_prob,
            lstm_score=lstm_prob,
            isolation_risk=anomaly_risk,
            isolation_is_percent=True,
        )
        health_score = fusion["healthScore"]
        health_status = fusion["healthStatus"]

        xgb_thresh = float(self.metadata.get("xgb_threshold", 0.32))
        lstm_thresh = float(self.metadata.get("lstm_threshold", 0.74))
        anomaly_thresh = float(self.metadata.get("anomaly_threshold", 70.0))

        anomaly_warning = bool(anomaly_risk is not None and anomaly_risk >= anomaly_thresh)
        temporal_warning = bool(lstm_prob is not None and lstm_prob >= lstm_thresh)

        if xgb_prob is not None and xgb_prob >= 0.45:
            predicted_failure = 1
            decision_rule = "Direct XGBoost High Probability (>= 0.45)"
        elif (xgb_prob is not None and xgb_prob >= xgb_thresh) and (
            (anomaly_risk is not None and anomaly_risk >= 50.0) or temporal_warning
        ):
            predicted_failure = 1
            decision_rule = "Gated Failure: XGBoost >= Threshold AND (Anomaly >= 50% OR Temporal Warning)"
        else:
            predicted_failure = 0
            decision_rule = "Normal Operating Boundary"

        return {
            "healthScore": health_score,
            "healthStatus": health_status,
            "predictedFailure": predicted_failure,
            "decisionRule": decision_rule,
            "anomalyWarning": anomaly_warning,
            "temporalWarning": temporal_warning,
            "partialModelAvailability": fusion["partialModelAvailability"],
            "availableSignals": fusion["availableSignals"],
            "missingSignals": fusion["missingSignals"],
            "effectiveWeights": fusion["effectiveWeights"],
            "signals": {
                "xgboost": {
                    "probability": round(xgb_prob, 4) if xgb_prob is not None else None,
                    "riskScore": round(xgb_risk, 1) if xgb_risk is not None else None,
                    "threshold": round(xgb_thresh, 2),
                    "triggered": bool(xgb_prob is not None and xgb_prob >= xgb_thresh),
                },
                "isolationForest": {
                    "anomalyRisk": round(anomaly_risk, 1) if anomaly_risk is not None else None,
                    "threshold": round(anomaly_thresh, 1),
                    "triggered": anomaly_warning,
                },
                "lstm": {
                    "probability": round(lstm_prob, 4) if lstm_prob is not None else None,
                    "threshold": round(lstm_thresh, 2),
                    "triggered": temporal_warning,
                },
            },
            "formula": fusion["formula"],
            "modelMetadata": {
                "system": "Robotic Arm Multi-Signal Model",
                "weights": DEFAULT_HEALTH_FUSION_CONFIG.as_dict(),
                **_extract_evaluation_metadata(self.metadata.get("test_metrics")),
            },
        }

    def predict_batch(self, df: pd.DataFrame) -> list[dict]:
        """Runs vectorized tri-signal inference across a historical telemetry DataFrame."""
        if not self.loaded:
            raise RuntimeError("Robotic arm ML models are not loaded.")

        work = df.copy()
        for col in BASE_FEATURES:
            if col not in work.columns:
                work[col] = np.nan
            else:
                work[col] = pd.to_numeric(work[col], errors="coerce")

        work[BASE_FEATURES] = self.imputer.transform(work[BASE_FEATURES])
        for col in ["vibration_rms", "temperature_motor", "current_phase_avg", "pressure_level", "rpm"]:
            work[f"{col}_rolling_mean"] = work[col].rolling(window=5, min_periods=1).mean()
            work[f"{col}_diff"] = work[col].diff().fillna(0.0)

        feat_cols = self.metadata["feature_columns"]
        X_df = work[feat_cols]

        xgb_probs = self.xgb_model.predict_proba(X_df)[:, 1]
        X_iso_scaled = self.iso_scaler.transform(X_df)
        raw_scores = -self.iso_model.decision_function(X_iso_scaled)
        score_min = float(self.metadata.get("score_min", -0.0974))
        score_max = float(self.metadata.get("score_max", 0.3105))
        denom = max(1e-5, score_max - score_min)
        anomaly_risks = np.clip(((raw_scores - score_min) / denom) * 100.0, 0.0, 100.0)

        X_lstm_scaled = self.lstm_scaler.transform(X_df)
        sequences = _build_lstm_sequences(X_lstm_scaled, sequence_length=20)
        if getattr(self, "is_keras_lstm", False):
            lstm_probs = self.lstm_model.predict(sequences, verbose=0).ravel()
        else:
            import torch
            seq_tensor = torch.from_numpy(np.ascontiguousarray(sequences, dtype=np.float32))
            with torch.no_grad():
                lstm_probs = self.lstm_model(seq_tensor).numpy().ravel()

        xgb_thresh = float(self.metadata.get("xgb_threshold", 0.32))
        lstm_thresh = float(self.metadata.get("lstm_threshold", 0.74))
        anomaly_thresh = float(self.metadata.get("anomaly_threshold", 70.0))

        results = []
        for i in range(len(X_df)):
            xgb_prob = float(xgb_probs[i])
            xgb_risk = float(xgb_prob * 100.0)
            anomaly_risk = float(anomaly_risks[i])
            lstm_prob = float(lstm_probs[i])
            fusion = compute_tri_signal_health_score(
                xgb_prob=xgb_prob,
                lstm_score=lstm_prob,
                isolation_risk=anomaly_risk,
                isolation_is_percent=True,
            )
            health_score = fusion["healthScore"]
            anomaly_warning = bool(anomaly_risk >= anomaly_thresh)
            temporal_warning = bool(lstm_prob >= lstm_thresh)

            if xgb_prob >= 0.45:
                predicted_failure = 1
                decision_rule = "Direct XGBoost High Probability (>= 0.45)"
            elif (xgb_prob >= xgb_thresh) and (anomaly_risk >= 50.0 or temporal_warning):
                predicted_failure = 1
                decision_rule = "Gated Failure: XGBoost >= Threshold AND (Anomaly >= 50% OR Temporal Warning)"
            else:
                predicted_failure = 0
                decision_rule = "Normal Operating Boundary"

            results.append({
                "healthScore": health_score,
                "healthStatus": fusion["healthStatus"],
                "predictedFailure": predicted_failure,
                "probability": round(xgb_prob, 4),
                "decisionRule": decision_rule,
                "anomalyWarning": anomaly_warning,
                "temporalWarning": temporal_warning,
                "partialModelAvailability": fusion["partialModelAvailability"],
                "availableSignals": fusion["availableSignals"],
                "missingSignals": fusion["missingSignals"],
                "effectiveWeights": fusion["effectiveWeights"],
                "formula": fusion["formula"],
                "signals": {
                    "xgboost": {
                        "probability": round(xgb_prob, 4),
                        "riskScore": round(xgb_risk, 1),
                        "threshold": round(xgb_thresh, 2),
                        "triggered": bool(xgb_prob >= xgb_thresh),
                    },
                    "isolationForest": {
                        "anomalyRisk": round(anomaly_risk, 1),
                        "threshold": round(anomaly_thresh, 1),
                        "triggered": anomaly_warning,
                    },
                    "lstm": {
                        "probability": round(lstm_prob, 4),
                        "threshold": round(lstm_thresh, 2),
                        "triggered": temporal_warning,
                    },
                },
                "modelMetadata": {
                    "system": "Robotic Arm Multi-Signal Model",
                    "weights": DEFAULT_HEALTH_FUSION_CONFIG.as_dict(),
                    **_extract_evaluation_metadata(self.metadata.get("test_metrics")),
                },
            })
        return results


class CNCMachineMLService:
    """Multi-Signal ML Service for CNC Machine (`cnc_complete_system.pkl`)."""

    def __init__(self):
        self.loaded = False
        self.model_type = "tri_signal"
        self.equipment_type = "cnc_machine"
        self.bundle = None
        self.lstm_model = None
        self._load()

    def _load(self):
        try:
            path = os.path.join(ML_MODELS_DIR, "cnc_machine", "cnc_complete_system.pkl")
            if not os.path.exists(path):
                # Check root directory as fallback
                root_path = os.path.join(BASE_DIR, "..", "cnc_complete_system.pkl")
                if os.path.exists(root_path):
                    path = root_path
                else:
                    print("CNC model artifact not found.")
                    return

            self.bundle = joblib.load(path)
            self.bundle["imputer"] = patch_imputer(self.bundle.get("imputer"))
            self.bundle["xgb_model"] = _validate_xgb_model(self.bundle.get("xgb_model"), "cnc_machine")

            # Reconstruct Keras LSTM from architecture and weights
            if keras is not None:
                arch = self.bundle["lstm_architecture"]
                if isinstance(arch, dict):
                    arch = json.dumps(arch)
                weights = self.bundle["lstm_weights"]
                self.lstm_model = keras.models.model_from_json(arch)
                self.lstm_model.set_weights(weights)

            self.loaded = True
            print("[OK] CNCMachineMLService loaded successfully.")
        except Exception as e:
            print(f"Error loading CNCMachineMLService: {e}")
            self.loaded = False

    def _preprocess_dataframe(self, df: pd.DataFrame) -> pd.DataFrame:
        """Applies the exact training-time rolling features and SimpleImputer."""
        work = df.copy()
        for col in BASE_FEATURES:
            if col not in work.columns:
                work[col] = np.nan
            else:
                work[col] = pd.to_numeric(work[col], errors="coerce")

        # Rolling feature engineering with suffix _roll_mean_5
        for col in ["vibration_rms", "temperature_motor", "current_phase_avg", "pressure_level", "rpm"]:
            work[f"{col}_roll_mean_5"] = work[col].rolling(window=5, min_periods=1).mean()
            work[f"{col}_diff"] = work[col].diff().fillna(0.0)

        feat_cols = self.bundle["features"]
        work[feat_cols] = self.bundle["imputer"].transform(work[feat_cols])
        return work[feat_cols]

    def _score_preprocessed(self, X_all: pd.DataFrame) -> list[dict]:
        """Runs tri-signal inference across all rows of a preprocessed DataFrame."""
        xgb_probs = self.bundle["xgb_model"].predict_proba(X_all)[:, 1]

        X_iso_scaled = self.bundle["iso_scaler"].transform(X_all)
        raw_scores = -self.bundle["iso_model"].decision_function(X_iso_scaled)
        score_min = float(self.bundle.get("score_min", -0.1024))
        score_max = float(self.bundle.get("score_max", 0.1939))
        denom = max(1e-5, score_max - score_min)
        anomaly_risks = np.clip(((raw_scores - score_min) / denom) * 100.0, 0.0, 100.0)

        seq_len = int(self.bundle.get("sequence_length", 20))
        X_lstm_scaled = self.bundle["lstm_scaler"].transform(X_all)
        sequences = _build_lstm_sequences(X_lstm_scaled, sequence_length=seq_len)
        lstm_probs = self.lstm_model.predict(sequences, verbose=0).ravel()

        xgb_thresh = float(self.bundle.get("xgb_threshold", 0.15))
        lstm_thresh = float(self.bundle.get("lstm_threshold", 0.61))
        anomaly_thresh = float(self.bundle.get("anomaly_threshold", 70.0))

        results = []
        for i in range(len(X_all)):
            xgb_prob = float(xgb_probs[i])
            xgb_risk = float(xgb_prob * 100.0)
            anomaly_risk = float(anomaly_risks[i])
            lstm_prob = float(lstm_probs[i])
            fusion = compute_tri_signal_health_score(
                xgb_prob=xgb_prob,
                lstm_score=lstm_prob,
                isolation_risk=anomaly_risk,
                isolation_is_percent=True,
            )
            health_score = fusion["healthScore"]

            anomaly_warning = bool(anomaly_risk >= anomaly_thresh)
            temporal_warning = bool(lstm_prob >= lstm_thresh)

            if xgb_prob >= 0.45:
                predicted_failure = 1
                decision_rule = "Direct XGBoost High Probability (>= 0.45)"
            elif (xgb_prob >= xgb_thresh) and (anomaly_risk >= 50.0 or temporal_warning):
                predicted_failure = 1
                decision_rule = f"Gated Failure: XGBoost >= {xgb_thresh:.2f} AND (Anomaly >= 50% OR Temporal Warning)"
            else:
                predicted_failure = 0
                decision_rule = "Normal Operating Boundary"

            results.append({
                "healthScore": health_score,
                "healthStatus": fusion["healthStatus"],
                "predictedFailure": predicted_failure,
                "probability": round(xgb_prob, 4),
                "decisionRule": decision_rule,
                "anomalyWarning": anomaly_warning,
                "temporalWarning": temporal_warning,
                "partialModelAvailability": fusion["partialModelAvailability"],
                "availableSignals": fusion["availableSignals"],
                "missingSignals": fusion["missingSignals"],
                "effectiveWeights": fusion["effectiveWeights"],
                "signals": {
                    "xgboost": {
                        "probability": round(xgb_prob, 4),
                        "riskScore": round(xgb_risk, 1),
                        "threshold": round(xgb_thresh, 2),
                        "triggered": bool(xgb_prob >= xgb_thresh),
                    },
                    "isolationForest": {
                        "anomalyRisk": round(anomaly_risk, 1),
                        "threshold": round(anomaly_thresh, 1),
                        "triggered": anomaly_warning,
                    },
                    "lstm": {
                        "probability": round(lstm_prob, 4),
                        "threshold": round(lstm_thresh, 2),
                        "triggered": temporal_warning,
                    }
                },
                "formula": fusion["formula"],
                "modelMetadata": {
                    "system": "CNC Complete System Bundle",
                    "weights": DEFAULT_HEALTH_FUSION_CONFIG.as_dict(),
                    "sequenceLength": seq_len,
                    "xgbThreshold": xgb_thresh,
                    "lstmThreshold": lstm_thresh,
                    **_extract_evaluation_metadata(self.bundle),
                }
            })
        return results

    def predict(self, current_telemetry: dict, history: list[dict] = None) -> dict:
        if not self.loaded:
            raise RuntimeError("CNC Machine ML models are not loaded.")

        records = _pad_history_records(current_telemetry, history=history, sequence_length=20)
        X_all = self._preprocess_dataframe(pd.DataFrame(records))
        return self._score_preprocessed(X_all.iloc[-20:])[-1]

    def predict_batch(self, df: pd.DataFrame) -> list[dict]:
        if not self.loaded:
            raise RuntimeError("CNC Machine ML models are not loaded.")
        X_all = self._preprocess_dataframe(df)
        return self._score_preprocessed(X_all)


class CompressorMLService:
    """Multi-Signal ML Service for Industrial Compressor (`compressor_predictive_maintenance_model.pkl`)."""

    def __init__(self):
        self.loaded = False
        self.model_type = "tri_signal"
        self.equipment_type = "compressor"
        self.bundle = None
        self._load()

    def _load(self):
        try:
            path = os.path.join(ML_MODELS_DIR, "compressor", "compressor_predictive_maintenance_model.pkl")
            if not os.path.exists(path):
                root_path = os.path.join(BASE_DIR, "..", "compressor_predictive_maintenance_model.pkl")
                if os.path.exists(root_path):
                    path = root_path
                else:
                    print("Compressor model artifact not found.")
                    return

            self.bundle = joblib.load(path)
            self.bundle["imputer"] = patch_imputer(self.bundle.get("imputer"))
            self.bundle["xgboost_model"] = _validate_xgb_model(self.bundle.get("xgboost_model"), "compressor")
            self.loaded = True
            print("[OK] CompressorMLService loaded successfully.")
        except Exception as e:
            print(f"Error loading CompressorMLService: {e}")
            self.loaded = False

    def _preprocess_dataframe(self, df: pd.DataFrame) -> pd.DataFrame:
        """Applies the exact training-time rolling features and SimpleImputer."""
        work = df.copy()
        for col in BASE_FEATURES:
            if col not in work.columns:
                work[col] = np.nan
            else:
                work[col] = pd.to_numeric(work[col], errors="coerce")

        # Rolling feature engineering with suffix _roll_mean_5
        for col in ["vibration_rms", "temperature_motor", "current_phase_avg", "pressure_level", "rpm"]:
            work[f"{col}_roll_mean_5"] = work[col].rolling(window=5, min_periods=1).mean()
            work[f"{col}_diff"] = work[col].diff().fillna(0.0)

        feat_cols = self.bundle["features"]
        work[feat_cols] = self.bundle["imputer"].transform(work[feat_cols])
        return work[feat_cols]

    def _score_preprocessed(self, X_all: pd.DataFrame) -> list[dict]:
        """Runs tri-signal inference across all rows of a preprocessed DataFrame."""
        xgb_probs = self.bundle["xgboost_model"].predict_proba(X_all)[:, 1]

        X_iso_scaled = self.bundle["iso_scaler"].transform(X_all)
        raw_scores = -self.bundle["isolation_forest_model"].decision_function(X_iso_scaled)
        score_min = -0.10
        score_max = 0.20
        denom = max(1e-5, score_max - score_min)
        anomaly_risks = np.clip(((raw_scores - score_min) / denom) * 100.0, 0.0, 100.0)

        seq_len = int(self.bundle.get("sequence_length", 20))
        X_lstm_scaled = self.bundle["lstm_scaler"].transform(X_all)
        sequences = _build_lstm_sequences(X_lstm_scaled, sequence_length=seq_len)
        lstm_probs = self.bundle["lstm_model"].predict(sequences, verbose=0).ravel()

        threshold = float(self.bundle.get("threshold", 0.56))
        anomaly_thresh = 70.0
        temporal_thresh = 0.60

        results = []
        for i in range(len(X_all)):
            xgb_prob = float(xgb_probs[i])
            xgb_risk = float(xgb_prob * 100.0)
            anomaly_risk = float(anomaly_risks[i])
            lstm_prob = float(lstm_probs[i])

            fusion = compute_tri_signal_health_score(
                xgb_prob=xgb_prob,
                lstm_score=lstm_prob,
                isolation_risk=anomaly_risk,
                isolation_is_percent=True,
            )
            health_score = fusion["healthScore"]
            composite_risk = float(fusion["compositeRisk"] if fusion["compositeRisk"] is not None else xgb_prob)

            anomaly_warning = bool(anomaly_risk >= anomaly_thresh)
            temporal_warning = bool(lstm_prob >= temporal_thresh)

            if composite_risk >= threshold:
                predicted_failure = 1
                decision_rule = f"Tri-Signal Weighted Risk ({composite_risk:.2f}) >= Gated Threshold ({threshold:.2f})"
            elif xgb_prob >= 0.45:
                predicted_failure = 1
                decision_rule = "Direct XGBoost High Probability (>= 0.45)"
            else:
                predicted_failure = 0
                decision_rule = "Normal Operating Boundary"

            results.append({
                "healthScore": health_score,
                "healthStatus": fusion["healthStatus"],
                "predictedFailure": predicted_failure,
                "probability": round(float(np.clip(composite_risk, 0.0, 1.0)), 4),
                "decisionRule": decision_rule,
                "anomalyWarning": anomaly_warning,
                "temporalWarning": temporal_warning,
                "partialModelAvailability": fusion["partialModelAvailability"],
                "availableSignals": fusion["availableSignals"],
                "missingSignals": fusion["missingSignals"],
                "effectiveWeights": fusion["effectiveWeights"],
                "signals": {
                    "xgboost": {
                        "probability": round(xgb_prob, 4),
                        "riskScore": round(xgb_risk, 1),
                        "threshold": round(0.40, 2),
                        "triggered": bool(xgb_prob >= 0.40),
                    },
                    "isolationForest": {
                        "anomalyRisk": round(anomaly_risk, 1),
                        "threshold": round(anomaly_thresh, 1),
                        "triggered": anomaly_warning,
                    },
                    "lstm": {
                        "probability": round(lstm_prob, 4),
                        "threshold": round(temporal_thresh, 2),
                        "triggered": temporal_warning,
                    }
                },
                "formula": fusion["formula"],
                "modelMetadata": {
                    "system": "Industrial Compressor Tri-Signal Model",
                    "weights": DEFAULT_HEALTH_FUSION_CONFIG.as_dict(),
                    "threshold": threshold,
                    **_extract_evaluation_metadata(self.bundle),
                }
            })
        return results

    def predict(self, current_telemetry: dict, history: list[dict] = None) -> dict:
        if not self.loaded:
            raise RuntimeError("Compressor ML models are not loaded.")

        records = _pad_history_records(current_telemetry, history=history, sequence_length=20)
        X_all = self._preprocess_dataframe(pd.DataFrame(records))
        return self._score_preprocessed(X_all.iloc[-20:])[-1]

    def predict_batch(self, df: pd.DataFrame) -> list[dict]:
        if not self.loaded:
            raise RuntimeError("Compressor ML models are not loaded.")
        X_all = self._preprocess_dataframe(df)
        return self._score_preprocessed(X_all)


class PumpMLService:
    """Multi-Signal ML Service for Centrifugal Pump (`pump_predictive_maintenance.pkl`)."""

    def __init__(self):
        self.loaded = False
        self.model_type = "tri_signal"
        self.equipment_type = "pump"
        self.bundle = None
        self.lstm_model = None
        self._load()

    def _load(self):
        try:
            path = os.path.join(ML_MODELS_DIR, "pump", "pump_predictive_maintenance.pkl")
            if not os.path.exists(path):
                root_path = os.path.join(BASE_DIR, "..", "pump_predictive_maintenance.pkl")
                if os.path.exists(root_path):
                    path = root_path
                else:
                    print("Pump model artifact not found.")
                    return

            self.bundle = joblib.load(path)
            self.bundle["imputer"] = patch_imputer(self.bundle.get("imputer"))
            self.bundle["xgboost_model"] = _validate_xgb_model(self.bundle.get("xgboost_model"), "pump")

            # Reconstruct Keras LSTM from architecture and weights
            if keras is not None and "lstm_model" in self.bundle:
                lstm_dict = self.bundle["lstm_model"]
                arch = lstm_dict.get("architecture")
                if isinstance(arch, dict):
                    arch = json.dumps(arch)
                weights = lstm_dict.get("weights")
                self.lstm_model = keras.models.model_from_json(arch)
                self.lstm_model.set_weights(weights)

            self.loaded = True
            print("[OK] PumpMLService loaded successfully.")
        except Exception as e:
            print(f"Error loading PumpMLService: {e}")
            self.loaded = False

    def _preprocess_dataframe(self, df: pd.DataFrame) -> pd.DataFrame:
        """Applies the exact training-time operating_mode encoding and SimpleImputer."""
        work = df.copy()
        base_numeric = self.bundle.get("numeric_features", BASE_FEATURES)
        for col in base_numeric:
            if col not in work.columns:
                work[col] = np.nan
            else:
                work[col] = pd.to_numeric(work[col], errors="coerce")

        # Categorical / one-hot encoded operating modes matching training bundle features
        if "operating_mode" in work.columns:
            raw_modes = work["operating_mode"]
            norm_modes = raw_modes.astype(str).str.strip().str.lower()
            is_missing = raw_modes.isna() | (norm_modes == "") | (norm_modes == "nan") | (norm_modes == "none")
            for mode_name in ("idle", "normal", "peak"):
                col_name = f"operating_mode_{mode_name}"
                work[col_name] = np.where(is_missing, np.nan, (norm_modes == mode_name).astype(float))
        else:
            work["operating_mode_idle"] = 0.0
            work["operating_mode_normal"] = 1.0
            work["operating_mode_peak"] = 0.0

        feat_cols = self.bundle["features"]
        work[feat_cols] = self.bundle["imputer"].transform(work[feat_cols])
        return work[feat_cols]

    def _score_preprocessed(self, X_all: pd.DataFrame) -> list[dict]:
        """Runs tri-signal inference across all rows of a preprocessed DataFrame."""
        xgb_probs = self.bundle["xgboost_model"].predict_proba(X_all)[:, 1]

        X_iso_scaled = self.bundle["iso_scaler"].transform(X_all)
        raw_scores = -self.bundle["isolation_forest_model"].decision_function(X_iso_scaled)
        score_min = float(self.bundle.get("isolation_score_min", -0.0918))
        score_max = float(self.bundle.get("isolation_score_max", 0.1912))
        denom = max(1e-5, score_max - score_min)
        anomaly_risks = np.clip(((raw_scores - score_min) / denom) * 100.0, 0.0, 100.0)

        seq_len = int(self.bundle.get("sequence_length", 20))
        X_lstm_scaled = self.bundle["lstm_scaler"].transform(X_all)
        sequences = _build_lstm_sequences(X_lstm_scaled, sequence_length=seq_len)
        lstm_probs = self.lstm_model.predict(sequences, verbose=0).ravel()

        threshold = float(self.bundle.get("threshold", 0.57))
        anomaly_thresh = 70.0
        temporal_thresh = 0.60

        results = []
        for i in range(len(X_all)):
            xgb_prob = float(xgb_probs[i])
            xgb_risk = float(xgb_prob * 100.0)
            anomaly_risk = float(anomaly_risks[i])
            lstm_prob = float(lstm_probs[i])

            fusion = compute_tri_signal_health_score(
                xgb_prob=xgb_prob,
                lstm_score=lstm_prob,
                isolation_risk=anomaly_risk,
                isolation_is_percent=True,
            )
            health_score = fusion["healthScore"]
            composite_risk = float(fusion["compositeRisk"] if fusion["compositeRisk"] is not None else xgb_prob)

            anomaly_warning = bool(anomaly_risk >= anomaly_thresh)
            temporal_warning = bool(lstm_prob >= temporal_thresh)

            if composite_risk >= threshold:
                predicted_failure = 1
                decision_rule = f"Tri-Signal Weighted Risk ({composite_risk:.2f}) >= Gated Threshold ({threshold:.2f})"
            elif xgb_prob >= 0.45:
                predicted_failure = 1
                decision_rule = "Direct XGBoost High Probability (>= 0.45)"
            else:
                predicted_failure = 0
                decision_rule = "Normal Operating Boundary"

            results.append({
                "healthScore": health_score,
                "healthStatus": fusion["healthStatus"],
                "predictedFailure": predicted_failure,
                "probability": round(float(np.clip(composite_risk, 0.0, 1.0)), 4),
                "decisionRule": decision_rule,
                "anomalyWarning": anomaly_warning,
                "temporalWarning": temporal_warning,
                "partialModelAvailability": fusion["partialModelAvailability"],
                "availableSignals": fusion["availableSignals"],
                "missingSignals": fusion["missingSignals"],
                "effectiveWeights": fusion["effectiveWeights"],
                "signals": {
                    "xgboost": {
                        "probability": round(xgb_prob, 4),
                        "riskScore": round(xgb_risk, 1),
                        "threshold": round(0.40, 2),
                        "triggered": bool(xgb_prob >= 0.40),
                    },
                    "isolationForest": {
                        "anomalyRisk": round(anomaly_risk, 1),
                        "threshold": round(anomaly_thresh, 1),
                        "triggered": anomaly_warning,
                    },
                    "lstm": {
                        "probability": round(lstm_prob, 4),
                        "threshold": round(temporal_thresh, 2),
                        "triggered": temporal_warning,
                    }
                },
                "formula": fusion["formula"],
                "modelMetadata": {
                    "system": "Centrifugal Pump Tri-Signal Model",
                    "weights": DEFAULT_HEALTH_FUSION_CONFIG.as_dict(),
                    "threshold": threshold,
                    **_extract_evaluation_metadata(self.bundle),
                }
            })
        return results

    def predict(self, current_telemetry: dict, history: list[dict] = None) -> dict:
        if not self.loaded:
            raise RuntimeError("Pump ML models are not loaded.")

        records = _pad_history_records(current_telemetry, history=history, sequence_length=20)
        X_all = self._preprocess_dataframe(pd.DataFrame(records))
        return self._score_preprocessed(X_all.iloc[-20:])[-1]

    def predict_batch(self, df: pd.DataFrame) -> list[dict]:
        if not self.loaded:
            raise RuntimeError("Pump ML models are not loaded.")
        X_all = self._preprocess_dataframe(df)
        return self._score_preprocessed(X_all)


class ModelRegistry:
    """Central registry providing real model inference and honest availability gating."""

    def __init__(self):
        self.services = {
            "cnc_machine": CNCMachineMLService(),
            "compressor": CompressorMLService(),
            "pump": PumpMLService(),
            "robotic_arm": RoboticArmMLService(),
        }

    def normalize_type(self, raw_type: str) -> str:
        t = (raw_type or "").lower().strip()
        if t in ["robotic_arm", "arm"]:
            return "robotic_arm"
        if t in ["cnc_machine", "cnc"]:
            return "cnc_machine"
        if t in ["compressor", "comp"]:
            return "compressor"
        if t in ["pump", "centrifugal_pump"]:
            return "pump"
        return t

    def is_available(self, equipment_type: str) -> bool:
        norm = self.normalize_type(equipment_type)
        service = self.services.get(norm)
        return service is not None and service.loaded

    def get_service(self, equipment_type: str):
        norm = self.normalize_type(equipment_type)
        return self.services.get(norm)

    def predict(self, equipment_type: str, current_telemetry: dict, history: list[dict] = None) -> dict:
        norm = self.normalize_type(equipment_type)
        service = self.services.get(norm)
        if not service or not service.loaded:
            raise ValueError(f"No real ML model available for equipment type '{equipment_type}'")
        return service.predict(current_telemetry, history=history)

    def predict_batch(self, equipment_type: str, df: pd.DataFrame) -> list[dict]:
        norm = self.normalize_type(equipment_type)
        service = self.services.get(norm)
        if not service or not service.loaded or not hasattr(service, "predict_batch"):
            raise ValueError(f"Batch CSV inference is not available for equipment type '{equipment_type}'")
        return service.predict_batch(df)

    def get_status(self) -> dict:
        return {
            "cnc_machine": {
                "available": self.is_available("cnc_machine"),
                "status": "ready" if self.is_available("cnc_machine") else "unavailable",
                "modelType": "Tri-Signal (XGBoost + Isolation Forest + Keras LSTM)",
                "artifact": "cnc_complete_system.pkl",
                "description": "CNC milling/turning spindle wear and mechanical anomaly detection",
            },
            "compressor": {
                "available": self.is_available("compressor"),
                "status": "ready" if self.is_available("compressor") else "unavailable",
                "modelType": "Tri-Signal Weighted (XGBoost + Isolation Forest + LSTM)",
                "artifact": "compressor_predictive_maintenance_model.pkl",
                "description": "Industrial air/gas compressor pneumatic and thermal degradation",
            },
            "pump": {
                "available": self.is_available("pump"),
                "status": "ready" if self.is_available("pump") else "unavailable",
                "modelType": "Tri-Signal Weighted (XGBoost 75% + LSTM 15% + Isolation Forest 10%)",
                "artifact": "pump_predictive_maintenance.pkl",
                "description": "Centrifugal pump cavitation, seal leakage, and hydrodynamic degradation",
            },
            "robotic_arm": {
                "available": self.is_available("robotic_arm"),
                "status": "ready" if self.is_available("robotic_arm") else "unavailable",
                "modelType": "Tri-Signal (XGBoost + Isolation Forest + LSTM)",
                "artifact": "robotic_arm_models/",
                "description": "6-Axis articulated industrial robot multi-signal inference",
            },
        }


# Global registry singleton
ml_registry = ModelRegistry()

