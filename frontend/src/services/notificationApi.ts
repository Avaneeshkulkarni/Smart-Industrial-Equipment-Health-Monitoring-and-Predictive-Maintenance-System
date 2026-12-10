const API = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api';

export interface AlertRecipient {
  id: number;
  equipmentId: string;
  name: string;
  email: string;
  role: string | null;
  isActive: boolean;
  notifyOnRecovery: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AlertRecipientCreatePayload {
  equipmentId: string;
  name: string;
  email: string;
  role?: string | null;
  isActive?: boolean;
  notifyOnRecovery?: boolean;
}

export interface AlertRecipientUpdatePayload {
  name?: string;
  email?: string;
  role?: string | null;
  isActive?: boolean;
  notifyOnRecovery?: boolean;
}

export interface EmailNotificationLog {
  id: number;
  equipmentId: string;
  equipmentName: string;
  recipientName: string | null;
  recipientEmail: string;
  notificationType: 'critical_alert' | 'recovery' | 'test' | string;
  severity: 'critical' | 'resolved' | 'info' | string;
  conditionSummary: string;
  failureProbability: number | null;
  subject: string;
  status: 'sent' | 'failed' | 'skipped' | string;
  attempts: number;
  errorMessage: string | null;
  sensorSnapshot: Record<string, unknown> | null;
  createdAt: string;
}

export interface SmtpConfigStatus {
  configured: boolean;
  smtpHost: string;
  smtpPort: number;
  useTls: boolean;
  useSsl: boolean;
  fromEmailMasked: string | null;
  maxRetries: number;
}

export interface EquipmentAlertState {
  equipmentId: string;
  activeState: 'normal' | 'critical' | string;
  lastConditionKey: string | null;
  lastSeverity: string | null;
  lastNotifiedAt: string | null;
  resolvedAt: string | null;
  updatedAt: string;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === 'string') return body.detail;
    if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
      return String(body.detail[0].msg);
    }
  } catch {
    // Ignore non-JSON bodies
  }
  return `${fallback} (${res.status})`;
}

export async function fetchSmtpConfigStatus(): Promise<SmtpConfigStatus> {
  const res = await fetch(`${API}/notifications/config-status`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to fetch SMTP status'));
  return res.json();
}

export async function fetchRecipients(equipmentId?: string): Promise<AlertRecipient[]> {
  const qs = equipmentId ? `?equipmentId=${encodeURIComponent(equipmentId)}` : '';
  const res = await fetch(`${API}/notifications/recipients${qs}`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to fetch recipients'));
  return res.json();
}

export async function createRecipient(
  payload: AlertRecipientCreatePayload
): Promise<AlertRecipient> {
  const res = await fetch(`${API}/notifications/recipients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to add recipient'));
  return res.json();
}

export async function updateRecipient(
  id: number,
  payload: AlertRecipientUpdatePayload
): Promise<AlertRecipient> {
  const res = await fetch(`${API}/notifications/recipients/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update recipient'));
  return res.json();
}

export async function deleteRecipient(id: number): Promise<void> {
  const res = await fetch(`${API}/notifications/recipients/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to remove recipient'));
}

export async function fetchNotificationLogs(filters?: {
  equipmentId?: string;
  status?: string;
  limit?: number;
}): Promise<EmailNotificationLog[]> {
  const params = new URLSearchParams();
  if (filters?.equipmentId) params.set('equipmentId', filters.equipmentId);
  if (filters?.status) params.set('status', filters.status);
  if (filters?.limit) params.set('limit', String(filters.limit));
  const qs = params.toString();
  const res = await fetch(`${API}/notifications/logs${qs ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to fetch notification logs'));
  return res.json();
}

export async function fetchAlertStates(): Promise<EquipmentAlertState[]> {
  const res = await fetch(`${API}/notifications/states`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to fetch alert states'));
  return res.json();
}

export async function sendTestEmail(
  email: string,
  equipmentId?: string
): Promise<{ success: boolean; attempts: number; errorMessage: string | null }> {
  const res = await fetch(`${API}/notifications/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, equipmentId: equipmentId || null }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to send test email'));
  return res.json();
}

export async function evaluateEquipmentAlerts(equipmentId: string): Promise<Record<string, unknown>> {
  const res = await fetch(`${API}/notifications/evaluate/${encodeURIComponent(equipmentId)}`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to evaluate equipment'));
  return res.json();
}
