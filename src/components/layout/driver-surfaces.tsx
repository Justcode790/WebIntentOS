'use client';
import { useEffect } from 'react';
import { X, Info, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { useUIDriver } from '@/stores/ui-driver';
import { ComparisonSurface } from '@/components/products/comparison-surface';
import { DiagnosisSurface } from '@/components/payments/diagnosis-surface';
import { EntityDrawer } from '@/components/layout/entity-drawer';
import { cn } from '@/lib/utils';

/**
 * Mounted once in the shell. These are the surfaces a workflow can summon:
 * a banner, a comparison, a diagnosis and an entity drawer. They are driven by
 * directives, so an action can genuinely change what the user is looking at.
 */
export function DriverSurfaces() {
  const { banner, comparison, diagnosis, drawer, setBanner, setComparison, setDiagnosis, closeDrawer } = useUIDriver();

  // A banner is transient context, not a permanent fixture.
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), 12_000);
    return () => clearTimeout(t);
  }, [banner, setBanner]);

  const BannerIcon =
    banner?.level === 'success' ? CheckCircle2
    : banner?.level === 'warning' ? AlertTriangle
    : banner?.level === 'error' ? XCircle
    : Info;

  return (
    <>
      {banner ? (
        <div
          className={cn(
            'io-fade-up flex items-center gap-2.5 border-b px-4 py-2.5 text-xs',
            banner.level === 'success' ? 'border-ok/30 bg-ok-dim/25 text-ok'
            : banner.level === 'warning' ? 'border-warn/30 bg-warn-dim/25 text-warn'
            : banner.level === 'error' ? 'border-danger/35 bg-danger-dim/25 text-danger'
            : 'border-info/30 bg-info-dim/25 text-info',
          )}
        >
          <BannerIcon className="size-3.5 shrink-0" />
          <span className="flex-1">{banner.message}</span>
          <button onClick={() => setBanner(null)} className="rounded p-0.5 opacity-70 hover:opacity-100">
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {comparison ? (
        <ComparisonSurface title={comparison.title} payload={comparison.payload} onClose={() => setComparison(null)} />
      ) : null}

      {diagnosis ? (
        <DiagnosisSurface title={diagnosis.title} payload={diagnosis.payload} onClose={() => setDiagnosis(null)} />
      ) : null}

      {drawer ? <EntityDrawer drawer={drawer} onClose={closeDrawer} /> : null}
    </>
  );
}

/** Wraps any element so a HIGHLIGHT directive can visibly point at it. */
export function Highlightable({
  id, children, className,
}: { id: string; children: React.ReactNode; className?: string }) {
  const active = useUIDriver((s) => s.highlight?.target === id);
  return (
    <div data-io-id={id} className={cn(active && 'io-highlight', className)}>
      {children}
    </div>
  );
}
