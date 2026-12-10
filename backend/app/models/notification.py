"""
Notification SQLAlchemy models:
  - AlertRecipient: responsible personnel configured per equipment
  - EquipmentAlertState: persistent state machine for duplicate alert suppression & recovery
  - EmailNotificationLog: delivery audit log (sent / failed / skipped)
"""

from sqlalchemy import Boolean, Column, Float, Integer, JSON, String
from sqlalchemy.dialects.postgresql import JSONB

from app.database import Base


class AlertRecipient(Base):
    __tablename__ = "alert_recipients"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_id = Column(String, nullable=False, index=True)
    name = Column(String, nullable=False)
    email = Column(String, nullable=False)
    role = Column(String, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    notify_on_recovery = Column(Boolean, nullable=False, default=True)
    created_at = Column(String, nullable=False)
    updated_at = Column(String, nullable=False)


class EquipmentAlertState(Base):
    __tablename__ = "equipment_alert_states"

    equipment_id = Column(String, primary_key=True)
    active_state = Column(String, nullable=False, default="normal")  # normal | critical
    last_condition_key = Column(String, nullable=True)
    last_severity = Column(String, nullable=True)
    last_notified_at = Column(String, nullable=True)
    resolved_at = Column(String, nullable=True)
    updated_at = Column(String, nullable=False)


class EmailNotificationLog(Base):
    __tablename__ = "email_notification_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_id = Column(String, nullable=False, index=True)
    equipment_name = Column(String, nullable=False)
    recipient_name = Column(String, nullable=True)
    recipient_email = Column(String, nullable=False)
    notification_type = Column(String, nullable=False)  # critical_alert | recovery | test
    severity = Column(String, nullable=False)           # critical | resolved | info
    condition_summary = Column(String, nullable=False)
    failure_probability = Column(Float, nullable=True)
    subject = Column(String, nullable=False)
    status = Column(String, nullable=False)             # sent | failed | skipped
    attempts = Column(Integer, nullable=False, default=1)
    error_message = Column(String, nullable=True)
    sensor_snapshot = Column(JSONB().with_variant(JSON(), "sqlite"), nullable=True)
    created_at = Column(String, nullable=False, index=True)
