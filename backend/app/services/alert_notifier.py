"""
PredictX — Automated Equipment Critical Condition Evaluator & Email Notifier.

Reuses existing sensor thresholds (matching frontend/src/config/equipmentConfig.ts)
and live ML inference outputs (ml_inference.py) to detect dangerous/critical states,
prevent duplicate notifications for unresolved conditions, notify on recovery or new
critical conditions, and persist delivery logs in the database.
"""

import logging
import threading
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.equipment import Equipment as EquipmentModel
from app.models.maintenance import MaintenanceRecommendation as RecModel
from app.models.notification import (
    AlertRecipient as AlertRecipientModel,
    EmailNotificationLog as EmailLogModel,
    EquipmentAlertState as AlertStateModel,
)
from app.models.sensor import SensorReading as SensorReadingModel
from app.services.email_service import (
    AlertEmailPayload,
    build_alert_email_content,
    load_smtp_settings,
    send_smtp_email,
)

logger = logging.getLogger("predictx.notifier")

# Existing sensor thresholds reused directly from equipmentConfig.ts
# Each entry: (primary_key, aliases, label, unit, warn_threshold, crit_threshold)
EQUIPMENT_THRESHOLDS: Dict[str, List[Tuple[str, Tuple[str, ...], str, str, float, float]]] = {
    "pump": [
        ("temperature", ("temperature_motor",), "Temperature", "°C", 70.0, 85.0),
        ("vibration", ("vibration_rms",), "Vibration", "mm/s", 4.0, 6.0),
        ("pressure", ("pressure_level",), "Pressure", "bar", 15.0, 18.0),
        ("flowRate", (), "Flow Rate", "m³/h", 20.0, 10.0),
        ("current", ("current_phase_avg",), "Current", "A", 120.0, 140.0),
        ("rpm", (), "RPM", "RPM", 2800.0, 2950.0),
    ],
    "compressor": [
        ("temperature", ("temperature_motor",), "Temperature", "°C", 85.0, 100.0),
        ("pressure", ("pressure_level",), "Pressure", "bar", 22.0, 26.0),
        ("vibration", ("vibration_rms",), "Vibration", "mm/s", 4.0, 6.0),
        ("current", ("current_phase_avg",), "Current", "A", 200.0, 230.0),
        ("rpm", (), "RPM", "RPM", 4600.0, 4800.0),
        ("power", (), "Power", "kW", 650.0, 700.0),
    ],
    "cnc_machine": [
        ("spindleTemperature", ("temperature_motor", "temperature"), "Spindle Temperature", "°C", 70.0, 85.0),
        ("vibration", ("vibration_rms",), "Vibration", "mm/s", 4.0, 6.0),
        ("spindleSpeed", ("rpm",), "Spindle Speed", "RPM", 13000.0, 14000.0),
        ("power", (), "Power", "kW", 40.0, 45.0),
        ("toolWear", (), "Tool Wear Index", "", 0.7, 0.85),
        ("motorCurrent", ("current_phase_avg", "current"), "Motor Current", "A", 80.0, 90.0),
    ],
    "robotic_arm": [
        ("vibration_rms", ("vibration",), "Vibration RMS", "mm/s", 4.0, 6.0),
        ("temperature_motor", ("temperature",), "Joint Motor Temp", "°C", 75.0, 85.0),
        ("current_phase_avg", ("current",), "Phase Current", "A", 24.0, 30.0),
        ("pressure_level", ("pressure",), "Pneumatic Pressure", "bar", 4.5, 3.5),
        ("rpm", (), "Axis Speed", "RPM", 1200.0, 800.0),
        ("ambient_temp", (), "Ambient Temp", "°C", 35.0, 42.0),
        ("hours_since_maintenance", (), "Operating Hours", "hrs", 600.0, 900.0),
    ],
}

DEFAULT_RECOMMENDED_ACTIONS: Dict[str, str] = {
    "pump": "Inspect suction line for cavitation or blockage, verify mechanical seal integrity, and schedule immediate bearing inspection.",
    "compressor": "Check cooling/intercooler performance, inspect oil lubrication levels and discharge valve seating, and verify pressure relief operation.",
    "cnc_machine": "Halt cutting cycle safely, inspect spindle bearings and tool wear index, and verify coolant flow and thermal stability.",
    "robotic_arm": "Pause automated cell cycle, inspect joint actuator temperatures and gearbox backlash, and verify pneumatic line pressure.",
    "electric_motor": "Check motor winding cooling airflow, inspect bearing lubrication, and verify phase current balance.",
}

_locks_guard = threading.Lock()
_equipment_locks: Dict[str, threading.Lock] = {}


def _get_equipment_lock(equipment_id: str) -> threading.Lock:
    with _locks_guard:
        lock = _equipment_locks.get(equipment_id)
        if lock is None:
            lock = threading.Lock()
            _equipment_locks[equipment_id] = lock
        return lock


