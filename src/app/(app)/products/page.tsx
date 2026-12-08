import { redirect } from 'next/navigation';
import { Package, Star } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getProducts } from '@/lib/data/queries';
import { PageHeader } from '@/components/layout/page-header';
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

const FILTER_KEYS = ['q', 'category', 'brand', 'maxPrice'] as const;

export default async function ProductsPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  const sp = await searchParams;
  const flat = Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  ) as Record<string, string | undefined>;

  const { items, categories, brands } = await getProducts(principal, flat);

  return (
    <>
      <PageHeader
        icon={<Package />}
        title="Catalogue"
        description="Ask the console to “compare the top three wireless headphones under ₹20,000” — it searches here, then opens a comparison over this page."
      />

      <div className="mb-4 space-y-3">
        <FilterToolbar
          fields={[
            { key: 'q', label: 'Search', kind: 'text', placeholder: 'Name, brand or SKU' },
            { key: 'category', label: 'Category', kind: 'select', options: categories.map((c) => ({ value: c, label: c })) },
            { key: 'brand', label: 'Brand', kind: 'select', options: brands.map((b) => ({ value: b, label: b })) },
          ]}
        />
        <FilterBridge scope="products" keys={FILTER_KEYS} />
      </div>

      <Card>
        <CardContent className="px-0 py-1">
          {items.length === 0 ? (
            <div className="p-5">
              <EmptyState icon={<Package />} title="No products match these filters" description="Clear a filter, or widen the search." />
            </div>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>SKU</TH><TH>Product</TH><TH>Category</TH>
                  <TH className="text-right">Price</TH><TH className="text-right">Rating</TH><TH className="text-right">Stock</TH>
                </TR>
              </THead>
              <TBody>
                {items.map((p) => (
                  <TR key={String(p._id)}>
                    <TD>
                      <Highlightable id={`sku-${p.sku}`} className="inline-block rounded px-1">
                        <span className="font-mono text-[11px] text-fg">{p.sku}</span>
                      </Highlightable>
                    </TD>
                    <TD>
                      <p className="text-xs font-medium text-fg">{p.name}</p>
                      <p className="text-[11px] text-fg-subtle">{p.brand}</p>
                    </TD>
                    <TD className="text-xs">{p.category}</TD>
                    <TD className="text-right font-mono text-xs tabular-nums text-fg">{formatINR(p.price)}</TD>
                    <TD className="text-right">
                      <span className="inline-flex items-center gap-1 text-xs tabular-nums">
                        <Star className="size-3 text-warn" /> {p.rating.toFixed(1)}
                        <span className="text-fg-subtle">({p.ratingCount})</span>
                      </span>
                    </TD>
                    <TD className="text-right">
                      <Badge tone={stockTone(p.stock, p.reorderLevel)}>{p.stock} in stock</Badge>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
