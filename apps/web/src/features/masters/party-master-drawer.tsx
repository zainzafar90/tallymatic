import { useTranslation } from 'react-i18next';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { MasterCreateDrawer } from './master-create-drawer';
import { useMastersOverview } from './masters.queries';

export type PartyEditorTarget = { mode: 'create' } | { mode: 'edit'; id: string };

interface PartyMasterDrawerProps {
  entity: 'customers' | 'suppliers';
  target: PartyEditorTarget;
  onClose: () => void;
}

export function PartyMasterDrawer({ entity, target, onClose }: PartyMasterDrawerProps) {
  const { t } = useTranslation('masters');
  const id = target.mode === 'edit' ? target.id : undefined;
  const query = useMastersOverview({
    entity, limit: 1, slim: true,
    customerId: entity === 'customers' ? id : undefined,
    supplierId: entity === 'suppliers' ? id : undefined,
  });
  const data = query.data;
  const record = data?.[entity].find((party) => party.id === id);

  if (!data || (target.mode === 'edit' && !record)) {
    return (
      <SheetDialog isOpen title={t(`titles.${target.mode}.${entity}`)} size="xl" onClose={onClose}>
        {query.isPending ? (
          <p role="status">{t('page.loading')}</p>
        ) : (
          <QueryErrorState title={t('page.loadFailed')} error={query.error} onRetry={() => void query.refetch()} />
        )}
      </SheetDialog>
    );
  }

  return <MasterCreateDrawer isOpen entity={entity} data={data} editRecord={record} onClose={onClose} />;
}
