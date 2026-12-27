"""
Predictions API router.
Delivers genuine machine learning predictions and health scores for:
- CNC Machine (cnc_complete_system.pkl)
- Compressor (compressor_predictive_maintenance_model.pkl)
- Centrifugal Pump (pump_predictive_maintenance.pkl)
"""

from datetime import datetime
from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.equipment import Equipment as EquipmentModel
from app.models.sensor import SensorReading as SensorReadingModel
from app.models.prediction import Prediction as PredictionModel
from app.schemas.prediction import (
    PredictionSchema,
    RULPredictionSchema,
)
from app.services.alert_notifier import evaluate_equipment_by_id_bg
from app.services.calibration import estimate_uncertainty_from_calibration
from app.services.ml_inference import ml_registry

router = APIRouter(prefix="/api/equipment", tags=["predictions"])

FAULT_DIAGNOSIS_UNAVAILABLE_MSG = (
    "Active models predict overall binary failure risk and anomaly deviation only; "
    "no validated multi-class fault classifier is available to attribute risk to specific failure modes."
)


def _extract_telemetry_for_equipment(equipment_id: str, db: Session, equipment) -> tuple[dict, list[dict]]:
    """Extracts recent telemetry records from database to feed genuine ML inference."""
    readings = (
        db.query(SensorReadingModel)
        .filter(SensorReadingModel.equipment_id == equipment_id)
        .order_by(SensorReadingModel.timestamp.desc())
        .limit(40)
        .all()
    )
    history = []
    for r in reversed(readings):
        if isinstance(r.values, dict):
            history.append({
                "vibration_rms": float(r.values.get("vibration_rms", r.values.get("vibration", 1.4))),
                "temperature_motor": float(r.values.get("temperature_motor", r.values.get("temperature", r.values.get("spindleTemperature", 48.0)))),
                "current_phase_avg": float(r.values.get("current_phase_avg", r.values.get("current", r.values.get("motorCurrent", 14.5)))),
                "pressure_level": float(r.values.get("pressure_level", r.values.get("pressure", 6.2))),
                "rpm": float(r.values.get("rpm", r.values.get("spindleSpeed", r.values.get("speed", 1600.0)))),
                "ambient_temp": float(r.values.get("ambient_temp", 22.0)),
                "hours_since_maintenance": float(r.values.get("hours_since_maintenance", float(equipment.operating_hours if equipment else 120.0))),
            })

    current = history[-1] if history else {
        "vibration_rms": 1.4,
        "temperature_motor": 48.0,
        "current_phase_avg": 14.5,
        "pressure_level": 6.2,
        "rpm": 1600.0,
        "ambient_temp": 22.0,
        "hours_since_maintenance": float(equipment.operating_hours if equipment else 120.0),
    }
    return current, history


def _compute_rul_from_health(
    equipment_id: str,
    health_score: float,
    confidence: Optional[float] = None,
) -> RULPredictionSchema:
    """Computes RUL based on machine learning health score."""
    if health_score >= 90.0:
        est = int(120 + (health_score - 90.0) * 6.0)
    elif health_score >= 70.0:
        est = int(45 + (health_score - 70.0) * 3.75)
    elif health_score >= 40.0:
        est = int(14 + (health_score - 40.0) * 1.0)
    else:
        est = max(2, int(health_score * 0.3))

    return RULPredictionSchema(
        equipmentId=equipment_id,
        estimatedDays=est,
        confidenceLevel=round(confidence, 4) if confidence is not None else None,
        lowerBound=max(1, int(est * 0.8)),
        upperBound=int(est * 1.25),
        basisParameters=["vibration_rms", "temperature_motor", "pressure_level", "operating_hours"],
        timestamp=datetime.utcnow().isoformat(),
    )