def _normalize_type(raw_type: str) -> str:
    t = (raw_type or "").lower().strip()
    if t in ("robotic_arm", "arm"):
        return "robotic_arm"
    if t in ("cnc_machine", "cnc"):
        return "cnc_machine"
    if t in ("compressor", "comp"):
        return "compressor"
    if t in ("pump", "centrifugal_pump"):
        return "pump"
    if t in ("electric_motor", "motor"):
        return "electric_motor"
    return t


def _classify_sensor(value: float, warn: float, crit: float) -> str:
    low_is_bad = crit < warn
    if low_is_bad:
        if value <= crit:
            return "critical"
        if value <= warn:
            return "warning"
        return "healthy"
    if value >= crit:
        return "critical"
    if value >= warn:
        return "warning"
    return "healthy"


@dataclass
class EvaluationResult:
    is_critical: bool
    is_recovered: bool
    causes: set[str]
    condition_summary: str
    abnormal_details: List[str]
    sensor_rows: List[Dict[str, Any]]
    sensor_snapshot: Dict[str, Any]
    failure_probability: Optional[float]
    health_score: Optional[float]


def evaluate_equipment_condition(
    equipment: EquipmentModel,
    sensor_values: Dict[str, Any],
    ml_result: Optional[Dict[str, Any]] = None,
) -> EvaluationResult:
    """
    Evaluates current sensor readings and ML inference output using the project's
    existing safety thresholds and ML classification rules.
    """
    norm_type = _normalize_type(equipment.type)
    specs = EQUIPMENT_THRESHOLDS.get(norm_type, [])

    causes: set[str] = set()
    abnormal_details: List[str] = []
    sensor_rows: List[Dict[str, Any]] = []
    sensor_snapshot: Dict[str, Any] = {}

    # 1. Evaluate sensor thresholds
    for primary_key, aliases, label, unit, warn_t, crit_t in specs:
        raw_val = sensor_values.get(primary_key)
        if raw_val is None:
            for alias in aliases:
                if alias in sensor_values:
                    raw_val = sensor_values[alias]
                    break
        if raw_val is None:
            continue
        try:
            num_val = float(raw_val)
        except (TypeError, ValueError):
            continue

        status = _classify_sensor(num_val, warn_t, crit_t)
        sensor_snapshot[primary_key] = round(num_val, 3)
        sensor_rows.append({
            "key": primary_key,
            "label": label,
            "value": round(num_val, 2),
            "unit": unit,
            "threshold": f"{crit_t} {unit}".strip(),
            "status": status,
        })

        if status == "critical":
            causes.add(f"sensor:{primary_key}")
            comparator = "<=" if crit_t < warn_t else ">="
            abnormal_details.append(
                f"{label} reached critical level ({num_val:.2f} {unit} {comparator} {crit_t} {unit})."
            )

    # Fallback snapshot if no threshold specs matched (e.g. electric_motor)
    if not sensor_rows and isinstance(sensor_values, dict):
        for k, v in list(sensor_values.items())[:8]:
            if isinstance(v, (int, float)):
                sensor_snapshot[k] = round(float(v), 3)
                sensor_rows.append({
                    "key": k,
                    "label": k,
                    "value": round(float(v), 2),
                    "unit": "",
                    "threshold": None,
                    "status": "normal",
                })

    # 2. Evaluate ML inference signals
    health_score: Optional[float] = None
    failure_probability: Optional[float] = None
    predicted_failure = 0

    if ml_result:
        if isinstance(ml_result.get("healthScore"), (int, float)):
            health_score = float(ml_result["healthScore"])
        signals = ml_result.get("signals") or {}
        xgb_sig = signals.get("xgboost") or {}
        iso_sig = signals.get("isolationForest") or {}
        lstm_sig = signals.get("lstm") or {}

        if isinstance(ml_result.get("probability"), (int, float)):
            failure_probability = float(ml_result["probability"])
        elif isinstance(xgb_sig.get("probability"), (int, float)):
            failure_probability = float(xgb_sig["probability"])

        predicted_failure = int(ml_result.get("predictedFailure", 0) or 0)
        health_status = str(ml_result.get("healthStatus", ""))

        if health_status.lower() == "critical" or (health_score is not None and health_score < 30.0):
            causes.add("ml:critical_health")
            abnormal_details.append(
                f"ML composite health score dropped to critical ({health_score:.1f}% < 30.0%)."
            )

        if predicted_failure == 1:
            causes.add("ml:predicted_failure")
            rule = ml_result.get("decisionRule", "ML failure gating triggered")
            prob_str = f" (prob {failure_probability * 100:.1f}%)" if failure_probability is not None else ""
            abnormal_details.append(f"ML failure prediction triggered{prob_str}: {rule}.")

        if ml_result.get("anomalyWarning") and (predicted_failure == 1 or (health_score is not None and health_score < 60.0)):
            abnormal_details.append(
                f"Isolation Forest anomaly risk elevated ({iso_sig.get('anomalyRisk', 0):.1f}% >= {iso_sig.get('threshold', 70)}%)."
            )

        if ml_result.get("temporalWarning") and (predicted_failure == 1 or (health_score is not None and health_score < 60.0)):
            abnormal_details.append(
                f"Temporal LSTM sequence drift triggered (p={lstm_sig.get('probability', 0):.3f} >= {lstm_sig.get('threshold', 0.6):.2f})."
            )
    else:
        health_score = float(equipment.health_score) if equipment.health_score is not None else None
        if (equipment.status or "").lower() == "critical":
            causes.add("status:critical")
            abnormal_details.append(
                f"Equipment status is critical (health score {equipment.health_score:.1f}%)."
            )

    is_critical = len(causes) > 0
    # Hysteresis on recovery to avoid alert flapping around threshold boundaries
    is_recovered = (
        not is_critical
        and predicted_failure == 0
        and (equipment.status or "").lower() != "critical"
        and (health_score is None or health_score >= 65.0)
    )

    if is_critical:
        if "ml:critical_health" in causes or "ml:predicted_failure" in causes:
            summary = f"Critical ML health / failure alert ({len(causes)} trigger{'s' if len(causes) > 1 else ''})"
        else:
            summary = f"Critical sensor threshold exceeded ({len(causes)} channel{'s' if len(causes) > 1 else ''})"
    elif is_recovered:
        summary = "Equipment operating parameters and ML health returned to normal boundaries."
    else:
        summary = "Equipment operating with warning/degrading indicators."

    return EvaluationResult(
        is_critical=is_critical,
        is_recovered=is_recovered,
        causes=causes,
        condition_summary=summary,
        abnormal_details=abnormal_details,
        sensor_rows=sensor_rows,
        sensor_snapshot=sensor_snapshot,
        failure_probability=failure_probability,
        health_score=health_score,
    )


