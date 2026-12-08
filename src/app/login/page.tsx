import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { LoginForm } from '@/components/layout/login-form';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { Sparkles, ShieldCheck, Workflow, ScrollText } from 'lucide-react';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect('/dashboard');
  const params = await searchParams;

  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      {/* Left: the product argument */}
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-border bg-bg-subtle p-12 lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-40 -left-32 size-[34rem] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, var(--color-brand) 0%, transparent 68%)' }}
        />
        <div className="relative">
          <div className="flex items-center gap-2.5">
            <div className="grid size-9 place-items-center rounded-lg bg-brand text-bg">
              <Sparkles className="size-5" />
            </div>
            <span className="text-lg font-semibold tracking-tight">IntentOS</span>
          </div>
        </div>

        <div className="relative max-w-lg space-y-7">
          <h1 className="text-4xl leading-[1.12] font-semibold tracking-tight text-balance">
            Don&apos;t navigate applications.{' '}
            <span className="text-brand-hi">Tell them what you want.</span>
          </h1>
          <p className="text-sm leading-relaxed text-fg-muted">
            Traditional consoles make you learn their information architecture. IntentOS takes an
            objective in plain language, builds the shortest valid workflow, checks it against your
            permissions, executes only registered operations, verifies the result against live state,
            and writes it all to a tamper-evident audit trail.
          </p>
          <ul className="space-y-3.5 text-sm">
            {(
              [
                { Icon: Workflow, text: 'Intent becomes a validated plan — a DAG of registered actions, never free-form code.' },
                { Icon: ShieldCheck, text: 'Permissions are deterministic application logic. The model never decides what you may do.' },
                { Icon: ScrollText, text: 'Every decision, execution and verification is hash-chained and independently checkable.' },
              ] as const
            ).map(({ Icon, text }) => (
              <li key={text} className="flex gap-3 text-fg-muted">
                <Icon className="mt-0.5 size-4 shrink-0 text-brand-hi" />
                <span className="leading-relaxed">{text}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-fg-subtle">
          Synthetic demonstration data. No real customer information.
        </p>
      </section>

      {/* Right: sign-in */}
      <section className="relative flex items-center justify-center p-6 sm:p-12">
        {/* Signed-out visitors get the theme switch too; there is no topbar here. */}
        <div className="absolute top-4 right-4">
          <ThemeToggle />
        </div>
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <div className="flex items-center gap-2.5">
              <div className="grid size-9 place-items-center rounded-lg bg-brand text-bg">
                <Sparkles className="size-5" />
              </div>
              <span className="text-lg font-semibold tracking-tight">IntentOS</span>
            </div>
          </div>
          <h2 className="text-xl font-semibold tracking-tight">Sign in</h2>
          <p className="mt-1.5 text-xs text-fg-subtle">
            Pick a demo role — each one has genuinely different capabilities.
          </p>
          <LoginForm callbackUrl={params.callbackUrl} initialError={params.error} />
        </div>
      </section>
    </main>
  );
}
