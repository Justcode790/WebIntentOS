import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap [&_svg]:size-3',
  {
    variants: {
      tone: {
        neutral: 'border-border bg-surface-hi text-fg-muted',
        brand: 'border-brand/40 bg-brand-dim/50 text-brand-hi',
        ok: 'border-ok/35 bg-ok-dim/40 text-ok',
        warn: 'border-warn/35 bg-warn-dim/40 text-warn',
        danger: 'border-danger/40 bg-danger-dim/40 text-danger',
        info: 'border-info/35 bg-info-dim/40 text-info',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
export { badgeVariants };