def _get_recommended_action(db: Session, equipment: EquipmentModel) -> str:
    rec = (
        db.query(RecModel)
        .filter(RecModel.equipment_id == equipment.id)
        .order_by(RecModel.created_at.desc())
        .first()
    )
    if rec and rec.description:
        return f"{rec.title}: {rec.description}"
    norm_type = _normalize_type(equipment.type)
    return DEFAULT_RECOMMENDED_ACTIONS.get(
        norm_type,
        "Inspect equipment immediately, review live sensor channels, and schedule preventive maintenance.",
    )


def _record_log(
    db: Session,
    *,
    equipment: EquipmentModel,
    recipient: AlertRecipientModel,
    notification_type: str,
    severity: str,
    condition_summary: str,
    failure_probability: Optional[float],
    subject: str,
    status: str,
    attempts: int,
    error_message: Optional[str],
    sensor_snapshot: Dict[str, Any],
    timestamp: str,
) -> EmailLogModel:
    entry = EmailLogModel(
        equipment_id=equipment.id,
        equipment_name=equipment.name,
        recipient_name=recipient.name,
        recipient_email=recipient.email,
        notification_type=notification_type,
        severity=severity,
        condition_summary=condition_summary,
        failure_probability=failure_probability,
        subject=subject,
        status=status,
        attempts=attempts,
        error_message=error_message,
        sensor_snapshot=sensor_snapshot,
        created_at=timestamp,
    )
    db.add(entry)
    return entry


