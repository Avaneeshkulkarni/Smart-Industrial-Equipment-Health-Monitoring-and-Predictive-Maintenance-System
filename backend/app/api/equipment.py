"""
Equipment API router.
  GET  /api/equipment                       — list all (with live ML model health scores)
  GET  /api/equipment/plants                — list plants
  POST /api/equipment                       — add new equipment with live sensor or dataset source
  GET  /api/equipment/{id}                  — single equipment by ID
  GET  /api/equipment/{id}/data-source      — get configured data source
  PUT  /api/equipment/{id}/data-source      — switch or configure live sensor vs dataset upload
  POST /api/equipment/{id}/poll-sensor      — poll external HTTP sensor JSON feed and ingest reading
  POST /api/equipment/{id}/upload-dataset   — upload CSV dataset for this equipment and score with ML
"""

from datetime import datetime, timedelta
import json
import re
import urllib.error
import urllib.request
from typing import Any, Dict, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
import pandas as pd
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.ml import (
    _extract_csv_upload,
    build_batch_prediction_summary,
    parse_uploaded_csv,
)
from app.database import get_db
from app.models.equipment import (
    Equipment as EquipmentModel,
    EquipmentDataSource as EquipmentDataSourceModel,
    Plant as PlantModel,
)
from app.models.sensor import SensorReading as SensorReadingModel
from app.schemas.equipment import (
    EquipmentCreateSchema,
    EquipmentDataSourceSchema,
    EquipmentDataSourceUpdateSchema,
    EquipmentSchema,
    PlantSchema,
)
from app.services.alert_notifier import evaluate_equipment_by_id_bg
from app.services.ml_inference import ml_registry

router = APIRouter(prefix="/api/equipment", tags=["equipment"])

SUPPORTED_EQUIPMENT_TYPES = {
    "cnc_machine": "CNC",
    "compressor": "CMP",
    "pump": "PMP",
    "robotic_arm": "ARM",
    "electric_motor": "MTR",
}


class SensorPollRequest(BaseModel):
    sensorEndpointUrl: Optional[str] = None


def _validate_http_url(url: Optional[str]) -> Optional[str]:
    if url is None:
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    if not re.match(r"^https?://", cleaned, flags=re.IGNORECASE):
        raise HTTPException(
            status_code=400,
            detail="Sensor endpoint URL must begin with http:// or https://.",
        )
    return cleaned


def _generate_equipment_id(db: Session, norm_type: str) -> str:
    prefix = SUPPORTED_EQUIPMENT_TYPES.get(norm_type, "EQP")
    existing_ids = [
        row[0]
        for row in db.query(EquipmentModel.id)
        .filter(EquipmentModel.id.like(f"{prefix}-%"))
        .all()
    ]
    max_num = 0
    for eid in existing_ids:
        suffix = eid.split("-", 1)[1] if "-" in eid else ""
        if suffix.isdigit():
            max_num = max(max_num, int(suffix))
    candidate = f"{prefix}-{max_num + 1:03d}"
    while db.query(EquipmentModel).filter(EquipmentModel.id == candidate).first() is not None:
        max_num += 1
        candidate = f"{prefix}-{max_num + 1:03d}"
    return candidate


def _serialize_data_source(ds: Optional[EquipmentDataSourceModel]) -> Optional[EquipmentDataSourceSchema]:
    if ds is None:
        return None
    return EquipmentDataSourceSchema(
        equipmentId=ds.equipment_id,
        sourceType=ds.source_type if ds.source_type in ("live_sensor", "dataset_upload") else "live_sensor",
        sensorProtocol=ds.sensor_protocol if ds.sensor_protocol in ("http_push", "http_poll") else "http_push",
        sensorEndpointUrl=ds.sensor_endpoint_url,
        pollIntervalSeconds=ds.poll_interval_seconds,
        datasetFilename=ds.dataset_filename,
        datasetRowCount=ds.dataset_row_count,
        lastIngestedAt=ds.last_ingested_at,
        isActive=bool(ds.is_active),
    )


def _to_equipment_schema(
    r: EquipmentModel,
    live_health: float,
    live_status: str,
    ds: Optional[EquipmentDataSourceModel],
) -> EquipmentSchema:
    return EquipmentSchema(
        id=r.id,
        name=r.name,
        type=r.type,
        status=live_status,
        healthScore=live_health,
        plant=r.plant,
        location=r.location,
        installDate=r.install_date,
        lastMaintenanceDate=r.last_maintenance_date,
        nextMaintenanceDate=r.next_maintenance_date,
        model=r.model,
        manufacturer=r.manufacturer,
        serialNumber=r.serial_number,
        ratedPower=r.rated_power,
        operatingHours=r.operating_hours,
        tags=r.tags or [],
        dataSource=_serialize_data_source(ds),
    )


