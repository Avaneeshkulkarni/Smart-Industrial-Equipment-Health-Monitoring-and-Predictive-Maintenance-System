import React, { useState, useSyncExternalStore } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  LayoutDashboard,
  Cpu,
  Mail,
  PanelLeft,
  Sun,
  Moon,
  Monitor,
  LogOut,
  FileSpreadsheet,
  WifiOff,
  Radio,
} from 'lucide-react';
import { useAppStore, type ThemePreference } from '../store/appStore';
import { fetchApiHealth } from '../services/healthApi';
import { cn } from '../components/ui/cn';
import { Separator } from '../components/ui/Separator';
import {
  Dialog,
  DialogDrawerContent,
  DialogTitle,
  DialogDescription,
} from '../components/ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '../components/ui/DropdownMenu';

const NAV_ITEMS = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Overview', end: true },
  { to: '/equipment', icon: Cpu, label: 'Equipment', end: false },
  { to: '/alert-settings', icon: Mail, label: 'Email alerts', end: true },
];

const ROLE_LABELS: Record<string, string> = {
  'plant-manager': 'Plant Manager',
  maintenance: 'Maintenance',
  operator: 'Operator',
  admin: 'Administrator',
};

const APPEARANCE_OPTIONS: { value: ThemePreference; label: string; icon: React.ElementType }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

interface StoredSessionUser {
  displayName: string;
  secondaryText: string;
  initials: string;
}

function getStoredSessionUser(): StoredSessionUser {
  try {
    const raw = localStorage.getItem('predictx_auth');
    if (raw) {
      const parsed = JSON.parse(raw) as { name?: unknown; email?: unknown; role?: unknown };
      const name = typeof parsed.name === 'string' ? parsed.name.trim() : '';
      const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
      const role = typeof parsed.role === 'string' ? parsed.role.trim() : '';

      const displayName = name || email || 'Signed-in session';
      const secondaryText = (role && (ROLE_LABELS[role] ?? role)) || (name && email ? email : 'Authenticated');
      const sourceForInitials = name || email;
      const initials = sourceForInitials
        ? sourceForInitials
            .split(/[\s@._-]+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((part) => part[0])
            .join('')
            .toUpperCase()
        : 'PX';

      return { displayName, secondaryText, initials: initials || 'PX' };
    }
  } catch {
    // Ignore malformed session storage
  }
  return {
    displayName: 'Signed-in session',
    secondaryText: 'Local session',
    initials: 'PX',
  };
}

function resolvePageTitle(pathname: string): string {
  if (pathname.startsWith('/dashboard')) return 'Overview';
  if (/^\/equipment\/[^/]+\/simulation/.test(pathname)) return 'Simulation';
  if (/^\/equipment\/[^/]+/.test(pathname)) return 'Machine details';
  if (pathname.startsWith('/equipment')) return 'Equipment';
  if (pathname.startsWith('/upload-dataset')) return 'Dataset analysis';
  if (pathname.startsWith('/alert-settings')) return 'Email alerts';
  return 'PredictX';
}

interface DashboardLayoutProps {
  children: React.ReactNode;
}

export function DashboardLayout({ children }: DashboardLayoutProps): React.ReactElement {
  const { sidebarOpen, toggleSidebar, themePreference, setThemePreference } = useAppStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuPath, setMobileMenuPath] = useState<string | null>(null);
  const mobileMenuOpen = mobileMenuPath === location.pathname;
  const setMobileMenuOpen = (open: boolean) =>
    setMobileMenuPath(open ? location.pathname : null);

  const pageTitle = resolvePageTitle(location.pathname);
  const user = getStoredSessionUser();

  function handleLogout() {
    try {
      localStorage.removeItem('predictx_auth');
    } catch {
      // Ignore storage access restrictions
    }
    navigate('/login');
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--bg-sidebar)] text-[var(--text-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-[8px] focus:bg-[var(--btn-primary-bg)] focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:text-[var(--btn-primary-fg)]"
      >
        Skip to main content
      </a>
      {/* Desktop Sidebar (288px expanded / 64px collapsed) */}
      <aside
        aria-label="Main navigation"
        className={cn(
          'hidden md:flex shrink-0 flex-col bg-[var(--bg-sidebar)] transition-[width] duration-200 overflow-hidden',
          sidebarOpen ? 'w-[288px] p-4' : 'w-[64px] px-2 py-4'
        )}
      >
        <SidebarInner
          collapsed={!sidebarOpen}
          currentPath={location.pathname}
          themePreference={themePreference}
          onSelectTheme={setThemePreference}
          user={user}
          onLogout={handleLogout}
        />
      </aside>

      {/* Mobile Navigation Drawer (< 768px) */}
      <Dialog open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <DialogDrawerContent aria-label="Mobile navigation">
          <DialogTitle className="sr-only">PredictX Navigation</DialogTitle>
          <DialogDescription className="sr-only">
            Primary workspace navigation, appearance settings, and session sign out.
          </DialogDescription>
          <SidebarInner
            collapsed={false}
            isMobile
            currentPath={location.pathname}
            themePreference={themePreference}
            onSelectTheme={setThemePreference}
            user={user}
            onLogout={handleLogout}
            onNavigate={() => setMobileMenuOpen(false)}
          />
        </DialogDrawerContent>
      </Dialog>

      {/* Rounded Inset Workspace (8px outer spacing on desktop) */}
      <div className="flex flex-1 min-w-0 flex-col md:py-2 md:pr-2">
        <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden bg-[var(--bg-workspace)] md:rounded-[12px] md:border md:border-[var(--border-default)]">
          {/* Compact 48px SiteHeader */}
          <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-default)] px-4">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={toggleSidebar}
                className="hidden md:inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
                aria-expanded={sidebarOpen}
              >
                <PanelLeft size={18} aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="inline-flex md:hidden h-11 w-11 -ml-2 items-center justify-center rounded-[8px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                aria-label="Open navigation menu"
                aria-expanded={mobileMenuOpen}
              >
                <PanelLeft size={18} aria-hidden="true" />
              </button>

              <Separator orientation="vertical" className="mx-0.5" />

              <h1 className="truncate text-[16px] font-medium leading-6 text-[var(--text-primary)]">
                {pageTitle}
              </h1>
            </div>

            <ProvenanceStatus />
          </header>

          {/* Scrollable Main Content (container-named for responsive zoom/card grids) */}
          <main id="main-content" tabIndex={-1} className="@container/workspace flex-1 overflow-y-auto focus:outline-none">
            <div className="p-4 sm:p-6 space-y-6">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}

