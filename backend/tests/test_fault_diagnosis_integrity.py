"""
Regression tests verifying that fault diagnosis probabilities are never
manually constructed from binary/anomaly risk signals.
"""

import asyncio
import json
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api import predictions as predictions_api  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.equipment import Equipment  # noqa: E402
from app.models.prediction import Prediction  # noqa: E402
from app.models.sensor import SensorReading  # noqa: E402
from app.services import alert_notifier  # noqa: E402


class SimpleResponse:
    def __init__(self, status_code: int, body: bytes):
        self.status_code = status_code
        self.text = body.decode("utf-8", errors="replace")

    def json(self) -> Any:
        return json.loads(self.text)


class ASGIClient:
    def __init__(self, asgi_app):
        self.app = asgi_app

    def request(
        self,
        method: str,
        url: str,
        body: bytes = b"",
        headers: Optional[List[Tuple[bytes, bytes]]] = None,
    ) -> SimpleResponse:
        if "?" in url:
            path, query_str = url.split("?", 1)
        else:
            path, query_str = url, ""

        req_headers = [(b"host", b"testserver")] + (headers or [])
        if body:
            req_headers.append((b"content-length", str(len(body)).encode("ascii")))

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method.upper(),
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": query_str.encode("ascii"),
            "headers": req_headers,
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
                    return {"type": "http.request", "body": body, "more_body": False}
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

    def post_csv(self, url: str, csv_text: str, filename: str = "sample.csv") -> SimpleResponse:
        boundary = "----PredictXTestBoundary"
        payload = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f"Content-Type: text/csv\r\n\r\n"
            f"{csv_text}\r\n"
            f"--{boundary}--\r\n"
        ).encode("utf-8")
        return self.request(
            "POST",
            url,
            body=payload,
            headers=[(b"content-type", f"multipart/form-data; boundary={boundary}".encode("ascii"))],
        )


def run_tests() -> None:
    assert not hasattr(predictions_api, "_generate_fault_breakdown"), (
        "_generate_fault_breakdown must be removed; fault probabilities must not be manually constructed"
    )

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "fault_diag_test.db"
        engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
        TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
        Base.metadata.create_all(bind=engine)

        def override_get_db():
            db = TestingSession()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        client = ASGIClient(app)

        db = TestingSession()
        machines = [
            ("CNC-TEST", "Test CNC", "cnc_machine", 90.0),
            ("CMP-TEST", "Test Compressor", "compressor", 85.0),
            ("PMP-TEST", "Test Pump", "pump", 78.0),
            ("ARM-TEST", "Test Arm", "robotic_arm", 92.0),
            ("MTR-TEST", "Test Motor", "electric_motor", 65.0),
        ]
        for eid, name, etype, health in machines:
            db.add(
                Equipment(
                    id=eid,
                    name=name,
                    type=etype,
                    status="healthy",
                    health_score=health,
                    plant="Plant A",
                    location="Bay 1",
                    install_date="2024-01-01",
                    last_maintenance_date="2026-01-01",
                    next_maintenance_date="2026-07-01",
                    model="M-1",
                    manufacturer="TestCo",
                    serial_number=f"SN-{eid}",
                    rated_power=50.0,
                    operating_hours=240.0,
                    tags=[],
                )
            )
            db.add(
                SensorReading(
                    equipment_id=eid,
                    timestamp="2026-10-18T10:00:00Z",
                    values={
                        "vibration_rms": 3.5,
                        "temperature_motor": 68.0,
                        "current_phase_avg": 18.0,
                        "pressure_level": 7.1,
                        "rpm": 1750.0,
                        "ambient_temp": 24.0,
                        "hours_since_maintenance": 240.0,
                    },
                )
            )
            db.add(
                Prediction(
                    equipment_id=eid,
                    timestamp="2026-10-18T10:00:00Z",
                    anomaly_score=0.4,
                    risk_score=35.0,
                    prediction_confidence=0.8,
                    fault_predictions=[
                        {"failureMode": "Legacy Seeded Fault", "probability": 0.5, "confidenceInterval": [0.4, 0.6]}
                    ],
                    rul={
                        "equipmentId": eid,
                        "estimatedDays": 60,
                        "confidenceLevel": 0.8,
                        "lowerBound": 48,
                        "upperBound": 75,
                        "basisParameters": ["vibration_rms"],
                        "timestamp": "2026-10-18T10:00:00Z",
                    },
                )
            )
        db.commit()
        db.close()

        for eid, _, etype, _ in machines:
            with patch.object(alert_notifier, "SessionLocal", TestingSession):
                res = client.get(f"/api/equipment/{eid}/predictions")
            assert res.status_code == 200, f"{eid} failed: {res.status_code} {res.text}"
            payload = res.json()
            assert payload["faultPredictions"] == [], (
                f"{eid} ({etype}) returned non-empty faultPredictions: {payload['faultPredictions']}"
            )
            assert payload["faultDiagnosisSupported"] is False
            assert isinstance(payload["faultDiagnosisMessage"], str) and len(payload["faultDiagnosisMessage"]) > 0
            expected_available = etype != "electric_motor"
            assert payload["available"] is expected_available

        csv_body = (
            "vibration_rms,temperature_motor,current_phase_avg,pressure_level,"
            "rpm,ambient_temp,hours_since_maintenance,operating_mode\n"
            "4.2,72.0,19.5,7.4,1800,25.0,320,peak\n"
            "1.4,48.0,14.5,6.2,1600,22.0,120,normal\n"
        )
        for etype in ("pump", "cnc_machine", "compressor"):
            csv_res = client.post_csv(f"/api/ml/predict-csv?equipment_type={etype}", csv_body)
            assert csv_res.status_code == 200, f"CSV {etype} failed: {csv_res.status_code} {csv_res.text}"
            pred = csv_res.json()["prediction"]
            assert pred["faultPredictions"] == [], (
                f"CSV {etype} returned non-empty faultPredictions: {pred['faultPredictions']}"
            )
            assert pred["faultDiagnosisSupported"] is False
            assert isinstance(pred["faultDiagnosisMessage"], str) and len(pred["faultDiagnosisMessage"]) > 0

        app.dependency_overrides.clear()
        engine.dispose()

    print("ALL FAULT DIAGNOSIS INTEGRITY TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
