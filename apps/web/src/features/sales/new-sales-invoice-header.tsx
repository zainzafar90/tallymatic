import { ArrowLeft } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeColor } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';

type SalesKey = ParseKeys<'sales'>;

const FBR_PILL: Record<string, { labelKey: SalesKey; color: BadgeColor }> = {
  sandbox: { labelKey: 'newInvoice.fbr.sandbox', color: 'amber' },
  live: { labelKey: 'newInvoice.fbr.live', color: 'emerald' },
};

export interface NewSalesInvoiceHeaderProps {
  isDuplicate: boolean;
  fiscalMode: string;
  isPosting: boolean;
  canPost: boolean;
  onBack: () => void;
  onSaveAndNew: () => void;
}

export function NewSalesInvoiceHeader({ isDuplicate, fiscalMode, isPosting, canPost, onBack, onSaveAndNew }: NewSalesInvoiceHeaderProps) {
  const { t } = useTranslation(['sales', 'common']);
  const fbrPill = FBR_PILL[fiscalMode];

  return (
    <SectionHeader
      title={isDuplicate ? t('newInvoice.titleDuplicate') : t('newInvoice.title')}
      subtitle={t('newInvoice.subtitle')}
      badge={fbrPill ? <Badge color={fbrPill.color}>{t(fbrPill.labelKey)}</Badge> : undefined}
      actions={(
        <div className="flex items-center gap-2">
          <Button type="button" size="xs" variant="outline" onClick={onBack}>
            <ArrowLeft className="size-3.5 rtl:rotate-180" /> {t('newInvoice.backToInvoices')}
          </Button>
          <Button type="button" size="xs" variant="outline" disabled={isPosting || !canPost} onClick={onSaveAndNew}>
            {t('newInvoice.saveAndNew')}
          </Button>
          <Button type="submit" name="post" size="xs" variant="primary" disabled={isPosting || !canPost}>
            {isPosting ? t('common:states.posting') : t('newInvoice.postInvoice')}
          </Button>
        </div>
      )}
    />
  );
}
