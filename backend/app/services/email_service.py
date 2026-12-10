"""
PredictX — Reusable SMTP Email Service & HTML Alert Formatter.
Reads SMTP configuration strictly from environment variables (never hardcoded).
Supports STARTTLS (e.g., Gmail port 587), SSL (port 465), retries for transient
SMTP failures, and safe non-blocking logging without leaking credentials.
"""

import html
import logging
import os
import smtplib
import ssl
import time
from dataclasses import dataclass
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv

_BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(_BACKEND_ENV)
load_dotenv()

logger = logging.getLogger("predictx.email")


def _parse_bool(val: Optional[str], default: bool) -> bool:
    if val is None:
        return default
    return val.strip().lower() in ("1", "true", "yes", "on")


def _parse_int(val: Optional[str], default: int) -> int:
    try:
        return int(val) if val is not None else default
    except (TypeError, ValueError):
        return default


def _mask_email(email: str) -> str:
    if not email or "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        masked_local = local[0] + "***"
    else:
        masked_local = local[:2] + "***"
    return f"{masked_local}@{domain}"


@dataclass
class SmtpSettings:
    host: str
    port: int
    username: str
    password: str
    from_email: str
    from_name: str
    use_tls: bool
    use_ssl: bool
    timeout_seconds: int
    max_retries: int
    frontend_base_url: str

    @property
    def is_configured(self) -> bool:
        if not self.host or not self.from_email:
            return False
        # Treat unfilled example placeholders as unconfigured
        placeholders = {"your-email@gmail.com", "your-app-password", ""}
        if self.from_email.lower() in placeholders:
            return False
        if self.password in placeholders and (self.username or self.use_tls or self.use_ssl):
            return False
        return True


def load_smtp_settings() -> SmtpSettings:
    """Loads SMTP settings dynamically from environment variables."""
    if os.getenv("SMTP_PASSWORD", "") in ("", "your-app-password") and _BACKEND_ENV.exists():
        load_dotenv(_BACKEND_ENV, override=True)
    username = os.getenv("SMTP_USERNAME", "").strip()
    from_email = os.getenv("SMTP_FROM_EMAIL", username).strip()
    return SmtpSettings(
        host=os.getenv("SMTP_HOST", "smtp.gmail.com").strip(),
        port=_parse_int(os.getenv("SMTP_PORT"), 587),
        username=username,
        password=os.getenv("SMTP_PASSWORD", ""),
        from_email=from_email,
        from_name=os.getenv("SMTP_FROM_NAME", "PredictX Alerting").strip() or "PredictX Alerting",
        use_tls=_parse_bool(os.getenv("SMTP_USE_TLS"), True),
        use_ssl=_parse_bool(os.getenv("SMTP_USE_SSL"), False),
        timeout_seconds=max(3, _parse_int(os.getenv("SMTP_TIMEOUT_SECONDS"), 15)),
        max_retries=max(1, min(5, _parse_int(os.getenv("SMTP_MAX_RETRIES"), 3))),
        frontend_base_url=os.getenv("FRONTEND_BASE_URL", "http://localhost:5173").strip().rstrip("/"),
    )


def get_smtp_config_status() -> Dict[str, Any]:
    """Returns non-sensitive SMTP status metadata for the frontend settings UI."""
    s = load_smtp_settings()
    return {
        "configured": s.is_configured,
        "smtpHost": s.host,
        "smtpPort": s.port,
        "useTls": s.use_tls,
        "useSsl": s.use_ssl,
        "fromEmailMasked": _mask_email(s.from_email) if s.from_email else None,
        "maxRetries": s.max_retries,
    }


@dataclass
class AlertEmailPayload:
    equipment_id: str
    equipment_name: str
    equipment_type: str
    location: str
    severity: str                    # critical | resolved | info
    notification_type: str           # critical_alert | recovery | test
    condition_summary: str
    abnormal_details: List[str]
    sensor_readings: List[Dict[str, Any]]  # [{label, value, unit, status, threshold}]
    failure_probability: Optional[float]   # 0.0 - 1.0 or None
    health_score: Optional[float]          # 0.0 - 100.0 or None
    detected_at: str
    recommended_action: str
    dashboard_url: str


