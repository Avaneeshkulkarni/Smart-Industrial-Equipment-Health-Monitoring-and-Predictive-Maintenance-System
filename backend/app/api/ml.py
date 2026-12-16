"""
PredictX — ML API Router for Multi-Model Predictive Maintenance Inference.
Supports real ML inference for Robotic Arm, CNC Machine, and Compressor.
Explicitly gates unavailable equipment types (Electric Motor, Pump).
"""

import io
from datetime import datetime
from email.parser import BytesParser
from email.policy import default as email_default_policy
from typing import Optional, List, Dict, Any
import pandas as pd
from fastapi import APIRouter, BackgroundTasks, HTTPException, Depends, Request, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.equipment import Equipment as EquipmentModel
from app.models.sensor import SensorReading as SensorModel
from app.api.predictions import FAULT_DIAGNOSIS_UNAVAILABLE_MSG, _compute_rul_from_health
from app.services.alert_notifier import evaluate_equipment_by_id_bg
from app.services.calibration import (
    estimate_uncertainty_from_calibration,
    evaluate_calibration_and_uncertainty,
    extract_valid_binary_labels,
)
from app.services.ml_inference import (
    _classify_health_status,
    _extract_evaluation_metadata,
    ml_registry,
)

router = APIRouter(prefix="/api/ml", tags=["ml"])

REQUIRED_CSV_COLUMNS = [
    "vibration_rms",
    "temperature_motor",
    "current_phase_avg",
    "pressure_level",
    "rpm",
    "ambient_temp",
    "hours_since_maintenance",
    "operating_mode",
]
MAX_CSV_RESPONSE_ROWS = 500
UNSUPPORTED_FAULT_DIAGNOSIS_FIELDS = (
    "faultPredictions",
    "faultDiagnosisSupported",
    "faultDiagnosisMessage",
)


def _sanitize_direct_inference_result(raw_result: Dict[str, Any]) -> Dict[str, Any]:
    """Return a shallow copy with unsupported fault diagnosis fields stripped."""
    sanitized = dict(raw_result)
    for field in UNSUPPORTED_FAULT_DIAGNOSIS_FIELDS:
        sanitized.pop(field, None)
    return sanitized


class EquipmentTelemetryInput(BaseModel):
    vibration_rms: float = Field(1.4, description="RMS Vibration in mm/s", ge=0.0)
    temperature_motor: float = Field(48.0, description="Joint/spindle/motor temperature in °C")
    current_phase_avg: float = Field(14.5, description="Average phase current in Amps", ge=0.0)
    pressure_level: float = Field(6.2, description="Pressure in bar", ge=0.0)
    rpm: float = Field(1600.0, description="Operating speed in RPM", ge=0.0)
    ambient_temp: float = Field(22.0, description="Ambient temperature in °C")
    hours_since_maintenance: float = Field(120.0, description="Hours since last service", ge=0.0)
    history: Optional[List[Dict[str, float]]] = None


class CalibrationEvaluationInput(BaseModel):
    records: List[Dict[str, Any]] = Field(..., min_length=1)
    labels: List[int] = Field(..., min_length=1)
    nBins: int = Field(10, ge=2, le=20)


@router.get("/status")
def get_all_models_status():
    """
    Returns the real-world deployment status for all 5 equipment types.
    Shows which models are active vs blocked.
    """
    return {
        "models": ml_registry.get_status()
    }


@router.post("/predict/{equipment_type}")
def predict_equipment(equipment_type: str, input_data: EquipmentTelemetryInput):
    """
    Runs genuine multi-signal inference for the specified equipment type.
    """
    norm_type = ml_registry.normalize_type(equipment_type)
    if not ml_registry.is_available(norm_type):
        raise HTTPException(
            status_code=404,
            detail=f"No real ML model is available for equipment type '{equipment_type}'. Awaiting model training artifact."
        )

    telemetry = {
        "vibration_rms": input_data.vibration_rms,
        "temperature_motor": input_data.temperature_motor,
        "current_phase_avg": input_data.current_phase_avg,
        "pressure_level": input_data.pressure_level,
        "rpm": input_data.rpm,
        "ambient_temp": input_data.ambient_temp,
        "hours_since_maintenance": input_data.hours_since_maintenance,
    }

    try:
        raw_result = ml_registry.predict(norm_type, telemetry, history=input_data.history)
        result = _sanitize_direct_inference_result(raw_result)
        result["equipmentType"] = norm_type
        result["available"] = True
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Inference error: {str(e)}")


