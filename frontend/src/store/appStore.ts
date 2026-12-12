import { create } from 'zustand';

// =============================================================================
// App-level client state — sidebar state, UI theme preference (light/dark/system)
// NOT for server/API data (that lives in TanStack Query).
// =============================================================================

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type ThemeMode = ResolvedTheme;

const THEME_STORAGE_KEY = 'predictx_theme';
const MEDIA_CLEANUP_KEY = '__predictxThemeMediaCleanup';

function readStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage?.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      return saved;
    }
  } catch {
    // Graceful fallback when localStorage is unavailable or blocked
  }
  return 'dark';
}

function writeStoredThemePreference(pref: ThemePreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Graceful no-op when localStorage is unavailable or blocked
  }
}

export function resolveThemePreference(pref: ThemePreference): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function applyThemeToDocument(theme: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme;
}

function persistAndApplyTheme(pref: ThemePreference): ResolvedTheme {
  writeStoredThemePreference(pref);
  const resolved = resolveThemePreference(pref);
  applyThemeToDocument(resolved);
  return resolved;
}

const initialPreference = readStoredThemePreference();
const initialResolved = resolveThemePreference(initialPreference);
applyThemeToDocument(initialResolved);

interface AppState {
  sidebarOpen: boolean;
  themePreference: ThemePreference;
  theme: ResolvedTheme;

  // Actions
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setThemePreference: (pref: ThemePreference) => void;
  setTheme: (theme: ResolvedTheme) => void;
  toggleTheme: () => void;
  cycleTheme: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  sidebarOpen: true,
  themePreference: initialPreference,
  theme: initialResolved,

  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  setThemePreference: (pref) => {
    const resolved = persistAndApplyTheme(pref);
    set({ themePreference: pref, theme: resolved });
  },

  setTheme: (theme) => {
    const resolved = persistAndApplyTheme(theme);
    set({ themePreference: theme, theme: resolved });
  },

  toggleTheme: () =>
    set((state) => {
      const next: ResolvedTheme = state.theme === 'dark' ? 'light' : 'dark';
      const resolved = persistAndApplyTheme(next);
      return { themePreference: next, theme: resolved };
    }),

  cycleTheme: () =>
    set((state) => {
      const order: ThemePreference[] = ['light', 'dark', 'system'];
      const next = order[(order.indexOf(state.themePreference) + 1) % order.length];
      const resolved = persistAndApplyTheme(next);
      return { themePreference: next, theme: resolved };
    }),
}));

function setupSystemThemeListener(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

  const win = window as unknown as Record<string, (() => void) | undefined>;
  if (typeof win[MEDIA_CLEANUP_KEY] === 'function') {
    win[MEDIA_CLEANUP_KEY]!();
  }

  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const handleSystemChange = () => {
    const state = useAppStore.getState();
    if (state.themePreference === 'system') {
      const resolved = resolveThemePreference('system');
      applyThemeToDocument(resolved);
      useAppStore.setState({ theme: resolved });
    }
  };

  mediaQuery.addEventListener('change', handleSystemChange);
  win[MEDIA_CLEANUP_KEY] = () => {
    mediaQuery.removeEventListener('change', handleSystemChange);
  };
}

setupSystemThemeListener();