def process_equipment_alert(
    db: Session,
    equipment: EquipmentModel,
    sensor_values: Dict[str, Any],
    ml_result: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Evaluates an instrument and dispatches emails if it entered a critical state,
    developed a new critical condition, or recovered to normal.
    Thread-safe per equipment_id; never raises SMTP exceptions to callers.
    """
    lock = _get_equipment_lock(equipment.id)
    with lock:
        ev = evaluate_equipment_condition(equipment, sensor_values, ml_result)
        now_iso = datetime.utcnow().isoformat()

        state = (
            db.query(AlertStateModel)
            .filter(AlertStateModel.equipment_id == equipment.id)
            .first()
        )
        if state is None:
            state = AlertStateModel(
                equipment_id=equipment.id,
                active_state="normal",
                last_condition_key=None,
                last_severity=None,
                last_notified_at=None,
                resolved_at=None,
                updated_at=now_iso,
            )
            db.add(state)
            db.flush()

        recipients = (
            db.query(AlertRecipientModel)
            .filter(
                AlertRecipientModel.equipment_id == equipment.id,
                AlertRecipientModel.is_active == True,  # noqa: E712
            )
            .all()
        )

        prev_causes = set(filter(None, (state.last_condition_key or "").split("|")))
        should_send_critical = False
        should_send_recovery = False

        if ev.is_critical:
            if state.active_state != "critical":
                should_send_critical = True
            else:
                new_causes = ev.causes - prev_causes
                if new_causes:
                    should_send_critical = True
        elif ev.is_recovered and state.active_state == "critical":
            should_send_recovery = True

        if not should_send_critical and not should_send_recovery:
            return {
                "evaluated": True,
                "state": state.active_state,
                "dispatched": 0,
                "reason": "suppressed_duplicate" if ev.is_critical else "no_transition",
            }

        # If no active recipients are configured yet, do not mark critical alert as sent
        # so configuring a recipient later will still alert on the active critical condition.
        if not recipients:
            if should_send_recovery:
                state.active_state = "normal"
                state.last_condition_key = None
                state.last_severity = None
                state.resolved_at = now_iso
                state.updated_at = now_iso
                db.commit()
            return {
                "evaluated": True,
                "state": state.active_state,
                "dispatched": 0,
                "reason": "no_active_recipients",
            }

        smtp_settings = load_smtp_settings()
        dashboard_url = f"{smtp_settings.frontend_base_url}/equipment/{equipment.id}"
        recommended_action = (
            _get_recommended_action(db, equipment)
            if should_send_critical
            else "No immediate action required. Continue standard monitoring."
        )

        notif_type = "critical_alert" if should_send_critical else "recovery"
        severity = "critical" if should_send_critical else "resolved"

        payload = AlertEmailPayload(
            equipment_id=equipment.id,
            equipment_name=equipment.name,
            equipment_type=equipment.type,
            location=equipment.location,
            severity=severity,
            notification_type=notif_type,
            condition_summary=ev.condition_summary,
            abnormal_details=ev.abnormal_details or [ev.condition_summary],
            sensor_readings=ev.sensor_rows,
            failure_probability=ev.failure_probability,
            health_score=ev.health_score,
            detected_at=now_iso,
            recommended_action=recommended_action,
            dashboard_url=dashboard_url,
        )

        target_recipients = (
            recipients
            if should_send_critical
            else [r for r in recipients if r.notify_on_recovery]
        )

        sent_count = 0
        failed_count = 0
        for recipient in target_recipients:
            subject, text_body, html_body = build_alert_email_content(
                payload, recipient_name=recipient.name
            )
            send_res = send_smtp_email(
                to_email=recipient.email,
                subject=subject,
                text_body=text_body,
                html_body=html_body,
                settings=smtp_settings,
            )
            log_status = "sent" if send_res.success else "failed"
            if send_res.success:
                sent_count += 1
            else:
                failed_count += 1

            _record_log(
                db,
                equipment=equipment,
                recipient=recipient,
                notification_type=notif_type,
                severity=severity,
                condition_summary=ev.condition_summary,
                failure_probability=ev.failure_probability,
                subject=subject,
                status=log_status,
                attempts=send_res.attempts,
                error_message=send_res.error_message,
                sensor_snapshot=ev.sensor_snapshot,
                timestamp=now_iso,
            )

        if should_send_critical:
            merged_causes = sorted(prev_causes | ev.causes)
            state.active_state = "critical"
            state.last_condition_key = "|".join(merged_causes)
            state.last_severity = "critical"
            state.last_notified_at = now_iso
            state.resolved_at = None
            state.updated_at = now_iso
        elif should_send_recovery:
            state.active_state = "normal"
            state.last_condition_key = None
            state.last_severity = "resolved"
            state.resolved_at = now_iso
            state.updated_at = now_iso

        db.commit()
        return {
            "evaluated": True,
            "notificationType": notif_type,
            "state": state.active_state,
            "sent": sent_count,
            "failed": failed_count,
        }


def evaluate_equipment_by_id_bg(
    equipment_id: str,
    sensor_values: Optional[Dict[str, Any]] = None,
    ml_result: Optional[Dict[str, Any]] = None,
) -> None:
    """
    Background-safe helper using its own DB session so notification failures
    never impact request handlers or telemetry streaming.
    """
    db = SessionLocal()
    try:
        equipment = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
        if not equipment:
            return

        values = sensor_values
        if values is None:
            readings = (
                db.query(SensorReadingModel)
                .filter(SensorReadingModel.equipment_id == equipment_id)
                .order_by(SensorReadingModel.timestamp.desc())
                .limit(20)
                .all()
            )
            merged: Dict[str, Any] = {}
            for r in readings:
                if isinstance(r.values, dict):
                    for k, v in r.values.items():
                        if k not in merged:
                            merged[k] = v
            values = merged

        process_equipment_alert(db, equipment, values or {}, ml_result=ml_result)
    except Exception as exc:
        db.rollback()
        logger.error("Alert evaluation error for %s: %s", equipment_id, exc)
    finally:
        db.close()
