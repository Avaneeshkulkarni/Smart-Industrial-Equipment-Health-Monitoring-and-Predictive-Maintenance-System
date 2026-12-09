import { create } from 'zustand';

// =============================================================================
// App-level client state — selected plant, sidebar state, and UI theme
// NOT for server/API data (that lives in TanStack Query).
// =============================================================================

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'predictx_theme';

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme;
}

function getInitialTheme(): ThemeMode {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      applyThemeToDocument(saved);
      return saved;
    }
  }
  applyThemeToDocument('dark');
  return 'dark';
}

interface AppState {
  selectedPlant: string;
  sidebarOpen: boolean;
  theme: ThemeMode;

  // Actions
  setSelectedPlant: (plantId: string) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  selectedPlant: 'plant-1',
  sidebarOpen: true,
  theme: getInitialTheme(),

  setSelectedPlant: (plantId) => set({ selectedPlant: plantId }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setTheme: (theme) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
    applyThemeToDocument(theme);
    set({ theme });
  },
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
      if (typeof window !== 'undefined') {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      }
      applyThemeToDocument(next);
      return { theme: next };
    }),
}));
