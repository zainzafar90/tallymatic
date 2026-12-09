import { ArrowDownLeft, ArrowLeftRight, FileCheck2, Plus, Receipt, Scale } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import type { BankingDrawerMode } from './banking-action-drawer';
import { BANKING_TABS, type BankingViewMode } from './banking-view-config';
import { useSmartSettings } from '../settings/smart-settings.queries';
import type { BankingOverviewDto } from './banking.types';

export interface BankingPageHeaderProps {
  view: BankingViewMode;
  data: BankingOverviewDto;
  onOpenDrawer: (mode: BankingDrawerMode) => void;
  onNewBank: () => void;
  onPrimary: () => void;
  onChangeView: (view: BankingViewMode) => void;
}

export function BankingPageHeader({ view, data, onOpenDrawer, onNewBank, onPrimary, onChangeView }: BankingPageHeaderProps) {
  const { t } = useTranslation('banking');
  const iconClass = 'size-3.5 text-zinc-400';
  const showPdc = useSmartSettings().data?.modules.pdc ?? true;
  const tabs = BANKING_TABS.filter((tab) => tab !== 'cheques' || showPdc);
  const activeTab = view === 'books' ? 'cheques' : view;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{t(`views.${view}`)}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {t('page.subtitle', {
              accounts: t('page.accountCount', { count: data.bankAccounts.length }),
              pending: t('page.pendingCount', { count: data.summary.pendingPdcCount }),
            })}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ActionMenu
            label={t('page.recordEntry')}
            items={[
              { label: t('menu.expense'), icon: <Receipt className={iconClass} />, onClick: () => onOpenDrawer('expense') },
              { label: t('menu.receipt'), icon: <ArrowDownLeft className={iconClass} />, onClick: () => onOpenDrawer('receipt') },
              { label: t('menu.transfer'), icon: <ArrowLeftRight className={iconClass} />, onClick: () => onOpenDrawer('transfer') },
              { label: t('menu.contra'), icon: <Scale className={iconClass} />, onClick: () => onOpenDrawer('contra') },
              { label: t('menu.pdc'), icon: <FileCheck2 className={iconClass} />, onClick: () => onOpenDrawer('pdc') },
              { label: t('menu.addAccount'), icon: <Plus className={iconClass} />, disabled: !data.bankSectionId, onClick: onNewBank },
            ]}
          />
          <Button size="sm" variant="primary" onClick={onPrimary} disabled={view === 'accounts' && !data.bankSectionId}>
            <Plus className="size-3.5" /> {t(`primary.${view}`)}
          </Button>
        </div>
      </div>

      <div role="tablist" className="flex flex-wrap gap-1.5">
        {tabs.map((tab) => (
          <Button
            key={tab}
            role="tab"
            aria-selected={activeTab === tab}
            size="xs"
            variant={activeTab === tab ? 'dark' : 'outline'}
            onClick={() => onChangeView(tab)}
          >
            {t(`tabs.${tab}`)}
          </Button>
        ))}
      </div>

      {(view === 'cheques' || view === 'books') && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant={view === 'cheques' ? 'dark' : 'outline'} onClick={() => onChangeView('cheques')}>
            {t('page.pdcTab', { count: data.summary.pendingPdcCount })}
          </Button>
          <Button size="xs" variant={view === 'books' ? 'dark' : 'outline'} onClick={() => onChangeView('books')}>
            {t('page.booksTab')}
          </Button>
        </div>
      )}
    </>
  );
}
