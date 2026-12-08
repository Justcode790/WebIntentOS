'use client';
import { create } from 'zustand';
import type { UIDirective } from '@/types/ui-directive';

/**
 * The application-state half of the UI driver.
 *
 * Directives that change what is on screen (drawers, highlights, comparison
 * and diagnosis surfaces, banners) land here. Directives that change the
 * *route* are applied by `useDirectiveRunner`, which has access to the router.
 *
 * This is what makes IntentOS more than a chat overlay: an executed action
 * reaches into real application state rather than describing what to click.
 */
export interface DrawerState {
  entity: 'order' | 'payment' | 'product' | 'gatewayEvent' | 'report';
  entityId: string;
  tab?: string;
}

interface UIDriverState {
  /** data-io-id of the element to pulse, and when it expires. */
  highlight: { target: string; label?: string; until: number } | null;
  drawer: DrawerState | null;
  comparison: { title: string; payload: unknown } | null;
  diagnosis: { title: string; payload: unknown } | null;
  activeReportId: string | null;
  banner: { level: 'info' | 'success' | 'warning' | 'error'; message: string } | null;
  /** Last filter set pushed per scope, so pages can reflect a workflow's filters. */
  filters: Record<string, Record<string, unknown>>;
  /** Marks the UI as being driven, for the "IntentOS is working" affordance. */
  driving: boolean;

  setHighlight: (target: string, label?: string, durationMs?: number) => void;
  clearHighlight: () => void;
  openDrawer: (drawer: DrawerState) => void;
  closeDrawer: () => void;
  setComparison: (c: { title: string; payload: unknown } | null) => void;
  setDiagnosis: (d: { title: string; payload: unknown } | null) => void;
  setActiveReport: (id: string | null) => void;
  setBanner: (b: UIDriverState['banner']) => void;
  setFilters: (scope: string, filters: Record<string, unknown>) => void;
  setDriving: (driving: boolean) => void;
  reset: () => void;
}

export const useUIDriver = create<UIDriverState>((set) => ({
  highlight: null,
  drawer: null,
  comparison: null,
  diagnosis: null,
  activeReportId: null,
  banner: null,
  filters: {},
  driving: false,

  setHighlight: (target, label, durationMs = 4200) =>
    set({ highlight: { target, label, until: Date.now() + durationMs } }),
  clearHighlight: () => set({ highlight: null }),
  openDrawer: (drawer) => set({ drawer }),
  closeDrawer: () => set({ drawer: null }),
  setComparison: (comparison) => set({ comparison }),
  setDiagnosis: (diagnosis) => set({ diagnosis }),
  setActiveReport: (activeReportId) => set({ activeReportId }),
  setBanner: (banner) => set({ banner }),
  setFilters: (scope, filters) => set((s) => ({ filters: { ...s.filters, [scope]: filters } })),
  setDriving: (driving) => set({ driving }),
  reset: () =>
    set({
      highlight: null, drawer: null, comparison: null, diagnosis: null,
      activeReportId: null, banner: null, driving: false,
    }),
}));

/** Narrow helper so components can subscribe to just their own highlight. */
export function useIsHighlighted(target: string): boolean {
  return useUIDriver((s) => s.highlight?.target === target);
}

export type { UIDirective };
