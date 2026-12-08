import { redirect } from 'next/navigation';
import { getPrincipal } from '@/auth';
import { bootstrapRegistry } from '@/lib/registry';
import { Sidebar } from '@/components/layout/sidebar';
import { Topbar } from '@/components/layout/topbar';
import { IntentConsole } from '@/components/command-bar/intent-console';
import { DriverSurfaces } from '@/components/layout/driver-surfaces';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Identity is resolved server-side on every request. The client never
  // supplies its own role, and the layout is not a security boundary either:
  // each route handler and action re-checks permissions independently.
  const principal = await getPrincipal();
  if (!principal) redirect('/login');

  bootstrapRegistry();

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar role={principal.role} permissions={[...principal.permissions]} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          name={principal.name}
          role={principal.role}
          refundLimit={principal.attributes.refundLimit}
        />
        <DriverSurfaces />
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[90rem] px-4 py-6 sm:px-6 lg:px-8">{children}</div>
        </main>
      </div>
      <IntentConsole />
    </div>
  );
}
