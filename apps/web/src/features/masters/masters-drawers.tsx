import { StockTransferDrawer } from '../inventory/stock-transfer-drawer';
import { CategoriesDrawer } from './categories-drawer';
import { MasterCreateDrawer, type MasterEntityTab } from './master-create-drawer';
import type { EditableMasterRecord, MastersOverviewDto } from './masters.types';

export interface MastersDrawersProps {
  activeTab: MasterEntityTab;
  isProducts: boolean;
  data: MastersOverviewDto;
  showCategories: boolean;
  transferProductId: string | null;
  isDrawerOpen: boolean;
  editRecord?: EditableMasterRecord;
  actionSeq?: number;
  onCloseCategories: () => void;
  onFilterByCategory: (id: string) => void;
  onCategoryArchived: (id: string) => void;
  onCloseTransfer: () => void;
  onCloseDrawer: () => void;
}

export function MastersDrawers({
  activeTab,
  isProducts,
  data,
  showCategories,
  transferProductId,
  isDrawerOpen,
  editRecord,
  actionSeq,
  onCloseCategories,
  onFilterByCategory,
  onCategoryArchived,
  onCloseTransfer,
  onCloseDrawer,
}: MastersDrawersProps) {
  return (
    <>
      {isProducts && (
        <CategoriesDrawer
          isOpen={showCategories}
          categories={data.categories ?? []}
          onClose={onCloseCategories}
          onFilterByCategory={onFilterByCategory}
          onCategoryArchived={onCategoryArchived}
        />
      )}

      {transferProductId && (
        <StockTransferDrawer isOpen initialProductId={transferProductId} onClose={onCloseTransfer} />
      )}

      {isDrawerOpen && (
        <MasterCreateDrawer
          key={`${activeTab}-${editRecord?.id ?? 'new'}-${actionSeq ?? 0}`}
          isOpen
          entity={activeTab}
          editRecord={editRecord}
          data={data}
          onClose={onCloseDrawer}
        />
      )}
    </>
  );
}
