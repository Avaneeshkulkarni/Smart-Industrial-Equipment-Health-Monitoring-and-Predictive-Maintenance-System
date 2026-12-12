import React, { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit2,
  Info,
  Mail,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { fetchEquipment } from '../services/equipmentApi';
import {
  createRecipient,
  deleteRecipient,
  fetchAlertStates,
  fetchNotificationLogs,
  fetchRecipients,
  fetchSmtpConfigStatus,
  sendTestEmail,
  updateRecipient,
  type AlertRecipient,
} from '../services/notificationApi';
import { formatTimestampUtc, parseSensorTimestamp } from '../utils/chartData';
import { sanitizeErrorMessage } from '../utils/errorSanitizer';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/Table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../components/ui/Dialog';
import { EmptyState, ErrorState, SkeletonCard } from '../components/shared/Feedback';

const ALL_VALUE = '__all__';
const LOG_LIMIT = 100;

const ROLE_OPTIONS = [
  'Maintenance Engineer',
  'Plant Manager',
  'Safety Officer',
  'Operations Lead',
  'Technician',
];

// Matches backend/app/schemas/notification.py EMAIL_REGEX & structural rules
const EMAIL_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

function validateEmail(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return 'Email address is required.';
  if (cleaned.length < 3 || cleaned.length > 254) {
    return 'Email address must be between 3 and 254 characters.';
  }
  if (!EMAIL_REGEX.test(cleaned)) {
    return 'Enter a valid email address (for example, name@company.com).';
  }
  const parts = cleaned.split('@');
  if (parts.length !== 2) return 'Enter a valid email address.';
  const [local, domain] = parts;
  if (!local || local.length > 64 || cleaned.includes('..') || domain.startsWith('-') || domain.endsWith('-')) {
    return 'Enter a valid email address.';
  }
  return null;
}

function formatLogTimestamp(raw: string | null | undefined): string {
  if (!raw) return '—';
  const parsed = parseSensorTimestamp(raw);
  if (!parsed.ok) return raw;
  return `${formatTimestampUtc(parsed.ms)}${parsed.timezoneAssumedUtc ? ' (naive UTC)' : ''}`;
}

export function AlertSettings(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const initialEquipment = searchParams.get('equipmentId') ?? '';
  const queryClient = useQueryClient();

  const [equipmentFilter, setEquipmentFilter] = useState<string>(initialEquipment || ALL_VALUE);
  const [logStatusFilter, setLogStatusFilter] = useState<string>(ALL_VALUE);

  // Add recipient form (preserved on failed submission)
  const [formEquipId, setFormEquipId] = useState<string>(initialEquipment);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formRole, setFormRole] = useState('Maintenance Engineer');
  const [formRecovery, setFormRecovery] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Edit recipient state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [rowToggleError, setRowToggleError] = useState<string | null>(null);
  const [pendingToggleIds, setPendingToggleIds] = useState<Record<number, boolean>>({});

  // Accessible delete confirmation dialog
  const [deleteTarget, setDeleteTarget] = useState<AlertRecipient | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Test email state
  const [testEmail, setTestEmail] = useState('');
  const [testFeedback, setTestFeedback] = useState<{
    tone: 'accepted' | 'failed' | 'unconfirmed';
    text: string;
  } | null>(null);

  const activeEquipQuery = equipmentFilter === ALL_VALUE ? undefined : equipmentFilter;
  const activeStatusQuery = logStatusFilter === ALL_VALUE ? undefined : logStatusFilter;

  const { data: equipment = [] } = useQuery({
    queryKey: ['equipment'],
    queryFn: ({ signal }) => fetchEquipment(undefined, signal),
  });

  const {
    data: smtpStatus,
    isLoading: smtpLoading,
    error: smtpError,
  } = useQuery({
    queryKey: ['smtpStatus'],
    queryFn: ({ signal }) => fetchSmtpConfigStatus(signal),
  });

  const {
    data: recipients = [],
    isLoading: recLoading,
    error: recError,
    refetch: refetchRecipients,
  } = useQuery({
    queryKey: ['alertRecipients', equipmentFilter],
    queryFn: ({ signal }) => fetchRecipients(activeEquipQuery, signal),
  });

  const {
    data: logs = [],
    isLoading: logsLoading,
    isFetching: logsFetching,
    error: logsError,
    refetch: refetchLogs,
  } = useQuery({
    queryKey: ['notificationLogs', equipmentFilter, logStatusFilter],
    queryFn: ({ signal }) =>
      fetchNotificationLogs(
        {
          equipmentId: activeEquipQuery,
          status: activeStatusQuery,
          limit: LOG_LIMIT,
        },
        signal,
      ),
    refetchInterval: 10_000,
  });

  const { data: alertStates = [] } = useQuery({
    queryKey: ['alertStates'],
    queryFn: ({ signal }) => fetchAlertStates(signal),
    refetchInterval: 10_000,
  });

  const stateByEquip = useMemo(() => {
    const map = new Map<string, string>();
    for (const st of alertStates) {
      map.set(st.equipmentId, st.activeState);
    }
    return map;
  }, [alertStates]);

  const equipById = useMemo(() => {
    const map = new Map<string, { name: string; type: string }>();
    for (const eq of equipment) {
      map.set(eq.id, { name: eq.name, type: eq.type });
    }
    return map;
  }, [equipment]);

  const effectiveAddEquipId = formEquipId || (activeEquipQuery ?? equipment[0]?.id ?? '');

  const addMutation = useMutation({
    mutationFn: createRecipient,
    retry: false,
    onSuccess: (created) => {
      setFormName('');
      setFormEmail('');
      setFormError(null);
      setFormSuccess(`Added ${created.name} (${created.email}) for ${created.equipmentId}.`);
      queryClient.invalidateQueries({ queryKey: ['alertRecipients'] });
    },
    onError: (err: Error) => {
      setFormSuccess(null);
      setFormError(sanitizeErrorMessage(err, 'Failed to add recipient.'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Parameters<typeof updateRecipient>[1] }) =>
      updateRecipient(id, payload),
    retry: false,
    onMutate: ({ id }) => {
      setRowToggleError(null);
      setPendingToggleIds((prev) => ({ ...prev, [id]: true }));
    },
    onSuccess: () => {
      setEditingId(null);
      setEditError(null);
      queryClient.invalidateQueries({ queryKey: ['alertRecipients'] });
    },
    onError: (err: Error) => {
      const safeMsg = sanitizeErrorMessage(err, 'Failed to update recipient.');
      setRowToggleError(safeMsg);
      setEditError(safeMsg);
    },
    onSettled: (_data, _err, vars) => {
      setPendingToggleIds((prev) => {
        const copy = { ...prev };
        delete copy[vars.id];
        return copy;
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteRecipient,
    retry: false,
    onSuccess: () => {
      setDeleteError(null);
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ['alertRecipients'] });
    },
    onError: (err: Error) => {
      setDeleteError(sanitizeErrorMessage(err, 'Failed to remove recipient.'));
    },
  });

  const testMutation = useMutation({
    mutationFn: ({ email, eqId }: { email: string; eqId?: string }) => sendTestEmail(email, eqId),
    retry: false, // Never auto-resend potentially dispatched emails on network timeout/failure
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['notificationLogs'] });
      if (res.success) {
        setTestFeedback({
          tone: 'accepted',
          text: `Test email accepted by SMTP server (${res.attempts} attempt${res.attempts === 1 ? '' : 's'}). Mailbox receipt cannot be independently verified from this UI.`,
        });
      } else {
        const safeErr = res.errorMessage
          ? sanitizeErrorMessage(res.errorMessage, 'SMTP delivery failed.')
          : null;
        setTestFeedback({
          tone: 'failed',
          text: safeErr
            ? `SMTP send failed (${res.attempts} attempt${res.attempts === 1 ? '' : 's'}): ${safeErr}`
            : `SMTP send failed after ${res.attempts} attempt(s).`,
        });
      }
    },
    onError: (err: Error) => {
      setTestFeedback({
        tone: 'unconfirmed',
        text: `Test request interrupted (${sanitizeErrorMessage(err, 'network or timeout error')}). Outcome is unconfirmed — inspect the notification log before retrying to avoid duplicate emails.`,
      });
    },
  });

  function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (addMutation.isPending) return;
    setFormError(null);
    setFormSuccess(null);

    if (!effectiveAddEquipId) {
      setFormError('Please select a target equipment item.');
      return;
    }
    const cleanName = formName.trim();
    if (!cleanName || cleanName.length > 120) {
      setFormError('Recipient name is required (1–120 characters).');
      return;
    }
    const emailErr = validateEmail(formEmail);
    if (emailErr) {
      setFormError(emailErr);
      return;
    }
    const normalizedEmail = formEmail.trim().toLowerCase();
    const localDuplicate = recipients.find(
      (r) => r.equipmentId === effectiveAddEquipId && r.email.toLowerCase() === normalizedEmail,
    );
    if (localDuplicate) {
      setFormError(
        `Recipient '${normalizedEmail}' is already registered for ${effectiveAddEquipId}.`,
      );
      return;
    }

    addMutation.mutate({
      equipmentId: effectiveAddEquipId,
      name: cleanName,
      email: normalizedEmail,
      role: formRole.trim() || null,
      isActive: true,
      notifyOnRecovery: formRecovery,
    });
  }

  function startEdit(rec: AlertRecipient) {
    setEditingId(rec.id);
    setEditName(rec.name);
    setEditEmail(rec.email);
    setEditRole(rec.role ?? '');
    setEditError(null);
  }

  function saveEdit(rec: AlertRecipient) {
    if (pendingToggleIds[rec.id]) return;
    setEditError(null);
    const cleanName = editName.trim();
    if (!cleanName || cleanName.length > 120) {
      setEditError('Recipient name cannot be blank.');
      return;
    }
    const emailErr = validateEmail(editEmail);
    if (emailErr) {
      setEditError(emailErr);
      return;
    }
    const normalizedEmail = editEmail.trim().toLowerCase();
    const duplicateOther = recipients.find(
      (other) =>
        other.id !== rec.id &&
        other.equipmentId === rec.equipmentId &&
        other.email.toLowerCase() === normalizedEmail,
    );
    if (duplicateOther) {
      setEditError(`Recipient '${normalizedEmail}' is already registered for ${rec.equipmentId}.`);
      return;
    }

    updateMutation.mutate({
      id: rec.id,
      payload: {
        name: cleanName,
        email: normalizedEmail,
        role: editRole.trim() || null,
      },
    });
  }

  function handleSendTest(e: React.FormEvent) {
    e.preventDefault();
    if (testMutation.isPending || smtpStatus?.configured === false) return;
    setTestFeedback(null);
    const emailErr = validateEmail(testEmail);
    if (emailErr) {
      setTestFeedback({ tone: 'failed', text: emailErr });
      return;
    }
    testMutation.mutate({
      email: testEmail.trim().toLowerCase(),
      eqId: activeEquipQuery,
    });
  }

  const smtpConfiguredLabel = smtpError
    ? 'Status unavailable'
    : smtpLoading || !smtpStatus
    ? 'Checking status…'
    : smtpStatus.configured
    ? 'Configured (reachability unverified until tested)'
    : 'Not configured';

  const testDisabled =
    testMutation.isPending || smtpStatus?.configured === false || smtpLoading;

  return (
    <div className="space-y-6">
      {/* Equipment Scope Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-[var(--text-secondary)]">
          Manage equipment alert subscriptions, SMTP verification tests, and recent delivery logs.
        </p>

        <div className="w-full sm:w-[260px]">
          <Select
            value={equipmentFilter}
            onValueChange={(val) => {
              setEquipmentFilter(val);
              if (val !== ALL_VALUE) setFormEquipId(val);
            }}
          >
            <SelectTrigger id="alert-equip-filter" aria-label="Filter notifications by equipment">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>
                All equipment ({equipment.length})
              </SelectItem>
              {equipment.map((eq) => (
                <SelectItem key={eq.id} value={eq.id}>
                  {eq.id} · {eq.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Top Row: Add Recipient Card (left) + Test Email Delivery Card (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <Card className="p-5 lg:col-span-7 space-y-4">
          <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
            Add recipient
          </h2>

          <form onSubmit={handleAddSubmit} className="space-y-4" noValidate>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="add-recipient-equipment"
                  className="block text-[13px] font-medium text-[var(--text-primary)]"
                >
                  Equipment
                </label>
                <Select
                  value={effectiveAddEquipId}
                  onValueChange={(val) => setFormEquipId(val)}
                  disabled={equipment.length === 0}
                >
                  <SelectTrigger
                    id="add-recipient-equipment"
                    aria-label="Select equipment for new recipient"
                  >
                    <SelectValue placeholder="Select equipment" />
                  </SelectTrigger>
                  <SelectContent>
                    {equipment.map((eq) => (
                      <SelectItem key={eq.id} value={eq.id}>
                        {eq.id} · {eq.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="add-recipient-name"
                  className="block text-[13px] font-medium text-[var(--text-primary)]"
                >
                  Name
                </label>
                <Input
                  id="add-recipient-name"
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Recipient name"
                  maxLength={120}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="add-recipient-email"
                  className="block text-[13px] font-medium text-[var(--text-primary)]"
                >
                  Email address
                </label>
                <Input
                  id="add-recipient-email"
                  type="email"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="name@company.com"
                  maxLength={254}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="add-recipient-role"
                  className="block text-[13px] font-medium text-[var(--text-primary)]"
                >
                  Role
                </label>
                <Select value={formRole} onValueChange={setFormRole}>
                  <SelectTrigger id="add-recipient-role" aria-label="Select recipient role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLE_OPTIONS.map((role) => (
                      <SelectItem key={role} value={role}>
                        {role}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                id="add-recipient-recovery"
                type="checkbox"
                checked={formRecovery}
                onChange={(e) => setFormRecovery(e.target.checked)}
                className="h-4 w-4 rounded border-[var(--border-input)] accent-[var(--btn-primary-bg)]"
              />
              <label
                htmlFor="add-recipient-recovery"
                className="text-[13px] text-[var(--text-primary)] cursor-pointer"
              >
                Include recovery notifications
              </label>
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] text-[var(--status-critical-text)] flex items-start gap-2"
              >
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div
                role="status"
                className="rounded-[8px] border border-[var(--status-healthy-border)] bg-[var(--status-healthy-surface)] px-3 py-2 text-[12px] text-[var(--status-healthy-text)] flex items-start gap-2"
              >
                <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{formSuccess}</span>
              </div>
            )}

            <Button type="submit" variant="primary" disabled={addMutation.isPending}>
              <Plus size={14} aria-hidden="true" />
              <span>{addMutation.isPending ? 'Adding recipient…' : 'Add recipient'}</span>
            </Button>
          </form>
        </Card>

        <Card className="p-5 lg:col-span-5 space-y-4">
          <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
            Test email delivery
          </h2>

          <form onSubmit={handleSendTest} className="space-y-3" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="test-email-input"
                className="block text-[13px] font-medium text-[var(--text-primary)]"
              >
                Email address
              </label>
              <Input
                id="test-email-input"
                type="email"
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
                placeholder="name@company.com"
                disabled={smtpStatus?.configured === false}
              />
            </div>

            <Button type="submit" variant="secondary" disabled={testDisabled}>
              <Send size={14} aria-hidden="true" />
              <span>{testMutation.isPending ? 'Sending test…' : 'Send test email'}</span>
            </Button>
          </form>

          {testFeedback && (
            <div
              role="status"
              className={`rounded-[8px] border px-3 py-2.5 text-[12px] flex items-start gap-2 ${
                testFeedback.tone === 'accepted'
                  ? 'border-[var(--status-healthy-border)] bg-[var(--status-healthy-surface)] text-[var(--status-healthy-text)]'
                  : testFeedback.tone === 'unconfirmed'
                  ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]'
                  : 'border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]'
              }`}
            >
              {testFeedback.tone === 'accepted' ? (
                <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              )}
              <span>{testFeedback.text}</span>
            </div>
          )}

          <div className="border-t border-[var(--border-default)] pt-3 space-y-1.5">
            <p className="text-[12px] text-[var(--text-secondary)]">SMTP configuration status</p>
            <p className="text-[14px] font-semibold text-[var(--text-primary)]">
              {smtpConfiguredLabel}
            </p>
            {smtpError ? (
              <p className="text-[12px] text-[var(--status-critical-text)]">
                Unable to load SMTP configuration status from backend.
              </p>
            ) : smtpStatus ? (
              <p className="text-[12px] font-mono text-[var(--text-secondary)]">
                {smtpStatus.smtpHost || 'No host configured'}
                {smtpStatus.smtpPort ? `:${smtpStatus.smtpPort}` : ''} ·{' '}
                {smtpStatus.useSsl ? 'SSL' : smtpStatus.useTls ? 'STARTTLS' : 'Plain'}
                {smtpStatus.fromEmailMasked ? ` · From ${smtpStatus.fromEmailMasked}` : ''}
                {typeof smtpStatus.maxRetries === 'number'
                  ? ` · Max retries ${smtpStatus.maxRetries}`
                  : ''}
              </p>
            ) : null}
            {smtpStatus && !smtpStatus.configured && (
              <p className="text-[12px] text-[var(--status-warning-text)]">
                Backend SMTP settings are not configured. Outbound test email sending is disabled.
              </p>
            )}
          </div>
        </Card>
      </div>

      {/* Configured Recipients Table */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Configured recipients ({recipients.length})
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Equipment-specific subscriptions, recovery preferences, and active states.
            </p>
          </div>
          {editError && (
            <p role="alert" className="text-[12px] text-[var(--status-critical-text)]">
              {editError}
            </p>
          )}
        </div>

        {rowToggleError && !editError && (
          <div
            role="alert"
            className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] text-[var(--status-critical-text)]"
          >
            Failed to update recipient setting: {rowToggleError}
          </div>
        )}

        {recLoading ? (
          <SkeletonCard className="h-36" />
        ) : recError ? (
          <ErrorState error={recError} onRetry={() => refetchRecipients()} />
        ) : recipients.length === 0 ? (
          <EmptyState
            icon={Mail}
            title="No recipients configured"
            description="No alert recipients are registered for the selected equipment scope."
          />
        ) : (
          <TableContainer>
            <Table aria-label="Configured email alert recipients">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Equipment</TableHead>
                  <TableHead>Alert state</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Recovery</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recipients.map((rec) => {
                  const eqInfo = equipById.get(rec.equipmentId);
                  const alertState = stateByEquip.get(rec.equipmentId) ?? 'normal';
                  const isEditing = editingId === rec.id;
                  const rowBusy = Boolean(pendingToggleIds[rec.id]);

                  return (
                    <TableRow key={rec.id}>
                      <TableCell>
                        <Link
                          to={`/equipment/${encodeURIComponent(rec.equipmentId)}`}
                          className="font-mono text-[13px] font-medium text-[var(--text-primary)] hover:underline block"
                        >
                          {rec.equipmentId}
                        </Link>
                        {eqInfo?.name && (
                          <span className="text-[12px] text-[var(--text-secondary)]">
                            {eqInfo.name}
                          </span>
                        )}
                      </TableCell>

                      <TableCell>
                        <span
                          className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[11px] font-medium capitalize ${
                            alertState === 'critical'
                              ? 'border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]'
                              : 'border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {alertState === 'critical' && <ShieldAlert size={11} aria-hidden="true" />}
                          {alertState}
                        </span>
                      </TableCell>

                      <TableCell>
                        {isEditing ? (
                          <Input
                            aria-label={`Edit name for ${rec.email}`}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="h-8 w-36 text-[12px]"
                          />
                        ) : (
                          <span className="font-medium text-[var(--text-primary)]">{rec.name}</span>
                        )}
                      </TableCell>

                      <TableCell className="font-mono text-[12px]">
                        {isEditing ? (
                          <Input
                            aria-label={`Edit email for ${rec.name}`}
                            type="email"
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            className="h-8 w-44 text-[12px]"
                          />
                        ) : (
                          <span>{rec.email}</span>
                        )}
                      </TableCell>

                      <TableCell className="text-[12px] text-[var(--text-secondary)]">
                        {isEditing ? (
                          <Input
                            aria-label={`Edit role for ${rec.name}`}
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value)}
                            className="h-8 w-36 text-[12px]"
                          />
                        ) : (
                          <span>{rec.role || '—'}</span>
                        )}
                      </TableCell>

                      <TableCell>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={rowBusy}
                          aria-pressed={rec.notifyOnRecovery}
                          aria-label={`Toggle recovery notifications for ${rec.name}`}
                          onClick={() =>
                            updateMutation.mutate({
                              id: rec.id,
                              payload: { notifyOnRecovery: !rec.notifyOnRecovery },
                            })
                          }
                          className="h-7 px-2 text-[11px]"
                        >
                          {rec.notifyOnRecovery ? 'Enabled' : 'Off'}
                        </Button>
                      </TableCell>

                      <TableCell>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={rowBusy}
                          aria-pressed={rec.isActive}
                          aria-label={`Toggle active status for ${rec.name}`}
                          onClick={() =>
                            updateMutation.mutate({
                              id: rec.id,
                              payload: { isActive: !rec.isActive },
                            })
                          }
                          className={`h-7 px-2 text-[11px] ${
                            rec.isActive
                              ? 'text-[var(--status-healthy-text)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {rec.isActive ? 'Active' : 'Paused'}
                        </Button>
                      </TableCell>

                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          {isEditing ? (
                            <>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={rowBusy}
                                onClick={() => saveEdit(rec)}
                                aria-label={`Save changes for ${rec.name}`}
                                className="h-8 w-8 p-0 text-[var(--status-healthy-text)]"
                              >
                                <Check size={14} aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingId(null);
                                  setEditError(null);
                                }}
                                aria-label={`Cancel editing ${rec.name}`}
                                className="h-8 w-8 p-0"
                              >
                                <X size={14} aria-hidden="true" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => startEdit(rec)}
                                aria-label={`Edit ${rec.name}`}
                                className="h-8 w-8 p-0"
                              >
                                <Edit2 size={14} aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={(e) => {
                                  deleteTriggerRef.current = e.currentTarget;
                                  setDeleteError(null);
                                  setDeleteTarget(rec);
                                }}
                                aria-label={`Remove ${rec.name}`}
                                className="h-8 w-8 p-0 text-[var(--status-critical-text)]"
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Card>

      {/* Notification Log */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Notification log
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5 mt-0.5">
              <Info size={12} aria-hidden="true" />
              <span>
                Showing up to {LOG_LIMIT} most recent backend events (older notification history may exist).
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="w-40">
              <Select value={logStatusFilter} onValueChange={setLogStatusFilter}>
                <SelectTrigger aria-label="Filter notification log by delivery status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>All statuses</SelectItem>
                  <SelectItem value="sent">Accepted (sent)</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                  <SelectItem value="skipped">Skipped</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => refetchLogs()}
              aria-label="Refresh notification log"
            >
              <RefreshCw
                size={13}
                className={logsFetching ? 'animate-spin' : ''}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </div>
        </div>

        {logsLoading ? (
          <SkeletonCard className="h-36" />
        ) : logsError ? (
          <ErrorState error={logsError} onRetry={() => refetchLogs()} />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={Mail}
            title="No notification events"
            description="No notification events match the active equipment or status filter."
          />
        ) : (
          <TableContainer className="max-h-[400px] overflow-y-auto">
            <Table aria-label="Email notification delivery log">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Recorded (UTC)</TableHead>
                  <TableHead>Equipment</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Subject / Summary</TableHead>
                  <TableHead>Outcome</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-[12px] text-[var(--text-secondary)] whitespace-nowrap">
                      {formatLogTimestamp(log.createdAt)}
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-[12px] font-medium block">
                        {log.equipmentId}
                      </span>
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        {log.equipmentName}
                      </span>
                    </TableCell>
                    <TableCell>
                      {log.recipientName && (
                        <span className="font-medium block text-[13px]">{log.recipientName}</span>
                      )}
                      <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                        {log.recipientEmail}
                      </span>
                    </TableCell>
                    <TableCell className="text-[12px] capitalize">
                      {log.notificationType.replace(/_/g, ' ')}
                    </TableCell>
                    <TableCell className="max-w-xs">
                      <p className="text-[13px] truncate" title={log.subject}>
                        {log.subject || log.conditionSummary}
                      </p>
                      {log.errorMessage && (() => {
                        const safeLogErr = sanitizeErrorMessage(log.errorMessage, 'SMTP delivery error');
                        return (
                          <p
                            className="text-[11px] text-[var(--status-critical-text)] truncate mt-0.5"
                            title={safeLogErr}
                          >
                            {safeLogErr}
                          </p>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {log.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--status-healthy-text)]">
                          <CheckCircle2 size={13} aria-hidden="true" />
                          <span>Sent ({log.attempts})</span>
                        </span>
                      ) : log.status === 'skipped' ? (
                        <span className="text-[12px] text-[var(--text-secondary)]">Skipped</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--status-critical-text)]">
                          <XCircle size={13} aria-hidden="true" />
                          <span>Failed ({log.attempts})</span>
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Card>

      {/* Accessible Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteError(null);
            window.setTimeout(() => deleteTriggerRef.current?.focus(), 0);
          }
        }}
      >
        <DialogContent>
          <DialogTitle>Remove alert recipient</DialogTitle>
          <DialogDescription className="mt-2">
            Are you sure you want to remove{' '}
            <strong className="text-[var(--text-primary)]">{deleteTarget?.name}</strong> (
            <span className="font-mono">{deleteTarget?.email}</span>) from alerts for{' '}
            <strong className="font-mono text-[var(--text-primary)]">
              {deleteTarget?.equipmentId}
            </strong>
            ? They will no longer receive critical or recovery emails for this equipment.
          </DialogDescription>

          {deleteError && (
            <p
              role="alert"
              className="mt-3 rounded-[6px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] text-[var(--status-critical-text)]"
            >
              Failed to remove recipient: {deleteError}
            </p>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={deleteMutation.isPending}
              onClick={() => {
                setDeleteTarget(null);
                window.setTimeout(() => deleteTriggerRef.current?.focus(), 0);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (deleteTarget && !deleteMutation.isPending) {
                  deleteMutation.mutate(deleteTarget.id);
                }
              }}
            >
              {deleteMutation.isPending ? 'Removing…' : 'Confirm removal'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default AlertSettings;
