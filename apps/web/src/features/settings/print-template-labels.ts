import { useTranslation } from 'react-i18next';

export function usePrintTemplateLabels() {
  const { t } = useTranslation('settings');

  return {
    styles: {
      mini: t('namedPrint.styles.mini'),
      urdu: t('namedPrint.styles.urdu'),
      a4_en: t('namedPrint.styles.a4_en'),
      delivery_note: t('namedPrint.styles.delivery_note'),
      a4: t('namedPrint.styles.a4'),
      mini80mm: t('namedPrint.styles.mini80mm'),
    },
    types: {
      SI: t('namedPrint.types.SI'),
      SC: t('namedPrint.types.SC'),
      SO: t('namedPrint.types.SO'),
      SR: t('namedPrint.types.SR'),
      GDNSI: t('namedPrint.types.GDNSI'),
      GDNSO: t('namedPrint.types.GDNSO'),
      VI: t('namedPrint.types.VI'),
      VC: t('namedPrint.types.VC'),
      PO: t('namedPrint.types.PO'),
      VP: t('namedPrint.types.VP'),
      GRNPO: t('namedPrint.types.GRNPO'),
      GRNVI: t('namedPrint.types.GRNVI'),
      CUS: t('namedPrint.types.CUS'),
      SUP: t('namedPrint.types.SUP'),
      FA: t('namedPrint.types.FA'),
      LC: t('namedPrint.types.LC'),
      LND: t('namedPrint.types.LND'),
      PRD: t('namedPrint.types.PRD'),
    },
  };
}
