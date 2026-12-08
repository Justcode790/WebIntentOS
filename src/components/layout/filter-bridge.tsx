'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { X, Filter } from 'lucide-react';
import { useUIDriver } from '@/stores/ui-driver';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

/**
 * Bridges an UPDATE_FILTERS directive onto a server-rendered page.
 *
 * An action emits `UPDATE_FILTERS { scope, filters }`; the directive runner puts
 * it in the UI driver store; this component turns the store value into the URL
 * query string, which re-runs the server component with the new filter. That
 * keeps the data layer entirely server-side while still letting a workflow
 * visibly reconfigure the screen.
 */
export function FilterBridge({ scope, keys }: { scope: string; keys: readonly string[] }) {
  const router = useRouter();
  const search = useSearchParams();
  const pushed = useUIDriver((s) => s.filters[scope]);
  const appliedRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!pushed) return;
    const signature = JSON.stringify(pushed);
    if (appliedRef.current === signature) return;
    appliedRef.current = signature;

    const next = new URLSearchParams(search.toString());
    for (const key of keys) next.delete(key);
    for (const [key, value] of Object.entries(pushed)) {
      if (!keys.includes(key)) continue; // only filters this page understands
      if (value === null || value === '' || value === false) continue;
      next.set(key, String(value));
    }
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : '?', { scroll: false });
  }, [pushed, keys, router, search]);

  const active = keys
    .map((key) => [key, search.get(key)] as const)
    .filter((entry): entry is [string, string] => Boolean(entry[1]));

  if (active.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Filter className="size-3.5 text-fg-subtle" />
      {active.map(([key, value]) => (
        <Badge key={key} tone="brand" className="gap-1.5">
          <span className="text-fg-subtle">{key}</span>
          {value}
          <button
            type="button"
            aria-label={`Clear ${key} filter`}
            className="ml-0.5 rounded-full p-0.5 hover:bg-brand/25"
            onClick={() => {
              const next = new URLSearchParams(search.toString());
              next.delete(key);
              appliedRef.current = null;
              const qs = next.toString();
              router.replace(qs ? `?${qs}` : '?', { scroll: false });
            }}
          >
            <X className="size-2.5" />
          </button>
        </Badge>
      ))}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          const next = new URLSearchParams(search.toString());
          for (const key of keys) next.delete(key);
          appliedRef.current = null;
          const qs = next.toString();
          router.replace(qs ? `?${qs}` : '?', { scroll: false });
        }}
      >
        Clear all
      </Button>
    </div>
  );
}
