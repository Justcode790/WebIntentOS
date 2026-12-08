'use client';
import { signOut } from 'next-auth/react';
import { Command, LogOut, Radio } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { Badge } from '@/components/ui/badge';
import { useIntentStore } from '@/stores/intent';
import { useUIDriver } from '@/stores/ui-driver';
import type { Role } from '@/types/domain';
import { formatINR } from '@/lib/utils';

export function Topbar({ name, role, refundLimit }: { name: string; role: Role; refundLimit: number }) {
  const driving = useUIDriver((s) => s.driving);

  // Same rule as Ctrl/Cmd+K: opening the console after a finished run clears
  // the previous objective instead of reviving it.
  function openConsole() {
    const store = useIntentStore.getState();
    if (store.phase === 'done' || store.phase === 'rejected') store.reset();
    store.setOpen(true);
  }

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-bg/85 px-4 backdrop-blur-md">
      <button
        onClick={openConsole}
        className="group flex h-9 flex-1 items-center gap-2.5 rounded-md border border-border bg-bg-subtle px-3 text-left transition-colors hover:border-brand/50 hover:bg-surface"
      >
        <Command className="size-3.5 text-fg-subtle group-hover:text-brand-hi" />
        <span className="flex-1 truncate text-[13px] text-fg-subtle">
          Tell IntentOS what you want to achieve…
        </span>
        <kbd className="hidden rounded border border-border bg-surface-hi px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle sm:block">
          Ctrl K
        </kbd>
      </button>

      {driving ? (
        <Badge tone="brand" className="animate-pulse">
          <Radio /> IntentOS is driving
        </Badge>
      ) : null}

      <div className="hidden items-center gap-2 sm:flex">
        <div className="text-right">
          <p className="text-xs leading-tight font-medium text-fg">{name}</p>
          <p className="text-[10px] leading-tight text-fg-subtle">
            {role}
            {refundLimit > 0 && refundLimit < Number.MAX_SAFE_INTEGER
              ? ` · refunds to ${formatINR(refundLimit, { compact: true })}`
              : role === 'Admin' ? ' · unrestricted' : ''}
          </p>
        </div>
      </div>

      <ThemeToggle />

      <Button size="icon-sm" variant="ghost" title="Sign out" onClick={() =>
          // Absolute URL on purpose. Given a relative one, Auth.js resolves it
          // server-side against the host it thinks it is running on - behind
          // Render's proxy that came out as https://0.0.0.0:10000/login, a dead
          // address. The browser already knows the public origin, so use it.
          signOut({ callbackUrl: `${window.location.origin}/login` })
        }>
        <LogOut />
      </Button>
    </header>
  );
}
