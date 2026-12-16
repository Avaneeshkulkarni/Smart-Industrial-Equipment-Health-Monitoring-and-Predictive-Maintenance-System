"""
PredictX — Safe Isolated Backend Integration Verification Harness

Creates a disposable temporary copy of backend/app (excluding any .env or .db files),
enforces runtime safety checks (effective even under `python -O`) proving the SQLAlchemy
engine targets the newly created disposable SQLite file before seeding, blocks all real
smtplib socket connections, binds FastAPI strictly to 127.0.0.1 on an unused port,
verifies all Phase 7 endpoints (including `?window=24H` timestamp bounds) and ML
single-observation / batch-CSV capabilities, and cleans up on exit.

Usage:
  PYTORCH_ENABLE_MPS_FALLBACK=1 python backend/tests/verify_isolated_backend.py
  PYTORCH_ENABLE_MPS_FALLBACK=1 python -O backend/tests/verify_isolated_backend.py
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import os
import shutil
import signal
import smtplib
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def _require(condition: bool, message: str) -> None:
    """Runtime check kept active even when Python runs with `-O` optimization."""
    if not condition:
        raise RuntimeError(message)


def _find_free_port(preferred: int = 18001) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if sock.connect_ex(("127.0.0.1", preferred)) != 0:
            return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _parse_utc_ts(raw: str) -> datetime:
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _http_json(
    base_url: str,
    method: str,
    path: str,
    body: Any = None,
    content_type: str = "application/json",
) -> tuple[int, Any]:
    url = f"{base_url}{path}"
    data = (
        body
        if isinstance(body, (bytes, bytearray))
        else (json.dumps(body).encode("utf-8") if body is not None else None)
    )
    headers = {"Content-Type": content_type} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            return exc.code, json.loads(raw)
        except Exception:
            return exc.code, raw


def _build_multipart_csv(rows_count: int, equipment_type: str) -> tuple[bytes, str]:
    boundary = "----PredictXIsolatedCsvBoundary"
    header = (
        "vibration_rms,temperature_motor,current_phase_avg,pressure_level,"
        "rpm,ambient_temp,hours_since_maintenance,operating_mode"
    )
    lines = [header]
    for i in range(rows_count):
        lines.append(
            f"{1.2 + (i % 5) * 0.8},{50 + (i % 4) * 5},{12 + (i % 3) * 2},"
            f"6.0,1500,22.0,{100 + i},normal"
        )
    csv_bytes = ("\n".join(lines) + "\n").encode("utf-8")
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="verify_{equipment_type}_{rows_count}.csv"\r\n'
        f"Content-Type: text/csv\r\n\r\n"
    ).encode("utf-8") + csv_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
    return body, f"multipart/form-data; boundary={boundary}"


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify PredictX backend in full isolation.")
    parser.add_argument("--port", type=int, default=18001, help="Loopback port for uvicorn.")
    parser.add_argument(
        "--keep-running",
        action="store_true",
        help="Keep isolated uvicorn server running until SIGINT/SIGTERM (for live browser E2E).",
    )
    parser.add_argument(
        "--allowed-origins",
        default="http://127.0.0.1:4179,http://localhost:4179,http://localhost:5173",
        help="Comma-separated CORS origins for isolated browser testing.",
    )
    args = parser.parse_args()

    repo_backend = Path(__file__).resolve().parents[1]
    if not (repo_backend / "app" / "main.py").is_file():
        print(f"ERROR: Could not locate backend/app/main.py under {repo_backend}", file=sys.stderr)
        return 1

    temp_root = Path(tempfile.mkdtemp(prefix="predictx-isolated-"))
    isolated_backend = temp_root / "backend"
    isolated_db = temp_root / "test.db"

    def _on_sigterm(_signum: int, _frame: Any) -> None:
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, _on_sigterm)

    shutil.copytree(
        repo_backend,
        isolated_backend,
        ignore=shutil.ignore_patterns(".env", ".env.*", "*.db", "*.db-*", "__pycache__", ".venv", ".pytest_cache"),
    )

    # Hard environment and SMTP socket isolation BEFORE importing app.*
    expected_db_path = isolated_db.resolve()
    expected_db_url = f"sqlite:///{expected_db_path.as_posix()}"
    os.environ["DATABASE_URL"] = expected_db_url
    os.environ["ALLOWED_ORIGINS"] = args.allowed_origins
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    for k in ("SMTP_HOST", "SMTP_PORT", "SMTP_USERNAME", "SMTP_PASSWORD", "SMTP_FROM_EMAIL", "SMTP_USE_TLS", "SMTP_USE_SSL"):
        os.environ[k] = ""

    smtp_socket_calls: list[tuple[str, tuple[Any, ...]]] = []

    class BlockedSMTP:
        def __init__(self, *a: Any, **kw: Any) -> None:
            smtp_socket_calls.append(("SMTP", a))
            raise RuntimeError("ISOLATED_TEST_SMTP_BLOCKED")

    class BlockedSMTPSSL:
        def __init__(self, *a: Any, **kw: Any) -> None:
            smtp_socket_calls.append(("SMTP_SSL", a))
            raise RuntimeError("ISOLATED_TEST_SMTP_BLOCKED")

    smtplib.SMTP = BlockedSMTP  # type: ignore[misc]
    smtplib.SMTP_SSL = BlockedSMTPSSL  # type: ignore[misc]

    sys.path.insert(0, str(isolated_backend))
    os.chdir(isolated_backend)

    server = None
    thread = None
    try:
        _require(
            not (isolated_backend / ".env").exists(),
            "ABORT: .env must not exist inside isolated backend copy.",
        )
        from app.database import engine

        _require(
            engine.url.drivername == "sqlite"
            and bool(engine.url.database)
            and Path(engine.url.database).resolve() == expected_db_path,
            f"ABORT: Resolved engine.url ({engine.url}) does not match disposable DB ({expected_db_path}).",
        )
        print(f"[ISOLATION] Verified engine.url = {engine.url}")

        from app import seed

        seed.seed()
        _require(isolated_db.is_file(), "Disposable SQLite database file was not created after seed.")

        port = _find_free_port(args.port)
        base_url = f"http://127.0.0.1:{port}"

        import uvicorn
        from app.main import app

        config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
        server = uvicorn.Server(config)
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()

        for _ in range(60):
            try:
                st, health = _http_json(base_url, "GET", "/api/health")
                if st == 200 and isinstance(health, dict) and health.get("status") == "ok":
                    break
            except Exception:
                time.sleep(0.2)
        else:
            raise RuntimeError(f"Isolated FastAPI server failed to become healthy on {base_url}")

        print(f"[SERVER] Ready on {base_url}")

        # 1. Health & Fleet Inventory
        st, health = _http_json(base_url, "GET", "/api/health")
        _require(st == 200 and health == {"status": "ok"}, f"Health failed: {st} {health}")

        st, fleet = _http_json(base_url, "GET", "/api/equipment")
        _require(st == 200 and isinstance(fleet, list) and len(fleet) >= 5, f"Equipment list unexpected: {st}")
        by_type = {}
        for item in fleet:
            by_type.setdefault(item["type"], item["id"])
        print(f"[PASS] Fleet types present: {sorted(by_type.keys())} (count={len(fleet)})")

        # 2. All 5 equipment types details, ?window=24H readings + timestamp validation, & predictions
        now_utc = datetime.now(timezone.utc)
        window_start_floor = now_utc - timedelta(hours=24, minutes=5)
        window_end_ceil = now_utc + timedelta(minutes=2)

        for tname in ("cnc_machine", "compressor", "pump", "robotic_arm", "electric_motor"):
            eid = by_type[tname]
            st_d, _ = _http_json(base_url, "GET", f"/api/equipment/{eid}")
            st_h, rds = _http_json(base_url, "GET", f"/api/equipment/{eid}/readings?window=24H")
            st_l, lat = _http_json(base_url, "GET", f"/api/equipment/{eid}/readings?latest=true")
            st_p, pred = _http_json(base_url, "GET", f"/api/equipment/{eid}/predictions")
            _require(
                st_d == 200 and st_h == 200 and st_l == 200 and st_p == 200,
                f"Non-200 status for {eid}: {(st_d, st_h, st_l, st_p)}",
            )
            _require(isinstance(rds, list) and 0 < len(rds) <= 500, f"Unexpected 24H readings length for {eid}")
            parsed_times = [_parse_utc_ts(r["timestamp"]) for r in rds]
            min_ts, max_ts = min(parsed_times), max(parsed_times)
            _require(
                min_ts >= window_start_floor and max_ts <= window_end_ceil,
                f"{eid} 24H timestamps out of window bounds: {min_ts.isoformat()}..{max_ts.isoformat()}",
            )
            _require(isinstance(lat, list) and len(lat) == 1, f"Expected single latest reading for {eid}")
            expected_avail = tname != "electric_motor"
            _require(
                bool(pred.get("available")) == expected_avail,
                f"{tname} prediction available mismatch: {pred}",
            )
            _require(
                pred.get("faultPredictions") == [] and pred.get("faultDiagnosisSupported") is False,
                f"{tname} must not emit fabricated faultPredictions: {pred.get('faultPredictions')}",
            )
            print(
                f"[PASS] {tname} ({eid}): window=24H rows={len(rds)} range={min_ts.strftime('%H:%M')}..{max_ts.strftime('%H:%M')}Z "
                f"capped={len(rds)==500}, available={pred.get('available')}, health={pred.get('healthScore')}"
            )

        # 3. ML status + single-observation inference (all 4 active + 2 blocked/unsupported)
        st_s, ml_status = _http_json(base_url, "GET", "/api/ml/status")
        _require(st_s == 200, f"/api/ml/status failed: {st_s}")
        models = ml_status.get("models", ml_status)
        for tname in ("cnc_machine", "compressor", "pump", "robotic_arm"):
            _require(models[tname]["available"] is True, f"Expected {tname} available=True")
        _require(
            models["electric_motor"]["available"] is False and models["electric_motor"]["status"] == "blocked",
            "Expected electric_motor blocked",
        )

        sample = {
            "vibration_rms": 2.4,
            "temperature_motor": 62.0,
            "current_phase_avg": 15.0,
            "pressure_level": 6.5,
            "rpm": 1600.0,
            "ambient_temp": 23.0,
            "hours_since_maintenance": 150.0,
        }
        for tname in ("cnc_machine", "compressor", "pump", "robotic_arm"):
            st_i, res_i = _http_json(base_url, "POST", f"/api/ml/predict/{tname}", sample)
            _require(st_i == 200 and res_i.get("available") is not False, f"Inference failed for {tname}: {st_i}")
            sigs = res_i.get("signals") or {}
            _require(
                "xgboost" in sigs and "isolationForest" in sigs and "lstm" in sigs,
                f"Missing tri-signal fields for {tname}: {sigs}",
            )
            print(f"[PASS] POST /api/ml/predict/{tname}: healthScore={res_i.get('healthScore')}, signals={list(sigs.keys())}")

        for blocked in ("electric_motor", "hydraulic_press"):
            st_b, res_b = _http_json(base_url, "POST", f"/api/ml/predict/{blocked}", sample)
            _require(st_b == 404, f"Expected 404 for {blocked}, got {st_b}: {res_b}")
            print(f"[PASS] POST /api/ml/predict/{blocked}: status=404 (no fallback synthesis)")

        # 4. CSV Batch inference (supported vs unsupported)
        mp_body, mp_ct = _build_multipart_csv(525, "batch")
        for tname in ("cnc_machine", "compressor", "pump"):
            st_c, res_c = _http_json(base_url, "POST", f"/api/ml/predict-csv?equipment_type={tname}", mp_body, mp_ct)
            _require(
                st_c == 200 and res_c["rowCount"] == 525 and res_c["returnedRows"] == 500 and res_c["truncated"] is True,
                f"Unexpected CSV response for {tname}: {st_c}",
            )
            _require(
                res_c["prediction"].get("faultPredictions") == []
                and res_c["prediction"].get("faultDiagnosisSupported") is False,
                f"CSV prediction must not emit fabricated faultPredictions for {tname}: {res_c['prediction'].get('faultPredictions')}",
            )
            print(f"[PASS] POST /api/ml/predict-csv ({tname}): rowCount={res_c['rowCount']}, returned={res_c['returnedRows']}, failures={res_c['predictedFailures']}")

        st_rb, _ = _http_json(base_url, "POST", "/api/ml/predict-csv?equipment_type=robotic_arm", mp_body, mp_ct)
        _require(st_rb in (400, 404, 422, 500), f"Expected failure on unsupported robotic_arm batch CSV, got {st_rb}")
        print(f"[PASS] POST /api/ml/predict-csv (robotic_arm) rejected honestly: status={st_rb}")

        # 5. Alerts, Maintenance & Notifications CRUD/SMTP isolation
        st_a, alerts = _http_json(base_url, "GET", "/api/alerts")
        _require(st_a == 200 and len(alerts) > 0, f"Unexpected /api/alerts response: {st_a}")
        aid = alerts[0]["id"]
        _require(_http_json(base_url, "PATCH", f"/api/alerts/{aid}/acknowledge")[0] == 200, "Alert acknowledge failed")
        _require(_http_json(base_url, "PATCH", f"/api/alerts/{aid}/resolve")[0] == 200, "Alert resolve failed")

        cnc_id = by_type["cnc_machine"]
        _require(_http_json(base_url, "GET", f"/api/maintenance/recommendations?equipmentId={cnc_id}")[0] == 200, "Recommendations failed")
        _require(_http_json(base_url, "GET", f"/api/maintenance/history?equipmentId={cnc_id}")[0] == 200, "Maintenance history failed")
        _require(_http_json(base_url, "GET", f"/api/maintenance/work-orders?equipmentId={cnc_id}")[0] == 200, "Work orders failed")

        st_rc, rc = _http_json(
            base_url,
            "POST",
            "/api/notifications/recipients",
            {
                "equipmentId": cnc_id,
                "name": "Isolated Verifier",
                "email": "isolated-verifier@example.com",
                "role": "Maintenance Engineer",
                "notifyOnRecovery": True,
                "isActive": True,
            },
        )
        _require(st_rc == 201 and isinstance(rc, dict) and bool(rc.get("id")), f"Recipient create failed: {st_rc}")
        rid = rc["id"]
        _require(_http_json(base_url, "PATCH", f"/api/notifications/recipients/{rid}", {"isActive": False})[0] == 200, "Recipient patch failed")
        _require(_http_json(base_url, "DELETE", f"/api/notifications/recipients/{rid}")[0] == 200, "Recipient delete failed")

        st_cs, cs = _http_json(base_url, "GET", "/api/notifications/config-status")
        _require(st_cs == 200 and cs["configured"] is False, f"Unexpected SMTP config status: {cs}")
        st_te, te = _http_json(base_url, "POST", "/api/notifications/test", {"email": "isolated-verifier@example.com", "equipmentId": cnc_id})
        _require(
            st_te == 200 and te["success"] is False and len(smtp_socket_calls) == 0,
            f"Unexpected test email outcome or SMTP call: {te}, calls={smtp_socket_calls}",
        )
        print(f"[PASS] Notifications isolated (configured=False, smtplib_socket_calls={len(smtp_socket_calls)})")

        if args.keep_running:
            print(f"[READY] Keeping isolated server open at {base_url} (Ctrl+C to stop)")
            while True:
                time.sleep(1)

        return 0
    except KeyboardInterrupt:
        return 0
    finally:
        if server is not None:
            server.should_exit = True
        if thread is not None:
            thread.join(timeout=5)
        try:
            os.chdir(str(repo_backend))
        except Exception:
            pass
        shutil.rmtree(temp_root, ignore_errors=True)
        if len(smtp_socket_calls) > 0:
            raise RuntimeError(f"Unexpected smtplib socket calls detected: {smtp_socket_calls}")


if __name__ == "__main__":
    raise SystemExit(main())
