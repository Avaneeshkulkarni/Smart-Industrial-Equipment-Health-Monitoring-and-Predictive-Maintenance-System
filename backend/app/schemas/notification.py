"""
Pydantic schemas for Email Alert Recipients, Notification Logs, and SMTP Status.
"""

import re
from email.utils import parseaddr
from typing import Any, Dict, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")


def validate_email_address(value: str) -> str:
    """Validates and normalizes an email address without requiring external packages."""
    cleaned = (value or "").strip()
    if not cleaned or len(cleaned) > 254:
        raise ValueError("Invalid email address length.")
    _, addr = parseaddr(cleaned)
    if addr != cleaned or not EMAIL_REGEX.match(cleaned):
        raise ValueError(f"Invalid email address format: '{value}'.")
    local, domain = cleaned.rsplit("@", 1)
    if not local or len(local) > 64 or ".." in cleaned or domain.startswith("-") or domain.endswith("-"):
        raise ValueError(f"Invalid email address: '{value}'.")
    return cleaned.lower()


class AlertRecipientCreate(BaseModel):
    equipmentId: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=120)
    email: str = Field(..., min_length=3, max_length=254)
    role: Optional[str] = Field(default=None, max_length=80)
    isActive: bool = True
    notifyOnRecovery: bool = True

    @field_validator("equipmentId", "name")
    @classmethod
    def strip_required(cls, v: str) -> str:
        val = v.strip()
        if not val:
            raise ValueError("Field cannot be blank.")
        return val

    @field_validator("role")
    @classmethod
    def strip_optional(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        val = v.strip()
        return val or None

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email_address(v)


class AlertRecipientUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    email: Optional[str] = Field(default=None, min_length=3, max_length=254)
    role: Optional[str] = Field(default=None, max_length=80)
    isActive: Optional[bool] = None
    notifyOnRecovery: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        val = v.strip()
        if not val:
            raise ValueError("Name cannot be blank.")
        return val

    @field_validator("role")
    @classmethod
    def strip_role(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        val = v.strip()
        return val or None

    @field_validator("email")
    @classmethod
    def check_email(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return validate_email_address(v)


class AlertRecipientSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    equipmentId: str
    name: str
    email: str
    role: Optional[str] = None
    isActive: bool
    notifyOnRecovery: bool
    createdAt: str
    updatedAt: str


class EmailNotificationLogSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    equipmentId: str
    equipmentName: str
    recipientName: Optional[str] = None
    recipientEmail: str
    notificationType: str
    severity: str
    conditionSummary: str
    failureProbability: Optional[float] = None
    subject: str
    status: str
    attempts: int
    errorMessage: Optional[str] = None
    sensorSnapshot: Optional[Dict[str, Any]] = None
    createdAt: str


class SmtpConfigStatusSchema(BaseModel):
    configured: bool
    smtpHost: str
    smtpPort: int
    useTls: bool
    useSsl: bool
    fromEmailMasked: Optional[str] = None
    maxRetries: int


class TestEmailRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)
    equipmentId: Optional[str] = Field(default=None, max_length=64)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email_address(v)