def _get_live_health_for_equipment(r: EquipmentModel, db: Session) -> tuple[float, str]:
    """Computes genuine model health score and status if model is active."""
    norm_type = ml_registry.normalize_type(r.type)
    if ml_registry.is_available(norm_type):
        try:
            reading = (
                db.query(SensorReadingModel)
                .filter(SensorReadingModel.equipment_id == r.id)
                .order_by(SensorReadingModel.timestamp.desc())
                .first()
            )
            if reading and isinstance(reading.values, dict):
                telemetry = {
                    "vibration_rms": float(reading.values.get("vibration_rms", reading.values.get("vibration", 1.4))),
                    "temperature_motor": float(reading.values.get("temperature_motor", reading.values.get("temperature", reading.values.get("spindleTemperature", 48.0)))),
                    "current_phase_avg": float(reading.values.get("current_phase_avg", reading.values.get("current", reading.values.get("motorCurrent", 14.5)))),
                    "pressure_level": float(reading.values.get("pressure_level", reading.values.get("pressure", 6.2))),
                    "rpm": float(reading.values.get("rpm", reading.values.get("spindleSpeed", reading.values.get("speed", 1600.0)))),
                    "ambient_temp": float(reading.values.get("ambient_temp", 22.0)),
                    "hours_since_maintenance": float(reading.values.get("hours_since_maintenance", float(r.operating_hours))),
                }
                res = ml_registry.predict(norm_type, telemetry)
                return res["healthScore"], res["healthStatus"].lower()
        except Exception:
            pass
    return r.health_score, r.status


def _build_telemetry_from_values(values: Dict[str, Any], operating_hours: float) -> Dict[str, float]:
    return {
        "vibration_rms": float(values.get("vibration_rms", values.get("vibration", 1.4))),
        "temperature_motor": float(values.get("temperature_motor", values.get("temperature", values.get("spindleTemperature", 48.0)))),
        "current_phase_avg": float(values.get("current_phase_avg", values.get("current", values.get("motorCurrent", 14.5)))),
        "pressure_level": float(values.get("pressure_level", values.get("pressure", 6.2))),
        "rpm": float(values.get("rpm", values.get("spindleSpeed", values.get("speed", 1600.0)))),
        "ambient_temp": float(values.get("ambient_temp", 22.0)),
        "hours_since_maintenance": float(values.get("hours_since_maintenance", float(operating_hours))),
    }


