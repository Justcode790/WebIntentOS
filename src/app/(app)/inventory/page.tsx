import { redirect } from 'next/navigation';
import { Boxes, TriangleAlert } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getInventory } from '@/lib/data/queries';
import { PageHeader, StatTile } from '@/components/layout/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/misc';
import { Highlightable } from '@/components/layout/driver-surfaces';
import { FilterBridge } from '@/components/layout/filter-bridge';
import { FilterToolbar } from '@/components/layout/filter-toolbar';
import { formatINR } from '@/lib/utils';
import { stockTone } from '@/lib/ui/tones';

export const dynamic = 'force-dynamic';

const FILTER_KEYS = ['category', 'belowReorderOnly', 'warehouse'] as const;

export default async function InventoryPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  const sp = await searchParams;
  const flat = Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  ) as Record<string, string | undefined>;

  const { items, belowReorderCount, categories } = await getInventory(principal, flat);
  const canWrite = principal.permissions.has('inventory:write');
  const stockValue = items.reduce((sum, p) => sum + p.stock * p.costPrice, 0);

  return (
    <>
      <PageHeader
        icon={<Boxes />}
        title="Inventory"
        description={
          canWrite
            ? 'You can adjust stock through the console — every adjustment is a registered action with a magnitude guard and an audit entry.'
            : 'Read-only for your role. Stock adjustments need the inventory:write permission.'
        }
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatTile label="SKUs in view" value={items.length} />
        <StatTile
          label="Below reorder level"
          value={belowReorderCount}
          tone={belowReorderCount > 0 ? 'warn' : 'ok'}
          hint="Across the whole active catalogue"
        />
        <StatTile label="Stock at cost" value={formatINR(stockValue, { compact: true })} hint="Units in view × cost price" />
      </div>

      <div className="mb-4 space-y-3">
        <FilterToolbar
          fields={[
            { key: 'category', label: 'Category', kind: 'select', options: categories.map((c) => ({ value: c, label: c })) },
            { key: 'belowReorderOnly', label: 'Below reorder only', kind: 'toggle' },
          ]}
        />
        <FilterBridge scope="inventory" keys={FILTER_KEYS} />
      </div>

      <Card>
        <CardContent className="px-0 py-1">
          {items.length === 0 ? (
            <div className="p-5">
              <EmptyState icon={<Boxes />} title="Nothing to restock" description="No SKU in this view is below its reorder level." />
            </div>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>SKU</TH><TH>Product</TH><TH>Warehouse</TH>
                  <TH className="text-right">Stock</TH><TH className="text-right">Reorder at</TH><TH className="text-right">Headroom</TH><TH>State</TH>
                </TR>
              </THead>
              <TBody>
                {items.map((p) => {
                  const headroom = p.stock - p.reorderLevel;
                  return (
                    <TR key={String(p._id)}>
                      <TD>
                        <Highlightable id={`sku-${p.sku}`} className="inline-block rounded px-1">
                          <span className="font-mono text-[11px] text-fg">{p.sku}</span>
                        </Highlightable>
                      </TD>
                      <TD>
                        <p className="text-xs font-medium text-fg">{p.name}</p>
                        <p className="text-[11px] text-fg-subtle">{p.brand} · {p.category}</p>
                      </TD>
                      <TD className="text-xs">{p.warehouse}</TD>
                      <TD className="text-right font-mono text-xs tabular-nums text-fg">{p.stock}</TD>
                      <TD className="text-right font-mono text-xs tabular-nums text-fg-subtle">{p.reorderLevel}</TD>
                      <TD className="text-right font-mono text-xs tabular-nums">
                        <span className={headroom < 0 ? 'text-danger' : 'text-fg-subtle'}>
                          {headroom > 0 ? `+${headroom}` : headroom}
                        </span>
                      </TD>
                      <TD>
                        <Badge tone={stockTone(p.stock, p.reorderLevel)}>
                          {p.stock === 0 ? <><TriangleAlert /> out of stock</> : p.stock < p.reorderLevel ? 'restock' : 'healthy'}
                        </Badge>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
