"""
Automated tests for the standardized Tri-Signal Multi-Fusion Health Score service,
partial model availability, boundary/invalid inputs, hard safety alerts, and
end-to-end API consistency across all four equipment types.
"""

import math
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.equipment import Equipment  # noqa: E402
from app.models.sensor import SensorReading  # noqa: E402
from app.services import alert_notifier  # noqa: E402
from app.services.health_fusion import (  # noqa: E402
    DEFAULT_HEALTH_FUSION_CONFIG,
    HealthFusionConfig,
    classify_health_status,
    compute_tri_signal_health_score,
)
from app.services.ml_inference import ml_registry  # noqa: E402
from tests.test_fault_diagnosis_integrity import ASGIClient  # noqa: E402


def test_config_validation():
    assert DEFAULT_HEALTH_FUSION_CONFIG.xgboost_weight == 0.70
    assert DEFAULT_HEALTH_FUSION_CONFIG.lstm_weight == 0.20
    assert DEFAULT_HEALTH_FUSION_CONFIG.isolation_forest_weight == 0.10

    for bad_kwargs in (
        {"xgboost_weight": -0.1, "lstm_weight": 0.6, "isolation_forest_weight": 0.5},
        {"xgboost_weight": 0.5, "lstm_weight": 0.2, "isolation_forest_weight": 0.1},
        {"xgboost_weight": float("nan"), "lstm_weight": 0.5, "isolation_forest_weight": 0.5},
        {"xgboost_weight": float("inf"), "lstm_weight": 0.5, "isolation_forest_weight": 0.5},
    ):
        try:
            HealthFusionConfig(**bad_kwargs)
            raise AssertionError(f"Expected ValueError for {bad_kwargs}")
        except ValueError:
            pass


def test_boundary_and_status_categories():
    res_zero = compute_tri_signal_health_score(0.0, 0.0, 0.0, isolation_is_percent=True)
    assert res_zero["healthScore"] == 100.0
    assert res_zero["healthStatus"] == "Healthy"
    assert res_zero["partialModelAvailability"] is False

    res_one = compute_tri_signal_health_score(1.0, 1.0, 100.0, isolation_is_percent=True)
    assert res_one["healthScore"] == 0.0
    assert res_one["healthStatus"] == "Critical"
    assert res_one["partialModelAvailability"] is False

    assert classify_health_status(80.0) == "Healthy"
    assert classify_health_status(79.9) == "Warning"
    assert classify_health_status(60.0) == "Warning"
    assert classify_health_status(59.9) == "Degrading"
    assert classify_health_status(30.0) == "Degrading"
    assert classify_health_status(29.9) == "Critical"
    assert classify_health_status(None) == "Unknown"


def test_missing_and_invalid_models():
    # Missing LSTM -> 0.70 / 0.80 = 0.875 XGB, 0.10 / 0.80 = 0.125 Iso
    no_lstm = compute_tri_signal_health_score(0.4, None, 20.0, isolation_is_percent=True)
    assert no_lstm["partialModelAvailability"] is True
    assert no_lstm["missingSignals"] == ["lstm"]
    assert no_lstm["availableSignals"] == ["xgboost", "isolationForest"]
    assert abs(no_lstm["effectiveWeights"]["xgboost"] - 0.875) < 1e-4
    assert abs(no_lstm["effectiveWeights"]["isolationForest"] - 0.125) < 1e-4
    expected = round(100.0 - 100.0 * (0.875 * 0.4 + 0.125 * 0.2), 1)
    assert no_lstm["healthScore"] == expected

    # Missing Isolation Forest -> 0.70 / 0.90 = 0.7778 XGB, 0.20 / 0.90 = 0.2222 LSTM
    no_iso = compute_tri_signal_health_score(0.5, 0.2, float("nan"), isolation_is_percent=True)
    assert no_iso["partialModelAvailability"] is True
    assert no_iso["missingSignals"] == ["isolationForest"]
    assert abs(no_iso["effectiveWeights"]["xgboost"] - (0.70 / 0.90)) < 1e-3

    # Missing XGBoost -> 0.20 / 0.30 = 0.6667 LSTM, 0.10 / 0.30 = 0.3333 Iso
    no_xgb = compute_tri_signal_health_score(float("inf"), 0.6, 30.0, isolation_is_percent=True)
    assert no_xgb["partialModelAvailability"] is True
    assert no_xgb["missingSignals"] == ["xgboost"]
    expected_no_xgb = round(100.0 - 100.0 * ((2 / 3) * 0.6 + (1 / 3) * 0.3), 1)
    assert no_xgb["healthScore"] == expected_no_xgb

    # All invalid -> None / Unknown
    all_bad = compute_tri_signal_health_score(None, "invalid", True, isolation_is_percent=True)
    assert all_bad["healthScore"] is None
    assert all_bad["healthStatus"] == "Unknown"
    assert all_bad["partialModelAvailability"] is True
    assert len(all_bad["missingSignals"]) == 3


