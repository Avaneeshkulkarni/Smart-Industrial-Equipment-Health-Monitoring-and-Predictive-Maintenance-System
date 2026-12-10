"""
Sensor / Readings API router.
  GET /api/equipment/{id}/readings  — current + historical sensor readings
  GET /api/equipment/{id}/health    — health snapshot
"""

from datetime import datetime
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import desc
from typing import Any, Dict, Optional

from app.database import get_db
from app.models.sensor import SensorReading as SensorReadingModel
from app.models.equipment import Equipment as EquipmentModel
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
    reading = SensorReadingModel(
        equipment_id=equipment_id,
        timestamp=ts,
        values=payload.values,
    )
    db.add(reading)
    db.commit()

    ml_result = None
    norm_type = ml_registry.normalize_type(equip.type)
    if ml_registry.is_available(norm_type):
        try:
            telemetry = {
                "vibration_rms": float(payload.values.get("vibration_rms", payload.values.get("vibration", 1.4))),
                "temperature_motor": float(payload.values.get("temperature_motor", payload.values.get("temperature", payload.values.get("spindleTemperature", 48.0)))),
                "current_phase_avg": float(payload.values.get("current_phase_avg", payload.values.get("current", payload.values.get("motorCurrent", 14.5)))),
                "pressure_level": float(payload.values.get("pressure_level", payload.values.get("pressure", 6.2))),
                "rpm": float(payload.values.get("rpm", payload.values.get("spindleSpeed", payload.values.get("speed", 1600.0)))),
                "ambient_temp": float(payload.values.get("ambient_temp", 22.0)),
                "hours_since_maintenance": float(payload.values.get("hours_since_maintenance", float(equip.operating_hours))),
            }
            ml_result = ml_registry.predict(norm_type, telemetry)
        except Exception:
            ml_result = None

    background_tasks.add_task(evaluate_equipment_by_id_bg, equipment_id, payload.values, ml_result)

    return SensorReadingSchema(
        timestamp=ts,
        equipmentId=equipment_id,
        values=payload.values,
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

    # Time window filtering
    if window:
        from datetime import datetime, timedelta
        window_hours = {"1H": 1, "6H": 6, "24H": 24, "7D": 168, "30D": 720}
        hours = window_hours.get(window, 24)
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
