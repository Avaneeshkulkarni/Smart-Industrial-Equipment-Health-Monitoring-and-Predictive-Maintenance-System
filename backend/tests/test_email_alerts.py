"""
End-to-end tests for the PredictX Automated Email Alert & Notification System.

Uses an isolated temporary SQLite database so predictx.db is never modified.
Tests:
  - SMTP config status endpoint (no credential leakage)
  - Recipient CRUD + email validation
  - Critical sensor threshold detection & HTML email payload verification
  - Critical ML prediction detection
  - Duplicate alert suppression for unresolved critical conditions
  - New critical condition escalation while critical
  - Recovery notification + notifyOnRecovery opt-out + re-arming
  - Transient SMTP retry success and permanent SMTP failure graceful handling
  - Integration with /api/equipment/{id}/readings, /predictions, and /ml/equipment/{id}/inference
"""

import asyncio
import json
import os
import smtplib
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional
from unittest.mock import patch
from urllib.parse import urlencode

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

# Ensure backend/ is importable
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.equipment import Equipment, Plant  # noqa: E402
from app.models.notification import EmailNotificationLog, EquipmentAlertState  # noqa: E402
from app.models.sensor import SensorReading  # noqa: E402
from app.services import alert_notifier, email_service  # noqa: E402


class SimpleResponse:
    def __init__(self, status_code: int, body: bytes):
        self.status_code = status_code
        self.text = body.decode("utf-8", errors="replace")

    def json(self) -> Any:
        return json.loads(self.text)


class ASGIClient:
    """Minimal zero-dependency FastAPI ASGI client (runs FastAPI BackgroundTasks automatically)."""

    def __init__(self, asgi_app):
        self.app = asgi_app

    def request(self, method: str, url: str, json_body: Optional[Dict[str, Any]] = None) -> SimpleResponse:
        if "?" in url:
            path, query_str = url.split("?", 1)
        else:
            path, query_str = url, ""

        body_bytes = json.dumps(json_body).encode("utf-8") if json_body is not None else b""
        headers = [(b"host", b"testserver")]
        if json_body is not None:
            headers.append((b"content-type", b"application/json"))
            headers.append((b"content-length", str(len(body_bytes)).encode("ascii")))

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method.upper(),
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": query_str.encode("ascii"),
            "headers": headers,
            "client": ("127.0.0.1", 50000),
            "server": ("testserver", 80),
        }

        async def _call():
            sent_request = False
            status_code = 500
            chunks: List[bytes] = []

            async def receive():
                nonlocal sent_request
                if not sent_request:
                    sent_request = True
                    return {"type": "http.request", "body": body_bytes, "more_body": False}
                return {"type": "http.disconnect"}

            async def send(message):
                nonlocal status_code
                if message["type"] == "http.response.start":
                    status_code = message["status"]
                elif message["type"] == "http.response.body":
                    chunks.append(message.get("body", b""))

            await self.app(scope, receive, send)
            return SimpleResponse(status_code, b"".join(chunks))

        return asyncio.run(_call())

    def get(self, url: str) -> SimpleResponse:
        return self.request("GET", url)

    def post(self, url: str, json: Optional[Dict[str, Any]] = None) -> SimpleResponse:
        return self.request("POST", url, json_body=json)

    def patch(self, url: str, json: Optional[Dict[str, Any]] = None) -> SimpleResponse:
        return self.request("PATCH", url, json_body=json)

    def delete(self, url: str) -> SimpleResponse:
        return self.request("DELETE", url)


class DummySMTP:
    """In-memory SMTP server spy capturing sent MIME messages."""

    sent_messages: List[Dict[str, Any]] = []
    fail_plan: List[Exception] = []

    def __init__(self, host: str, port: int, timeout: int = 15, **_kwargs):
        self.host = host
        self.port = port
        self.timeout = timeout
        self.logged_in = False
        self.started_tls = False

    def __enter__(self):
        if DummySMTP.fail_plan:
            exc = DummySMTP.fail_plan.pop(0)
            raise exc
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def ehlo(self):
        return (250, b"OK")

    def starttls(self, context=None):
        self.started_tls = True
        return (220, b"Ready")

    def login(self, user: str, password: str):
        self.logged_in = True
        return (235, b"Auth OK")

    def sendmail(self, from_addr: str, to_addrs: List[str], msg_str: str):
        DummySMTP.sent_messages.append(
            {
                "from": from_addr,
                "to": list(to_addrs),
                "raw": msg_str,
            }
        )
        return {}


