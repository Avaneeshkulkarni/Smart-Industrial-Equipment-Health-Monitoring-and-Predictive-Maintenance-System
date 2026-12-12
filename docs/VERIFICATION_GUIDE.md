# PredictX Verification & Isolated Backend Guide

## 1. Environment Profile & Reproducible Setup

- **Host CPU Architecture**: macOS `arm64` (Apple Silicon)
- **Python**: `3.12.16` (`/opt/homebrew/bin/python3.12`) in an isolated virtual environment (system and Anaconda base environments remain untouched).
- **Required Runtime Env Var on Apple Silicon (`arm64`)**:
  - `PYTORCH_ENABLE_MPS_FALLBACK=1` is required so PyTorch falls back to CPU for `aten::linalg_qr.out` during Keras LSTM layer initialization.
- **Artifact Compatibility Findings**:
  - Serialized `.pkl` bundles inspect to `keras_version: "3.13.2"`. Using `keras<3.10` fails deserializing `Dense(..., quantization_config=None)`; `keras==3.16.0` loads all 4 model artifacts cleanly.
  - Pickled scalers/imputers match `scikit-learn==1.6.1`, `xgboost==2.1.4` (`<3.0.0`), and `torch==2.6.0`.

### Isolated Environment Creation (Without Modifying `requirements.txt`)

```bash
python3.12 -m venv /tmp/predictx-venv312
/tmp/predictx-venv312/bin/pip install --upgrade pip
/tmp/predictx-venv312/bin/pip install \
  "fastapi>=0.115.0" "uvicorn[standard]>=0.34.0" "sqlalchemy>=2.0.30,<2.1" \
  "pydantic>=2.9.0" "pydantic-settings>=2.6.0" "python-dotenv>=1.0.1" \
  "joblib>=1.4.0" "scikit-learn==1.6.1" "xgboost==2.1.4" \
  "pandas>=2.2.0,<3.0" "numpy>=2.0.0,<2.3" "torch==2.6.0" "keras==3.16.0" python-multipart
```

### Complete Verified `pip freeze` Snapshot

```text
absl-py==2.5.1
annotated-doc==0.0.7
annotated-types==0.8.0
anyio==4.16.0
click==8.5.1
cloudpickle==3.1.3
fastapi==0.167.0
filelock==4.5.1
fsspec==2026.9.0
h11==0.16.0
h5py==3.16.0
httptools==0.9.0
idna==3.22
Jinja2==3.1.6
joblib==1.6.0
keras==3.16.0
markdown-it-py==4.3.0
MarkupSafe==3.0.4
mdurl==0.1.2
ml_dtypes==0.7.0
mpmath==1.3.0
namex==0.1.0
networkx==3.7
numpy==2.2.6
opentelemetry-api==1.46.1
optree==0.20.0
packaging==26.4
pandas==2.3.3
pydantic==2.14.4
pydantic-settings==2.16.4
pydantic_core==2.50.5
Pygments==2.21.0
python-dateutil==4.0.0
python-dotenv==1.2.4
python-multipart==0.0.34
pytz==2026.6
PyYAML==6.0.4
rich==15.0.0
scikit-learn==1.6.1
scipy==1.18.1
setuptools==84.2.1
SQLAlchemy==2.0.59
starlette==1.10.0
sympy==1.13.1
threadpoolctl==3.8.0
torch==2.6.0
typing-inspection==0.4.5
typing_extensions==4.16.0
tzdata==2026.6
uvicorn==0.56.0
uvloop==0.24.0
watchfiles==1.3.0
websockets==17.4
xgboost==2.1.4
```

## 2. Model Capability Matrix

| Equipment Type | Single-Observation Inference (`POST /api/ml/predict/:type`) | Batch CSV (`POST /api/ml/predict-csv`) | Notes |
|---|---|---|---|
| `cnc_machine` | Supported (`available: true`) | Supported (`predict_batch`) | XGBoost + Isolation Forest + Keras LSTM (`cnc_complete_system.pkl`) |
| `compressor` | Supported (`available: true`) | Supported (`predict_batch`) | Weighted tri-signal bundle (`compressor_predictive_maintenance_model.pkl`) |
| `pump` | Supported (`available: true`) | Supported (`predict_batch`) | Weighted tri-signal bundle (`pump_predictive_maintenance.pkl`) |
| `robotic_arm` | Supported (`available: true`) | Not supported | Implements single-observation `predict()` only; CSV batch is gated in the UI |
| `electric_motor` | Blocked (`404`) | Blocked | No model artifact on disk |

## 3. Running Reproducible Isolated Backend Verification

[backend/tests/verify_isolated_backend.py](../backend/tests/verify_isolated_backend.py) runs all endpoint and ML integration checks safely without touching `backend/.env`, repository databases, or live SMTP servers (and uses explicit runtime checks so guarantees stay active even under `python -O`):

1. Copies `backend/app` into a disposable temp directory excluding `.env` and `*.db*`.
2. Clears all `SMTP_*` variables and monkeypatches `smtplib.SMTP` / `smtplib.SMTP_SSL` before app import.
3. Enforces runtime checks verifying `.env` absence and `str(engine.url)` targeting the disposable SQLite database prior to running `app.seed.seed()`.
4. Binds `uvicorn` strictly to `127.0.0.1` and exercises health, fleet inventory, all 5 equipment types (`?window=24H` timestamp bounds check), single/batch ML endpoints, alerts, maintenance, and recipients CRUD, then tears down cleanly.

```bash
PYTORCH_ENABLE_MPS_FALLBACK=1 /tmp/predictx-venv312/bin/python backend/tests/verify_isolated_backend.py
PYTORCH_ENABLE_MPS_FALLBACK=1 /tmp/predictx-venv312/bin/python -O backend/tests/verify_isolated_backend.py
```

## 4. Running Frontend Unit, Fixture E2E & Live-Backend Browser Suites

See [frontend/e2e/README.md](../frontend/e2e/README.md) for running:
- `node frontend/e2e/unit-checks.mjs`: CSV validator (pandas 2.3.3 `STR_NA_VALUES` parity, malformed quote rejection, 551-row scan completeness), RFC 4180 + formula-neutralized CSV export, and best-effort error redaction unit tests (synthetic secrets only).
- `node frontend/e2e/verify-phases.mjs`: Builds an isolated preview bundle against the non-routable `http://fixture-api.predictx.test/api` origin, intercepts only that fixture origin, fails closed on any unexpected network request, verifies unused preview/CDP ports before startup, and guarantees cleanup on failure.
- `node frontend/e2e/verify-live-backend.mjs`: Exercises the built frontend in headless Chrome against an isolated backend running via `verify_isolated_backend.py --keep-running`.

*Accessibility Limitation*: Automated DOM contrast, heading/landmark, target-size, keyboard `Tab`, reflow, and `200%` browser zoom checks are executed in Chrome CDP; live interactive screen-reader testing (VoiceOver / NVDA / JAWS) is **not executed**.
