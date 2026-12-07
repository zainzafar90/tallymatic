import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { PriceListRatesCard } from './price-list-rates-card';
import {
  useAssignPriceListCustomersMutation,
  useCreatePriceListMutation,
  usePriceListsOverview,
  useSavePriceListRatesMutation,
} from './price-lists.queries';

export interface PriceListsPageProps {
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function PriceListsPage({ initialAction, actionSeq, onConsumeAction }: PriceListsPageProps) {
  const { t } = useLocale();
  const query = usePriceListsOverview();
  const createMut = useCreatePriceListMutation();
  const ratesMut = useSavePriceListRatesMutation();
  const custMut = useAssignPriceListCustomersMutation();

  const [selectedId, setSelectedId] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [draftRates, setDraftRates] = useState<Record<string, { price: string; override: boolean }>>({});
  const formWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialAction === 'new' && query.data) {
      formWrapRef.current?.querySelector('input')?.focus();
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, query.data, onConsumeAction]);

  if (query.isError && !query.data) {
    return (
      <QueryErrorState
        title="Failed to load wholesale price lists"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  if (query.isPending || !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading wholesale price lists...</div>;
  }

  const data = query.data;
  const active = data.priceLists.find((p) => p.id === selectedId) ?? data.priceLists[0] ?? null;
  const assignedSet = new Set(active?.customerIds ?? []);

  async function handleCreateList(e: FormEvent) {
    e.preventDefault();

    if (!newName.trim()) {
      return;
    }

    try {
      const res = await createMut.mutateAsync({ name: newName.trim(), description: newDesc.trim() || undefined, isDefault: false });

      setSelectedId(res.priceList.id);
      setNewName('');
      setNewDesc('');
      toast.success(`Created Price List "${res.priceList.name}"`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function handleSaveRates() {
    if (!active) {
      return;
    }

    const items = Object.entries(draftRates)
      .filter(([, v]) => v.price.trim() !== '' && Number(v.price) > 0)
      .map(([productId, v]) => ({ productId, customPriceMajor: v.price.trim(), overrideDiscounts: v.override }));

    if (items.length === 0) {
      toast.info('Enter a strictly positive custom rate for at least one product');

      return;
    }

    try {
      await ratesMut.mutateAsync({ id: active.id, items });
      setDraftRates({});
      toast.success(`Saved ${items.length} custom rate(s)`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function handleToggleCustomer(customerId: string) {
    if (!active) {
      return;
    }

    const next = new Set(active.customerIds);

    if (next.has(customerId)) {
      next.delete(customerId);
    } else {
      next.add(customerId);
    }

    try {
      await custMut.mutateAsync({ id: active.id, customerIds: [...next] });
      toast.success('Updated assigned customers');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Wholesale Price Lists"
        subtitle="Create tiered rate sheets for wholesale dealers. Assigned customers automatically get custom prices on Sales Invoices."
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div ref={formWrapRef} className="space-y-4 lg:col-span-4">
          <form onSubmit={(e) => void handleCreateList(e)} className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Create New Price List</h3>
            <Input label="Name" placeholder="e.g. Whole Sale AME" value={newName} onChange={(e) => setNewName(e.target.value)} required />
            <Input label="Description" placeholder="Optional tier notes" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
            <Button type="submit" size="xs" variant="primary" disabled={createMut.isPending}>
              <Plus className="size-3.5" /> Create Price List
            </Button>
          </form>

          <div className="divide-y divide-zinc-950/5 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
            {data.priceLists.length === 0 ? (
              <p className="p-4 text-xs text-zinc-500">No price lists yet. Create your first wholesale rate sheet above.</p>
            ) : (
              data.priceLists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
 setSelectedId(pl.id); setDraftRates({}); 
}}
                  className={
                    active?.id === pl.id
                      ? 'flex w-full cursor-pointer items-center justify-between bg-emerald-50/80 px-4 py-3 text-start dark:bg-emerald-500/15'
                      : 'flex w-full cursor-pointer items-center justify-between px-4 py-3 text-start hover:bg-zinc-950/[3%] dark:hover:bg-white/5'
                  }
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{pl.name}</p>
                    <p className="text-[11px] text-zinc-500">{pl.productCount} rates · {pl.customerCount} customer(s)</p>
                  </div>
                  <Badge color="zinc">{pl.status}</Badge>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="space-y-5 lg:col-span-8">
          {!active ? (
            <div className="rounded-xl border border-dashed border-zinc-950/15 p-8 text-center text-sm text-zinc-500 dark:border-white/15">
              Select or create a price list to manage product custom rates and assigned wholesale customers.
            </div>
          ) : (
            <>
              <PriceListRatesCard
                active={active}
                products={data.products}
                draftRates={draftRates}
                currencyPrefix={t.currencyPrefix}
                isSaving={ratesMut.isPending}
                onChangeDraft={(pid, next) => setDraftRates((p) => ({ ...p, [pid]: next }))}
                onSave={() => void handleSaveRates()}
              />

              <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
                <h3 className="mb-3 text-sm font-semibold text-zinc-950 dark:text-white">Assigned Wholesale Customers</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {data.customers.map((c) => (
                    <label key={c.id} className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-950/5 px-3 py-2 text-xs hover:bg-zinc-950/[2%] dark:border-white/5 dark:hover:bg-white/[3%]">
                      <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{c.name} ({c.accountNumber})</span>
                      <input
                        type="checkbox"
                        checked={assignedSet.has(c.id)}
                        disabled={custMut.isPending}
                        onChange={() => void handleToggleCustomer(c.id)}
                        className="size-4 cursor-pointer accent-emerald-600"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