def _build_isolated_env():
    tmp_dir = tempfile.mkdtemp(prefix="predictx_email_test_")
    db_path = Path(tmp_dir) / "test_alerts.db"
    engine = create_engine(
        f"sqlite:///{db_path}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    # Seed minimal plants and instruments (Pump, Compressor, CNC, Robotic Arm)
    db = TestingSessionLocal()
    try:
        plant = Plant(id="plant-1", name="Test Plant Alpha", location="Hall A", timezone="UTC")
        db.add(plant)
        instruments = [
            Equipment(
                id="PMP-001",
                plant="plant-1",
                name="Primary Cooling Pump #1",
                type="pump",
                manufacturer="FlowServe",
                model="FS-900",
                serial_number="SN-PMP-001",
                location="Bay 1",
                status="healthy",
                health_score=92.0,
                operating_hours=1200,
                install_date="2024-01-10",
                last_maintenance_date="2026-01-10",
                next_maintenance_date="2026-07-10",
                tags=["pump"],
            ),
            Equipment(
                id="CMP-001",
                plant="plant-1",
                name="Main Air Compressor #1",
                type="compressor",
                manufacturer="Atlas",
                model="AC-500",
                serial_number="SN-CMP-001",
                location="Bay 2",
                status="healthy",
                health_score=89.0,
                operating_hours=2100,
                install_date="2024-01-15",
                last_maintenance_date="2026-01-15",
                next_maintenance_date="2026-07-15",
                tags=["compressor"],
            ),
            Equipment(
                id="CNC-001",
                plant="plant-1",
                name="5-Axis CNC Mill #1",
                type="cnc_machine",
                manufacturer="Haas",
                model="UMC-750",
                serial_number="SN-CNC-001",
                location="Bay 3",
                status="healthy",
                health_score=90.0,
                operating_hours=1500,
                install_date="2024-02-01",
                last_maintenance_date="2026-02-01",
                next_maintenance_date="2026-08-01",
                tags=["cnc"],
            ),
            Equipment(
                id="ARM-001",
                plant="plant-1",
                name="Assembly Robotic Arm #1",
                type="robotic_arm",
                manufacturer="KUKA",
                model="KR-210",
                serial_number="SN-ARM-001",
                location="Cell 4",
                status="healthy",
                health_score=94.0,
                operating_hours=900,
                install_date="2024-02-10",
                last_maintenance_date="2026-02-10",
                next_maintenance_date="2026-08-10",
                tags=["arm"],
            ),
        ]
        db.add_all(instruments)
        db.add(
            SensorReading(
                equipment_id="ARM-001",
                timestamp="2026-05-01T10:00:00Z",
                values={
                    "vibration_rms": 1.2,
                    "temperature_motor": 48.0,
                    "current_phase_avg": 11.5,
                    "pressure_level": 6.2,
                    "rpm": 1900.0,
                    "ambient_temp": 25.0,
                    "hours_since_maintenance": 120.0,
                },
            )
        )
        db.commit()
    finally:
        db.close()

    return tmp_dir, engine, TestingSessionLocal


def run_all_tests() -> None:
    tmp_dir, engine, TestingSessionLocal = _build_isolated_env()

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db

    smtp_env = {
        "SMTP_HOST": "smtp.gmail.com",
        "SMTP_PORT": "587",
        "SMTP_USERNAME": "alerts.predictx@gmail.com",
        "SMTP_PASSWORD": "super-secret-app-password",
        "SMTP_FROM_EMAIL": "alerts.predictx@gmail.com",
        "SMTP_FROM_NAME": "PredictX Monitor",
        "SMTP_USE_TLS": "true",
        "SMTP_USE_SSL": "false",
        "SMTP_TIMEOUT_SECONDS": "5",
        "SMTP_MAX_RETRIES": "3",
        "FRONTEND_BASE_URL": "http://localhost:5173",
    }

    with (
        patch.dict(os.environ, smtp_env, clear=False),
        patch.object(alert_notifier, "SessionLocal", TestingSessionLocal),
        patch.object(email_service.smtplib, "SMTP", DummySMTP),
        patch.object(email_service.time, "sleep", lambda _s: None),
    ):
        client = ASGIClient(app)

        # 1. Config status never exposes secrets
        res = client.get("/api/notifications/config-status")
        assert res.status_code == 200, res.text
        cfg_data = res.json()
        assert cfg_data["configured"] is True
        assert cfg_data["smtpHost"] == "smtp.gmail.com"
        assert cfg_data["smtpPort"] == 587
        assert "super-secret-app-password" not in str(cfg_data)
        assert "***" in cfg_data["fromEmailMasked"]

        # 2. Recipient validation & CRUD (multiple recipients per instrument)
        bad_res = client.post(
            "/api/notifications/recipients",
            json={
                "equipmentId": "PMP-001",
                "name": "Invalid",
                "email": "not-an-email",
                "role": "Lead",
            },
        )
        assert bad_res.status_code == 422, f"Expected 422 for invalid email, got {bad_res.status_code}"

        r1 = client.post(
            "/api/notifications/recipients",
            json={
                "equipmentId": "PMP-001",
                "name": "Alice Engineer",
                "email": "alice@plant.example",
                "role": "Reliability Lead",
                "isActive": True,
                "notifyOnRecovery": True,
            },
        )
        assert r1.status_code == 201, r1.text
        r1_id = r1.json()["id"]

        r2 = client.post(
            "/api/notifications/recipients",
            json={
                "equipmentId": "PMP-001",
                "name": "Bob Ops",
                "email": "bob@plant.example",
                "role": "Shift Supervisor",
                "isActive": True,
                "notifyOnRecovery": False,
            },
        )
        assert r2.status_code == 201, r2.text
        r2_id = r2.json()["id"]

        # Edit recipient
        upd = client.patch(
            f"/api/notifications/recipients/{r2_id}",
            json={"role": "Night Shift Supervisor"},
        )
        assert upd.status_code == 200
        assert upd.json()["role"] == "Night Shift Supervisor"

        # 3. Critical sensor threshold detection & HTML email verification
        DummySMTP.sent_messages.clear()
        DummySMTP.fail_plan.clear()
        ingest_crit = client.post(
            "/api/equipment/PMP-001/readings",
            json={
                "values": {
                    "temperature": 92.4,  # critical > 85.0
                    "vibration": 6.8,     # critical > 6.0
                    "pressure": 12.1,
                    "flowRate": 32.0,
                    "current": 95.0,
                    "rpm": 1450.0,
                }
            },
        )
        assert ingest_crit.status_code in (200, 201), ingest_crit.text
        # BackgroundTasks executes synchronously in Starlette TestClient
        assert len(DummySMTP.sent_messages) == 2, f"Expected 2 emails, got {len(DummySMTP.sent_messages)}"

        import email
        from email.header import decode_header

        raw_msg = email.message_from_string(DummySMTP.sent_messages[0]["raw"])
        parts = {p.get_content_type(): p.get_payload(decode=True).decode("utf-8") for p in raw_msg.walk() if p.get_content_type() in ("text/plain", "text/html")}
        html_body = parts["text/html"]
        text_body = parts["text/plain"]
        for needle in (
            "Primary Cooling Pump #1",
            "PMP-001",
            "92.4",
            "Temperature",
            "CRITICAL",
            "http://localhost:5173/equipment/PMP-001",
            "Recommended Immediate Action",
            "UTC",
        ):
            assert needle in html_body or needle in text_body, f"Missing '{needle}' in email content"

        # 4. Duplicate suppression for the same unresolved critical condition
        DummySMTP.sent_messages.clear()
        ingest_dup = client.post(
            "/api/equipment/PMP-001/readings",
            json={
                "values": {
                    "temperature": 93.1,
                    "vibration": 6.9,
                    "pressure": 12.0,
                    "flowRate": 31.0,
                    "current": 96.0,
                    "rpm": 1455.0,
                }
            },
        )
        assert ingest_dup.status_code in (200, 201), ingest_dup.text
        assert len(DummySMTP.sent_messages) == 0, "Duplicate email should be suppressed while unresolved"

        # 5. New distinct critical condition cause triggers alert
        ingest_new_cause = client.post(
            "/api/equipment/PMP-001/readings",
            json={
                "values": {
                    "temperature": 93.1,
                    "vibration": 6.9,
                    "pressure": 19.5,  # new critical breach > 18.0
                    "flowRate": 31.0,
                    "current": 96.0,
                    "rpm": 1455.0,
                }
            },
        )
        assert ingest_new_cause.status_code in (200, 201), ingest_new_cause.text
        assert len(DummySMTP.sent_messages) == 2, "New distinct critical cause should notify recipients"

        # 6. Recovery notification (Alice opted in, Bob opted out)
        DummySMTP.sent_messages.clear()
        db = TestingSessionLocal()
        try:
            pump = db.query(Equipment).filter(Equipment.id == "PMP-001").first()
            pump.status = "healthy"
            pump.health_score = 91.0
            db.commit()
        finally:
            db.close()

        ingest_recover = client.post(
            "/api/equipment/PMP-001/readings",
            json={
                "values": {
                    "temperature": 52.0,
                    "vibration": 1.4,
                    "pressure": 8.5,
                    "flowRate": 38.0,
                    "current": 14.5,
                    "rpm": 1500.0,
                    "hours_since_maintenance": 100.0,
                }
            },
        )
        assert ingest_recover.status_code in (200, 201), ingest_recover.text
        assert len(DummySMTP.sent_messages) == 1, f"Only Alice (notifyOnRecovery=True) should receive recovery email, got {len(DummySMTP.sent_messages)}"
        assert DummySMTP.sent_messages[0]["to"] == ["alice@plant.example"]

        # 7. Critical ML prediction triggers alert + transient SMTP retry handling
        r_arm = client.post(
            "/api/notifications/recipients",
            json={
                "equipmentId": "ARM-001",
                "name": "Charlie Robotics",
                "email": "charlie@plant.example",
                "role": "Robotics Lead",
            },
        )
        assert r_arm.status_code == 201

        DummySMTP.sent_messages.clear()
        # Transient errors on attempts 1 and 2, succeed on attempt 3
        DummySMTP.fail_plan = [
            smtplib.SMTPServerDisconnected("Temporary disconnect"),
            TimeoutError("Socket timeout"),
        ]
        db = TestingSessionLocal()
        try:
            arm = db.query(Equipment).filter(Equipment.id == "ARM-001").first()
            res_ml = alert_notifier.process_equipment_alert(
                db,
                arm,
                {
                    "vibration_rms": 1.5,
                    "temperature_motor": 52.0,
                    "current_phase_avg": 12.0,
                    "pressure_level": 6.0,
                },
                ml_result={
                    "predictedFailure": 1,
                    "probability": 0.87,
                    "healthScore": 38.5,
                    "confidence": 0.91,
                    "isRealModel": True,
                },
            )
            assert res_ml["sent"] == 1
            last_log = (
                db.query(EmailNotificationLog)
                .filter(EmailNotificationLog.equipment_id == "ARM-001")
                .order_by(EmailNotificationLog.id.desc())
                .first()
            )
            assert last_log is not None
            assert last_log.status == "sent"
            assert last_log.attempts == 3
            assert last_log.failure_probability == 0.87
        finally:
            db.close()
        ml_msg = email.message_from_string(DummySMTP.sent_messages[0]["raw"])
        ml_parts = [p.get_payload(decode=True).decode("utf-8") for p in ml_msg.walk() if p.get_content_type() in ("text/plain", "text/html")]
        assert any("87.0%" in pt for pt in ml_parts), "Expected 87.0% failure probability in email body"

        # 8. Permanent SMTP failure does NOT crash evaluation or monitoring endpoints
        r_cnc = client.post(
            "/api/notifications/recipients",
            json={
                "equipmentId": "CNC-001",
                "name": "Dana Machining",
                "email": "dana@plant.example",
                "role": "CNC Ops",
            },
        )
        assert r_cnc.status_code == 201

        DummySMTP.sent_messages.clear()
        DummySMTP.fail_plan = [smtplib.SMTPAuthenticationError(535, b"Bad credentials")]
        ingest_fail_smtp = client.post(
            "/api/equipment/CNC-001/readings",
            json={
                "values": {
                    "spindleTemperature": 91.0,  # critical > 85
                    "vibration": 2.0,
                    "spindleSpeed": 9000.0,
                    "power": 25.0,
                    "toolWear": 0.4,
                    "motorCurrent": 50.0,
                }
            },
        )
        assert ingest_fail_smtp.status_code in (200, 201), "SMTP failure must never break sensor ingestion"

        logs_res = client.get("/api/notifications/logs?equipmentId=CNC-001")
        assert logs_res.status_code == 200
        cnc_logs = logs_res.json()
        assert len(cnc_logs) == 1
        assert cnc_logs[0]["status"] == "failed"
        assert cnc_logs[0]["attempts"] == 1
        assert "SMTPAuthenticationError" in (cnc_logs[0]["errorMessage"] or "")

        # 9. Verify predictions & ML inference endpoints succeed alongside alerting
        pred_res = client.get("/api/equipment/ARM-001/predictions")
        assert pred_res.status_code == 200, pred_res.text
        ml_res = client.get("/api/ml/equipment/ARM-001/inference")
        assert ml_res.status_code == 200, ml_res.text

        # 10. Verify test email endpoint & delete recipient
        DummySMTP.sent_messages.clear()
        DummySMTP.fail_plan.clear()
        test_res = client.post(
            "/api/notifications/test",
            json={
                "email": "verify@plant.example",
                "equipmentId": "CMP-001",
            },
        )
        assert test_res.status_code == 200, test_res.text
        assert test_res.json()["success"] is True
        assert len(DummySMTP.sent_messages) == 1

        del_res = client.delete(f"/api/notifications/recipients/{r1_id}")
        assert del_res.status_code == 200

        states_res = client.get("/api/notifications/states")
        assert states_res.status_code == 200
        assert len(states_res.json()) >= 2

    app.dependency_overrides.clear()
    engine.dispose()
    print("ALL 10 EMAIL ALERTING E2E TESTS PASSED!")


if __name__ == "__main__":
    run_all_tests()
