"""
Notifications API router.
Manages alert recipients per equipment, SMTP config status (non-sensitive),
email delivery history logs, test email dispatch, and on-demand evaluation.
"""

from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.equipment import Equipment as EquipmentModel
from app.models.notification import (
    AlertRecipient as AlertRecipientModel,
    EmailNotificationLog as EmailLogModel,
    EquipmentAlertState as AlertStateModel,
)
from app.models.sensor import SensorReading as SensorReadingModel
from app.schemas.notification import (
    AlertRecipientCreate,
    AlertRecipientSchema,
    AlertRecipientUpdate,
    EmailNotificationLogSchema,
    SmtpConfigStatusSchema,
    TestEmailRequest,
)
from app.services.alert_notifier import process_equipment_alert
from app.services.email_service import (
    AlertEmailPayload,
    build_alert_email_content,
    get_smtp_config_status,
    load_smtp_settings,
    send_smtp_email,
)
from app.services.ml_inference import ml_registry

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


def _to_recipient_schema(row: AlertRecipientModel) -> AlertRecipientSchema:
    return AlertRecipientSchema(
        id=row.id,
        equipmentId=row.equipment_id,
        name=row.name,
        email=row.email,
        role=row.role,
        isActive=bool(row.is_active),
        notifyOnRecovery=bool(row.notify_on_recovery),
        createdAt=row.created_at,
        updatedAt=row.updated_at,
    )


def _to_log_schema(row: EmailLogModel) -> EmailNotificationLogSchema:
    return EmailNotificationLogSchema(
        id=row.id,
        equipmentId=row.equipment_id,
        equipmentName=row.equipment_name,
        recipientName=row.recipient_name,
        recipientEmail=row.recipient_email,
        notificationType=row.notification_type,
        severity=row.severity,
        conditionSummary=row.condition_summary,
        failureProbability=row.failure_probability,
        subject=row.subject,
        status=row.status,
        attempts=row.attempts,
        errorMessage=row.error_message,
        sensorSnapshot=row.sensor_snapshot,
        createdAt=row.created_at,
    )


class AlertStateSchema(BaseModel):
    equipmentId: str
    activeState: str
    lastConditionKey: Optional[str] = None
    lastSeverity: Optional[str] = None
    lastNotifiedAt: Optional[str] = None
    resolvedAt: Optional[str] = None
    updatedAt: str


@router.get("/config-status", response_model=SmtpConfigStatusSchema)
def read_smtp_config_status():
    """Returns non-sensitive SMTP configuration status (never exposes secrets)."""
    return get_smtp_config_status()