@dataclass
class EmailSendResult:
    success: bool
    attempts: int
    error_message: Optional[str] = None


def build_alert_email_content(
    payload: AlertEmailPayload,
    recipient_name: Optional[str] = None,
) -> tuple[str, str, str]:
    """
    Constructs subject, plain-text body, and professional HTML body for an alert email.
    """
    sev_upper = payload.severity.upper()
    if payload.notification_type == "recovery":
        badge_bg = "#ecfdf5"
        badge_fg = "#047857"
        badge_border = "#a7f3d0"
        accent_bar = "#10b981"
        subject = f"[RESOLVED] {payload.equipment_name} ({payload.equipment_id}) Returned to Normal"
        header_title = "Equipment Health Restored"
    elif payload.notification_type == "test":
        badge_bg = "#eff6ff"
        badge_fg = "#1d4ed8"
        badge_border = "#bfdbfe"
        accent_bar = "#2563eb"
        subject = f"[TEST] PredictX Email Alert Verification — {payload.equipment_name} ({payload.equipment_id})"
        header_title = "Email Alert System Test Notification"
    else:
        badge_bg = "#fef2f2"
        badge_fg = "#b91c1c"
        badge_border = "#fecaca"
        accent_bar = "#dc2626"
        subject = f"[{sev_upper}] {payload.equipment_name} ({payload.equipment_id}) — Abnormal Condition Detected"
        header_title = "Critical Equipment Health Alert"

    prob_text = (
        f"{payload.failure_probability * 100:.1f}%"
        if payload.failure_probability is not None
        else "N/A"
    )
    health_text = f"{payload.health_score:.1f}%" if payload.health_score is not None else "N/A"
    greeting = f"Hello {html.escape(recipient_name)}," if recipient_name else "Hello,"

    # Build HTML sensor rows
    sensor_rows_html = ""
    sensor_rows_txt = []
    for item in payload.sensor_readings:
        label = html.escape(str(item.get("label", "")))
        val = html.escape(str(item.get("value", "")))
        unit = html.escape(str(item.get("unit", "")))
        status = str(item.get("status", "normal")).lower()
        thresh = item.get("threshold")
        thresh_str = html.escape(str(thresh)) if thresh is not None else "—"

        if status == "critical":
            st_color = "#b91c1c"
            st_bg = "#fef2f2"
        elif status == "warning":
            st_color = "#b45309"
            st_bg = "#fffbeb"
        else:
            st_color = "#047857"
            st_bg = "#ecfdf5"

        sensor_rows_html += (
            "<tr>"
            f'<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#1e293b;font-size:13px;">{label}</td>'
            f'<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-family:monospace;color:#0f172a;font-size:13px;font-weight:600;">{val} {unit}</td>'
            f'<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-family:monospace;color:#64748b;font-size:12px;">{thresh_str}</td>'
            f'<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;">'
            f'<span style="display:inline-block;padding:2px 8px;border-radius:4px;background:{st_bg};color:{st_color};font-size:11px;font-weight:600;text-transform:uppercase;">{html.escape(status)}</span>'
            "</td>"
            "</tr>"
        )
        sensor_rows_txt.append(f"  - {item.get('label')}: {item.get('value')} {item.get('unit', '')} [{status.upper()}]")

    if not sensor_rows_html:
        sensor_rows_html = (
            '<tr><td colspan="4" style="padding:10px 12px;color:#64748b;font-size:12px;">'
            "No live sensor readings attached."
            "</td></tr>"
        )

    abnormal_list_html = "".join(
        f'<li style="margin-bottom:4px;color:#334155;font-size:13px;">{html.escape(d)}</li>'
        for d in payload.abnormal_details
    ) or f'<li style="color:#334155;font-size:13px;">{html.escape(payload.condition_summary)}</li>'

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:24px;background-color:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <div style="height:4px;background:{accent_bar};"></div>
    <div style="padding:24px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:16px;">
        <tr>
          <td>
            <div style="font-size:12px;color:#64748b;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;">PredictX Equipment Monitoring</div>
            <h1 style="margin:4px 0 0;font-size:18px;font-weight:700;color:#0f172a;">{html.escape(header_title)}</h1>
          </td>
          <td align="right" valign="top">
            <span style="display:inline-block;padding:4px 10px;border-radius:4px;background:{badge_bg};color:{badge_fg};border:1px solid {badge_border};font-size:11px;font-weight:700;letter-spacing:0.04em;">
              {html.escape(sev_upper)}
            </span>
          </td>
        </tr>
      </table>

      <p style="margin:0 0 16px;font-size:13px;color:#334155;line-height:1.5;">
        {greeting} Automated monitoring detected an equipment state change requiring attention.
      </p>

      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;margin-bottom:18px;">
        <tr>
          <td style="padding:12px 14px;border-bottom:1px solid #e2e8f0;width:50%;">
            <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Equipment</div>
            <div style="font-size:14px;font-weight:600;color:#0f172a;margin-top:2px;">{html.escape(payload.equipment_name)} ({html.escape(payload.equipment_id)})</div>
          </td>
          <td style="padding:12px 14px;border-bottom:1px solid #e2e8f0;width:50%;">
            <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Type &amp; Location</div>
            <div style="font-size:13px;color:#334155;margin-top:2px;">{html.escape(payload.equipment_type)} · {html.escape(payload.location)}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:12px 14px;border-bottom:1px solid #e2e8f0;">
            <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Failure Probability</div>
            <div style="font-size:15px;font-weight:700;font-family:monospace;color:{badge_fg};margin-top:2px;">{prob_text}</div>
          </td>
          <td style="padding:12px 14px;border-bottom:1px solid #e2e8f0;">
            <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Health Score</div>
            <div style="font-size:15px;font-weight:700;font-family:monospace;color:#0f172a;margin-top:2px;">{health_text}</div>
          </td>
        </tr>
        <tr>
          <td colspan="2" style="padding:10px 14px;">
            <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Detection Timestamp (UTC)</div>
            <div style="font-size:12px;font-family:monospace;color:#334155;margin-top:2px;">{html.escape(payload.detected_at)}</div>
          </td>
        </tr>
      </table>

      <div style="margin-bottom:18px;">
        <div style="font-size:12px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:0.03em;margin-bottom:6px;">Detected Condition</div>
        <div style="padding:10px 14px;background:{badge_bg};border:1px solid {badge_border};border-radius:6px;margin-bottom:8px;font-size:13px;font-weight:600;color:{badge_fg};">
          {html.escape(payload.condition_summary)}
        </div>
        <ul style="margin:6px 0 0 18px;padding:0;">
          {abnormal_list_html}
        </ul>
      </div>

      <div style="margin-bottom:18px;">
        <div style="font-size:12px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:0.03em;margin-bottom:8px;">Current Sensor Readings</div>
        <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:6px;border-collapse:collapse;">
          <thead>
            <tr style="background:#f8fafc;">
              <th align="left" style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#64748b;text-transform:uppercase;">Parameter</th>
              <th align="left" style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#64748b;text-transform:uppercase;">Reading</th>
              <th align="left" style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#64748b;text-transform:uppercase;">Crit Limit</th>
              <th align="left" style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#64748b;text-transform:uppercase;">Status</th>
            </tr>
          </thead>
          <tbody>
            {sensor_rows_html}
          </tbody>
        </table>
      </div>

      <div style="margin-bottom:22px;padding:12px 14px;background:#f8fafc;border-left:3px solid {accent_bar};border-radius:4px;">
        <div style="font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;margin-bottom:4px;">Recommended Immediate Action</div>
        <div style="font-size:13px;color:#0f172a;line-height:1.5;">{html.escape(payload.recommended_action)}</div>
      </div>

      <div style="text-align:left;">
        <a href="{html.escape(payload.dashboard_url)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;border-radius:6px;">
          Open Equipment Dashboard
        </a>
      </div>
    </div>

    <div style="padding:12px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      PredictX Automated Predictive Maintenance Alerting · Do not reply directly to this message.
    </div>
  </div>
