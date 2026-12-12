# PredictX — Smart Industrial Equipment Health Monitoring & Predictive Maintenance System

PredictX is an end-to-end industrial IoT monitoring and AI-powered predictive maintenance platform. It ingests high-frequency telemetry (vibration, motor temperature, phase current, pressure, RPM) from factory machinery and runs **genuine multi-signal machine learning models** to predict equipment failures, compute live health scores, and forecast Remaining Useful Life (RUL).

---

## 🏗️ Architecture Overview

```
┌─────────────────────────────────┐
│     React 19 Frontend (Vite)    │  ──→ http://localhost:5173
│ TypeScript, TailwindCSS, Charts │
└────────────────┬────────────────┘
                 │ REST API Calls
                 ▼
┌─────────────────────────────────┐
│       FastAPI Backend API       │  ──→ http://localhost:8000
│ SQLAlchemy ORM & SQLite/Postgres│
└────────────────┬────────────────┘
                 │ Live Telemetry Feature Ingestion
                 ▼
┌─────────────────────────────────────────────────────────┐
│           Genuine ML Multi-Signal Inference             │
│  • Robotic Arm:      ml_models/robotic_arm/             │
│  • CNC Machine:      cnc_complete_system.pkl            │
│  • Compressor:       compressor_predictive_...model.pkl │
│  • Centrifugal Pump: pump_predictive_maintenance.pkl    │
│  [XGBoost 24h Risk + IsoForest Anomaly + Keras LSTM]    │
└─────────────────────────────────────────────────────────┘
```

---

## ⚙️ Prerequisites

Before getting started, make sure you have the following installed:

1. **Python** ≥ 3.11 (Python 3.11, 3.12, or 3.13)
2. **Node.js** ≥ 20.x and **npm**
3. **Git** (optional, for version control)

> **Database Note**: The system automatically uses a lightweight local SQLite database (`predictx.db`) by default. PostgreSQL is supported but **not** required for local development.

---

## 🚀 Quick Start & Manual Server Startup

You need **two terminals** (one for the FastAPI backend, one for the Vite React frontend).

### Terminal 1: Start the FastAPI Backend (`http://localhost:8000`)

The project's Python virtual environment (`.venv`) is located in the **repository root**. Always use `.venv` instead of global `python` to avoid FastAPI/ML package conflicts.

#### First-Time Setup (only needed once)
**Windows (PowerShell, from repository root):**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
pip install "xgboost<3.0.0" keras torch --index-url https://download.pytorch.org/whl/cpu
```

**macOS / Linux (from repository root):**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
pip install "xgboost<3.0.0" keras torch --index-url https://download.pytorch.org/whl/cpu
```

**(Optional) Configure Email Alerts (`backend/.env`):**
```powershell
Copy-Item backend\.env.example backend\.env
```
Edit `backend/.env` and set your Gmail address and 16-character Google App Password in `SMTP_USERNAME`, `SMTP_PASSWORD`, and `SMTP_FROM_EMAIL` (leave `DATABASE_URL` commented out to use local SQLite `backend/predictx.db`).

**(Optional) Re-seed Local SQLite Database (from `backend/`):**
```powershell
cd backend
$env:PYTHONIOENCODING="utf-8"
..\.venv\Scripts\python.exe -m app.seed
```

#### Every Time You Start the Backend Manually
**Windows (PowerShell):**
```powershell
cd backend
..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

*(Alternatively, activate `.venv` from the repo root with `.\.venv\Scripts\Activate.ps1`, then `cd backend` and `python -m uvicorn app.main:app --reload --port 8000`.)*

**macOS / Linux:**
```bash
cd backend
../.venv/bin/python -m uvicorn app.main:app --reload --port 8000
```

* **API Base URL**: `http://localhost:8000/api`
* **Interactive Swagger Documentation**: `http://localhost:8000/docs`
* **ML Models Deployment Status**: `http://localhost:8000/api/ml/status`

---

### Terminal 2: Start the Frontend Dashboard (`http://localhost:5173`)

Open a **new terminal** and navigate to `frontend/`:

```powershell
cd frontend
```

#### First-Time Setup (or after dependency updates in `package.json`)
```powershell
npm install
```

**(Optional) Frontend Environment File:**
```powershell
Copy-Item .env.example .env.local
```
*(Defaults to `http://localhost:8000/api` if omitted.)*

#### Every Time You Start the Frontend Manually
```powershell
npm run dev
```

Open **`http://localhost:5173`** in your browser *(use `localhost:5173` rather than `127.0.0.1:5173` on Windows, since Vite binds IPv6 loopback `::1` by default)*.

---

## 🧪 Verifying Live AI Model Inferences

Once both servers are running, test that real machine learning predictions are active without dummy data:

1. **Dashboard Overview (`http://localhost:5173`)**:
   - The health scores for CNC Machines, Compressors, and Pumps are computed dynamically from real ML models.
