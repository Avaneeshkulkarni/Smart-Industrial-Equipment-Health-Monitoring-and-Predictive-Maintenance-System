"""
Regression tests verifying:
1. Model accuracy is never used as per-prediction confidence.
2. Missing evaluation metrics return None (never invented defaults like 0.95/0.96).
3. Calibration curves, Brier scores, and Wilson uncertainty estimates are computed
   genuinely from labeled evaluation data.
"""

import asyncio
import json
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

import numpy as np
import pandas as pd
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.equipment import Equipment  # noqa: E402
from app.models.prediction import Prediction  # noqa: E402
from app.models.sensor import SensorReading  # noqa: E402
from app.services import alert_notifier  # noqa: E402
from app.services.calibration import (  # noqa: E402
    estimate_uncertainty_from_calibration,
    evaluate_calibration_and_uncertainty,
)
from app.services.ml_inference import ml_registry  # noqa: E402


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
        body = json.dumps(payload).encode("utf-8")
        return self.request(
            "POST",
            url,
            body=body,
            headers=[(b"content-type", b"application/json")],
        )

    def post_csv(self, url: str, csv_text: str, filename: str = "eval.csv") -> SimpleResponse:
        boundary = "----PredictXCalibBoundary"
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


def test_calibration_helpers() -> None:
    assert evaluate_calibration_and_uncertainty([], []) is None
    assert evaluate_calibration_and_uncertainty([None, 2], [0.5, 0.5]) is None

    single_class = evaluate_calibration_and_uncertainty([0, 0, 0], [0.1, 0.2, 0.3])
    assert single_class is not None
    assert single_class["rocAuc"] is None
    assert abs(single_class["brierScore"] - ((0.01 + 0.04 + 0.09) / 3.0)) < 1e-3

    y_true = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]
    y_prob = [0.05, 0.08, 0.12, 0.14, 0.15, 0.18, 0.82, 0.85, 0.88, 0.91, 0.94, 0.97]
    ev = evaluate_calibration_and_uncertainty(y_true, y_prob, n_bins=5)
    assert ev is not None
    assert ev["sampleCount"] == 12
    assert ev["positiveCount"] == 6
    assert 0.0 <= ev["brierScore"] <= 1.0
    assert 0.0 <= ev["expectedCalibrationError"] <= 1.0
    assert len(ev["calibrationCurve"]) >= 2

    unc = estimate_uncertainty_from_calibration(0.90, ev["calibrationCurve"], min_bin_samples=5)
    assert unc is not None
    assert unc["binSampleCount"] >= 5
    lo, hi = unc["confidenceInterval95"]
    assert 0.0 <= lo <= hi <= 1.0
    assert estimate_uncertainty_from_calibration(0.90, None) is None


def test_no_invented_metrics_when_bundle_metadata_missing() -> None:
    pump_svc = ml_registry.get_service("pump")
    assert pump_svc is not None and pump_svc.loaded
    sample_df = pd.DataFrame([
        {
            "vibration_rms": 1.4,
            "temperature_motor": 48.0,
            "current_phase_avg": 14.5,
            "pressure_level": 6.2,
            "rpm": 1600.0,
            "ambient_temp": 22.0,
            "hours_since_maintenance": 120.0,
            "operating_mode": "normal",
        }
    ])
    X_all = pump_svc._preprocess_dataframe(sample_df)

    # Temporarily strip test_accuracy and test_f1 to prove no 0.95/0.96 defaults exist
    saved_bundle = dict(pump_svc.bundle)
    try:
        for k in ("test_accuracy", "test_precision", "test_recall", "test_f1", "test_roc_auc"):
            pump_svc.bundle.pop(k, None)
        res = pump_svc._score_preprocessed(X_all)[0]
        meta = res["modelMetadata"]
        assert meta["accuracy"] is None, f"Invented accuracy: {meta['accuracy']}"
        assert meta["f1"] is None, f"Invented f1: {meta['f1']}"
        assert meta["brierScore"] is None
        assert meta["calibrationCurve"] is None
    finally:
        pump_svc.bundle = saved_bundle

    # Robotic arm with empty metadata must not invent 0.9389 / 0.956
    arm_svc = ml_registry.get_service("robotic_arm")
    assert arm_svc is not None and arm_svc.loaded
    saved_meta = dict(arm_svc.metadata)
    try:
        arm_svc.metadata = {k: v for k, v in saved_meta.items() if k != "test_metrics"}
        arm_res = arm_svc.predict(sample_df.iloc[0].to_dict())
        assert arm_res["modelMetadata"]["accuracy"] is None
        assert arm_res["modelMetadata"]["f1"] is None
    finally:
        arm_svc.metadata = saved_meta


