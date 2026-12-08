'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { AlertCircle, LogIn } from 'lucide-react';

const DEMO_ACCOUNTS = [
  { email: 'admin@intentos.dev', role: 'Admin', blurb: 'Everything, including customer-level exports.', tone: 'brand' as const },
  { email: 'manager@intentos.dev', role: 'Manager', blurb: 'Refunds to ₹2,00,000. Approves escalations.', tone: 'info' as const },
  { email: 'support@intentos.dev', role: 'SupportAgent', blurb: 'Refunds to ₹5,000 only. Must escalate above that.', tone: 'warn' as const },
  { email: 'analyst@intentos.dev', role: 'Analyst', blurb: 'Read-only. Analytics and reports, no writes.', tone: 'neutral' as const },
];

const DEMO_PASSWORD = 'demo1234';

export function LoginForm({ callbackUrl, initialError }: { callbackUrl?: string; initialError?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState(DEMO_ACCOUNTS[2]!.email);
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [error, setError] = useState<string | null>(initialError ? 'Sign-in failed. Check the credentials.' : null);
  const [pending, startTransition] = useTransition();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const result = await signIn('credentials', { email, password, redirect: false });
    if (result?.error) {
      setError('Those credentials were not accepted.');
      return;
    }
    startTransition(() => {
      router.push(callbackUrl || '/dashboard');
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-5">
      <div className="space-y-2">
        <label htmlFor="email" className="text-xs font-medium text-fg-muted">Email</label>
        <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
      </div>
      <div className="space-y-2">
        <label htmlFor="password" className="text-xs font-medium text-fg-muted">Password</label>
        <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
      </div>

      {error ? (
        <p className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger-dim/30 px-3 py-2 text-xs text-danger">
          <AlertCircle className="mt-px size-3.5 shrink-0" />
          {error}
        </p>
      ) : null}

      <Button type="submit" variant="primary" size="lg" className="w-full" disabled={pending}>
        <LogIn /> {pending ? 'Signing in…' : 'Sign in'}
      </Button>

      <div className="space-y-2 pt-2">
        <p className="text-[11px] font-medium tracking-wide text-fg-subtle uppercase">Demo accounts</p>
        <div className="space-y-1.5">
          {DEMO_ACCOUNTS.map((a) => (
            <button
              key={a.email}
              type="button"
              onClick={() => { setEmail(a.email); setPassword(DEMO_PASSWORD); setError(null); }}
              className={cn(
                'flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left transition-colors',
                email === a.email ? 'border-brand/50 bg-brand-dim/25' : 'border-border hover:border-border-hi hover:bg-surface',
              )}
            >
              <Badge tone={a.tone} className="mt-0.5">{a.role}</Badge>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-fg">{a.email}</span>
                <span className="block text-[11px] leading-snug text-fg-subtle">{a.blurb}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="pt-1 text-[11px] text-fg-subtle">
          Password for every demo account: <code className="rounded bg-surface-hi px-1 py-0.5 font-mono">{DEMO_PASSWORD}</code>
        </p>
      </div>
    </form>
  );
}
