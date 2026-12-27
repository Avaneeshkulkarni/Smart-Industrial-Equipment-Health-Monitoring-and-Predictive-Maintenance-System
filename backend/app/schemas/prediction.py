"""
Pydantic schemas for Prediction, FaultPrediction, RULPrediction.
Enhanced to carry genuine multi-signal machine learning outputs.
"""

from typing import Optional, Any, Dict
from pydantic import BaseModel, ConfigDict, Field


class FaultPredictionSchema(BaseModel):
    failureMode: str
    probability: float
    confidenceInterval: list[float]


class RULPredictionSchema(BaseModel):
    equipmentId: str
    estimatedDays: int
    confidenceLevel: Optional[float] = None
    lowerBound: int
    upperBound: int
    basisParameters: list[str]
    timestamp: str


class PredictionSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")

    equipmentId: str
    timestamp: str
    anomalyScore: Optional[float] = None
    riskScore: Optional[float] = None
    predictionConfidence: Optional[float] = None
    uncertaintyEstimate: Optional[Dict[str, Any]] = None
    modelEvaluation: Optional[Dict[str, Any]] = None
    faultPredictions: list[FaultPredictionSchema] = Field(default_factory=list)
    faultDiagnosisSupported: bool = False
    faultDiagnosisMessage: Optional[str] = None
    rul: Optional[RULPredictionSchema] = None
    isRealModel: bool = True
    modelArtifact: Optional[str] = None
    healthScore: Optional[float] = None
    healthStatus: Optional[str] = None
    decisionRule: Optional[str] = None
    signals: Optional[Dict[str, Any]] = None
    formula: Optional[str] = None
    partialModelAvailability: bool = False
    availableSignals: list[str] = Field(default_factory=list)
    missingSignals: list[str] = Field(default_factory=list)
    effectiveWeights: Optional[Dict[str, float]] = None
    available: bool = True
    message: Optional[str] = None
