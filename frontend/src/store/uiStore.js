import { create } from 'zustand';

export const useUiStore = create((set) => ({
  sidebarCollapsed: false,
  mobileMenuOpen: false,
  pageSearchOpen: false,
  expandedGroups: {
    'Business Trips': true,
    'Bardana Management': false,
    Ledgers: false,
    'Accounts & Finance': false,
    Reports: false,
  },

  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),

  toggleMobileMenu: () => set((state) => ({ mobileMenuOpen: !state.mobileMenuOpen })),
  setMobileMenuOpen: (open) => set({ mobileMenuOpen: open }),

  setPageSearchOpen: (open) => set({ pageSearchOpen: open }),

  toggleGroup: (groupLabel) =>
    set((state) => ({
      expandedGroups: {
        ...state.expandedGroups,
        [groupLabel]: !state.expandedGroups[groupLabel],
      },
    })),

  expandGroup: (groupLabel) =>
    set((state) => ({
      expandedGroups: {
        ...state.expandedGroups,
        [groupLabel]: true,
      },
    })),
}));
