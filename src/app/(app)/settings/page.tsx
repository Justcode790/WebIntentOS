import { redirect } from 'next/navigation';
import { Settings as SettingsIcon, ShieldCheck } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { bootstrapRegistry, listActions } from '@/lib/registry';
import { PERMISSION_LABELS, ROLE_PERMISSIONS } from '@/lib/permissions/matrix';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { ProviderStatus } from '@/components/settings/provider-status';
import { formatINR } from '@/lib/utils';
import { SIDE_EFFECT_TONE } from '@/lib/ui/tones';
import type { Permission } from '@/types/domain';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  bootstrapRegistry();

  const actions = listActions().sort((a, b) => a.id.localeCompare(b.id));
  const myPermissions = [...principal.permissions].sort();
  const allPermissions = Object.keys(PERMISSION_LABELS) as Permission[];

  return (
    <>
      <PageHeader
        icon={<SettingsIcon />}
        title="Settings"
        description="What this installation can do, who you are to it, and which planner is answering."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>AI planner</CardTitle>
            <CardDescription>
              The provider is interchangeable. The model only ever proposes registered action ids — it never
              reaches the database and never decides a permission.
            </CardDescription>
          </CardHeader>
          <CardContent><ProviderStatus /></CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4 text-brand-hi" /> Your access</CardTitle>
            <CardDescription>Resolved server-side from the session. The browser never supplies its own role.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <dl className="grid gap-x-6 gap-y-1.5 text-[11px] sm:grid-cols-2">
              {[
                ['Name', principal.name],
                ['Role', principal.role],
                ['Refund limit', formatINR(principal.attributes.refundLimit)],
                ['Can approve own requests', principal.attributes.canApproveOwnRequests ? 'yes' : 'no'],
                ['Region', principal.attributes.region],
                ['Permissions held', `${myPermissions.length} of ${allPermissions.length}`],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3">
                  <dt className="text-fg-subtle">{label}</dt>
                  <dd className="text-right font-mono text-fg-muted">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap gap-1.5">
              {allPermissions.map((p) => (
                <Badge key={p} tone={principal.permissions.has(p) ? 'ok' : 'neutral'} className={principal.permissions.has(p) ? '' : 'opacity-50'}>
                  {p}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Role matrix</CardTitle>
          <CardDescription>
            The whole RBAC table, as the permission engine reads it. Attribute-based guards (refund limits, export
            scope, stock magnitude) run on top of this and can escalate rather than simply deny.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 py-1">
          <Table>
            <THead>
              <TR>
                <TH>Permission</TH>
                {Object.keys(ROLE_PERMISSIONS).map((role) => <TH key={role} className="text-center">{role}</TH>)}
              </TR>
            </THead>
            <TBody>
              {allPermissions.map((p) => (
                <TR key={p}>
                  <TD>
                    <span className="font-mono text-[11px] text-fg">{p}</span>
                    <span className="ml-2 text-[11px] text-fg-subtle">{PERMISSION_LABELS[p]}</span>
                  </TD>
                  {Object.entries(ROLE_PERMISSIONS).map(([role, perms]) => (
                    <TD key={role} className="text-center">
                      {perms.includes(p) ? <span className="text-ok">●</span> : <span className="text-border-hi">–</span>}
                    </TD>
                  ))}
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Action registry</CardTitle>
          <CardDescription>
            {actions.length} registered actions — the only operations any plan can contain. Anything not in this table
            cannot be executed, whatever the model proposes.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 py-1">
          <Table>
            <THead>
              <TR>
                <TH>Action</TH><TH>What it does</TH><TH>Effect</TH><TH>Permissions</TH><TH className="text-center">Idempotent</TH><TH className="text-center">Available to you</TH>
              </TR>
            </THead>
            <TBody>
              {actions.map((a) => {
                const allowed = a.permissions.every((p) => principal.permissions.has(p));
                return (
                  <TR key={a.id}>
                    <TD>
                      <p className="font-mono text-[11px] text-fg">{a.id}</p>
                      <p className="text-[10px] text-fg-subtle">v{a.version}</p>
                    </TD>
                    <TD className="max-w-md text-[11px] leading-relaxed">{a.description}</TD>
                    <TD><Badge tone={SIDE_EFFECT_TONE[a.sideEffect] ?? 'neutral'}>{a.sideEffect}</Badge></TD>
                    <TD className="text-[10px]">
                      <div className="flex flex-wrap gap-1">
                        {a.permissions.map((p) => <span key={p} className="font-mono text-fg-subtle">{p}</span>)}
                      </div>
                      {a.guards?.length ? (
                        <p className="mt-1 text-[10px] text-warn">guards: {a.guards.map((g) => g.name).join(', ')}</p>
                      ) : null}
                    </TD>
                    <TD className="text-center text-[11px]">
                      {a.idempotent ? <span className="text-ok">yes</span> : <span className="text-warn">no</span>}
                    </TD>
                    <TD className="text-center">
                      {allowed ? <span className="text-ok">●</span> : <span className="text-danger">–</span>}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