@router.get("/{equipment_id}/predictions", response_model=PredictionSchema)
def get_predictions(
    equipment_id: str,
    background_tasks: BackgroundTasks = None,
    db: Session = Depends(get_db),
):
    equipment = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equipment:
        raise HTTPException(status_code=404, detail="Equipment not found")

    norm_type = ml_registry.normalize_type(equipment.type)

    # If genuine model exists for this equipment type, run genuine inference once telemetry exists!
    if ml_registry.is_available(norm_type):
        current_telemetry, history = _extract_telemetry_for_equipment(equipment_id, db, equipment)
        if history:
            try:
                result = ml_registry.predict(norm_type, current_telemetry, history=history)
                meta = result.get("modelMetadata") or {}
                pred_prob = result.get("probability", result["signals"]["xgboost"]["probability"])
                uncertainty = estimate_uncertainty_from_calibration(
                    pred_prob, meta.get("calibrationCurve")
                )
                prediction_confidence = (
                    round(uncertainty["validatedConfidence"], 4) if uncertainty else None
                )
                model_evaluation = {
                    "accuracy": meta.get("accuracy"),
                    "precision": meta.get("precision"),
                    "recall": meta.get("recall"),
                    "f1": meta.get("f1"),
                    "rocAuc": meta.get("rocAuc"),
                    "brierScore": meta.get("brierScore"),
                    "calibrationCurve": meta.get("calibrationCurve"),
                }
                health_score = result.get("healthScore")
                rul = (
                    _compute_rul_from_health(equipment_id, health_score, confidence=None)
                    if health_score is not None
                    else None
                )

                if background_tasks is not None:
                    background_tasks.add_task(
                        evaluate_equipment_by_id_bg, equipment_id, current_telemetry, result
                    )

                return PredictionSchema(
                    equipmentId=equipment_id,
                    timestamp=datetime.utcnow().isoformat(),
                    anomalyScore=round(result["signals"]["isolationForest"]["anomalyRisk"] / 100.0, 3),
                    riskScore=round(100.0 - health_score, 1) if health_score is not None else None,
                    predictionConfidence=prediction_confidence,
                    uncertaintyEstimate=uncertainty,
                    modelEvaluation=model_evaluation,
                    faultPredictions=[],
                    faultDiagnosisSupported=False,
                    faultDiagnosisMessage=FAULT_DIAGNOSIS_UNAVAILABLE_MSG,
                    rul=rul,
                    isRealModel=True,
                    modelArtifact=f"{norm_type} model artifact",
                    healthScore=health_score,
                    healthStatus=result.get("healthStatus"),
                    decisionRule=result.get("decisionRule"),
                    signals=result.get("signals"),
                    formula=result.get("formula"),
                    partialModelAvailability=bool(result.get("partialModelAvailability", False)),
                    availableSignals=list(result.get("availableSignals") or []),
                    missingSignals=list(result.get("missingSignals") or []),
                    effectiveWeights=result.get("effectiveWeights"),
                    available=True,
                )
            except Exception as e:
                print(f"Prediction inference error for {equipment_id}: {e}")

    # Fallback to database row if model unavailable or awaiting telemetry
    row = db.query(PredictionModel).filter(PredictionModel.equipment_id == equipment_id).first()
    if not row:
        return PredictionSchema(
            equipmentId=equipment_id,
            timestamp=datetime.utcnow().isoformat(),
            anomalyScore=None,
            riskScore=None,
            predictionConfidence=None,
            uncertaintyEstimate=None,
            modelEvaluation=None,
            faultPredictions=[],
            faultDiagnosisSupported=False,
            faultDiagnosisMessage=FAULT_DIAGNOSIS_UNAVAILABLE_MSG,
            rul=None,
            isRealModel=False,
            available=False,
            message=(
                "No telemetry readings recorded yet. Connect a live sensor or upload a dataset to generate predictions."
                if ml_registry.is_available(norm_type)
                else f"No real model artifact available on disk for {equipment.type}."
            ),
        )

    is_disabled = (norm_type == "robotic_arm")
    reason_msg = "Robotic arm model inference temporarily disabled per configuration." if is_disabled else f"No real model artifact available on disk for {equipment.type}."
    fallback_rul = dict(row.rul) if isinstance(row.rul, dict) else row.rul
    if isinstance(fallback_rul, dict):
        fallback_rul["confidenceLevel"] = None

    return PredictionSchema(
        equipmentId=row.equipment_id,
        timestamp=row.timestamp,
        anomalyScore=row.anomaly_score,
        riskScore=row.risk_score,
        predictionConfidence=None,
        uncertaintyEstimate=None,
        modelEvaluation=None,
        faultPredictions=[],
        faultDiagnosisSupported=False,
        faultDiagnosisMessage=FAULT_DIAGNOSIS_UNAVAILABLE_MSG,
        rul=fallback_rul,
        isRealModel=False,
        available=False,
        message=reason_msg,
    )


@router.get("/{equipment_id}/rul", response_model=RULPredictionSchema)
def get_rul(equipment_id: str, db: Session = Depends(get_db)):
    pred = get_predictions(equipment_id, db)
    return pred.rul