def poll_http_sensor_feed(endpoint_url: str, timeout_seconds: float = 3.5) -> tuple[Dict[str, Any], Optional[str]]:
    """Fetches a live JSON telemetry payload from an external HTTP/HTTPS sensor endpoint."""
    req = urllib.request.Request(endpoint_url, headers={"Accept": "application/json"}, method="GET")
    with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
        raw_bytes = resp.read()
    payload = json.loads(raw_bytes.decode("utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("Sensor endpoint must return a JSON object.")

    ts = payload.get("timestamp") if isinstance(payload.get("timestamp"), str) else None
    raw_values = payload.get("values") if isinstance(payload.get("values"), dict) else payload

    clean_values: Dict[str, float] = {}
    for k, v in raw_values.items():
        if k == "timestamp" or isinstance(v, bool):
            continue
        try:
            fval = float(v)
        except (TypeError, ValueError):
            continue
        if pd.notna(fval):
            clean_values[k] = fval

    if not clean_values:
        raise ValueError("Sensor endpoint JSON did not contain any numeric telemetry readings.")
    return clean_values, ts


@router.get("/plants", response_model=list[PlantSchema])
def list_plants(db: Session = Depends(get_db)):
    rows = db.query(PlantModel).order_by(PlantModel.id.asc()).all()
    if not rows:
        return [PlantSchema(id="plant-1", name="Primary Plant", location="Main Facility", timezone="UTC")]
    return [PlantSchema.model_validate(r) for r in rows]


@router.get("", response_model=list[EquipmentSchema])
def list_equipment(
    type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    plant: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    query = db.query(EquipmentModel)

    if type:
        query = query.filter(EquipmentModel.type == type)
    if status:
        query = query.filter(EquipmentModel.status == status)
    if plant:
        query = query.filter(EquipmentModel.plant == plant)
    if search:
        q = f"%{search.lower()}%"
        query = query.filter(
            EquipmentModel.name.ilike(q)
            | EquipmentModel.id.ilike(q)
            | EquipmentModel.location.ilike(q)
        )

    rows = query.all()
    ds_map = {
        ds.equipment_id: ds
        for ds in db.query(EquipmentDataSourceModel).all()
    }

    results = []
    for r in rows:
        live_health, live_status = _get_live_health_for_equipment(r, db)
        results.append(_to_equipment_schema(r, live_health, live_status, ds_map.get(r.id)))
    return results


@router.post("", response_model=EquipmentSchema, status_code=201)
def create_equipment(payload: EquipmentCreateSchema, db: Session = Depends(get_db)):
    norm_type = ml_registry.normalize_type(payload.type)
    if norm_type not in SUPPORTED_EQUIPMENT_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported equipment type '{payload.type}'. Allowed: {', '.join(sorted(SUPPORTED_EQUIPMENT_TYPES))}.",
        )

    cleaned_url = _validate_http_url(payload.sensorEndpointUrl)
    if payload.sourceType == "live_sensor" and payload.sensorProtocol == "http_poll" and not cleaned_url:
        raise HTTPException(
            status_code=400,
            detail="Sensor endpoint URL is required when sensorProtocol is 'http_poll'.",
        )

    requested_id = (payload.id or "").strip().upper()
    if requested_id:
        if not re.match(r"^[A-Z0-9_-]{2,32}$", requested_id):
            raise HTTPException(
                status_code=400,
                detail="Equipment ID must be 2–32 alphanumeric characters, hyphens, or underscores.",
            )
        if db.query(EquipmentModel).filter(EquipmentModel.id == requested_id).first() is not None:
            raise HTTPException(
                status_code=409,
                detail=f"Equipment with ID '{requested_id}' already exists.",
            )
        equipment_id = requested_id
    else:
        equipment_id = _generate_equipment_id(db, norm_type)

    today_str = datetime.utcnow().date().isoformat()
    next_maint_str = (datetime.utcnow().date() + timedelta(days=180)).isoformat()

    equip = EquipmentModel(
        id=equipment_id,
        name=payload.name.strip(),
        type=norm_type,
        status="offline",
        health_score=0.0,
        plant=(payload.plant or "plant-1").strip() or "plant-1",
        location=payload.location.strip(),
        install_date=(payload.installDate or today_str).strip(),
        last_maintenance_date=(payload.lastMaintenanceDate or today_str).strip(),
        next_maintenance_date=(payload.nextMaintenanceDate or next_maint_str).strip(),
        model=(payload.model or "Standard").strip() or "Standard",
        manufacturer=(payload.manufacturer or "Unspecified").strip() or "Unspecified",
        serial_number=(payload.serialNumber or f"SN-{equipment_id}").strip(),
        rated_power=payload.ratedPower,
        operating_hours=payload.operatingHours,
        tags=list(dict.fromkeys([*payload.tags, payload.sourceType])),
    )
    ds = EquipmentDataSourceModel(
        equipment_id=equipment_id,
        source_type=payload.sourceType,
        sensor_protocol=payload.sensorProtocol if payload.sourceType == "live_sensor" else None,
        sensor_endpoint_url=cleaned_url if payload.sourceType == "live_sensor" else None,
        poll_interval_seconds=payload.pollIntervalSeconds if payload.sourceType == "live_sensor" else None,
        is_active=1,
    )
    db.add(equip)
    db.add(ds)
    db.commit()
    db.refresh(equip)
    db.refresh(ds)

    return _to_equipment_schema(equip, equip.health_score, equip.status, ds)


@router.get("/{equipment_id}", response_model=EquipmentSchema)
def get_equipment(equipment_id: str, db: Session = Depends(get_db)):
    row = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Equipment not found")

    ds = db.query(EquipmentDataSourceModel).filter(EquipmentDataSourceModel.equipment_id == equipment_id).first()
    live_health, live_status = _get_live_health_for_equipment(row, db)
    return _to_equipment_schema(row, live_health, live_status, ds)


@router.get("/{equipment_id}/data-source", response_model=EquipmentDataSourceSchema)
def get_equipment_data_source(equipment_id: str, db: Session = Depends(get_db)):
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    ds = db.query(EquipmentDataSourceModel).filter(EquipmentDataSourceModel.equipment_id == equipment_id).first()
    if not ds:
        return EquipmentDataSourceSchema(
            equipmentId=equipment_id,
            sourceType="live_sensor",
            sensorProtocol="http_push",
            isActive=True,
        )
    return _serialize_data_source(ds)


@router.put("/{equipment_id}/data-source", response_model=EquipmentDataSourceSchema)
def update_equipment_data_source(
    equipment_id: str,
    payload: EquipmentDataSourceUpdateSchema,
    db: Session = Depends(get_db),
):
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    cleaned_url = _validate_http_url(payload.sensorEndpointUrl)
    if payload.sourceType == "live_sensor" and payload.sensorProtocol == "http_poll" and not cleaned_url:
        raise HTTPException(
            status_code=400,
            detail="Sensor endpoint URL is required when sensorProtocol is 'http_poll'.",
        )

    ds = db.query(EquipmentDataSourceModel).filter(EquipmentDataSourceModel.equipment_id == equipment_id).first()
    if not ds:
        ds = EquipmentDataSourceModel(equipment_id=equipment_id)
        db.add(ds)

    ds.source_type = payload.sourceType
    ds.sensor_protocol = payload.sensorProtocol if payload.sourceType == "live_sensor" else None
    ds.sensor_endpoint_url = cleaned_url if payload.sourceType == "live_sensor" else None
    ds.poll_interval_seconds = payload.pollIntervalSeconds if payload.sourceType == "live_sensor" else None
    ds.is_active = 1
    db.commit()
    db.refresh(ds)
    return _serialize_data_source(ds)


@router.post("/{equipment_id}/poll-sensor")
def poll_equipment_sensor(
    equipment_id: str,
    background_tasks: BackgroundTasks,
    payload: Optional[SensorPollRequest] = None,
    db: Session = Depends(get_db),
):
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    ds = db.query(EquipmentDataSourceModel).filter(EquipmentDataSourceModel.equipment_id == equipment_id).first()
    raw_url = payload.sensorEndpointUrl if (payload and payload.sensorEndpointUrl) else (ds.sensor_endpoint_url if ds else None)
    endpoint_url = _validate_http_url(raw_url)
    if not endpoint_url:
        raise HTTPException(status_code=400, detail="No sensorEndpointUrl configured for this equipment.")

    try:
        values, remote_ts = poll_http_sensor_feed(endpoint_url)
    except urllib.error.URLError as exc:
        raise HTTPException(status_code=502, detail=f"Unable to reach sensor endpoint: {exc.reason}")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid sensor endpoint response: {str(exc)}")

    now_iso = remote_ts or datetime.utcnow().isoformat()
    reading = SensorReadingModel(
        equipment_id=equipment_id,
        timestamp=now_iso,
        values=values,
    )
    db.add(reading)

    if not ds:
        ds = EquipmentDataSourceModel(equipment_id=equipment_id)
        db.add(ds)
    ds.source_type = "live_sensor"
    ds.sensor_protocol = "http_poll"
    ds.sensor_endpoint_url = endpoint_url
    ds.last_ingested_at = now_iso
    ds.is_active = 1

    ml_result = None
    norm_type = ml_registry.normalize_type(equip.type)
    if ml_registry.is_available(norm_type):
        try:
            telemetry = _build_telemetry_from_values(values, equip.operating_hours)
            ml_result = ml_registry.predict(norm_type, telemetry)
            equip.health_score = ml_result["healthScore"]
            equip.status = ml_result["healthStatus"].lower()
        except Exception:
            ml_result = None

    db.commit()
    background_tasks.add_task(evaluate_equipment_by_id_bg, equipment_id, values, ml_result)

    return {
        "equipmentId": equipment_id,
        "timestamp": now_iso,
        "values": values,
        "prediction": ml_result,
        "dataSource": _serialize_data_source(ds).model_dump(),
    }


@router.post("/{equipment_id}/upload-dataset")
async def upload_equipment_dataset(
    equipment_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    filename: Optional[str] = Query(default=None),
    replace: bool = Query(default=True, description="Replace prior readings for this equipment"),
    db: Session = Depends(get_db),
):
    """
    Uploads a CSV telemetry dataset directly for a specific equipment, stores its
    readings in the database, runs genuine ML batch inference when a model artifact
    exists for the equipment type, and updates the equipment's data source metadata.
    """
    equip = db.query(EquipmentModel).filter(EquipmentModel.id == equipment_id).first()
    if not equip:
        raise HTTPException(status_code=404, detail="Equipment not found")

    body = await request.body()
    content_type = request.headers.get("content-type", "")
    uploaded_filename, file_bytes, _ = _extract_csv_upload(
        content_type, body, filename or request.headers.get("x-filename")
    )
    df, model_input_df = parse_uploaded_csv(uploaded_filename, file_bytes)

    row_count = len(df)
    has_timestamp = "timestamp" in df.columns
    now_utc = datetime.utcnow()

    if replace:
        db.query(SensorReadingModel).filter(SensorReadingModel.equipment_id == equipment_id).delete(
            synchronize_session=False
        )

    ingested_rows = []
    latest_values: Dict[str, Any] = {}
    for idx in range(row_count):
        src_row = model_input_df.iloc[idx]
        if has_timestamp and pd.notna(df["timestamp"].iloc[idx]) and str(df["timestamp"].iloc[idx]).strip():
            ts_str = str(df["timestamp"].iloc[idx]).strip()
        else:
            ts_str = (now_utc - timedelta(minutes=(row_count - 1 - idx))).isoformat()

        vals: Dict[str, float] = {}
        for col in model_input_df.columns:
            if col == "operating_mode":
                continue
            raw_val = src_row[col]
            num_val = pd.to_numeric(raw_val, errors="coerce")
            if pd.notna(num_val):
                vals[col] = round(float(num_val), 4)

        # Also store UI synonym keys so SensorTrendChart works across standard equipment configs
        if "vibration_rms" in vals:
            vals.setdefault("vibration", vals["vibration_rms"])
        if "temperature_motor" in vals:
            vals.setdefault("temperature", vals["temperature_motor"])
            vals.setdefault("spindleTemperature", vals["temperature_motor"])
        if "current_phase_avg" in vals:
            vals.setdefault("current", vals["current_phase_avg"])
            vals.setdefault("motorCurrent", vals["current_phase_avg"])
        if "pressure_level" in vals:
            vals.setdefault("pressure", vals["pressure_level"])
        if "rpm" in vals:
            vals.setdefault("speed", vals["rpm"])
            vals.setdefault("spindleSpeed", vals["rpm"])

        latest_values = vals
        ingested_rows.append(
            SensorReadingModel(
                equipment_id=equipment_id,
                timestamp=ts_str,
                values=vals,
            )
        )

    db.add_all(ingested_rows)

    last_ingested = now_utc.isoformat()
    ds = db.query(EquipmentDataSourceModel).filter(EquipmentDataSourceModel.equipment_id == equipment_id).first()
    if not ds:
        ds = EquipmentDataSourceModel(equipment_id=equipment_id)
        db.add(ds)
    ds.source_type = "dataset_upload"
    ds.sensor_protocol = None
    ds.sensor_endpoint_url = None
    ds.dataset_filename = uploaded_filename
    ds.dataset_row_count = row_count
    ds.last_ingested_at = last_ingested
    ds.is_active = 1

    norm_type = ml_registry.normalize_type(equip.type)
    if ml_registry.is_available(norm_type):
        try:
            batch_results = ml_registry.predict_batch(norm_type, model_input_df)
        except Exception as exc:
            db.rollback()
            raise HTTPException(status_code=500, detail=f"Batch inference error: {str(exc)}")

        latest_res = batch_results[-1]
        equip.health_score = latest_res["healthScore"]
        equip.status = latest_res["healthStatus"].lower()
        db.commit()

        summary_payload = build_batch_prediction_summary(
            df=df,
            model_input_df=model_input_df,
            batch_results=batch_results,
            norm_type=norm_type,
            uploaded_filename=uploaded_filename,
            equipment_id=equipment_id,
        )
        background_tasks.add_task(evaluate_equipment_by_id_bg, equipment_id, latest_values, latest_res)
        summary_payload["equipmentId"] = equipment_id
        summary_payload["dataSource"] = _serialize_data_source(ds).model_dump()
        return summary_payload

    # Equipment type has no trained ML model on disk (e.g., electric_motor)
    equip.status = "offline"
    db.commit()
    return {
        "equipmentId": equipment_id,
        "filename": uploaded_filename,
        "equipmentType": norm_type,
        "rowCount": row_count,
        "returnedRows": min(row_count, 500),
        "truncated": row_count > 500,
        "predictedFailures": 0,
        "normalCount": 0,
        "failureRate": 0.0,
        "summary": None,
        "prediction": {
            "equipmentId": equipment_id,
            "timestamp": last_ingested,
            "anomalyScore": None,
            "riskScore": None,
            "predictionConfidence": None,
            "faultPredictions": [],
            "faultDiagnosisSupported": False,
            "rul": None,
            "isRealModel": False,
            "available": False,
            "message": f"Dataset ingested ({row_count} rows), but no real ML model artifact is available on disk for {equip.type}.",
        },
        "evaluation": None,
        "alerts": [],
        "dataSource": _serialize_data_source(ds).model_dump(),
    }
