import { useTranslation } from 'react-i18next';

export function useDocumentPrintLabels() {
  const { t } = useTranslation('settings');

  return {
    salesOrderTemplate: t('features.defaults.salesOrderTemplate'),
    purchaseOrderTemplate: t('features.defaults.purchaseOrderTemplate'),
    dispatchTemplate: t('features.defaults.dispatchTemplate'),
    journalTemplate: t('features.defaults.journalTemplate'),
  };
}
