import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import type { BusinessUnitSummary } from '../khata/khata.types';
import { useAccountingStatements } from './accounting.queries';
import type { AccountingBasis } from './accounting.types';
import { ClearingLogPanel } from './clearing-log-panel';
import { DivisionSettlementStrip } from './division-settlement-strip';
import { NominalActivityTable } from './nominal-activity-table';
import { ProfitLossPanel } from './profit-loss-panel';
import { TrialBalanceTable } from './trial-balance-table';

export interface AccountingPageProps {
  businessUnits: BusinessUnitSummary[];
}

export default function AccountingPage({ businessUnits }: AccountingPageProps) {
  const [basis, setBasis] = useState<AccountingBasis>('accrual');
  const [unitFilter, setUnitFilter] = useState('');
  const statementsQuery = useAccountingStatements(basis, unitFilter);

  if (statementsQuery.isLoading || !statementsQuery.data) {
    return (
      <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
        Loading general ledger...
      </div>
    );
  }

  const data = statementsQuery.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="General Ledger, Trial Balance & Division Cashbox"
        subtitle={`Immutable double-entry ledger (${data.coaCount} seeded Octal-compatible 6-digit accounts · ${data.nominalActivityCount} posted lines)`}
        badge={
          data.trialBalance.isBalanced ? (
            <Badge color="emerald">
              <CheckCircle2 className="size-3.5" /> Balanced to the Paisa
            </Badge>
          ) : null
        }
        actions={
          <>
            <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
              <Button
                size="xs"
                variant={basis === 'accrual' ? 'dark' : 'ghost'}
                onClick={() => setBasis('accrual')}
              >
                Accrual Basis
              </Button>
              <Button
                size="xs"
                variant={basis === 'cash' ? 'dark' : 'ghost'}
                onClick={() => setBasis('cash')}
              >
                Cash Accounting
              </Button>
            </div>

            <Select
              value={unitFilter}
              options={[
                { value: '', label: 'All Business Units' },
                ...businessUnits.map((unit) => ({ value: unit.id, label: `${unit.name} Only` })),
              ]}
              onChange={setUnitFilter}
              className="min-w-44"
            />
          </>
        }
      />

      <DivisionSettlementStrip businessUnits={businessUnits} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <TrialBalanceTable basis={basis} trialBalance={data.trialBalance} />
        <div className="space-y-4 lg:col-span-5">
          <ProfitLossPanel basis={basis} profitAndLoss={data.profitAndLoss} />
          <ClearingLogPanel clearings={data.clearings} />
        </div>
      </div>

      <NominalActivityTable rows={data.nominalRows} />
    </div>
  );
}
