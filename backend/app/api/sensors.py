"""
Sensor / Readings API router.
  GET /api/equipment/{id}/readings  — current + historical sensor readings
  GET /api/equipment/{id}/health    — health snapshot
"""

from datetime import datetime, timedelta
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
import pandas as pd
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import desc
from typing import Any, Dict, Optional

from app.database import get_db
from app.models.sensor import SensorReading as SensorReadingModel
from app.models.equipment import (
    Equipment as EquipmentModel,
    EquipmentDataSource as EquipmentDataSourceModel,
)
from app.schemas.sensor import SensorReadingSchema
from app.services.alert_notifier import evaluate_equipment_by_id_bg
from app.services.ml_inference import ml_registry

router = APIRouter(prefix="/api/equipment", tags=["sensors"])


class SensorReadingCreate(BaseModel):
    values: Dict[str, Any]
    timestamp: Optional[str] = None


@router.post("/{equipment_id}/readings", response_model=SensorReadingSchema, status_code=201)
def ingest_reading(
    equipment_id: str,
    payload: SensorReadingCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Ingests a live sensor reading and evaluates critical conditions for automated alerting."""
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    ts = payload.timestamp or datetime.utcnow().isoformat()
    numeric_values: Dict[str, float] = {}
    for k, v in payload.values.items():
        if isinstance(v, bool):
            continue
        try:
            fval = float(v)
        except (TypeError, ValueError):
            continue
        if pd.notna(fval):
            numeric_values[k] = fval

    reading = SensorReadingModel(
        equipment_id=equipment_id,
        timestamp=ts,
        values=numeric_values,
    )
    db.add(reading)

    ds = db.query(EquipmentDataSourceModel).filter(EquipmentDataSourceModel.equipment_id == equipment_id).first()
    if ds is None:
        ds = EquipmentDataSourceModel(
            equipment_id=equipment_id,
            source_type="live_sensor",
            sensor_protocol="http_push",
            is_active=1,
        )
        db.add(ds)
    ds.last_ingested_at = ts

    ml_result = None
    norm_type = ml_registry.normalize_type(equip.type)
    if ml_registry.is_available(norm_type):
        try:
            telemetry = {
                "vibration_rms": float(numeric_values.get("vibration_rms", numeric_values.get("vibration", 1.4))),
                "temperature_motor": float(numeric_values.get("temperature_motor", numeric_values.get("temperature", numeric_values.get("spindleTemperature", 48.0)))),
                "current_phase_avg": float(numeric_values.get("current_phase_avg", numeric_values.get("current", numeric_values.get("motorCurrent", 14.5)))),
                "pressure_level": float(numeric_values.get("pressure_level", numeric_values.get("pressure", 6.2))),
                "rpm": float(numeric_values.get("rpm", numeric_values.get("spindleSpeed", numeric_values.get("speed", 1600.0)))),
                "ambient_temp": float(numeric_values.get("ambient_temp", 22.0)),
                "hours_since_maintenance": float(numeric_values.get("hours_since_maintenance", float(equip.operating_hours))),
            }
            ml_result = ml_registry.predict(norm_type, telemetry)
            equip.health_score = ml_result["healthScore"]
            equip.status = ml_result["healthStatus"].lower()
        except Exception:
            ml_result = None

    db.commit()
    background_tasks.add_task(evaluate_equipment_by_id_bg, equipment_id, numeric_values, ml_result)

    return SensorReadingSchema(
        timestamp=ts,
        equipmentId=equipment_id,
        values=numeric_values,
    )


@router.get("/{equipment_id}/readings", response_model=list[SensorReadingSchema])
def get_readings(
    equipment_id: str,
    param: Optional[str] = Query(None, description="Filter by parameter key"),
    window: Optional[str] = Query(None, description="Time window: 1H, 6H, 24H, 7D, 30D"),
    latest: bool = Query(False, description="Return only the latest reading"),
    db: Session = Depends(get_db),
):
    """
    Returns sensor readings for an equipment.
    - No query params → returns all readings (ordered by timestamp desc).
    - latest=true → returns only the most recent reading.
    - window=24H → returns readings within that time window.
    - param=temperature → returns only readings relevant to that parameter.
    """
    # Verify equipment exists
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    query = db.query(SensorReadingModel).filter(
        SensorReadingModel.equipment_id == equipment_id
    )

    # Time window filtering (skip cutoff when window == 'ALL')
    if window and window.upper() != "ALL":
        window_hours = {"1H": 1, "6H": 6, "24H": 24, "7D": 168, "30D": 720}
        hours = window_hours.get(window.upper(), 24)
        cutoff = (datetime.utcnow() - timedelta(hours=hours)).isoformat()
        query = query.filter(SensorReadingModel.timestamp >= cutoff)

    query = query.order_by(desc(SensorReadingModel.timestamp))

    if latest:
        if param:
            # Find the most recent reading containing the parameter
            recent_candidates = query.limit(100).all()
            for r in recent_candidates:
                if isinstance(r.values, dict) and param in r.values:
                    return [SensorReadingSchema(
                        timestamp=r.timestamp,
                        equipmentId=r.equipment_id,
                        values=r.values,
                    )]
            return []

        # If fetching latest reading without parameter filter, merge across recent readings so all parameters are present
        recent_rows = query.limit(60).all()
        if not recent_rows:
            return []

        merged_values = {}
        latest_ts = recent_rows[0].timestamp
        for r in recent_rows:
            if isinstance(r.values, dict):
                for k, v in r.values.items():
                    if k not in merged_values:
                        merged_values[k] = v

        return [SensorReadingSchema(
            timestamp=latest_ts,
            equipmentId=equipment_id,
            values=merged_values,
        )]

    rows = query.limit(500).all()
    if param:
        rows = [r for r in rows if isinstance(r.values, dict) and param in r.values]

    return [
        SensorReadingSchema(
            timestamp=r.timestamp,
            equipmentId=r.equipment_id,
            values=r.values,
        )
        for r in rows
    ]


@router.get("/{equipment_id}/health")
def get_health(equipment_id: str, db: Session = Depends(get_db)):
    """
    Returns a health snapshot derived from equipment status + latest prediction.
    """
    from app.models.prediction import Prediction as PredictionModel

    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    pred = db.query(PredictionModel).filter(
        PredictionModel.equipment_id == equipment_id
    ).first()

    # Derive trend from anomaly score
    anomaly_score = pred.anomaly_score if pred else 0.0
    if anomaly_score > 0.5:
        trend = "degrading"
    elif anomaly_score > 0.2:
        trend = "stable"
    else:
        trend = "improving"

    status_map = {"healthy": "healthy", "warning": "warning", "critical": "critical", "offline": "critical"}

    return {
        "equipmentId": equip.id,
        "timestamp": pred.timestamp if pred else "",
        "score": equip.health_score,
        "status": status_map.get(equip.status, "healthy"),
        "anomalyScore": anomaly_score,
        "trend": trend,
    }


@router.get("/{equipment_id}/health-history")
def get_health_history(
    equipment_id: str,
    window: str = Query("1H", description="Time window: 1H, 6H, 24H, 7D, 30D"),
    db: Session = Depends(get_db),
):
    """
    Computes a chronological overall equipment health time-series from stored sensor readings
    using the equipment's trained ML inference pipeline (without fabricating synthetic trends).
    """
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    norm_type = ml_registry.normalize_type(equip.type)
    if not ml_registry.is_available(norm_type):
        return {
            "equipmentId": equip.id,
            "available": False,
            "reason": f"No trained ML model artifact available for {equip.type}.",
            "points": [],
        }

    hist_query = db.query(SensorReadingModel).filter(
        SensorReadingModel.equipment_id == equipment_id
    )
    if not window or window.upper() != "ALL":
        window_hours = {"1H": 1, "6H": 6, "24H": 24, "7D": 168, "30D": 720}
        hours = window_hours.get((window or "1H").upper(), 1)
        cutoff = (datetime.utcnow() - timedelta(hours=hours)).isoformat()
        hist_query = hist_query.filter(SensorReadingModel.timestamp >= cutoff)

    rows = (
        hist_query
        .order_by(desc(SensorReadingModel.timestamp))
        .limit(500)
        .all()
    )
    if not rows:
        return {
            "equipmentId": equip.id,
            "available": True,
            "points": [],
        }

    # Chronological order (oldest -> newest)
    chron_rows = list(reversed(rows))

    # Build feature table preserving partial rows so forward-fill resolves multi-channel state
    timestamps: list[str] = []
    feature_rows: list[dict] = []
    for r in chron_rows:
        vals = r.values if isinstance(r.values, dict) else {}
        timestamps.append(r.timestamp)
        feature_rows.append({
            "vibration_rms": vals.get("vibration_rms", vals.get("vibration")),
            "temperature_motor": vals.get("temperature_motor", vals.get("temperature", vals.get("spindleTemperature"))),
            "current_phase_avg": vals.get("current_phase_avg", vals.get("current", vals.get("motorCurrent"))),
            "pressure_level": vals.get("pressure_level", vals.get("pressure")),
            "rpm": vals.get("rpm", vals.get("spindleSpeed", vals.get("speed"))),
            "ambient_temp": vals.get("ambient_temp"),
            "hours_since_maintenance": vals.get("hours_since_maintenance", float(equip.operating_hours)),
        })

    df = pd.DataFrame(feature_rows).ffill().bfill()
    defaults = {
        "vibration_rms": 1.4,
        "temperature_motor": 48.0,
        "current_phase_avg": 14.5,
        "pressure_level": 6.2,
        "rpm": 1600.0,
        "ambient_temp": 22.0,
        "hours_since_maintenance": float(equip.operating_hours or 120.0),
    }
    for col, default_val in defaults.items():
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(default_val)

    # Cap scored points at 60 evenly-spaced samples (always preserving newest sample) for fast live polling
    max_points = 60
    if len(df) > max_points:
        step = (len(df) - 1) / (max_points - 1)
        indices = sorted({round(i * step) for i in range(max_points)})
        df = df.iloc[indices].reset_index(drop=True)
        timestamps = [timestamps[i] for i in indices]

    try:
        results = ml_registry.predict_batch(norm_type, df)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Health history inference failed: {exc}")

    points = []
    for ts, res in zip(timestamps, results):
        xgb_prob = res.get("signals", {}).get("xgboost", {}).get("probability", res.get("probability", 0.0))
        anom_risk = res.get("signals", {}).get("isolationForest", {}).get("anomalyRisk", 0.0)
        points.append({
            "timestamp": ts,
            "healthScore": res["healthScore"],
            "healthStatus": res["healthStatus"],
            "failureRisk": round(float(xgb_prob) * 100.0, 1),
            "anomalyRisk": round(float(anom_risk), 1),
        })

    return {
        "equipmentId": equip.id,
        "available": True,
        "points": points,
    }
