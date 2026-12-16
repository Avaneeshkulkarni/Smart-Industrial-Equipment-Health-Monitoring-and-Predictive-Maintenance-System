"""
Pydantic schemas for Equipment and Plant.
Field names use camelCase to match the frontend's TypeScript interfaces.
"""

from pydantic import BaseModel, ConfigDict, Field
from typing import Literal, Optional


class PlantSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    location: str
    timezone: str


class EquipmentDataSourceSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    equipmentId: str
    sourceType: Literal["live_sensor", "dataset_upload"]
    sensorProtocol: Optional[Literal["http_push", "http_poll"]] = "http_push"
    sensorEndpointUrl: Optional[str] = None
    pollIntervalSeconds: Optional[int] = 5
    datasetFilename: Optional[str] = None
    datasetRowCount: Optional[int] = None
    lastIngestedAt: Optional[str] = None
    isActive: bool = True


class EquipmentDataSourceUpdateSchema(BaseModel):
    sourceType: Literal["live_sensor", "dataset_upload"]
    sensorProtocol: Optional[Literal["http_push", "http_poll"]] = "http_push"
    sensorEndpointUrl: Optional[str] = None
    pollIntervalSeconds: Optional[int] = Field(5, ge=1, le=3600)


class EquipmentCreateSchema(BaseModel):
    id: Optional[str] = None
    name: str = Field(..., min_length=1, max_length=120)
    type: str = Field(..., min_length=1, max_length=60)
    plant: str = "plant-1"
    location: str = Field(..., min_length=1, max_length=120)
    model: str = "Standard"
    manufacturer: str = "Unspecified"
    serialNumber: Optional[str] = None
    ratedPower: Optional[float] = Field(None, ge=0.0)
    operatingHours: int = Field(0, ge=0)
    installDate: Optional[str] = None
    lastMaintenanceDate: Optional[str] = None
    nextMaintenanceDate: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    sourceType: Literal["live_sensor", "dataset_upload"] = "live_sensor"
    sensorProtocol: Optional[Literal["http_push", "http_poll"]] = "http_push"
    sensorEndpointUrl: Optional[str] = None
    pollIntervalSeconds: Optional[int] = Field(5, ge=1, le=3600)


class EquipmentSchema(BaseModel):
    """Matches the frontend Equipment TypeScript interface exactly."""
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: str
    name: str
    type: str
    status: str
    healthScore: float
    plant: str
    location: str
    installDate: str
    lastMaintenanceDate: str
    nextMaintenanceDate: str
    model: str
    manufacturer: str
    serialNumber: str
    ratedPower: Optional[float] = None
    operatingHours: int
    tags: list[str]
    dataSource: Optional[EquipmentDataSourceSchema] = None
