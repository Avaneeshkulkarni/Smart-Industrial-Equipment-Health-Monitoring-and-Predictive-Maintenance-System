"""
PredictX Backend — FastAPI Application Entry Point.

CORS middleware reads allowed origins from the ALLOWED_ORIGINS environment
variable (comma-separated). Defaults to localhost:5173 for local dev.
"""

import logging
import os
from dotenv import load_dotenv
from fastapi import FastAPI, Request, Query
from fastapi.middleware.cors import CORSMiddleware
from typing import Optional

from app.database import Base, engine
import app.models  # noqa: F401 — ensure all SQLAlchemy models are registered
from app.api.equipment import router as equipment_router
from app.api.sensors import router as sensors_router
from app.api.alerts import router as alerts_router
from app.api.predictions import router as predictions_router
from app.api.maintenance import router as maintenance_router
from app.api.analytics import router as analytics_router
from app.api.ml import router as ml_router, predict_csv as ml_predict_csv
from app.api.notifications import router as notifications_router

from app.services.telemetry_streamer import start_telemetry_streamer, stop_telemetry_streamer

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

app = FastAPI(
    title="PredictX API",
    description="Predictive Maintenance Platform — REST API",
    version="0.2.0",
)

@app.on_event("startup")
async def on_startup():
    Base.metadata.create_all(bind=engine)
    start_telemetry_streamer()

@app.on_event("shutdown")
async def on_shutdown():
    stop_telemetry_streamer()

# ─── CORS ─────────────────────────────────────────────────────────────────────
allowed_origins_str = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173")
allowed_origins = [origin.strip() for origin in allowed_origins_str.split(",")]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Routers ──────────────────────────────────────────────────────────────────
app.include_router(equipment_router)
app.include_router(sensors_router)
app.include_router(alerts_router)
app.include_router(predictions_router)
app.include_router(maintenance_router)
app.include_router(analytics_router)
app.include_router(ml_router)
app.include_router(notifications_router)


@app.get("/")
def root():
    return {"app": "PredictX API", "version": "0.2.0", "status": "ok"}


@app.get("/api/health")
def health_check():
    return {"status": "ok"}


@app.post(
    "/predict-csv",
    tags=["ml"],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "equipment_type": {"type": "string", "default": "pump"},
                        },
                        "required": ["file"],
                    }
                }
            },
        }
    },
)
async def predict_csv_root(
    request: Request,
    equipment_type: Optional[str] = Query(default=None, description="Target model: pump, cnc_machine, or compressor"),
    filename: Optional[str] = Query(default=None),
):
    """Root alias for POST /api/ml/predict-csv."""
    return await ml_predict_csv(request=request, equipment_type=equipment_type, filename=filename)
