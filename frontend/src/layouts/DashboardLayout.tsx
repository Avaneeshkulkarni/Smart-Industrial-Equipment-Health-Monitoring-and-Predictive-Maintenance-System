import React, { useState, useEffect } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Cpu,
  Upload,
  ChevronLeft,
  ChevronRight,
  Menu,
  LogOut,
  ChevronDown,
  Activity,
  Sun,
  Moon,
  Mail,
} from 'lucide-react';
import { useAppStore } from '../store/appStore';
import { clsx } from 'clsx';

const NAV_ITEMS = [
  { to: '/dashboard',      icon: LayoutDashboard, label: 'Overview' },
  { to: '/equipment',      icon: Cpu,             label: 'Equipment Fleet' },
  { to: '/upload-dataset', icon: Upload,          label: 'Batch CSV Analysis' },
  { to: '/alert-settings', icon: Mail,            label: 'Email Alerts' },
];

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Plant Overview',
  '/equipment': 'Equipment Fleet',
  '/upload-dataset': 'Batch CSV Analysis',
  '/alert-settings': 'Email Alert Settings',
};

interface DashboardLayoutProps {
  children: React.ReactNode;
}

function getStoredUser(): { name: string; role: string; email: string } {
  try {
    const raw = localStorage.getItem('predictx_auth');
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        name: parsed.name || 'Alex Morgan',
        role: parsed.role || 'plant-manager',
        email: parsed.email || 'manager@predictx.io',
      };
    }
  } catch {
    // Ignore malformed storage
  }
  return { name: 'Alex Morgan', role: 'plant-manager', email: 'manager@predictx.io' };
}

const ROLE_LABELS: Record<string, string> = {
  'plant-manager': 'Plant Manager',
  'maintenance': 'Maintenance',
  'operator': 'Operator',
  'admin': 'Administrator',
};

