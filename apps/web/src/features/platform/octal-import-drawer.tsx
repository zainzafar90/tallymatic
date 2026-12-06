import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';

const SAMPLE_CSV: Record<string, string> = {
  customers: 'accountNumber,businessName,phone,discountPct,creditLimit\nCUS-OCT-01,Al-Madina Traders,+923001112233,5,250000',
  suppliers: 'accountNumber,businessName,phone,whtRatePct\nSUP-OCT-01,Lahore Solar Wholesale,+923214445566,4.5',
  products_opening_stock: 'code,name,salePrice,costPrice,openingQty,lotCode\nOCT-INV-5K,5kW Hybrid Inverter,145000,118000,4,OS-INV-5K',
  opening_balances: 'accountCode,debit,credit,memo\n230901,50000,0,Opening Cash\n310201,0,50000,Opening Equity',
};

export interface OctalImportDrawerProps {
  isSubmitting: boolean;
  onRunImport: (payload: Record<string, unknown>) => void;
}

export function OctalImportDrawer({ isSubmitting, onRunImport }: OctalImportDrawerProps) {
  const [entityType, setEntityType] = useState('customers');
  const [csvText, setCsvText] = useState(SAMPLE_CSV.customers ?? '');

  function handleEntityChange(next: string) {
    setEntityType(next);
    setCsvText(SAMPLE_CSV[next] ?? '');
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Octal Dataset Type</label>
        <Select
          value={entityType}
          onChange={handleEntityChange}
          options={[
            { value: 'customers', label: 'Customers Directory (CSV)' },
            { value: 'suppliers', label: 'Suppliers Directory (CSV)' },
            { value: 'products_opening_stock', label: 'Products & Opening Stock (OS + FIFO Layers)' },
            { value: 'opening_balances', label: 'Opening Trial Balances (Balanced JN)' },
          ]}
        />
      </div>

      <div>
        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">CSV Content (Header Row Required)</label>
        <textarea
          rows={6}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="font-mono-num mt-1 w-full rounded-lg border border-zinc-950/15 bg-white p-2.5 text-xs text-zinc-950 dark:border-white/15 dark:bg-zinc-900 dark:text-white"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          disabled={isSubmitting}
          onClick={() => onRunImport({ entityType, sourceFormat: 'octal_csv', dryRun: true, csvText })}
        >
          Validate Dry-Run
        </Button>
        <Button
          variant="primary"
          disabled={isSubmitting}
          onClick={() => onRunImport({ entityType, sourceFormat: 'octal_csv', dryRun: false, csvText })}
        >
          {isSubmitting ? 'Importing...' : 'Commit Import'}
        </Button>
      </div>
    </div>
  );
}
