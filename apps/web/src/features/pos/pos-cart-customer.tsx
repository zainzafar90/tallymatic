import { useTranslation } from 'react-i18next';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Select } from '../../components/ui/select';
import type { SearchPartyHit } from '../masters/masters-search.api';
import type { PosCheckoutDraft } from './pos-cart-storage';
import { PosCustomerCreditBadge } from './pos-payment-section';

export interface PosCartCustomerProps {
  draft: PosCheckoutDraft;
  activeBankCode: string;
  bankAccounts: Array<{ code: string; name: string }>;
  isCredit: boolean;
  showTopTill: boolean;
  isNamedCustomer: boolean;
  openBalance?: number;
  creditLimit: number;
  currencyPrefix: string;
  onCustomerChange: (val: string, hit?: SearchPartyHit) => void;
  onPatchDraft: (patch: Partial<PosCheckoutDraft>) => void;
}

const mapCustomerOption = (c: SearchPartyHit): ComboboxOption => ({
  value: c.id,
  label: c.businessName,
  description: c.accountNumber,
  keywords: `${c.accountNumber} ${c.phone}`,
});

export function PosCartCustomer({
  draft,
  activeBankCode,
  bankAccounts,
  isCredit,
  showTopTill,
  isNamedCustomer,
  openBalance,
  creditLimit,
  currencyPrefix,
  onCustomerChange,
  onPatchDraft,
}: PosCartCustomerProps) {
  const { t } = useTranslation('pos');
  const customerFallback = draft.customerId && draft.customerName
    ? { value: draft.customerId, label: draft.customerName }
    : undefined;

  return (
    <div className={showTopTill ? 'grid grid-cols-1 gap-2 @[19rem]:grid-cols-2' : 'grid grid-cols-1 gap-2'}>
      <div className="relative min-w-0">
        <AsyncEntityCombobox<SearchPartyHit>
          id="pos-customer-input"
          label={isCredit ? t('cart.customerRequired') : t('cart.customer')}
          entityType="customers"
          value={draft.customerId}
          fallbackOption={customerFallback}
          placeholder={t('cart.walkInPlaceholder')}
          mapOption={mapCustomerOption}
          onSelect={(val, hit) => onCustomerChange(val, hit)}
        />
        {isNamedCustomer && (
          <PosCustomerCreditBadge
            openBalance={openBalance}
            creditLimit={creditLimit}
            currencyPrefix={currencyPrefix}
          />
        )}
      </div>

      {showTopTill && (
        <Select
          label={t('cart.tillAccount')}
          value={activeBankCode}
          onChange={(val) => onPatchDraft({ bankAccountCode: val })}
          options={bankAccounts.map((b) => ({ value: b.code, label: b.name }))}
        />
      )}
    </div>
  );
}