@router.post("/predict-robotic-arm")
def predict_robotic_arm(input_data: EquipmentTelemetryInput):
    """Legacy alias for Robotic Arm inference."""
    return predict_equipment("robotic_arm", input_data)


@router.get("/{equipment_type}/metadata")
def get_model_metadata(equipment_type: str):
    """Returns training metadata, thresholds, and test performance metrics."""
    norm_type = ml_registry.normalize_type(equipment_type)
    service = ml_registry.get_service(norm_type)
    if not service or not service.loaded:
        return {
            "loaded": False,
            "equipmentType": norm_type,
            "message": f"Model not available for '{equipment_type}'"
        }

    raw_meta = getattr(service, "metadata", None) or {}
    if raw_meta:
        test_metrics = raw_meta.get("test_metrics") if isinstance(raw_meta.get("test_metrics"), dict) else {}
        metadata = {
            **raw_meta,
            "evaluation": _extract_evaluation_metadata({**raw_meta, **test_metrics}),
        }
    elif hasattr(service, "bundle") and isinstance(service.bundle, dict):
        bundle = service.bundle
        metadata = {
            "features": bundle.get("features", []),
            "threshold": bundle.get("threshold", bundle.get("xgb_threshold")),
            "weights": bundle.get("safety_limits"),
            "evaluation": _extract_evaluation_metadata(bundle),
        }
    else:
        metadata = {"evaluation": _extract_evaluation_metadata(None)}

    return {
        "loaded": True,
        "equipmentType": norm_type,
        "metadata": metadata
    }


@router.post("/{equipment_type}/evaluate-calibration")
def evaluate_model_calibration(equipment_type: str, payload: CalibrationEvaluationInput):
    """
    Computes Brier score, calibration curve, ECE/MCE, and validated per-bin
    uncertainty estimates from genuine labeled evaluation telemetry.
    Labels are strictly isolated from model feature inputs.
    """
    norm_type = ml_registry.normalize_type(equipment_type)
    if not ml_registry.is_available(norm_type):
        raise HTTPException(
            status_code=404,
            detail=f"No real ML model is available for equipment type '{equipment_type}'.",
        )

    if len(payload.records) != len(payload.labels):
        raise HTTPException(
            status_code=400,
            detail="records and labels must have the same length.",
        )

    invalid_labels = [lbl for lbl in payload.labels if lbl not in (0, 1)]
    if invalid_labels:
        raise HTTPException(
            status_code=400,
            detail="labels must contain only binary 0/1 ground-truth values.",
        )

    # Strictly strip any label keys from feature records before inference
    sanitized_records = [
        {k: v for k, v in rec.items() if k.lower() not in ("failure_within_24h", "failure", "target", "label")}
        for rec in payload.records
    ]
    eval_df = pd.DataFrame(sanitized_records)

    try:
        batch_results = ml_registry.predict_batch(norm_type, eval_df)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Calibration evaluation error: {str(exc)}")

    probs = [
        float(r.get("probability", r["signals"]["xgboost"]["probability"]))
        for r in batch_results
    ]
    preds = [int(r["predictedFailure"]) for r in batch_results]

    evaluation = evaluate_calibration_and_uncertainty(
        payload.labels, probs, y_pred=preds, n_bins=payload.nBins
    )
    if evaluation is None:
        raise HTTPException(status_code=400, detail="No valid evaluation samples provided.")

    cal_bins = evaluation["calibrationCurve"]
    return {
        "equipmentType": norm_type,
        "evaluation": evaluation,
        "predictions": [
            {
                "rowIndex": idx + 1,
                "probability": round(probs[idx], 4),
                "predictedFailure": preds[idx],
                "uncertaintyEstimate": estimate_uncertainty_from_calibration(probs[idx], cal_bins),
            }
            for idx in range(len(probs))
        ],
    }


