import { create } from 'zustand';

// =============================================================================
// App-level client state — selected plant and sidebar state
// NOT for server/API data (that lives in TanStack Query).
// =============================================================================

interface AppState {
  selectedPlant: string;
  sidebarOpen: boolean;

  // Actions
  setSelectedPlant: (plantId: string) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
}

export const useAppStore = create<AppState>((set) => ({
  selectedPlant: 'plant-1',
  sidebarOpen: true,

  setSelectedPlant: (plantId) => set({ selectedPlant: plantId }),
  toggleSidebar: () => set(state => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
}));
