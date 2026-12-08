import * as React from 'react';
import { cn } from '@/lib/utils';

export function PageHeader({
  title, description, actions, icon,
}: { title: string; description?: string; actions?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        {icon ? (
          <div className="mt-0.5 flex size-9 items-center justify-center rounded-lg border border-border bg-surface-hi text-brand-hi [&_svg]:size-4.5">
            {icon}
          </div>
        ) : null}
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-fg">{title}</h1>
          {description ? <p className="mt-1 max-w-2xl text-sm text-fg-subtle">{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function StatTile({
  label, value, hint, tone = 'neutral',
}: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'brand' }) {
  const accent = {
    neutral: 'text-fg', ok: 'text-ok', warn: 'text-warn', danger: 'text-danger', brand: 'text-brand-hi',
  }[tone];
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{label}</p>
      <p className={cn('mt-2 text-2xl font-semibold tabular-nums tracking-tight', accent)}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-fg-subtle">{hint}</p> : null}
    </div>
  );
}
