import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { PriceListCustomersCard } from './price-list-customers-card';
import { PriceListHeaderCard } from './price-list-header-card';
import { PriceListRatesCard } from './price-list-rates-card';
import {
  useAssignPriceListCustomersMutation,
  useCreatePriceListMutation,
  usePriceListsOverview,
  useRemovePriceListRateMutation,
  useSavePriceListRatesMutation,
} from './price-lists.queries';
import { PriceListsSidebar } from './price-lists-sidebar';
import { apiErrorMessage } from '../../app/api-error-message';

export interface PriceListsPageProps {
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function PriceListsPage({ initialAction, actionSeq, onConsumeAction }: PriceListsPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('inventory');
  const query = usePriceListsOverview();
  const createMut = useCreatePriceListMutation();
  const ratesMut = useSavePriceListRatesMutation();
  const removeRateMut = useRemovePriceListRateMutation();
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
        title={t('priceLists.loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  if (query.isPending || !query.data) {
    return <PageSkeleton variant="split" label={t('priceLists.loading')} />;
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
      toast.success(t('priceLists.toast.created', { name: res.priceList.name }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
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
      toast.info(t('priceLists.toast.enterRate'));

      return;
    }

    try {
      await ratesMut.mutateAsync({ id: active.id, items });
      setDraftRates({});
      toast.success(t('priceLists.toast.saved', { count: items.length }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleRemoveRate(productId: string) {
    if (!active) {
      return;
    }

    try {
      await removeRateMut.mutateAsync({ id: active.id, productId });
      setDraftRates(({ [productId]: _removed, ...rest }) => rest);
      toast.success(t('priceLists.toast.rateRemoved'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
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
      toast.success(t('priceLists.toast.customersUpdated'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title={t('priceLists.title')}
        subtitle={t('priceLists.subtitle')}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <PriceListsSidebar
          ref={formWrapRef}
          priceLists={data.priceLists}
          activeId={active?.id}
          newName={newName}
          newDesc={newDesc}
          isCreating={createMut.isPending}
          onNameChange={setNewName}
          onDescChange={setNewDesc}
          onCreate={(e) => void handleCreateList(e)}
          onSelect={(id) => {
            setSelectedId(id);
            setDraftRates({});
          }}
        />

        <div className="space-y-5 lg:col-span-8">
          {!active ? (
            <div className="rounded-xl border border-dashed border-zinc-950/15 p-8 text-center text-sm text-zinc-500 dark:border-white/15">
              {t('priceLists.selectPrompt')}
            </div>
          ) : (
            <>
              <PriceListHeaderCard active={active} />

              <PriceListRatesCard
                active={active}
                products={data.products}
                draftRates={draftRates}
                currencyPrefix={currencyPrefix}
                isSaving={ratesMut.isPending}
                isRemoving={removeRateMut.isPending}
                onChangeDraft={(pid, next) => setDraftRates((p) => ({ ...p, [pid]: next }))}
                onSave={() => void handleSaveRates()}
                onRemoveRate={(pid) => void handleRemoveRate(pid)}
              />

              <PriceListCustomersCard
                customers={data.customers}
                assignedIds={assignedSet}
                isPending={custMut.isPending}
                onToggle={(id) => void handleToggleCustomer(id)}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