interface SidebarInnerProps {
  collapsed: boolean;
  isMobile?: boolean;
  currentPath: string;
  themePreference: ThemePreference;
  onSelectTheme: (pref: ThemePreference) => void;
  user: StoredSessionUser;
  onLogout: () => void;
  onNavigate?: () => void;
}

function SidebarInner({
  collapsed,
  isMobile = false,
  currentPath,
  themePreference,
  onSelectTheme,
  user,
  onLogout,
  onNavigate,
}: SidebarInnerProps): React.ReactElement {
  const isDatasetActive = currentPath.startsWith('/upload-dataset');
  const ActiveThemeIcon =
    APPEARANCE_OPTIONS.find((opt) => opt.value === themePreference)?.icon ?? Monitor;
  const activeThemeLabel =
    APPEARANCE_OPTIONS.find((opt) => opt.value === themePreference)?.label ?? 'System';

  return (
    <div className="flex h-full flex-col gap-1">
      {/* Brand */}
      <div
        className={cn(
          'flex h-10 shrink-0 items-center overflow-hidden',
          collapsed ? 'justify-center px-1' : 'gap-2.5 px-2'
        )}
      >
        <Activity
          size={20}
          className="shrink-0 text-[var(--text-primary)]"
          aria-hidden="true"
        />
        {!collapsed && (
          <span className="truncate text-[16px] font-semibold leading-6 tracking-tight text-[var(--text-primary)]">
            PredictX
          </span>
        )}
      </div>

      {/* Prominent Analyse Dataset Action */}
      <div className="pt-2.5 pb-1.5">
        <Link
          to="/upload-dataset"
          onClick={onNavigate}
          aria-label="Analyse dataset"
          aria-current={isDatasetActive ? 'page' : undefined}
          title={collapsed ? 'Analyse dataset' : undefined}
          className={cn(
            'flex items-center justify-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] text-[14px] font-medium transition-colors',
            isMobile ? 'h-11 px-3 w-full' : collapsed ? 'h-9 w-10 mx-auto px-0' : 'h-9 w-full px-3',
            isDatasetActive &&
              'ring-2 ring-[var(--focus-ring)] ring-offset-2 ring-offset-[var(--bg-sidebar)]'
          )}
        >
          {collapsed ? (
            <FileSpreadsheet size={16} aria-hidden="true" />
          ) : (
            <span className="truncate">Analyse dataset</span>
          )}
        </Link>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Workspace sections" className="flex-1 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={onNavigate}
            aria-label={item.label}
            title={collapsed ? item.label : undefined}
            className={({ isActive }) =>
              cn(
                'flex items-center rounded-[6px] text-[14px] leading-5 transition-colors',
                isMobile ? 'h-11 px-2.5 gap-2.5' : collapsed ? 'h-9 w-10 mx-auto justify-center' : 'h-8 px-2 gap-2',
                isActive
                  ? 'bg-[var(--bg-selected)] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-normal'
              )
            }
          >
            <item.icon size={16} className="shrink-0" aria-hidden="true" />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </NavLink>
        ))}
      </nav>

      {/* Sidebar Footer: Appearance & Account */}
      <div className="mt-auto flex flex-col gap-1 pt-3 border-t border-[var(--border-default)]">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Appearance (${activeThemeLabel})`}
              title={collapsed ? `Appearance: ${activeThemeLabel}` : undefined}
              className={cn(
                'flex items-center rounded-[6px] text-[14px] leading-5 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer',
                isMobile
                  ? 'h-11 px-2.5 gap-2.5 w-full justify-between'
                  : collapsed
                  ? 'h-9 w-10 mx-auto justify-center'
                  : 'h-8 px-2 gap-2 w-full justify-between'
              )}
            >
              <span className="flex items-center gap-2 min-w-0">
                <ActiveThemeIcon size={16} className="shrink-0" aria-hidden="true" />
                {!collapsed && <span className="truncate">Appearance</span>}
              </span>
              {!collapsed && (
                <span className="text-[12px] text-[var(--text-secondary)] shrink-0">
                  {activeThemeLabel}
                </span>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={collapsed ? 'center' : 'start'} side="top">
            <DropdownMenuLabel>Theme appearance</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={themePreference}
              onValueChange={(value) => onSelectTheme(value as ThemePreference)}
            >
              {APPEARANCE_OPTIONS.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value}>
                  <option.icon size={14} className="shrink-0" aria-hidden="true" />
                  <span>{option.label}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        {collapsed ? (
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            title="Sign out"
            className="mx-auto flex h-9 w-10 items-center justify-center rounded-[6px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <LogOut size={16} aria-hidden="true" />
          </button>
        ) : (
          <div
            className={cn(
              'flex items-center justify-between gap-2 rounded-[6px] px-2',
              isMobile ? 'min-h-[48px] py-1.5' : 'h-12 py-1.5'
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-selected)] text-[12px] font-medium text-[var(--text-primary)]"
              >
                {user.initials}
              </div>
              <div className="min-w-0">
                <p className="truncate text-[14px] font-medium leading-5 text-[var(--text-primary)]">
                  {user.displayName}
                </p>
                <p className="truncate text-[12px] leading-4 text-[var(--text-secondary)]">
                  {user.secondaryText}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              title="Sign out"
              className={cn(
                'inline-flex shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer',
                isMobile ? 'h-11 w-11' : 'h-8 w-8'
              )}
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ProvenanceStatus(): React.ReactElement {
  const queryClient = useQueryClient();

  const {
    data: healthData,
    isLoading: healthLoading,
    isError: healthError,
    isStale: healthStale,
  } = useQuery({
    queryKey: ['apiHealth'],
    queryFn: ({ signal }) => fetchApiHealth(signal),
    staleTime: 30_000,
    retry: 0,
  });

  const queryStateSummary = useSyncExternalStore(
    (onStoreChange) => queryClient.getQueryCache().subscribe(onStoreChange),
    () => {
      const queries = queryClient.getQueryCache().getAll();
      const hasDataError = queries.some(
        (q) => q.queryKey[0] !== 'apiHealth' && q.state.status === 'error'
      );
      const hasFreshData = queries.some(
        (q) => q.queryKey[0] !== 'apiHealth' && q.state.status === 'success' && !q.isStale()
      );
      return `${hasDataError ? '1' : '0'}:${hasFreshData ? '1' : '0'}`;
    }
  );
  const [hasDataErrorFlag, hasFreshDataFlag] = queryStateSummary.split(':');
  const hasDataQueryError = hasDataErrorFlag === '1';
  const hasFreshData = hasFreshDataFlag === '1';

  if (healthError || hasDataQueryError) {
    return (
      <div
        role="status"
        className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-text)] whitespace-nowrap"
        title="Backend API is unreachable; telemetry freshness and physical machine connectivity cannot be verified."
      >
        <WifiOff size={13} className="shrink-0" aria-hidden="true" />
        <span className="truncate">API unreachable · connectivity unverified</span>
      </div>
    );
  }

  if (healthLoading) {
    return (
      <div
        role="status"
        className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-[var(--text-secondary)] whitespace-nowrap"
      >
        <span className="truncate">Checking API availability…</span>
      </div>
    );
  }

  const isApiHealthy = healthData?.status === 'ok';
  const isAvailabilityStale = healthStale && !hasFreshData;

  return (
    <div
      role="status"
      className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-[var(--text-secondary)] whitespace-nowrap"
      title={
        isAvailabilityStale
          ? 'API availability check is stale; physical machine link and telemetry provenance are not verified by /api/health.'
          : 'API reachable; physical machine link and telemetry provenance are not verified by /api/health.'
      }
    >
      <Radio size={13} className="shrink-0" aria-hidden="true" />
      <span className="truncate">
        {isApiHealthy
          ? isAvailabilityStale
            ? 'API status stale · link unverified'
            : 'API connected · link unverified'
          : 'API unverified · link unverified'}
      </span>
    </div>
  );
}