2. **Machine Details (`http://localhost:5173/equipment/CNC-001`)**:
   - Check the **AI Predictive Maintenance & Fault Diagnostics** card.
   - Shows the active **Trained ML Model Inference** badge.
   - View the Tri-Signal Breakdown:
     - **Signal 1 (XGBoost)**: 24-hour failure risk probability.
     - **Signal 2 (Isolation Forest)**: Unsupervised anomaly risk percentage.
     - **Signal 3 (Temporal LSTM)**: 20-step lookback degradation warning.
3. **Interactive Simulation Playground**:
   - Adjust sensor sliders (vibration, motor temperature, pressure, current, RPM) or click preset scenarios (Nominal, Cavitation, Tool Wear, Bearing Seizure) to see real-time model re-scoring.
4. **Direct API Tests**:
   - CNC Machine: `GET http://localhost:8000/api/equipment/CNC-001/predictions`
   - Compressor: `GET http://localhost:8000/api/equipment/CMP-001/predictions`
   - Centrifugal Pump: `GET http://localhost:8000/api/equipment/PMP-001/predictions`

---

## 📁 Repository Structure

```
Smart-Industrial-Equipment-Health-Monitoring-and-Predictive-Maintenance-System/
├── .venv/                                       # Python virtual environment (project root)
├── MODEL_ARTIFACT_INVENTORY.md                  # Detailed inventory of machine learning models
├── README.md                                    # Project documentation and execution instructions
│
├── backend/                                     # FastAPI Backend Service
│   ├── .env.example                             # Template for database, CORS, and SMTP settings
│   ├── app/
│   │   ├── api/                                 # Endpoints (equipment, sensors, predictions, ml, notifications)
│   │   ├── ml_models/                           # Serialized ML models (robotic_arm, cnc_machine, compressor, pump)
│   │   ├── models/                              # SQLAlchemy ORM database models
│   │   ├── schemas/                             # Pydantic request/response schemas
│   │   ├── services/
│   │   │   ├── ml_inference.py                  # Core multi-signal inference engine and ModelRegistry
│   │   │   ├── email_service.py                 # SMTP HTML/plaintext email sender
│   │   │   ├── alert_notifier.py                # Automated critical threshold & ML alert evaluator
│   │   │   └── telemetry_streamer.py            # Background live telemetry & alert monitoring loop
│   │   ├── database.py                          # Database connection and session management
│   │   ├── main.py                              # FastAPI entrypoint and CORS setup
│   │   └── seed.py                              # Database initialization and telemetry generator
│   ├── tests/
│   │   └── test_email_alerts.py                 # End-to-end automated email alerting tests
│   └── requirements.txt                         # Python dependencies
│
└── frontend/                                    # React 19 + TypeScript + Vite Dashboard
    ├── src/
    │   ├── components/                          # UI components, charts, and alert panels
    │   ├── pages/                               # Views (Dashboard, EquipmentList, EquipmentDetails, AlertSettings)
    │   ├── services/                            # API clients (equipmentApi, predictionApi, mlApi, notificationApi)
    │   ├── store/                               # Zustand global client state (auth, theme)
    │   └── types/                               # TypeScript domain type contracts
    ├── package.json
    └── vite.config.ts
```

---

## 🛠️ Common Troubleshooting

### 1. `TypeError: Router.__init__() got an unexpected keyword argument 'on_startup'`
* **Cause**: Running `python -m uvicorn ...` with the global system Python instead of the project `.venv`.
* **Fix**: Run from `backend/` using the root virtual environment interpreter directly:
  ```powershell
  ..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
  ```

### 2. Frontend Fails with `Failed to resolve import "@fontsource-variable/geist..."`
* **Cause**: New npm packages in `frontend/package.json` haven't been installed locally yet, or Vite was started before `npm install`.
* **Fix**: Stop Vite (`Ctrl+C`), install packages, and restart:
  ```powershell
  cd frontend
  npm install
  npm run dev
  ```

### 3. `WinError 10048` or `Port 5173 is in use`
* **Cause**: A previous backend (`port 8000`) or Vite (`port 5173`) instance is already running.
* **Fix**: Stop existing terminal processes (`Ctrl+C` or `Get-NetTCPConnection -LocalPort 8000,5173`) before starting again.

### 4. `XGBoostError: input stream corrupted`
* **Cause**: XGBoost versions handle legacy pickled booster handles differently; `ml_inference.py` includes a booster state patch, or install `xgboost<3.0.0` in `.venv`.

### 5. Keras / PyTorch Backend Issues
* **Fix**: The backend automatically sets `KERAS_BACKEND=torch`. Ensure PyTorch CPU is installed inside `.venv`:
  ```powershell
  .\.venv\Scripts\pip.exe install torch --index-url https://download.pytorch.org/whl/cpu
  ```

### 6. Windows PowerShell Script Execution Policy
* If `.\.venv\Scripts\Activate.ps1` produces a permissions error:
  ```powershell
  Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
  ```

### 7. Build & Lint Verification
```powershell
cd frontend
npm run lint
npm run build
```
Generates an optimized static bundle in `frontend/dist/`.
