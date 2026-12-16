"""
End-to-end tests for adding equipment and connecting either:
1. Live sensor ingestion (HTTP push / HTTP JSON polling)
2. Uploaded CSV dataset ingestion & ML predictions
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

from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.equipment import Plant  # noqa: E402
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

    def post_json(self, url: str, payload: Dict[str, Any]) -> SimpleResponse:
        return self.request(
            "POST",
            url,
            body=json.dumps(payload).encode("utf-8"),
            headers=[(b"content-type", b"application/json")],
        )

    def put_json(self, url: str, payload: Dict[str, Any]) -> SimpleResponse:
        return self.request(
            "PUT",
            url,
            body=json.dumps(payload).encode("utf-8"),
            headers=[(b"content-type", b"application/json")],
        )

    def post_csv(self, url: str, csv_text: str, filename: str = "telemetry.csv") -> SimpleResponse:
        boundary = "----PredictXEquipmentUploadBoundary"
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


class _DummyHttpResponse:
    def __init__(self, payload: Dict[str, Any]):
        self._bytes = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._bytes

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def run_tests() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "add_equipment_test.db"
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
        db.add(Plant(id="plant-1", name="Alpha Plant", location="Zone A", timezone="UTC"))
        db.commit()
        db.close()

        # 1. Plants listing
        plants_res = client.get("/api/equipment/plants")
        assert plants_res.status_code == 200
        assert plants_res.json()[0]["id"] == "plant-1"

        # 2. Add equipment with Live Sensor (auto-generated ID)
        create_live = client.post_json(
            "/api/equipment",
            {
                "name": "Coolant Pump #1",
                "type": "pump",
                "plant": "plant-1",
                "location": "Bay 2",
                "sourceType": "live_sensor",
                "sensorProtocol": "http_push",
            },
        )
        assert create_live.status_code == 201, create_live.text
        live_eq = create_live.json()
        live_id = live_eq["id"]
        assert live_id == "PMP-001"
        assert live_eq["status"] == "offline"
        assert live_eq["dataSource"]["sourceType"] == "live_sensor"
        assert live_eq["dataSource"]["sensorProtocol"] == "http_push"

        # Validation guards
        dup_res = client.post_json(
            "/api/equipment",
            {
                "id": live_id,
                "name": "Duplicate",
                "type": "pump",
                "location": "Bay 2",
                "sourceType": "live_sensor",
            },
        )
        assert dup_res.status_code == 409

        bad_type = client.post_json(
            "/api/equipment",
            {
                "name": "Bad",
                "type": "laser_cutter",
                "location": "Bay 2",
                "sourceType": "live_sensor",
            },
        )
        assert bad_type.status_code == 400

        bad_poll = client.post_json(
            "/api/equipment",
            {
                "name": "Missing URL",
                "type": "pump",
                "location": "Bay 2",
                "sourceType": "live_sensor",
                "sensorProtocol": "http_poll",
            },
        )
        assert bad_poll.status_code == 400

        # 3. Before telemetry arrives, predictions returns available=False honestly
        pre_pred = client.get(f"/api/equipment/{live_id}/predictions")
        assert pre_pred.status_code == 200, pre_pred.text
        assert pre_pred.json()["available"] is False

        # 4. Ingest a live sensor reading -> real ML predictions appear
        with patch.object(alert_notifier, "SessionLocal", TestingSession):
            ingest_res = client.post_json(
                f"/api/equipment/{live_id}/readings",
                {
                    "values": {
                        "vibration_rms": 1.48,
                        "temperature_motor": 49.0,
                        "current_phase_avg": 14.2,
                        "pressure_level": 6.1,
                        "rpm": 1580.0,
                        "ambient_temp": 22.0,
                        "hours_since_maintenance": 100.0,
                    }
                },
            )
            assert ingest_res.status_code == 201, ingest_res.text

            live_pred = client.get(f"/api/equipment/{live_id}/predictions")
            assert live_pred.status_code == 200, live_pred.text
            lp = live_pred.json()
            assert lp["available"] is True
            assert lp["isRealModel"] is True
            assert isinstance(lp["healthScore"], float)

        # 5. Poll external HTTP sensor JSON feed
        with patch.object(alert_notifier, "SessionLocal", TestingSession), patch(
            "urllib.request.urlopen",
            return_value=_DummyHttpResponse({
                "vibration_rms": 3.8,
                "temperature_motor": 74.0,
                "current_phase_avg": 21.0,
                "pressure_level": 4.9,
                "rpm": 1420.0,
                "ambient_temp": 24.0,
                "hours_since_maintenance": 300.0,
            }),
        ):
            poll_res = client.post_json(
                f"/api/equipment/{live_id}/poll-sensor",
                {"sensorEndpointUrl": "http://sensor-gateway.local/pump1"},
            )
            assert poll_res.status_code == 200, poll_res.text
            pj = poll_res.json()
            assert pj["dataSource"]["sensorProtocol"] == "http_poll"
            assert pj["prediction"]["healthScore"] is not None

        # 6. Add equipment with Upload Dataset mode -> upload CSV -> real ML predictions & charts
        create_ds = client.post_json(
            "/api/equipment",
            {
                "id": "CNC-NEW1",
                "name": "5-Axis Milling Center",
                "type": "cnc_machine",
                "plant": "plant-1",
                "location": "Machining Hall C",
                "sourceType": "dataset_upload",
            },
        )
        assert create_ds.status_code == 201, create_ds.text
        assert create_ds.json()["dataSource"]["sourceType"] == "dataset_upload"

        csv_lines = [
            "timestamp,vibration_rms,temperature_motor,current_phase_avg,pressure_level,"
            "rpm,ambient_temp,hours_since_maintenance,operating_mode,failure_within_24h"
        ]
        for i in range(14):
            if i < 7:
                csv_lines.append(
                    f"2026-10-01T08:{i:02d}:00Z,1.4,48.0,14.2,6.2,1600,22.0,{100 + i},normal,0"
                )
            else:
                csv_lines.append(
                    f"2026-10-01T08:{i:02d}:00Z,5.9,86.0,29.5,3.1,1180,27.5,{350 + i},peak,1"
                )
        csv_body = "\n".join(csv_lines) + "\n"

        with patch.object(alert_notifier, "SessionLocal", TestingSession):
            up_res = client.post_csv("/api/equipment/CNC-NEW1/upload-dataset", csv_body, "cnc_eval.csv")
            assert up_res.status_code == 200, up_res.text
            uj = up_res.json()
            assert uj["equipmentId"] == "CNC-NEW1"
            assert uj["rowCount"] == 14
            assert uj["dataSource"]["sourceType"] == "dataset_upload"
            assert uj["dataSource"]["datasetFilename"] == "cnc_eval.csv"
            assert uj["dataSource"]["datasetRowCount"] == 14
            assert uj["evaluation"] is not None
            assert isinstance(uj["evaluation"]["brierScore"], float)

            # Equipment predictions, readings (?window=ALL), and health-history (?window=ALL) work
            ds_pred = client.get("/api/equipment/CNC-NEW1/predictions")
            assert ds_pred.status_code == 200, ds_pred.text
            assert ds_pred.json()["available"] is True

        ds_readings = client.get("/api/equipment/CNC-NEW1/readings?window=ALL")
        assert ds_readings.status_code == 200
        assert len(ds_readings.json()) == 14

        ds_hist = client.get("/api/equipment/CNC-NEW1/health-history?window=ALL")
        assert ds_hist.status_code == 200
        assert ds_hist.json()["available"] is True
        assert len(ds_hist.json()["points"]) == 14

        # 7. Switch data source via PUT /data-source
        switch_res = client.put_json(
            "/api/equipment/CNC-NEW1/data-source",
            {"sourceType": "live_sensor", "sensorProtocol": "http_push"},
        )
        assert switch_res.status_code == 200
        assert switch_res.json()["sourceType"] == "live_sensor"

        app.dependency_overrides.clear()
        engine.dispose()

    print("ALL ADD EQUIPMENT & DATA SOURCE TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
