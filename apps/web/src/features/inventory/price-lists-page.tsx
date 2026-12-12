import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { positiveMoneySchema } from '@tezaccount/shared';
import { useUrlParam } from '../../app/url-state';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { usePriceListPage, usePriceListPageBounds } from './use-price-list-page';
import { PriceListCustomersCard } from './price-list-customers-card';
import { PriceListHeaderCard } from './price-list-header-card';
import { PriceListRatesCard } from './price-list-rates-card';
import {
  useCreatePriceListMutation,
  usePriceListsOverview,
  useRemovePriceListRateMutation,
  useSavePriceListRatesMutation,
} from './price-lists.queries';
import { PriceListsSidebar } from './price-lists-sidebar';
import { apiErrorMessage } from '../../app/api-error-message';

type DraftRates = Record<string, { price: string; override: boolean }>;

export interface PriceListsPageProps {
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function PriceListsPage({ initialAction, actionSeq, onConsumeAction }: PriceListsPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('inventory');
  const paging = usePriceListPage('tier', 12);
  const [selectedId, setSelectedId] = useUrlParam('selectedId', '');
  const query = usePriceListsOverview(paging.filter, selectedId);

  usePriceListPageBounds(paging, query);

  const createMut = useCreatePriceListMutation();
  const ratesMut = useSavePriceListRatesMutation();
  const removeRateMut = useRemovePriceListRateMutation();

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [drafts, setDrafts] = useState<Record<string, DraftRates>>({});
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
  const active = query.isPlaceholderData && selectedId && data.selected?.id !== selectedId ? null : data.selected;
  const draftRates = active ? drafts[active.id] ?? {} : {};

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
      .map(([productId, v]) => ({ productId, customPriceMajor: v.price.trim(), overrideDiscounts: v.override }));

    if (!items.length || items.some((item) => !positiveMoneySchema.safeParse(item.customPriceMajor).success)) {
      toast.info(t('priceLists.toast.enterRate'));

      return;
    }

    try {
      await ratesMut.mutateAsync({ id: active.id, items });
      setDrafts(({ [active.id]: _saved, ...rest }) => rest);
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
      setDrafts((prior) => {
        const { [productId]: _removed, ...rest } = prior[active.id] ?? {};

        return { ...prior, [active.id]: rest };
      });
      toast.success(t('priceLists.toast.rateRemoved'));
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
          paging={paging}
          total={data.total}
          activeId={active?.id}
          newName={newName}
          newDesc={newDesc}
          isCreating={createMut.isPending}
          onNameChange={setNewName}
          onDescChange={setNewDesc}
          onCreate={(e) => void handleCreateList(e)}
          onSelect={setSelectedId}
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
                draftRates={draftRates}
                currencyPrefix={currencyPrefix}
                isSaving={ratesMut.isPending}
                isRemoving={removeRateMut.isPending}
                onChangeDraft={(pid, next) => setDrafts((prior) => ({
                  ...prior, [active.id]: { ...prior[active.id], [pid]: next },
                }))}
                onSave={() => void handleSaveRates()}
                onRemoveRate={(pid) => void handleRemoveRate(pid)}
              />

              <PriceListCustomersCard active={active} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
