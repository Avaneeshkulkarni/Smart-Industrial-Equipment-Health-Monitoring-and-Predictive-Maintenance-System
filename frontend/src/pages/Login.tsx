import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Sun, Moon, Monitor } from 'lucide-react';
import type { UserRole } from '../types';
import { useAppStore, type ThemePreference } from '../store/appStore';
import { Button } from '../components/ui/Button';
import { Input, Label } from '../components/ui/Input';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '../components/ui/Select';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '../components/ui/DropdownMenu';
import { cn } from '../components/ui/cn';

const ROLES: { value: UserRole; label: string; description: string }[] = [
  { value: 'plant-manager', label: 'Plant Manager', description: 'Plant KPIs & reporting' },
  { value: 'maintenance', label: 'Maintenance', description: 'Work orders & fault diagnosis' },
  { value: 'operator', label: 'Operator', description: 'Equipment status & alerts' },
  { value: 'admin', label: 'Administrator', description: 'System configuration' },
];

const DEMO_CREDENTIALS = [
  {
    email: 'manager@predictx.io',
    password: 'demo123',
    role: 'plant-manager' as UserRole,
    name: 'Alex Morgan',
  },
  {
    email: 'tech@predictx.io',
    password: 'demo123',
    role: 'maintenance' as UserRole,
    name: 'Jordan Patel',
  },
  {
    email: 'operator@predictx.io',
    password: 'demo123',
    role: 'operator' as UserRole,
    name: 'Samira Chen',
  },
  {
    email: 'admin@predictx.io',
    password: 'demo123',
    role: 'admin' as UserRole,
    name: 'Elena Vance',
  },
];

const THEME_META: Record<ThemePreference, { label: string; icon: React.ElementType }> = {
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
  system: { label: 'System', icon: Monitor },
};

export function Login(): React.ReactElement {
  const navigate = useNavigate();
  const { themePreference, setThemePreference } = useAppStore();
  const [email, setEmail] = useState('manager@predictx.io');
  const [password, setPassword] = useState('demo123');
  const [role, setRole] = useState<UserRole>('plant-manager');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const ThemeIcon = THEME_META[themePreference].icon;

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Enter a valid work email address.');
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }

    setLoading(true);
    await new Promise((r) => setTimeout(r, 200));

    const match = DEMO_CREDENTIALS.find(
      (c) => c.email === trimmedEmail && c.password === password
    );

    if (match || password === 'demo123') {
      try {
        localStorage.setItem(
          'predictx_auth',
          JSON.stringify({
            email: trimmedEmail,
            role,
            name: match?.name ?? trimmedEmail,
          })
        );
        navigate('/dashboard');
      } catch {
        setError('Browser storage is unavailable. Enable local storage to sign in.');
      }
    } else {
      setError('Invalid credentials. Select one of the demo profiles below.');
    }
    setLoading(false);
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-workspace)] px-4 py-12 text-[var(--text-primary)]">
      {/* Top-right Appearance Selector */}
      <div className="absolute right-4 top-4">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Appearance (${THEME_META[themePreference].label})`}
            >
              <ThemeIcon size={14} aria-hidden="true" />
              <span>{THEME_META[themePreference].label}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={themePreference}
              onValueChange={(v) => setThemePreference(v as ThemePreference)}
            >
              {(['light', 'dark', 'system'] as ThemePreference[]).map((pref) => {
                const Icon = THEME_META[pref].icon;
                return (
                  <DropdownMenuRadioItem key={pref} value={pref}>
                    <Icon size={14} aria-hidden="true" />
                    <span>{THEME_META[pref].label}</span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Centered V4.1 Sign-in Container */}
      <div className="flex w-full max-w-[400px] flex-col items-center gap-6">
        <h1 className="text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)]">
          PredictX
        </h1>

        <div className="w-full rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 space-y-5">
          <h2 className="text-[20px] font-semibold leading-8 text-[var(--text-primary)]">
            Sign in to PredictX
          </h2>

          <form onSubmit={handleLogin} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email address</Label>
              <Input
                id="login-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                autoComplete="email"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-password">Password</Label>
              <div className="relative">
                <Input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  autoComplete="current-password"
                  className="pr-10"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-role">Role</Label>
              <Select value={role} onValueChange={(val) => setRole(val as UserRole)}>
                <SelectTrigger id="login-role" aria-label="Select your role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label} — {r.description}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-[8px] border border-[var(--status-critical-border)] bg-[var(--status-critical-surface)] px-3 py-2 text-[13px] text-[var(--status-critical-text)]"
              >
                {error}
              </div>
            )}

            <Button type="submit" disabled={loading} aria-busy={loading} className="w-full">
              {loading ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          {/* Preserved Demo Profiles */}
          <div className="border-t border-[var(--border-default)] pt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-medium text-[var(--text-secondary)]">
                Demo profiles
              </p>
              <span className="text-[11px] text-[var(--text-secondary)]">
                Local browser session
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_CREDENTIALS.map((c) => {
                const isSelected = email === c.email && role === c.role;
                return (
                  <button
                    key={c.email}
                    type="button"
                    onClick={() => {
                      setEmail(c.email);
                      setPassword(c.password);
                      setRole(c.role);
                      setError('');
                    }}
                    className={cn(
                      'rounded-[8px] border px-2.5 py-2 text-left transition-colors cursor-pointer min-h-[44px]',
                      isSelected
                        ? 'border-[var(--border-interactive)] bg-[var(--bg-selected)] text-[var(--text-primary)]'
                        : 'border-[var(--border-default)] bg-[var(--bg-workspace)] text-[var(--text-secondary)] hover:border-[var(--border-interactive)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    )}
                    aria-label={`Use ${c.role} demo profile`}
                    aria-pressed={isSelected}
                  >
                    <span className="block text-[12px] font-medium text-[var(--text-primary)]">
                      {ROLES.find((r) => r.value === c.role)?.label ?? c.role}
                    </span>
                    <span className="block truncate text-[11px] font-mono text-[var(--text-secondary)]">
                      {c.email}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
