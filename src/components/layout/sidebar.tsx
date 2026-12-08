'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Package, ShoppingCart, CreditCard, Boxes,
  BarChart3, FileText, Workflow, ScrollText, Settings, Sparkles,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Role } from '@/types/domain';

const NAV = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/products', label: 'Products', icon: Package },
  { href: '/orders', label: 'Orders', icon: ShoppingCart },
  { href: '/payments', label: 'Payments', icon: CreditCard },
  { href: '/inventory', label: 'Inventory', icon: Boxes },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, requires: 'analytics:read' },
  { href: '/reports', label: 'Reports', icon: FileText },
  { href: '/workflows', label: 'Workflows', icon: Workflow },
  { href: '/audit', label: 'Audit log', icon: ScrollText, requires: 'audit:read' },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export function Sidebar({ role, permissions }: { role: Role; permissions: string[] }) {
  const pathname = usePathname();
  const held = new Set(permissions);

  return (
    <aside className="hidden w-56 shrink-0 flex-col border-r border-border bg-bg-subtle md:flex">
      <div className="flex h-14 items-center gap-2.5 border-b border-border px-4">
        <div className="grid size-7 place-items-center rounded-md bg-brand text-bg">
          <Sparkles className="size-4" />
        </div>
        <span className="text-sm font-semibold tracking-tight">IntentOS</span>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {NAV.map((item) => {
          // Nav is filtered for clarity, never as a security measure — every
          // page and route handler re-checks permissions server-side.
          if ('requires' in item && item.requires && !held.has(item.requires)) return null;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] transition-colors',
                active
                  ? 'bg-surface-hi font-medium text-fg'
                  : 'text-fg-muted hover:bg-surface hover:text-fg',
              )}
            >
              <Icon className={cn('size-4 shrink-0', active && 'text-brand-hi')} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-border p-3">
        <p className="text-[11px] leading-relaxed text-fg-subtle">
          Signed in as <span className="font-medium text-fg-muted">{role}</span>
        </p>
        <p className="mt-1 text-[11px] text-fg-subtle">
          Press <kbd className="rounded border border-border bg-surface-hi px-1 font-mono text-[10px]">Ctrl</kbd>
          {' + '}
          <kbd className="rounded border border-border bg-surface-hi px-1 font-mono text-[10px]">K</kbd> to state an objective.
        </p>
      </div>
    </aside>
  );
}
