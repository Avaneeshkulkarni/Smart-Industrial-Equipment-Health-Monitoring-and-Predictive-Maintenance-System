import React, { useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Mail,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldAlert,
} from 'lucide-react';
import { clsx } from 'clsx';
import { fetchEquipment } from '../services/equipmentApi';
import {
  fetchSmtpConfigStatus,
  fetchRecipients,
  createRecipient,
  updateRecipient,
  deleteRecipient,
  fetchNotificationLogs,
  fetchAlertStates,
  sendTestEmail,
  type AlertRecipient,
} from '../services/notificationApi';

const ROLE_OPTIONS = [
  'Maintenance Engineer',
  'Plant Manager',
  'Safety Officer',
  'Operations Lead',
  'Technician',
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AlertSettings(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const initialEquipment = searchParams.get('equipmentId') ?? '';
  const queryClient = useQueryClient();

  const [equipmentFilter, setEquipmentFilter] = useState<string>(initialEquipment);
  const [logStatusFilter, setLogStatusFilter] = useState<string>('');

  // Add recipient form
  const [formEquipId, setFormEquipId] = useState<string>(initialEquipment);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formRole, setFormRole] = useState('Maintenance Engineer');
  const [formRecovery, setFormRecovery] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  // Test email state
  const [testEmail, setTestEmail] = useState('');
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const { data: equipment = [] } = useQuery({
    queryKey: ['equipment'],
    queryFn: () => fetchEquipment(),
  });

  const { data: smtpStatus } = useQuery({
    queryKey: ['smtpStatus'],
    queryFn: fetchSmtpConfigStatus,
  });

  const { data: recipients = [], isLoading: recLoading } = useQuery({
    queryKey: ['alertRecipients', equipmentFilter],
    queryFn: () => fetchRecipients(equipmentFilter || undefined),
  });

  const { data: logs = [], isLoading: logsLoading, isFetching: logsFetching, refetch: refetchLogs } = useQuery({
    queryKey: ['notificationLogs', equipmentFilter, logStatusFilter],
    queryFn: () =>
      fetchNotificationLogs({
        equipmentId: equipmentFilter || undefined,
        status: logStatusFilter || undefined,
        limit: 100,
      }),
    refetchInterval: 10_000,
  });

  const { data: alertStates = [] } = useQuery({
    queryKey: ['alertStates'],
    queryFn: fetchAlertStates,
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

  const effectiveAddEquipId = formEquipId || equipment[0]?.id || '';

  const addMutation = useMutation({
    mutationFn: createRecipient,
    onSuccess: () => {
      setFormName('');
      setFormEmail('');
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: ['alertRecipients'] });
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Parameters<typeof updateRecipient>[1] }) =>
      updateRecipient(id, payload),
    onSuccess: () => {
      setEditingId(null);
      setEditError(null);
      queryClient.invalidateQueries({ queryKey: ['alertRecipients'] });
    },
    onError: (err: Error) => setEditError(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteRecipient,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['alertRecipients'] });
    },
  });

  const testMutation = useMutation({
    mutationFn: ({ email, eqId }: { email: string; eqId?: string }) => sendTestEmail(email, eqId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['notificationLogs'] });
      if (res.success) {
        setTestFeedback({
          ok: true,
          text: `Test email delivered successfully (${res.attempts} attempt${res.attempts === 1 ? '' : 's'}).`,
        });
      } else {
        setTestFeedback({
          ok: false,
          text: res.errorMessage || 'Test email failed to deliver. Check SMTP credentials.',
        });
      }
    },
    onError: (err: Error) => setTestFeedback({ ok: false, text: err.message }),
  });

  function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!effectiveAddEquipId) {
      setFormError('Please select an instrument.');
      return;
    }
    if (!formName.trim()) {
      setFormError('Please enter the responsible person name.');
      return;
    }
    if (!EMAIL_PATTERN.test(formEmail.trim())) {
      setFormError('Please enter a valid email address.');
      return;
    }
    addMutation.mutate({
      equipmentId: effectiveAddEquipId,
      name: formName.trim(),
      email: formEmail.trim(),
      role: formRole,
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

  function saveEdit(id: number) {
    if (!editName.trim() || !EMAIL_PATTERN.test(editEmail.trim())) {
      setEditError('Enter a valid name and email address.');
      return;
    }
    updateMutation.mutate({
      id,
      payload: {
        name: editName.trim(),
        email: editEmail.trim(),
        role: editRole.trim() || null,
      },
    });
  }

  function handleSendTest(e: React.FormEvent) {
    e.preventDefault();
    setTestFeedback(null);
    if (!EMAIL_PATTERN.test(testEmail.trim())) {
      setTestFeedback({ ok: false, text: 'Enter a valid recipient email address for the test.' });
      return;
    }
    testMutation.mutate({ email: testEmail.trim(), eqId: equipmentFilter || undefined });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-zinc-800/90">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100 tracking-tight">
            Email Alert Settings & Delivery Log
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Assign responsible personnel per instrument to receive automated critical alerts and recovery notices.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="alert-equip-filter" className="text-xs text-slate-500 dark:text-zinc-400">
            Instrument:
          </label>
          <select
            id="alert-equip-filter"
            value={equipmentFilter}
            onChange={(e) => {
              setEquipmentFilter(e.target.value);
              if (e.target.value) setFormEquipId(e.target.value);
            }}
            className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs rounded-md px-3 py-1.5 focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            <option value="">All Instruments ({equipment.length})</option>
            {equipment.map((eq) => (
              <option key={eq.id} value={eq.id}>
                {eq.name} ({eq.id})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* SMTP Configuration Status + Test Delivery */}
      <section className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={clsx(
                'w-9 h-9 rounded-md border flex items-center justify-center flex-shrink-0',
                smtpStatus?.configured
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-400'
                  : 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-500/10 dark:border-amber-500/25 dark:text-amber-400'
              )}
            >
              <Mail size={16} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  SMTP Gateway Status
                </h3>
                <span
                  className={clsx(
                    'text-[11px] font-medium px-2 py-0.5 rounded border',
                    smtpStatus?.configured
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                      : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25'
                  )}
                >
                  {smtpStatus?.configured ? 'Configured' : 'Credentials Needed'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 font-mono">
                {smtpStatus
                  ? `${smtpStatus.smtpHost}:${smtpStatus.smtpPort} · ${
                      smtpStatus.useSsl ? 'SSL' : smtpStatus.useTls ? 'STARTTLS' : 'Plain'
                    }${smtpStatus.fromEmailMasked ? ` · From ${smtpStatus.fromEmailMasked}` : ''}`
                  : 'Loading SMTP status…'}
              </p>
              {!smtpStatus?.configured && (
                <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                  Configure <code className="font-mono">SMTP_HOST</code>,{' '}
                  <code className="font-mono">SMTP_USERNAME</code>, and{' '}
                  <code className="font-mono">SMTP_PASSWORD</code> in{' '}
                  <code className="font-mono">backend/.env</code> to enable live email delivery.
                </p>
              )}
            </div>
          </div>

          {/* Test Email Form */}
          <form onSubmit={handleSendTest} className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="Send test email to…"
              className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md px-3 py-1.5 text-xs w-56 focus:outline-none focus:border-blue-500"
              aria-label="Test email recipient"
            />
            <button
              type="submit"
              disabled={testMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <Send size={12} />
              {testMutation.isPending ? 'Sending…' : 'Send Test'}
            </button>
          </form>
        </div>

        {testFeedback && (
          <div
            role="status"
            className={clsx(
              'rounded-md border px-3 py-2 text-xs flex items-center gap-2',
              testFeedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-300'
                : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/25 dark:text-red-300'
            )}
          >
            {testFeedback.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
            <span>{testFeedback.text}</span>
          </div>
        )}
      </section>

      {/* Add Responsible Person */}
      <section className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Add Alert Recipient
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Multiple engineers or managers can be subscribed per instrument.
            </p>
          </div>
        </div>

        <form onSubmit={handleAddSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3">
            <label htmlFor="add-equip" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
              Instrument
            </label>
            <select
              id="add-equip"
              value={effectiveAddEquipId}
              onChange={(e) => setFormEquipId(e.target.value)}
              className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-blue-500"
            >
              {equipment.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.name} ({eq.id})
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="add-name" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
              Responsible Person
            </label>
            <input
              id="add-name"
              type="text"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Jordan Patel"
              className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="add-email" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
              Email Address
            </label>
            <input
              id="add-email"
              type="email"
              value={formEmail}
              onChange={(e) => setFormEmail(e.target.value)}
              placeholder="engineer@company.com"
              className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="add-role" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
              Role
            </label>
            <select
              id="add-role"
              value={formRole}
              onChange={(e) => setFormRole(e.target.value)}
              className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-blue-500"
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2 flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={formRecovery}
                onChange={(e) => setFormRecovery(e.target.checked)}
                className="rounded border-slate-300 dark:border-zinc-700 accent-blue-600"
              />
              Recovery
            </label>

            <button
              type="submit"
              disabled={addMutation.isPending}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus size={13} />
              Add
            </button>
          </div>
        </form>

        {formError && (
          <p className="text-xs text-red-700 dark:text-red-400" role="alert">
            {formError}
          </p>
        )}
      </section>

      {/* Recipients Table */}
      <section className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
            Configured Recipients ({recipients.length})
          </h3>
          {editError && <span className="text-xs text-red-700 dark:text-red-400">{editError}</span>}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#161a22] border-b border-slate-200 dark:border-zinc-800 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                <th className="py-2.5 px-4">Equipment</th>
                <th className="py-2.5 px-4">Monitor State</th>
                <th className="py-2.5 px-4">Recipient</th>
                <th className="py-2.5 px-4">Email</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Recovery</th>
                <th className="py-2.5 px-4">Active</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/70">
              {recLoading ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-400 dark:text-zinc-500">
                    Loading recipients…
                  </td>
                </tr>
              ) : recipients.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500 dark:text-zinc-500">
                    No email recipients configured yet. Add a responsible person above.
                  </td>
                </tr>
              ) : (
                recipients.map((rec) => {
                  const eqInfo = equipById.get(rec.equipmentId);
                  const alertState = stateByEquip.get(rec.equipmentId) ?? 'normal';
                  const isEditing = editingId === rec.id;

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/30">
                      <td className="py-3 px-4">
                        <Link
                          to={`/equipment/${rec.equipmentId}`}
                          className="font-medium text-slate-900 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400 block"
                        >
                          {eqInfo?.name ?? rec.equipmentId}
                        </Link>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-500">
                          {rec.equipmentId}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={clsx(
                            'inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium capitalize',
                            alertState === 'critical'
                              ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                          )}
                        >
                          {alertState === 'critical' && <ShieldAlert size={11} />}
                          {alertState}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-300 dark:border-zinc-700 rounded px-2 py-1 text-xs w-36 text-slate-900 dark:text-zinc-100"
                          />
                        ) : (
                          <span className="text-slate-800 dark:text-zinc-200 font-medium">
                            {rec.name}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 font-mono">
                        {isEditing ? (
                          <input
                            type="email"
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-300 dark:border-zinc-700 rounded px-2 py-1 text-xs w-48 text-slate-900 dark:text-zinc-100"
                          />
                        ) : (
                          <span className="text-slate-600 dark:text-zinc-300">{rec.email}</span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value)}
                            className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-300 dark:border-zinc-700 rounded px-2 py-1 text-xs w-36 text-slate-900 dark:text-zinc-100"
                          />
                        ) : (
                          <span className="text-slate-500 dark:text-zinc-400">{rec.role || '—'}</span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() =>
                            updateMutation.mutate({
                              id: rec.id,
                              payload: { notifyOnRecovery: !rec.notifyOnRecovery },
                            })
                          }
                          className={clsx(
                            'px-2 py-0.5 rounded text-[11px] font-medium border cursor-pointer transition-colors',
                            rec.notifyOnRecovery
                              ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/25'
                              : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-zinc-800 dark:text-zinc-500 dark:border-zinc-700'
                          )}
                        >
                          {rec.notifyOnRecovery ? 'Enabled' : 'Off'}
                        </button>
                      </td>

                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() =>
                            updateMutation.mutate({
                              id: rec.id,
                              payload: { isActive: !rec.isActive },
                            })
                          }
                          className={clsx(
                            'px-2 py-0.5 rounded text-[11px] font-medium border cursor-pointer transition-colors',
                            rec.isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                              : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-zinc-800 dark:text-zinc-500 dark:border-zinc-700'
                          )}
                        >
                          {rec.isActive ? 'Active' : 'Paused'}
                        </button>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => saveEdit(rec.id)}
                                className="p-1 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 rounded cursor-pointer"
                                aria-label="Save changes"
                              >
                                <Check size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
                                aria-label="Cancel edit"
                              >
                                <X size={14} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEdit(rec)}
                                className="p-1 text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
                                aria-label={`Edit ${rec.name}`}
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteMutation.mutate(rec.id)}
                                className="p-1 text-slate-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded cursor-pointer"
                                aria-label={`Remove ${rec.name}`}
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Notification Delivery History */}
      <section className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Email Notification History
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Audit trail of all dispatched critical alerts, recovery notices, and test emails.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={logStatusFilter}
              onChange={(e) => setLogStatusFilter(e.target.value)}
              className="bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs rounded-md px-2.5 py-1 focus:outline-none focus:border-blue-500"
              aria-label="Filter notification logs by delivery status"
            >
              <option value="">All Statuses</option>
              <option value="sent">Sent</option>
              <option value="failed">Failed</option>
            </select>

            <button
              type="button"
              onClick={() => refetchLogs()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-[#161a22] dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 text-xs font-medium cursor-pointer"
            >
              <RefreshCw size={12} className={logsFetching ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 dark:bg-[#161a22] sticky top-0 z-10 border-b border-slate-200 dark:border-zinc-800 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
              <tr>
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Equipment</th>
                <th className="py-2.5 px-4">Recipient</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Condition</th>
                <th className="py-2.5 px-4 text-right">Fail Prob</th>
                <th className="py-2.5 px-4">Delivery</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/70">
              {logsLoading ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-400 dark:text-zinc-500">
                    Loading notification logs…
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-zinc-500">
                    No notification events recorded yet.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/30">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                      {log.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className="font-medium text-slate-900 dark:text-zinc-100 block">
                        {log.equipmentName}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-500">
                        {log.equipmentId}
                      </span>
                    </td>
                    <td className="py-2.5 px-4">
                      {log.recipientName && (
                        <span className="text-slate-800 dark:text-zinc-200 font-medium block">
                          {log.recipientName}
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                        {log.recipientEmail}
                      </span>
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={clsx(
                          'px-2 py-0.5 rounded border text-[11px] font-medium capitalize',
                          log.notificationType === 'critical_alert'
                            ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25'
                            : log.notificationType === 'recovery'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                            : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/25'
                        )}
                      >
                        {log.notificationType.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 max-w-xs">
                      <p className="text-slate-700 dark:text-zinc-300 truncate" title={log.conditionSummary}>
                        {log.conditionSummary}
                      </p>
                      {log.errorMessage && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 truncate mt-0.5" title={log.errorMessage}>
                          {log.errorMessage}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-zinc-300">
                      {log.failureProbability !== null ? `${(log.failureProbability * 100).toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-4">
                      {log.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                          <CheckCircle2 size={12} />
                          Sent
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium"
                          title={log.errorMessage ?? undefined}
                        >
                          <XCircle size={12} />
                          Failed ({log.attempts})
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default AlertSettings;
