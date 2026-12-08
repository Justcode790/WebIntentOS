'use client';
import { useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useUIDriver } from '@/stores/ui-driver';
import { uiDirectiveSchema, NAVIGATIONAL_DIRECTIVES, type UIDirective } from '@/types/ui-directive';

/**
 * Applies UI directives to the real application.
 *
 * Two deliberate properties:
 *
 *  1. Every directive is re-validated with Zod on the client before it is
 *     applied, and NAVIGATE is restricted to a closed set of routes. A
 *     malformed or hostile payload arriving over the SSE channel cannot push
 *     the browser somewhere arbitrary.
 *
 *  2. Navigational directives are paced. Without a delay the whole workflow
 *     would apply in one frame and the user would see only the final screen -
 *     they would have to trust that the steps happened. Pacing makes the
 *     system's work observable, which is the point of the product.
 */
const PACE_MS = 650;

export function useDirectiveRunner(): (directive: unknown) => void {
  const router = useRouter();
  const queue = useRef<UIDirective[]>([]);
  const draining = useRef(false);

  const apply = useCallback(
    (d: UIDirective) => {
      const store = useUIDriver.getState();
      switch (d.type) {
        case 'NAVIGATE':
          router.push(d.route);
          break;
        case 'HIGHLIGHT':
          store.setHighlight(d.target, d.label, d.durationMs);
          window.setTimeout(() => {
            if (useUIDriver.getState().highlight?.target === d.target) {
              useUIDriver.getState().clearHighlight();
            }
          }, d.durationMs);
          break;
        case 'OPEN_DRAWER':
          store.openDrawer({ entity: d.entity, entityId: d.entityId, tab: d.tab });
          break;
        case 'CLOSE_DRAWER':
          store.closeDrawer();
          break;
        case 'UPDATE_FILTERS':
          store.setFilters(d.scope, d.filters);
          break;
        case 'SHOW_COMPARISON':
          store.setComparison({ title: d.title, payload: d.payload });
          break;
        case 'SHOW_DIAGNOSIS':
          store.setDiagnosis({ title: d.title, payload: d.payload });
          break;
        case 'SHOW_REPORT':
          store.setActiveReport(d.reportId);
          break;
        case 'SHOW_NOTIFICATION': {
          const fn =
            d.level === 'success' ? toast.success
            : d.level === 'error' ? toast.error
            : d.level === 'warning' ? toast.warning
            : toast.info;
          fn(d.message, { description: d.description });
          break;
        }
        case 'SET_BANNER':
          store.setBanner({ level: d.level, message: d.message });
          break;
      }
    },
    [router],
  );

  const drain = useCallback(() => {
    if (draining.current) return;
    draining.current = true;
    useUIDriver.getState().setDriving(true);

    const next = () => {
      const d = queue.current.shift();
      if (!d) {
        draining.current = false;
        useUIDriver.getState().setDriving(false);
        return;
      }
      apply(d);
      window.setTimeout(next, NAVIGATIONAL_DIRECTIVES.has(d.type) ? PACE_MS : 90);
    };
    next();
  }, [apply]);

  return useCallback(
    (raw: unknown) => {
      const parsed = uiDirectiveSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[directives] rejected a malformed directive', parsed.error.issues[0]);
        return;
      }
      queue.current.push(parsed.data);
      drain();
    },
    [drain],
  );
}