export function DashboardLayout({ children }: DashboardLayoutProps): React.ReactElement {
  const { sidebarOpen, toggleSidebar, setSidebarOpen, theme, toggleTheme } = useAppStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [currentTime, setCurrentTime] = useState<string>('');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    if (mq.matches) setSidebarOpen(false);
  }, [setSidebarOpen]);

  const pageTitle =
    Object.entries(PAGE_TITLES).find(([path]) => location.pathname.startsWith(path))?.[1] ?? 'PredictX';

  const user = getStoredUser();
  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  function handleLogout() {
    localStorage.removeItem('predictx_auth');
    navigate('/login');
  }

  return (
    <div className="flex h-screen bg-[#f4f5f7] dark:bg-[#0b0d11] text-slate-900 dark:text-zinc-100 overflow-hidden">
      {/* Sidebar */}
      <aside
        className={clsx(
          'flex flex-col bg-white dark:bg-[#0e1117] border-r border-slate-200 dark:border-zinc-800/90 transition-all duration-200 flex-shrink-0 z-30',
          sidebarOpen ? 'w-56' : 'w-14'
        )}
        aria-label="Main navigation"
      >
        {/* Brand */}
        <div className="h-14 flex items-center px-3.5 border-b border-slate-200 dark:border-zinc-800/90 gap-2.5 overflow-hidden">
          <div className="flex-shrink-0 w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center">
            <Activity size={15} className="text-white" aria-hidden="true" />
          </div>
          {sidebarOpen && (
            <div className="min-w-0 flex items-baseline gap-1.5">
              <span className="font-semibold text-slate-900 dark:text-zinc-100 text-sm tracking-tight">
                PredictX
              </span>
              <span className="text-[11px] text-slate-500 dark:text-zinc-500 font-medium">IIoT</span>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 py-3 px-2 space-y-0.5 overflow-y-auto overflow-x-hidden" role="navigation">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium transition-colors relative',
                  isActive
                    ? 'bg-slate-100 text-slate-900 dark:bg-zinc-800/80 dark:text-zinc-100'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70 dark:text-zinc-400 dark:hover:text-zinc-200 dark:hover:bg-zinc-800/40'
                )
              }
              aria-label={item.label}
              title={!sidebarOpen ? item.label : undefined}
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-blue-600 dark:bg-blue-500 rounded-r" />
                  )}
                  <item.icon
                    size={16}
                    className={clsx(
                      'flex-shrink-0',
                      isActive
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-zinc-400'
                    )}
                    aria-hidden="true"
                  />
                  {sidebarOpen && <span className="truncate">{item.label}</span>}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* User & Collapse */}
        <div className="border-t border-slate-200 dark:border-zinc-800/90 p-2 space-y-1">
          {sidebarOpen ? (
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-md bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-[11px] font-semibold text-slate-700 dark:text-zinc-300 flex-shrink-0">
                  {initials}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-800 dark:text-zinc-200 truncate">
                    {user.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-500 truncate">
                    {ROLE_LABELS[user.role] ?? user.role}
                  </p>
                </div>
              </div>
              <button
                onClick={handleLogout}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-zinc-500 dark:hover:text-zinc-200 dark:hover:bg-zinc-800 rounded transition-colors cursor-pointer"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={14} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              onClick={handleLogout}
              className="flex items-center justify-center w-full h-9 text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-zinc-400 dark:hover:text-zinc-200 dark:hover:bg-zinc-800/60 rounded-md transition-colors cursor-pointer"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          )}

          <button
            onClick={toggleSidebar}
            className="flex items-center justify-center w-full h-8 text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-zinc-500 dark:hover:text-zinc-200 dark:hover:bg-zinc-800/50 rounded-md transition-colors cursor-pointer"
            aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          >
            {sidebarOpen ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Bar */}
        <header className="h-14 bg-white dark:bg-[#0e1117] border-b border-slate-200 dark:border-zinc-800/90 flex items-center px-4 md:px-6 gap-4 flex-shrink-0 justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={toggleSidebar}
              className="md:hidden p-1.5 rounded-md bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
              aria-label="Toggle sidebar"
            >
              <Menu size={16} />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 dark:text-zinc-500 hidden sm:inline">PredictX</span>
              <span className="text-slate-300 dark:text-zinc-700 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-zinc-100 truncate">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 text-xs text-slate-600 dark:text-zinc-400"
              title="Telemetry polling interval"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span>Telemetry live</span>
              <span className="text-slate-300 dark:text-zinc-600">·</span>
              <span className="font-mono text-slate-800 dark:text-zinc-300">2.5s</span>
            </div>

            <div className="hidden md:flex items-center px-2.5 py-1 rounded-md bg-slate-50 dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 text-xs font-mono text-slate-700 dark:text-zinc-300 tabular-nums">
              {currentTime}
            </div>

            <PlantSelector />

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-50 hover:bg-slate-100 dark:bg-[#11141a] dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-800 text-xs font-medium text-slate-700 dark:text-zinc-300 transition-colors cursor-pointer"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? (
                <>
                  <Sun size={14} className="text-amber-400" aria-hidden="true" />
                  <span className="hidden lg:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon size={14} className="text-slate-600" aria-hidden="true" />
                  <span className="hidden lg:inline">Dark</span>
                </>
              )}
            </button>
          </div>
        </header>

        {/* Scrollable Viewport */}
        <main className="flex-1 overflow-y-auto bg-[#f4f5f7] dark:bg-[#0b0d11]">
          <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-6">{children}</div>
        </main>
      </div>
    </div>
  );
}

function PlantSelector() {
  const { selectedPlant, setSelectedPlant } = useAppStore();

  const plants = [
    { id: 'plant-1', name: 'Alpha Facility · Detroit' },
    { id: 'plant-2', name: 'Beta Facility · Cleveland' },
  ];

  return (
    <div className="relative">
      <select
        id="plant-selector"
        value={selectedPlant}
        onChange={(e) => setSelectedPlant(e.target.value)}
        className="appearance-none bg-slate-50 dark:bg-[#11141a] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs font-medium rounded-md pl-3 pr-7 py-1.5 focus:outline-none focus:border-blue-500 cursor-pointer hover:border-slate-300 dark:hover:border-zinc-700 transition-colors"
        aria-label="Select production facility"
      >
        {plants.map((p) => (
          <option key={p.id} value={p.id} className="bg-white dark:bg-[#11141a]">
            {p.name}
          </option>
        ))}
      </select>
      <ChevronDown
        size={13}
        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500 pointer-events-none"
        aria-hidden="true"
      />
    </div>
  );
}
