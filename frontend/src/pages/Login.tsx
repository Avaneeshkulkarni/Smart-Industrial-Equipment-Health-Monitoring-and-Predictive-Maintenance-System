import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Activity, Lock, User, Sun, Moon } from 'lucide-react';
import type { UserRole } from '../types';
import { useAppStore } from '../store/appStore';
import { clsx } from 'clsx';

const ROLES: { value: UserRole; label: string; description: string }[] = [
  { value: 'plant-manager', label: 'Plant Manager', description: 'Plant KPIs & reporting' },
  { value: 'maintenance',   label: 'Maintenance',   description: 'Work orders & fault diagnosis' },
  { value: 'operator',      label: 'Operator',      description: 'Equipment status & alerts' },
  { value: 'admin',         label: 'Administrator', description: 'System configuration' },
];

const DEMO_CREDENTIALS = [
  { email: 'manager@predictx.io',  password: 'demo123', role: 'plant-manager' as UserRole, name: 'Alex Morgan' },
  { email: 'tech@predictx.io',     password: 'demo123', role: 'maintenance' as UserRole,   name: 'Jordan Patel' },
  { email: 'operator@predictx.io', password: 'demo123', role: 'operator' as UserRole,      name: 'Samira Chen' },
  { email: 'admin@predictx.io',    password: 'demo123', role: 'admin' as UserRole,         name: 'Elena Vance' },
];

export function Login(): React.ReactElement {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppStore();
  const [email, setEmail] = useState('manager@predictx.io');
  const [password, setPassword] = useState('demo123');
  const [role, setRole] = useState<UserRole>('plant-manager');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);

    await new Promise((r) => setTimeout(r, 350));
    const match = DEMO_CREDENTIALS.find((c) => c.email === email && c.password === password);

    if (match || password === 'demo123') {
      localStorage.setItem(
        'predictx_auth',
        JSON.stringify({ email, role, name: match?.name ?? 'Alex Morgan' })
      );
      navigate('/dashboard');
    } else {
      setError('Invalid credentials. Select one of the demo profiles below.');
    }
    setLoading(false);
  }

  return (
    <div className="min-h-screen bg-[#f4f5f7] dark:bg-[#0b0d11] text-slate-900 dark:text-zinc-100 flex items-center justify-center p-4 relative">
      <button
        type="button"
        onClick={toggleTheme}
        className="absolute top-4 right-4 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-100 dark:bg-[#11141a] dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-800 text-xs font-medium text-slate-700 dark:text-zinc-300 transition-colors cursor-pointer"
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? (
          <>
            <Sun size={14} className="text-amber-400" aria-hidden="true" />
            <span>Light</span>
          </>
        ) : (
          <>
            <Moon size={14} className="text-slate-600" aria-hidden="true" />
            <span>Dark</span>
          </>
        )}
      </button>

      <div className="w-full max-w-md space-y-6">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center">
            <Activity size={18} className="text-white" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-zinc-100 tracking-tight">
              PredictX
            </h1>
            <p className="text-xs text-slate-500 dark:text-zinc-500">
              Industrial Equipment Health & Predictive Maintenance
            </p>
          </div>
        </div>

        {/* Sign-in Card */}
        <div className="bg-white dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 rounded-lg p-6 space-y-5 shadow-xs dark:shadow-none">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
              Sign in to workspace
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Access live equipment telemetry, anomaly detection, and batch CSV scoring.
            </p>
          </div>

          <form onSubmit={handleLogin} noValidate className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                Work email
              </label>
              <div className="relative">
                <User size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition-colors"
                  placeholder="operator@predictx.io"
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md pl-9 pr-9 py-2 text-sm focus:outline-none focus:border-blue-500 transition-colors"
                  placeholder="••••••••"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-300 cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="role" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                Role
              </label>
              <select
                id="role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition-colors"
                aria-label="Select your role"
              >
                {ROLES.map((r) => (
                  <option key={r.value} value={r.value} className="bg-white dark:bg-[#11141a] text-slate-900 dark:text-zinc-100">
                    {r.label} — {r.description}
                  </option>
                ))}
              </select>
            </div>

            {error && (
              <div
                className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-md px-3 py-2 text-xs text-red-700 dark:text-red-400"
                role="alert"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className={clsx(
                'w-full py-2 rounded-md text-sm font-medium transition-colors cursor-pointer',
                loading
                  ? 'bg-slate-200 text-slate-500 dark:bg-zinc-800 dark:text-zinc-500 cursor-not-allowed'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
              )}
              aria-busy={loading}
            >
              {loading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {/* Demo Profiles */}
          <div className="pt-4 border-t border-slate-200 dark:border-zinc-800">
            <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2">Demo profiles</p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_CREDENTIALS.map((c) => (
                <button
                  key={c.email}
                  type="button"
                  onClick={() => {
                    setEmail(c.email);
                    setPassword(c.password);
                    setRole(c.role);
                  }}
                  className={clsx(
                    'text-left px-2.5 py-2 rounded-md border text-xs transition-colors cursor-pointer',
                    email === c.email
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10 text-slate-900 dark:text-zinc-100'
                      : 'border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#0b0d11] text-slate-600 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-700 hover:text-slate-900 dark:hover:text-zinc-200'
                  )}
                  aria-label={`Use ${c.role} credentials`}
                >
                  <span className="font-medium text-slate-800 dark:text-zinc-200 block">
                    {ROLES.find((r) => r.value === c.role)?.label ?? c.role}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-500 truncate block">
                    {c.email}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