@router.get("/equipment/{equipment_id}/inference")
def get_equipment_live_inference(
    equipment_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    Runs live ML inference on the latest recorded telemetry from the database
    for the specified equipment.
    If the equipment type has no genuine trained model, explicitly reports unavailability.
    """
    equipment = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equipment:
        raise HTTPException(status_code=404, detail=f"Equipment '{equipment_id}' not found")

    norm_type = ml_registry.normalize_type(equipment.type)

    # Honest rule: if no model artifact exists for this type, state so explicitly
    if not ml_registry.is_available(norm_type):
        return {
            "available": False,
            "equipmentId": equipment.id,
            "equipmentName": equipment.name,
            "equipmentType": equipment.type,
            "normalizedType": norm_type,
            "message": f"No real ML model artifact available for {equipment.type}. Telemetry active, AI scoring offline.",
            "healthScore": equipment.health_score,
            "healthStatus": "Healthy" if equipment.health_score >= 80 else "Warning",
        }

    # Fetch recent sensor readings to construct features
    readings = (
        db.query(SensorModel)
        .filter(SensorModel.equipment_id == equipment_id)
        .order_by(SensorModel.timestamp.desc())
        .limit(60)
        .all()
    )

    if not readings:
        raise HTTPException(status_code=404, detail="No sensor readings found for this equipment.")

    # Merge values across recent readings to get current state
    merged = {}
    for r in readings:
        if isinstance(r.values, dict):
            for k, v in r.values.items():
                if k not in merged:
                    merged[k] = v

    telemetry = {
        "vibration_rms": float(merged.get("vibration_rms", merged.get("vibration", 1.4))),
        "temperature_motor": float(merged.get("temperature_motor", merged.get("temperature", merged.get("spindleTemperature", 48.0)))),
        "current_phase_avg": float(merged.get("current_phase_avg", merged.get("current", merged.get("motorCurrent", 14.5)))),
        "pressure_level": float(merged.get("pressure_level", merged.get("pressure", 6.2))),
        "rpm": float(merged.get("rpm", merged.get("spindleSpeed", merged.get("speed", 1600.0)))),
        "ambient_temp": float(merged.get("ambient_temp", 22.0)),
        "hours_since_maintenance": float(merged.get("hours_since_maintenance", float(equipment.operating_hours))),
    }

    try:
        raw_result = ml_registry.predict(norm_type, telemetry)
        result = _sanitize_direct_inference_result(raw_result)
        result["available"] = True
        result["equipmentId"] = equipment.id
        result["equipmentName"] = equipment.name
        result["equipmentType"] = equipment.type
        result["normalizedType"] = norm_type
        background_tasks.add_task(evaluate_equipment_by_id_bg, equipment_id, merged, result)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Inference error: {str(e)}")


def _extract_csv_upload(content_type: str, body: bytes, query_filename: Optional[str]) -> tuple[str, bytes, Optional[str]]:
    """Extracts uploaded filename, bytes, and optional equipment_type from multipart/form-data or raw CSV."""
    ct_lower = (content_type or "").lower()
    if "multipart/form-data" in ct_lower:
        header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1")
        msg = BytesParser(policy=email_default_policy).parsebytes(header_bytes + body)
        if not msg.is_multipart():
            raise HTTPException(status_code=400, detail="Malformed multipart/form-data request.")

        file_bytes: Optional[bytes] = None
        filename: str = ""
        form_equipment_type: Optional[str] = None

        for part in msg.iter_parts():
            field_name = part.get_param("name", header="content-disposition")
            part_filename = part.get_filename()
            payload = part.get_payload(decode=True)
            if payload is None:
                raw_payload = part.get_payload()
                payload = raw_payload.encode("utf-8") if isinstance(raw_payload, str) else b""

            if field_name == "file" or (part_filename and file_bytes is None):
                file_bytes = payload
                filename = part_filename or ""
            elif field_name == "equipment_type":
                form_equipment_type = payload.decode("utf-8", errors="ignore").strip() or None

        if file_bytes is None:
            raise HTTPException(status_code=400, detail="No CSV file field ('file') found in upload.")
        return filename, file_bytes, form_equipment_type

    if "text/csv" in ct_lower or "application/csv" in ct_lower or "application/vnd.ms-excel" in ct_lower:
        return query_filename or "dataset.csv", body, None

    raise HTTPException(
        status_code=400,
        detail="Unsupported Content-Type. Please upload a .csv file using multipart/form-data.",
    )


def _safe_float_or_none(value: Any, decimals: int = 3) -> Optional[float]:
    try:
        if pd.isna(value):
            return None
        return round(float(value), decimals)
    except (TypeError, ValueError):
        return None


def parse_uploaded_csv(uploaded_filename: str, file_bytes: bytes) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Validates and parses uploaded CSV bytes into full DataFrame and isolated model input DataFrame."""
    if not uploaded_filename.lower().endswith(".csv"):
        raise HTTPException(
            status_code=400,
            detail=f"Invalid file '{uploaded_filename or 'unknown'}'. Only .csv files are accepted.",
        )

    if not file_bytes or not file_bytes.strip():
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty.")

    try:
        df = pd.read_csv(io.BytesIO(file_bytes), encoding="utf-8-sig")
    except UnicodeDecodeError:
        try:
            df = pd.read_csv(io.BytesIO(file_bytes), encoding="latin-1")
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Unable to parse CSV file: {str(exc)}")
    except pd.errors.EmptyDataError:
        raise HTTPException(status_code=400, detail="Uploaded CSV file contains no data.")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Unable to parse CSV file: {str(exc)}")

    df.columns = [str(col).strip() for col in df.columns]
    if df.empty:
        raise HTTPException(status_code=400, detail="Uploaded CSV file contains 0 data rows.")

    missing_columns = [col for col in REQUIRED_CSV_COLUMNS if col not in df.columns]
    if missing_columns:
        raise HTTPException(
            status_code=400,
            detail=f"Missing required columns: {', '.join(missing_columns)}",
        )

    # Strictly isolate only the required model input columns; extra columns
    # (timestamp, machine_type, failure_within_24h, failure_type, etc.) are never fed to the model.
    model_input_df = df[REQUIRED_CSV_COLUMNS].copy()

    numeric_cols = [c for c in REQUIRED_CSV_COLUMNS if c != "operating_mode"]
    for col in numeric_cols:
        non_empty_mask = model_input_df[col].notna() & (model_input_df[col].astype(str).str.strip() != "")
        coerced = pd.to_numeric(model_input_df[col], errors="coerce")
        invalid_mask = non_empty_mask & coerced.isna()
        if invalid_mask.any():
            bad_examples = model_input_df.loc[invalid_mask, col].astype(str).head(3).tolist()
            raise HTTPException(
                status_code=400,
                detail=f"Column '{col}' contains non-numeric values (e.g., {', '.join(bad_examples)}).",
            )

    return df, model_input_df


def build_batch_prediction_summary(
    df: pd.DataFrame,
    model_input_df: pd.DataFrame,
    batch_results: list[dict],
    norm_type: str,
    uploaded_filename: str,
    equipment_id: str = "CSV-DATASET",
) -> dict[str, Any]:
    """Builds batch prediction response payload, calibration evaluation, and alerts."""
    row_count = len(batch_results)
    predicted_failures = sum(1 for r in batch_results if r["predictedFailure"] == 1)
    normal_count = row_count - predicted_failures
    avg_health_score = round(sum(r["healthScore"] for r in batch_results) / row_count, 1)
    avg_probability = round(sum(r["probability"] for r in batch_results) / row_count, 4)
    avg_anomaly_risk = round(
        sum(r["signals"]["isolationForest"]["anomalyRisk"] for r in batch_results) / row_count, 1
    )

    health_status_counts: Dict[str, int] = {
        "Healthy": 0,
        "Warning": 0,
        "Degrading": 0,
        "Critical": 0,
    }
    for r in batch_results:
        status_key = r["healthStatus"]
        health_status_counts[status_key] = health_status_counts.get(status_key, 0) + 1

    mode_stats: Dict[str, Dict[str, int]] = {}
    raw_modes = model_input_df["operating_mode"].fillna("missing").astype(str).str.strip().str.lower()
    for mode_val, res in zip(raw_modes, batch_results):
        key = mode_val if mode_val else "missing"
        if key not in mode_stats:
            mode_stats[key] = {"total": 0, "failures": 0, "normal": 0}
        mode_stats[key]["total"] += 1
        if res["predictedFailure"] == 1:
            mode_stats[key]["failures"] += 1
        else:
            mode_stats[key]["normal"] += 1

    has_timestamp = "timestamp" in df.columns
    capped_rows = []
    for idx in range(min(row_count, MAX_CSV_RESPONSE_ROWS)):
        res = batch_results[idx]
        src_row = model_input_df.iloc[idx]
        mode_str = str(src_row["operating_mode"]).strip() if pd.notna(src_row["operating_mode"]) else ""
        row_payload: Dict[str, Any] = {
            "rowIndex": idx + 1,
            "predictedFailure": res["predictedFailure"],
            "probability": res["probability"],
            "healthScore": res["healthScore"],
            "healthStatus": res["healthStatus"],
            "decisionRule": res["decisionRule"],
            "anomalyWarning": res["anomalyWarning"],
            "temporalWarning": res["temporalWarning"],
            "signals": res["signals"],
            "operatingMode": mode_str or "missing",
            "sensors": {
                "vibration_rms": _safe_float_or_none(src_row["vibration_rms"], 3),
                "temperature_motor": _safe_float_or_none(src_row["temperature_motor"], 2),
                "current_phase_avg": _safe_float_or_none(src_row["current_phase_avg"], 2),
                "pressure_level": _safe_float_or_none(src_row["pressure_level"], 3),
                "rpm": _safe_float_or_none(src_row["rpm"], 1),
                "ambient_temp": _safe_float_or_none(src_row["ambient_temp"], 2),
                "hours_since_maintenance": _safe_float_or_none(src_row["hours_since_maintenance"], 1),
            },
        }
        if has_timestamp and pd.notna(df["timestamp"].iloc[idx]):
            row_payload["timestamp"] = str(df["timestamp"].iloc[idx])
        capped_rows.append(row_payload)

    ignored_columns_present = [col for col in df.columns if col not in REQUIRED_CSV_COLUMNS]

    avg_xgb_prob = round(sum(r["signals"]["xgboost"]["probability"] for r in batch_results) / row_count, 4)
    avg_xgb_risk = round(sum(r["signals"]["xgboost"]["riskScore"] for r in batch_results) / row_count, 1)
    avg_lstm_prob = round(sum(r["signals"]["lstm"]["probability"] for r in batch_results) / row_count, 4)

    xgb_thresh = float(batch_results[0]["signals"]["xgboost"]["threshold"])
    iso_thresh = float(batch_results[0]["signals"]["isolationForest"]["threshold"])
    lstm_thresh = float(batch_results[0]["signals"]["lstm"]["threshold"])

    agg_signals = {
        "xgboost": {
            "probability": avg_xgb_prob,
            "riskScore": avg_xgb_risk,
            "threshold": xgb_thresh,
            "triggered": bool(any(r["signals"]["xgboost"]["triggered"] for r in batch_results)),
        },
        "isolationForest": {
            "anomalyRisk": avg_anomaly_risk,
            "threshold": iso_thresh,
            "triggered": bool(any(r["signals"]["isolationForest"]["triggered"] for r in batch_results)),
        },
        "lstm": {
            "probability": avg_lstm_prob,
            "threshold": lstm_thresh,
            "triggered": bool(any(r["signals"]["lstm"]["triggered"] for r in batch_results)),
        },
    }

    first_meta = batch_results[0].get("modelMetadata", {})

    label_col_map = {col.lower(): col for col in df.columns}
    label_col = next(
        (label_col_map[cand] for cand in ("failure_within_24h", "failure", "target", "label") if cand in label_col_map),
        None,
    )
    evaluation = None
    if label_col is not None:
        valid_indices, valid_labels = extract_valid_binary_labels(df[label_col].tolist())
        if valid_indices:
            valid_probs = [
                float(batch_results[idx].get("probability", batch_results[idx]["signals"]["xgboost"]["probability"]))
                for idx in valid_indices
            ]
            valid_preds = [int(batch_results[idx]["predictedFailure"]) for idx in valid_indices]
            evaluation = evaluate_calibration_and_uncertainty(
                valid_labels, valid_probs, y_pred=valid_preds
            )

    calibration_bins = (
        evaluation["calibrationCurve"]
        if evaluation is not None
        else first_meta.get("calibrationCurve")
    )
    for row_payload in capped_rows:
        row_payload["uncertaintyEstimate"] = estimate_uncertainty_from_calibration(
            row_payload["probability"], calibration_bins
        )

    uncertainty = estimate_uncertainty_from_calibration(avg_probability, calibration_bins)
    prediction_confidence = (
        round(uncertainty["validatedConfidence"], 4) if uncertainty else None
    )
    model_evaluation = evaluation if evaluation is not None else _extract_evaluation_metadata(first_meta)
    rul = _compute_rul_from_health(equipment_id, avg_health_score, confidence=None)
    agg_health_status = _classify_health_status(avg_health_score)
    decision_summary = (
        f"{predicted_failures} of {row_count} rows triggered failure gating ({round((predicted_failures / row_count) * 100.0, 2)}%)"
        if predicted_failures > 0
        else f"Normal Operating Boundary across all {row_count} rows"
    )

    instrument_prediction = {
        "equipmentId": equipment_id,
        "timestamp": datetime.utcnow().isoformat(),
        "anomalyScore": round(avg_anomaly_risk / 100.0, 3),
        "riskScore": round(100.0 - avg_health_score, 1),
        "predictionConfidence": prediction_confidence,
        "uncertaintyEstimate": uncertainty,
        "modelEvaluation": model_evaluation,
        "faultPredictions": [],
        "faultDiagnosisSupported": False,
        "faultDiagnosisMessage": FAULT_DIAGNOSIS_UNAVAILABLE_MSG,
        "rul": rul.model_dump(),
        "isRealModel": True,
        "modelArtifact": f"{norm_type} model artifact ({uploaded_filename})",
        "healthScore": avg_health_score,
        "healthStatus": agg_health_status,
        "decisionRule": decision_summary,
        "signals": agg_signals,
        "formula": batch_results[0].get("formula"),
        "available": True,
    }

    failure_rows = [
        (idx + 1, batch_results[idx], model_input_df.iloc[idx])
        for idx in range(row_count)
        if batch_results[idx]["predictedFailure"] == 1
    ]
    failure_rows.sort(key=lambda item: item[1]["healthScore"])
    generated_alerts = []
    now_iso = datetime.utcnow().isoformat()
    for row_num, res, src_row in failure_rows[:10]:
        sev = "critical" if res["healthScore"] < 50.0 or res["probability"] >= 0.7 else "warning"
        vib_val = _safe_float_or_none(src_row["vibration_rms"], 2)
        ts_str = str(df["timestamp"].iloc[row_num - 1]) if has_timestamp and pd.notna(df["timestamp"].iloc[row_num - 1]) else now_iso
        generated_alerts.append({
            "id": f"csv-row-{row_num}",
            "equipmentId": equipment_id,
            "equipmentName": uploaded_filename,
            "severity": sev,
            "status": "active",
            "title": f"Row #{row_num}: Failure Gating Triggered ({res['healthStatus']})",
            "message": f"{res['decisionRule']} · Health {res['healthScore']}% · Prob {round(res['probability'] * 100, 1)}% · Mode: {str(src_row['operating_mode']).strip() or 'missing'}",
            "parameterKey": "vibration_rms" if vib_val is not None else None,
            "parameterValue": vib_val,
            "threshold": 4.0 if vib_val is not None else None,
            "triggeredAt": ts_str,
        })

    return {
        "filename": uploaded_filename,
        "equipmentType": norm_type,
        "rowCount": row_count,
        "returnedRows": len(capped_rows),
        "truncated": row_count > MAX_CSV_RESPONSE_ROWS,
        "maxRowsCap": MAX_CSV_RESPONSE_ROWS,
        "predictedFailures": predicted_failures,
        "normalCount": normal_count,
        "failureRate": round((predicted_failures / row_count) * 100.0, 2),
        "summary": {
            "avgHealthScore": avg_health_score,
            "avgProbability": avg_probability,
            "avgAnomalyRisk": avg_anomaly_risk,
            "healthStatusCounts": health_status_counts,
            "operatingModeBreakdown": [
                {"mode": k, **v} for k, v in mode_stats.items()
            ],
        },
        "prediction": instrument_prediction,
        "evaluation": evaluation,
        "alerts": generated_alerts,
        "ignoredColumns": ignored_columns_present,
        "predictions": capped_rows,
    }


@router.post(
    "/predict-csv",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "equipment_type": {"type": "string", "default": "pump"},
                        },
                        "required": ["file"],
                    }
                }
            },
        }
    },
)
async def predict_csv(
    request: Request,
    equipment_type: Optional[str] = Query(default=None, description="Target model: pump, cnc_machine, or compressor"),
    filename: Optional[str] = Query(default=None),
):
    """
    Accepts a .csv file upload, validates required sensor columns, ignores extra columns,
    reuses the trained model's preprocessing (imputation + operating_mode encoding),
    and returns batch predictions capped at 500 rows.
    """
    body = await request.body()
    content_type = request.headers.get("content-type", "")
    uploaded_filename, file_bytes, form_equipment_type = _extract_csv_upload(
        content_type, body, filename or request.headers.get("x-filename")
    )

    df, model_input_df = parse_uploaded_csv(uploaded_filename, file_bytes)

    selected_type = equipment_type or form_equipment_type or "pump"
    norm_type = ml_registry.normalize_type(selected_type)
    if not ml_registry.is_available(norm_type):
        raise HTTPException(
            status_code=404,
            detail=f"No real ML model is available for equipment type '{selected_type}'.",
        )

    try:
        batch_results = ml_registry.predict_batch(norm_type, model_input_df)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Batch inference error: {str(exc)}")

    return build_batch_prediction_summary(
        df=df,
        model_input_df=model_input_df,
        batch_results=batch_results,
        norm_type=norm_type,
        uploaded_filename=uploaded_filename,
        equipment_id="CSV-DATASET",
    )