@router.get("/recipients", response_model=List[AlertRecipientSchema])
def list_recipients(
    equipmentId: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    query = db.query(AlertRecipientModel)
    if equipmentId:
        query = query.filter(AlertRecipientModel.equipment_id == equipmentId)
    rows = query.order_by(AlertRecipientModel.equipment_id.asc(), AlertRecipientModel.id.asc()).all()
    return [_to_recipient_schema(r) for r in rows]


@router.post("/recipients", response_model=AlertRecipientSchema, status_code=201)
def create_recipient(payload: AlertRecipientCreate, db: Session = Depends(get_db)):
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == payload.equipmentId).first()
    if not equip:
        raise HTTPException(status_code=404, detail=f"Equipment '{payload.equipmentId}' not found.")

    existing = (
        db.query(AlertRecipientModel)
        .filter(
            AlertRecipientModel.equipment_id == payload.equipmentId,
            AlertRecipientModel.email == payload.email,
        )
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"Recipient '{payload.email}' is already registered for {payload.equipmentId}.",
        )

    now_iso = datetime.utcnow().isoformat()
    row = AlertRecipientModel(
        equipment_id=payload.equipmentId,
        name=payload.name,
        email=payload.email,
        role=payload.role,
        is_active=payload.isActive,
        notify_on_recovery=payload.notifyOnRecovery,
        created_at=now_iso,
        updated_at=now_iso,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _to_recipient_schema(row)


@router.patch("/recipients/{recipient_id}", response_model=AlertRecipientSchema)
def update_recipient(
    recipient_id: int,
    payload: AlertRecipientUpdate,
    db: Session = Depends(get_db),
):
    row = db.query(AlertRecipientModel).filter(AlertRecipientModel.id == recipient_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Recipient not found.")

    if payload.email is not None and payload.email != row.email:
        dup = (
            db.query(AlertRecipientModel)
            .filter(
                AlertRecipientModel.equipment_id == row.equipment_id,
                AlertRecipientModel.email == payload.email,
                AlertRecipientModel.id != recipient_id,
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"Recipient '{payload.email}' is already registered for {row.equipment_id}.",
            )
        row.email = payload.email

    if payload.name is not None:
        row.name = payload.name
    if "role" in payload.model_fields_set:
        row.role = payload.role
    if payload.isActive is not None:
        row.is_active = payload.isActive
    if payload.notifyOnRecovery is not None:
        row.notify_on_recovery = payload.notifyOnRecovery

    row.updated_at = datetime.utcnow().isoformat()
    db.commit()
    db.refresh(row)
    return _to_recipient_schema(row)


@router.delete("/recipients/{recipient_id}")
def delete_recipient(recipient_id: int, db: Session = Depends(get_db)):
    row = db.query(AlertRecipientModel).filter(AlertRecipientModel.id == recipient_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Recipient not found.")
    db.delete(row)
    db.commit()
    return {"status": "deleted", "id": recipient_id}


@router.get("/logs", response_model=List[EmailNotificationLogSchema])
def list_notification_logs(
    equipmentId: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = db.query(EmailLogModel)
    if equipmentId:
        query = query.filter(EmailLogModel.equipment_id == equipmentId)
    if status:
        query = query.filter(EmailLogModel.status == status)
    rows = (
        query.order_by(EmailLogModel.created_at.desc(), EmailLogModel.id.desc())
        .limit(limit)
        .all()
    )
    return [_to_log_schema(r) for r in rows]


@router.get("/states", response_model=List[AlertStateSchema])
def list_alert_states(db: Session = Depends(get_db)):
    rows = db.query(AlertStateModel).order_by(AlertStateModel.equipment_id.asc()).all()
    return [
        AlertStateSchema(
            equipmentId=r.equipment_id,
            activeState=r.active_state,
            lastConditionKey=r.last_condition_key,
            lastSeverity=r.last_severity,
            lastNotifiedAt=r.last_notified_at,
            resolvedAt=r.resolved_at,
            updatedAt=r.updated_at,
        )
        for r in rows
    ]


@router.post("/test")
def send_test_email(req: TestEmailRequest, db: Session = Depends(get_db)):
    """Sends a test email to verify SMTP delivery and logs the attempt."""
    equip = None
    if req.equipmentId:
        equip = db.query(EquipmentModel).filter(EquipmentModel.id == req.equipmentId).first()
    if equip is None:
        equip = db.query(EquipmentModel).first()

    eq_id = equip.id if equip else "SYSTEM"
    eq_name = equip.name if equip else "PredictX System"
    eq_type = equip.type if equip else "system"
    eq_loc = equip.location if equip else "Plant Operations"

    now_iso = datetime.utcnow().isoformat()
    smtp_settings = load_smtp_settings()
    payload = AlertEmailPayload(
        equipment_id=eq_id,
        equipment_name=eq_name,
        equipment_type=eq_type,
        location=eq_loc,
        severity="info",
        notification_type="test",
        condition_summary="Manual SMTP verification test triggered from PredictX Alert Settings.",
        abnormal_details=["This is a verification email confirming SMTP alert delivery is operational."],
        sensor_readings=[],
        failure_probability=None,
        health_score=equip.health_score if equip else None,
        detected_at=now_iso,
        recommended_action="No action required. SMTP alerting pipeline verified.",
        dashboard_url=f"{smtp_settings.frontend_base_url}/equipment/{eq_id}" if equip else smtp_settings.frontend_base_url,
    )

    subject, text_body, html_body = build_alert_email_content(payload)
    send_res = send_smtp_email(
        to_email=req.email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        settings=smtp_settings,
    )

    log_entry = EmailLogModel(
        equipment_id=eq_id,
        equipment_name=eq_name,
        recipient_name=None,
        recipient_email=req.email,
        notification_type="test",
        severity="info",
        condition_summary=payload.condition_summary,
        failure_probability=None,
        subject=subject,
        status="sent" if send_res.success else "failed",
        attempts=send_res.attempts,
        error_message=send_res.error_message,
        sensor_snapshot={},
        created_at=now_iso,
    )
    db.add(log_entry)
    db.commit()
    db.refresh(log_entry)

    return {
        "success": send_res.success,
        "attempts": send_res.attempts,
        "errorMessage": send_res.error_message,
        "log": _to_log_schema(log_entry).model_dump(),
    }


@router.post("/evaluate/{equipment_id}")
def evaluate_equipment_now(equipment_id: str, db: Session = Depends(get_db)):
    """Runs immediate threshold + ML evaluation for an equipment and triggers alert email if critical."""
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail=f"Equipment '{equipment_id}' not found.")

    readings = (
        db.query(SensorReadingModel)
        .filter(SensorReadingModel.equipment_id == equipment_id)
        .order_by(SensorReadingModel.timestamp.desc())
        .limit(40)
        .all()
    )

    merged: dict = {}
    history: list[dict] = []
    for r in reversed(readings):
        if isinstance(r.values, dict):
            history.append({
                "vibration_rms": float(r.values.get("vibration_rms", r.values.get("vibration", 1.4))),
                "temperature_motor": float(r.values.get("temperature_motor", r.values.get("temperature", r.values.get("spindleTemperature", 48.0)))),
                "current_phase_avg": float(r.values.get("current_phase_avg", r.values.get("current", r.values.get("motorCurrent", 14.5)))),
                "pressure_level": float(r.values.get("pressure_level", r.values.get("pressure", 6.2))),
                "rpm": float(r.values.get("rpm", r.values.get("spindleSpeed", r.values.get("speed", 1600.0)))),
                "ambient_temp": float(r.values.get("ambient_temp", 22.0)),
                "hours_since_maintenance": float(r.values.get("hours_since_maintenance", float(equip.operating_hours))),
            })
    for r in readings:
        if isinstance(r.values, dict):
            for k, v in r.values.items():
                if k not in merged:
                    merged[k] = v

    ml_result = None
    norm_type = ml_registry.normalize_type(equip.type)
    if ml_registry.is_available(norm_type) and history:
        try:
            ml_result = ml_registry.predict(norm_type, history[-1], history=history[:-1])
        except Exception:
            ml_result = None

    outcome = process_equipment_alert(db, equip, merged, ml_result=ml_result)
    return {"equipmentId": equipment_id, **outcome}