def test_api_confidence_and_evaluation() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "calib_test.db"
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
            ("CNC-CAL", "CNC", "cnc_machine"),
            ("CMP-CAL", "Compressor", "compressor"),
            ("PMP-CAL", "Pump", "pump"),
            ("ARM-CAL", "Arm", "robotic_arm"),
            ("MTR-CAL", "Motor", "electric_motor"),
        ]
        for eid, name, etype in machines:
            db.add(
                Equipment(
                    id=eid,
                    name=name,
                    type=etype,
                    status="healthy",
                    health_score=85.0,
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
                        "vibration_rms": 2.1,
                        "temperature_motor": 58.0,
                        "current_phase_avg": 15.0,
                        "pressure_level": 6.4,
                        "rpm": 1650.0,
                        "ambient_temp": 23.0,
                        "hours_since_maintenance": 240.0,
                    },
                )
            )
            db.add(
                Prediction(
                    equipment_id=eid,
                    timestamp="2026-10-18T10:00:00Z",
                    anomaly_score=0.2,
                    risk_score=15.0,
                    prediction_confidence=0.87,
                    fault_predictions=[],
                    rul={
                        "equipmentId": eid,
                        "estimatedDays": 90,
                        "confidenceLevel": 0.87,
                        "lowerBound": 72,
                        "upperBound": 112,
                        "basisParameters": ["vibration_rms"],
                        "timestamp": "2026-10-18T10:00:00Z",
                    },
                )
            )
        db.commit()
        db.close()

        for eid, _, etype in machines:
            with patch.object(alert_notifier, "SessionLocal", TestingSession):
                res = client.get(f"/api/equipment/{eid}/predictions")
            assert res.status_code == 200, res.text
            body = res.json()
            assert body["predictionConfidence"] is None, (
                f"{eid} must not use accuracy/fallback as predictionConfidence: {body['predictionConfidence']}"
            )
            assert body["uncertaintyEstimate"] is None
            assert body["rul"]["confidenceLevel"] is None
            if etype in ("cnc_machine", "compressor"):
                assert body["modelEvaluation"]["accuracy"] is None
                assert body["modelEvaluation"]["f1"] is None
                assert body["modelEvaluation"]["brierScore"] is None
                assert body["modelEvaluation"]["calibrationCurve"] is None
            elif etype == "pump":
                # Pump bundle has stored test_accuracy/test_f1 on disk, but no Brier/calibration
                assert isinstance(body["modelEvaluation"]["accuracy"], float)
                assert body["modelEvaluation"]["brierScore"] is None
                assert body["modelEvaluation"]["calibrationCurve"] is None

        # Unlabeled CSV -> evaluation=None, predictionConfidence=None
        unlabeled_csv = (
            "vibration_rms,temperature_motor,current_phase_avg,pressure_level,"
            "rpm,ambient_temp,hours_since_maintenance,operating_mode\n"
            "1.4,48.0,14.5,6.2,1600,22.0,120,normal\n"
            "5.8,86.0,30.0,3.1,1150,28.0,450,peak\n"
        )
        res_unlabeled = client.post_csv("/api/ml/predict-csv?equipment_type=pump", unlabeled_csv)
        assert res_unlabeled.status_code == 200, res_unlabeled.text
        u_json = res_unlabeled.json()
        assert u_json["evaluation"] is None
        assert u_json["prediction"]["predictionConfidence"] is None
        assert u_json["prediction"]["uncertaintyEstimate"] is None
        assert u_json["prediction"]["rul"]["confidenceLevel"] is None

        # Labeled CSV -> generates real Brier score, calibration curve, and uncertainty estimates
        labeled_lines = [
            "vibration_rms,temperature_motor,current_phase_avg,pressure_level,"
            "rpm,ambient_temp,hours_since_maintenance,operating_mode,failure_within_24h"
        ]
        for i in range(16):
            if i < 8:
                labeled_lines.append(f"{1.3 + i * 0.05},47.0,14.0,6.2,1600,22.0,{100 + i},normal,0")
            else:
                labeled_lines.append(f"{5.5 + (i - 8) * 0.2},85.0,29.0,3.0,1150,28.0,{400 + i},peak,1")
        labeled_csv = "\n".join(labeled_lines) + "\n"
        res_labeled = client.post_csv("/api/ml/predict-csv?equipment_type=pump", labeled_csv)
        assert res_labeled.status_code == 200, res_labeled.text
        l_json = res_labeled.json()
        ev = l_json["evaluation"]
        assert ev is not None
        assert ev["sampleCount"] == 16
        assert ev["positiveCount"] == 8
        assert isinstance(ev["brierScore"], float) and 0.0 <= ev["brierScore"] <= 1.0
        assert isinstance(ev["expectedCalibrationError"], float)
        assert isinstance(ev["calibrationCurve"], list) and len(ev["calibrationCurve"]) >= 1
        assert any(r["uncertaintyEstimate"] is not None for r in l_json["predictions"])

        # Dedicated calibration evaluation endpoint across active models
        records = []
        labels = []
        for i in range(12):
            is_fail = 1 if i >= 6 else 0
            records.append({
                "vibration_rms": 5.8 if is_fail else 1.4,
                "temperature_motor": 86.0 if is_fail else 48.0,
                "current_phase_avg": 29.0 if is_fail else 14.5,
                "pressure_level": 3.0 if is_fail else 6.2,
                "rpm": 1150.0 if is_fail else 1600.0,
                "ambient_temp": 28.0 if is_fail else 22.0,
                "hours_since_maintenance": 420.0 if is_fail else 120.0,
                "operating_mode": "peak" if is_fail else "normal",
            })
            labels.append(is_fail)

        for etype in ("pump", "cnc_machine", "compressor", "robotic_arm"):
            cal_res = client.post_json(
                f"/api/ml/{etype}/evaluate-calibration",
                {"records": records, "labels": labels, "nBins": 5},
            )
            assert cal_res.status_code == 200, f"{etype} evaluate-calibration failed: {cal_res.text}"
            c_json = cal_res.json()
            assert c_json["evaluation"]["sampleCount"] == 12
            assert isinstance(c_json["evaluation"]["brierScore"], float)
            assert len(c_json["evaluation"]["calibrationCurve"]) >= 1
            assert len(c_json["predictions"]) == 12

        bad_len = client.post_json(
            "/api/ml/pump/evaluate-calibration",
            {"records": records[:2], "labels": [0], "nBins": 5},
        )
        assert bad_len.status_code == 400

        bad_lbl = client.post_json(
            "/api/ml/pump/evaluate-calibration",
            {"records": records[:1], "labels": [2], "nBins": 5},
        )
        assert bad_lbl.status_code == 400

        app.dependency_overrides.clear()
        engine.dispose()


if __name__ == "__main__":
    test_calibration_helpers()
    test_no_invented_metrics_when_bundle_metadata_missing()
    test_api_confidence_and_evaluation()
    print("ALL CALIBRATION AND CONFIDENCE TESTS PASSED!")
