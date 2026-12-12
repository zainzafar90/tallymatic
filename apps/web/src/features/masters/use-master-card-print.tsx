import { Printer } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { usePrintTemplateLabels } from '../settings/print-template-labels';
import type { ApiEntity } from './masters-directory-rows';

const types = { customers: 'CUS', suppliers: 'SUP', products: 'PRD' } as const;

export function useMasterCardPrint() {
  const { t } = useTranslation('masters');
  const session = useSessionQuery().data;
  const labels = usePrintTemplateLabels();
  const [card, setCard] = useState<{ entity: keyof typeof types; id: string; code: string }>();

  function button(entity: ApiEntity, id: string, code: string) {
    if (entity === 'business-units' || !hasSessionPermission(session, entity, 'view')) {
      return null;
    }

    return (
      <Button size="xs" variant="ghost" aria-label={t('printCard') + ' ' + code}
        className="-ms-2.5 whitespace-nowrap"
        onClick={() => setCard({ entity, id, code })}>
        <Printer className="size-3.5 text-emerald-700 dark:text-emerald-400" />
        {t('printCard')}
      </Button>
    );
  }

  const preview = card && (
    <VoucherPdfModal
      isOpen
      title={labels.types[types[card.entity]] + ' · ' + card.code}
      filename={types[card.entity] + '-' + card.code.replace(/[^\p{L}\p{N}._-]+/gu, '-')}
      basePdfUrl={'/api/masters/' + card.entity + '/' + encodeURIComponent(card.id) + '/card.pdf'}
      documentType={types[card.entity]}
      onClose={() => setCard(undefined)}
    />
  );

  return { button, preview };
}