</body>
</html>"""

    text_body = "\n".join([
        f"{header_title} [{sev_upper}]",
        f"Equipment: {payload.equipment_name} ({payload.equipment_id})",
        f"Type / Location: {payload.equipment_type} · {payload.location}",
        f"Detected Condition: {payload.condition_summary}",
        f"Health Score: {health_text} | Failure Probability: {prob_text}",
        f"Timestamp (UTC): {payload.detected_at}",
        "",
        "Details:",
        *[f"  * {d}" for d in (payload.abnormal_details or [payload.condition_summary])],
        "",
        "Current Sensor Readings:",
        *(sensor_rows_txt or ["  (none)"]),
        "",
        f"Recommended Immediate Action: {payload.recommended_action}",
        f"Dashboard Link: {payload.dashboard_url}",
    ])

    return subject, text_body, html_body


def _is_transient_smtp_error(exc: Exception) -> bool:
    if isinstance(exc, smtplib.SMTPResponseException):
        # 4xx are temporary server/rate errors; 5xx (e.g. 535 auth failure) are permanent.
        return 400 <= exc.smtp_code < 500
    if isinstance(exc, (smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError, TimeoutError)):
        return True
    # Note: smtplib.SMTPException inherits from OSError in Python stdlib; only retry non-SMTP OSErrors.
    if isinstance(exc, OSError) and not isinstance(exc, smtplib.SMTPException):
        return True
    return False


def send_smtp_email(
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str,
    settings: Optional[SmtpSettings] = None,
) -> EmailSendResult:
    """
    Sends an HTML+plaintext email via configured SMTP with retries for transient failures.
    Never raises exceptions to callers; always returns EmailSendResult.
    """
    cfg = settings or load_smtp_settings()
    if not cfg.is_configured:
        msg = "SMTP is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD, and SMTP_FROM_EMAIL in backend/.env."
        logger.warning("Skipping email to %s: %s", to_email, msg)
        return EmailSendResult(success=False, attempts=0, error_message=msg)

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = formataddr((cfg.from_name, cfg.from_email))
    msg["To"] = to_email
    msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    last_error: Optional[str] = None
    for attempt in range(1, cfg.max_retries + 1):
        try:
            context = ssl.create_default_context()
            if cfg.use_ssl:
                with smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=cfg.timeout_seconds, context=context) as server:
                    if cfg.username and cfg.password:
                        server.login(cfg.username, cfg.password)
                    server.sendmail(cfg.from_email, [to_email], msg.as_string())
            else:
                with smtplib.SMTP(cfg.host, cfg.port, timeout=cfg.timeout_seconds) as server:
                    server.ehlo()
                    if cfg.use_tls:
                        server.starttls(context=context)
                        server.ehlo()
                    if cfg.username and cfg.password:
                        server.login(cfg.username, cfg.password)
                    server.sendmail(cfg.from_email, [to_email], msg.as_string())

            logger.info("Sent alert email to %s (attempt %d/%d): %s", to_email, attempt, cfg.max_retries, subject)
            return EmailSendResult(success=True, attempts=attempt)

        except Exception as exc:
            last_error = f"{type(exc).__name__}: {exc}"
            logger.warning(
                "SMTP attempt %d/%d to %s failed: %s",
                attempt,
                cfg.max_retries,
                to_email,
                last_error,
            )
            if attempt < cfg.max_retries and _is_transient_smtp_error(exc):
                time.sleep(0.5 * (2 ** (attempt - 1)))
                continue
            break

    logger.error("Failed to deliver email to %s after attempts: %s", to_email, last_error)
    return EmailSendResult(success=False, attempts=attempt, error_message=last_error)
