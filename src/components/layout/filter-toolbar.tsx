'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { Input, Select } from '@/components/ui/input';

export interface FilterField {
  key: string;
  label: string;
  kind: 'text' | 'select' | 'toggle';
  options?: { value: string; label: string }[];
  placeholder?: string;
}

/**
 * The manual counterpart to {@link FilterBridge}: a human changing filters and a
 * workflow emitting UPDATE_FILTERS both end up writing the same query string, so
 * the page has exactly one source of truth.
 */
export function FilterToolbar({ fields }: { fields: FilterField[] }) {
  const router = useRouter();
  const search = useSearchParams();

  const set = React.useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(search.toString());
      if (value) next.set(key, value);
      else next.delete(key);
      const qs = next.toString();
      router.replace(qs ? `?${qs}` : '?', { scroll: false });
    },
    [router, search],
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {fields.map((f) => {
        const current = search.get(f.key) ?? '';
        if (f.kind === 'text') {
          return (
            <div key={f.key} className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
              <Input
                aria-label={f.label}
                defaultValue={current}
                placeholder={f.placeholder ?? f.label}
                className="h-9 w-56 pl-8"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') set(f.key, (e.target as HTMLInputElement).value.trim());
                }}
                onBlur={(e) => set(f.key, e.target.value.trim())}
              />
            </div>
          );
        }
        if (f.kind === 'toggle') {
          return (
            <label key={f.key} className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-bg-subtle px-3 text-xs text-fg-muted">
              <input
                type="checkbox"
                className="size-3.5 accent-[var(--color-brand)]"
                checked={current === 'true'}
                onChange={(e) => set(f.key, e.target.checked ? 'true' : '')}
              />
              {f.label}
            </label>
          );
        }
        return (
          <Select
            key={f.key}
            aria-label={f.label}
            value={current}
            className="h-9 w-44"
            onChange={(e) => set(f.key, e.target.value)}
          >
            <option value="">{f.label}: all</option>
            {(f.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        );
      })}
    </div>
  );
}
