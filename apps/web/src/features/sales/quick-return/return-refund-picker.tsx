import { prorateReturnMinor } from '@tezaccount/accounting-core';
import { minorToNumber, toMinor, type SalesCreditRefundMode } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency, isolateLtr } from '../../../app/format-currency';
import { Select } from '../../../components/ui/select';

function toScaledQty(qty: number): bigint {
  return toMinor(qty, 4);
}

export function resolveDrawerRefundMode(
  surplusAmount: number,
  isWalkIn: boolean,
  selectedMode: SalesCreditRefundMode
): SalesCreditRefundMode | undefined {
  if (toMinor(surplusAmount) <= 0n) {
    return undefined;
  }

  return isWalkIn ? 'cash_refund' : selectedMode;
}

export function estimateSingleLineReturnSurplus(params: {
  qty: number;
  unitNetRate: number;
  unitRemaining: number;
  lineTotalMinor?: string;
  qtySold?: number;
  qtyCredited?: number;
  qtyClaimed?: number;
}): { estCredit: number; surplus: number } {
  const safeQty = Number.isFinite(params.qty) && params.qty > 0 ? params.qty : 0;
  const qtyScaled = toScaledQty(safeQty);
  const estMinor = params.lineTotalMinor && params.qtySold
    ? prorateReturnMinor(BigInt(params.lineTotalMinor), toScaledQty(params.qtySold), qtyScaled, toScaledQty(params.qtyCredited ?? 0) + toScaledQty(params.qtyClaimed ?? 0))
    : prorateReturnMinor(toMinor(params.unitNetRate), 10000n, qtyScaled);
  const remMinor = toMinor(Math.max(0, params.unitRemaining));
  const surplusMinor = estMinor > remMinor ? estMinor - remMinor : 0n;

  return { estCredit: minorToNumber(estMinor), surplus: minorToNumber(surplusMinor) };
}

export function estimateCreditReturnSurplus(params: {
  lines: Array<{ id: string; businessUnitId?: string; unitName: string; qty: number; creditedQty?: number; lineTotal: number }>;
  slices: Array<{ businessUnitId?: string; unitName: string; remaining: number }>;
  qtyByLine: Record<string, string>;
  fallbackBalanceDue: number;
}): number {
  const returnByUnit = new Map<string, bigint>();

  for (const line of params.lines) {
    const qty = Number(params.qtyByLine[line.id] ?? '0');

    if (Number.isFinite(qty) && qty > 0 && line.qty > 0) {
      const key = line.businessUnitId ?? line.unitName;
      const lineTotalMinor = toMinor(line.lineTotal);
      const origQtyScaled = toScaledQty(line.qty);
      const priorScaled = toScaledQty(line.creditedQty ?? 0);
      const reqScaled = toScaledQty(qty);
      const lineCreditMinor = prorateReturnMinor(lineTotalMinor, origQtyScaled, reqScaled, priorScaled);

      returnByUnit.set(key, (returnByUnit.get(key) ?? 0n) + lineCreditMinor);
    }
  }

  const sliceRemByUnit = new Map(params.slices.map((s) => [s.businessUnitId ?? s.unitName, toMinor(Math.max(0, s.remaining))]));
  const fallbackMinor = toMinor(Math.max(0, params.fallbackBalanceDue));
  let totalSurplusMinor = 0n;

  for (const [unitKey, amtMinor] of returnByUnit.entries()) {
    const remMinor = sliceRemByUnit.get(unitKey) ?? fallbackMinor;

    if (amtMinor > remMinor) {
      totalSurplusMinor += amtMinor - remMinor;
    }
  }

  return minorToNumber(totalSurplusMinor);
}

export interface ReturnRefundPickerProps {
  surplusAmount: number;
  isWalkIn: boolean;
  refundMode: SalesCreditRefundMode;
  refundBankCode: string;
  bankAccounts: Array<{ code: string; name: string }>;
  currencyPrefix: string;
  onChangeRefundMode: (mode: SalesCreditRefundMode) => void;
  onChangeBankCode: (code: string) => void;
}

export function ReturnRefundPicker({
  surplusAmount,
  isWalkIn,
  refundMode,
  refundBankCode,
  bankAccounts,
  currencyPrefix,
  onChangeRefundMode,
  onChangeBankCode,
}: ReturnRefundPickerProps) {
  const { t } = useTranslation('sales');

  if (toMinor(surplusAmount) <= 0n) {
    return null;
  }

  const effectiveMode: SalesCreditRefundMode = isWalkIn ? 'cash_refund' : refundMode;
  const formattedSurplus = isolateLtr(formatDisplayCurrency(surplusAmount, currencyPrefix));

  return (
    <div className="space-y-2.5 rounded-lg border border-sky-500/25 bg-sky-500/[6%] p-3">
      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
        {t('quickReturn.refund.heading', { amount: formattedSurplus })}
      </p>

      {isWalkIn ? (
        <p className="text-[11px] text-zinc-600 dark:text-zinc-300">
          {t('quickReturn.refund.walkInCashOnly')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onChangeRefundMode('cash_refund')}
            className={`cursor-pointer rounded-lg border p-2.5 text-start transition ${
              effectiveMode === 'cash_refund'
                ? 'border-emerald-600 bg-emerald-500/10 dark:border-emerald-500'
                : 'border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-950/60'
            }`}
          >
            <p className="text-xs font-semibold text-zinc-950 dark:text-white">{t('quickReturn.refund.cashTitle')}</p>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{t('quickReturn.refund.cashHint')}</p>
          </button>

          <button
            type="button"
            onClick={() => onChangeRefundMode('credit_khata')}
            className={`cursor-pointer rounded-lg border p-2.5 text-start transition ${
              effectiveMode === 'credit_khata'
                ? 'border-emerald-600 bg-emerald-500/10 dark:border-emerald-500'
                : 'border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-950/60'
            }`}
          >
            <p className="text-xs font-semibold text-zinc-950 dark:text-white">{t('quickReturn.refund.creditTitle')}</p>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{t('quickReturn.refund.creditHint')}</p>
          </button>
        </div>
      )}

      {effectiveMode === 'cash_refund' && bankAccounts.length > 0 && (
        <Select
          label={t('quickReturn.refund.payFromAccount')}
          value={refundBankCode}
          options={bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))}
          onChange={onChangeBankCode}
        />
      )}
    </div>
  );
}