def test_hard_safety_limits_independent_of_health_score():
    pump = Equipment(
        id="PMP-SAFE",
        name="Safety Test Pump",
        type="pump",
        status="healthy",
        health_score=90.0,
        plant="plant-1",
        location="Bay 1",
        install_date="2024-01-01",
        last_maintenance_date="2026-01-01",
        next_maintenance_date="2026-07-01",
        model="P-1",
        manufacturer="TestCo",
        serial_number="SN-PMP-SAFE",
        rated_power=50.0,
        operating_hours=100.0,
        tags=[],
    )
    # Critical vibration (> 5.0 mm/s) even with healthy ML score (88.0)
    res = alert_notifier.evaluate_equipment_condition(
        pump,
        {"vibration": 7.2, "temperature": 45.0, "flowRate": 95.0, "pressure": 8.0},
        ml_result={"healthScore": 88.0, "healthStatus": "Healthy", "predictedFailure": 0, "signals": {}},
    )
    assert res.is_critical is True
    assert "sensor:vibration" in res.causes


def test_all_four_equipment_api_consistency():
    with tempfile.TemporaryDirectory() as tmp_dir:
        db_path = os.path.join(tmp_dir, "fusion_test.db")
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
            ("CNC-FUS", "CNC Fusion", "cnc_machine"),
            ("CMP-FUS", "Compressor Fusion", "compressor"),
            ("PMP-FUS", "Pump Fusion", "pump"),
            ("ARM-FUS", "Arm Fusion", "robotic_arm"),
        ]
        for eid, name, etype in machines:
            db.add(
                Equipment(
                    id=eid,
                    name=name,
                    type=etype,
                    status="healthy",
                    health_score=85.0,
                    plant="plant-1",
                    location="Bay 1",
                    install_date="2024-01-01",
                    last_maintenance_date="2026-01-01",
                    next_maintenance_date="2026-07-01",
                    model="M-1",
                    manufacturer="TestCo",
                    serial_number=f"SN-{eid}",
                    rated_power=50.0,
                    operating_hours=100.0,
                    tags=[],
                )
            )
            db.add(
                SensorReading(
                    equipment_id=eid,
                    timestamp="2026-12-20T10:00:00Z",
                    values={
                        "vibration_rms": 1.6,
                        "temperature_motor": 50.0,
                        "current_phase_avg": 15.0,
                        "pressure_level": 6.2,
                        "rpm": 1600.0,
                        "ambient_temp": 22.0,
                        "hours_since_maintenance": 100.0,
                    },
                )
            )
        db.commit()
        db.close()

        for eid, _, etype in machines:
            with patch.object(alert_notifier, "SessionLocal", TestingSession):
                res = client.get(f"/api/equipment/{eid}/predictions")
            assert res.status_code == 200, f"{eid}: {res.text}"
            body = res.json()
            assert body["available"] is True
            assert body["partialModelAvailability"] is False
            assert body["missingSignals"] == []
            assert set(body["availableSignals"]) == {"xgboost", "lstm", "isolationForest"}
            assert body["effectiveWeights"] == {"xgboost": 0.7, "lstm": 0.2, "isolationForest": 0.1}
            assert "0.70*X + 0.20*L + 0.10*A" in body["formula"]
            assert 0.0 <= body["healthScore"] <= 100.0
            assert body["healthStatus"] == classify_health_status(body["healthScore"])

            # Verify determinism on repeated inference
            with patch.object(alert_notifier, "SessionLocal", TestingSession):
                res2 = client.get(f"/api/equipment/{eid}/predictions")
            assert res2.json()["healthScore"] == body["healthScore"]

        app.dependency_overrides.clear()
        engine.dispose()


if __name__ == "__main__":
    test_config_validation()
    test_boundary_and_status_categories()
    test_missing_and_invalid_models()
    test_hard_safety_limits_independent_of_health_score()
    test_all_four_equipment_api_consistency()
    print("ALL HEALTH FUSION TESTS PASSED!")
