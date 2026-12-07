import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { todayPktIsoDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { ImportBatchResult } from './platform.api';

const SAMPLE_CSV: Record<string, string> = {
  customers: 'accountNo,customerName,phone,discountPct,creditLimit\nCUS-2001,Al-Madina Traders,0300-1112233,5%,"250,000"',
  suppliers: 'accountNo,supplierName,phone,whtRatePct\nSUP-2001,Lahore Mobile Wholesale,0321-4445566,4.5',
  coa: 'code,name,category,sectionCode,isBankOrCash\n230915,HBL Hall Road Current,asset,2309,true',
  products_opening_stock: 'code,name,salesPrice,costPrice,openingStock,lotCode\nLCD-15-PRO,iPhone 15 6.1" OLED Panel,28500,21000,6,OS-15-A',
  price_lists: 'priceListName,productCode,customPrice,overrideDiscounts,customerCode\nHall Road Wholesale,LCD-15-PRO,26500,true,CUS-2001',
  customer_opening_balances: 'accountNumber,amount,dueDate,divisionCode\nCUS-2001,75000,2026-12-15,MOB',
  supplier_opening_balances: 'accountNumber,amount,dueDate,divisionCode\nSUP-2001,120000,2026-12-20,MOB',
  opening_balances: 'accountCode,debit,credit,memo\n230901,50000,0,Opening Cash\n310201,0,50000,Opening Equity',
};

const DATASET_OPTIONS = [
  { value: 'customers', label: 'Customers Directory (CSV)' },
  { value: 'suppliers', label: 'Suppliers Directory (CSV)' },
  { value: 'coa', label: 'Chart of Accounts (CSV)' },
  { value: 'products_opening_stock', label: 'Products & Opening Stock (Multi-Lot FIFO)' },
  { value: 'price_lists', label: 'Wholesale Price Lists (CSV)' },
  { value: 'customer_opening_balances', label: 'Customer Opening Balances (AR Invoices)' },
  { value: 'supplier_opening_balances', label: 'Supplier Opening Balances (AP Bills)' },
  { value: 'opening_balances', label: 'Other Opening Trial Balances (Non-Control JN)' },
];

export interface OctalImportDrawerProps {
  isSubmitting: boolean;
  lastResult?: ImportBatchResult | null;
  onRunImport: (payload: Record<string, unknown> & { idempotencyKey?: string }) => void;
}

export function OctalImportDrawer({ isSubmitting, lastResult, onRunImport }: OctalImportDrawerProps) {
  const [entityType, setEntityType] = useState('customers');
  const [entryDate, setEntryDate] = useState(() => todayPktIsoDate());
  const [csvText, setCsvText] = useState(SAMPLE_CSV.customers ?? '');
  const [fileName, setFileName] = useState('');
  const commitKeyRef = useRef<string>(crypto.randomUUID());

  function resetKey() {
    commitKeyRef.current = crypto.randomUUID();
  }

  function handleEntityChange(next: string) {
    setEntityType(next);
    setCsvText(SAMPLE_CSV[next] ?? '');
    setFileName('');
    resetKey();
  }

  function handleFileUpload(file: File | null) {
    if (!file) {
      return;
    }

    setFileName(file.name);
    resetKey();
    void file.text().then((text) => setCsvText(text));
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Dataset Type</label>
          <Select value={entityType} onChange={handleEntityChange} options={DATASET_OPTIONS} />
        </div>
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Cutover Date</label>
          <Input type="date" value={entryDate} onChange={(e) => {
            setEntryDate(e.target.value);
            resetKey();
          }} className="mt-1" />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-zinc-950/15 bg-zinc-50 px-3 py-2.5 dark:border-white/15 dark:bg-white/[3%]">
        <div className="text-xs text-zinc-600 dark:text-zinc-300">
          {fileName ? `Loaded file: ${fileName}` : 'Upload a .csv export (up to 10,000 rows) or paste below'}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-950/15 bg-white px-2.5 py-1 text-xs font-semibold text-zinc-900 hover:bg-zinc-50 dark:border-white/15 dark:bg-zinc-900 dark:text-white">
          <Upload className="size-3.5" /> Choose CSV File
          <input
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)}
          />
        </label>
      </div>

      <div>
        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">CSV Content (Header Row Required)</label>
        <textarea
          rows={6}
          value={csvText}
          onChange={(e) => {
            setCsvText(e.target.value);
            resetKey();
          }}
          className="font-mono-num mt-1 w-full rounded-lg border border-zinc-950/15 bg-white p-2.5 text-xs text-zinc-950 dark:border-white/15 dark:bg-zinc-900 dark:text-white"
        />
      </div>

      {lastResult && (
        <div className="rounded-lg border border-zinc-950/10 bg-zinc-50 p-3 text-xs dark:border-white/10 dark:bg-white/[4%]">
          <p className="font-semibold text-zinc-950 dark:text-white">
            {lastResult.dryRun ? 'Dry-Run Result' : 'Import Summary'}: {lastResult.importedRows}/{lastResult.totalRows} rows ready · {lastResult.skippedRows} skipped
          </p>
          {lastResult.errors.length > 0 && (
            <div className="mt-2 max-h-36 overflow-y-auto rounded border border-rose-500/20 bg-rose-500/5 p-2">
              {lastResult.errors.slice(0, 30).map((err) => (
                <p key={`${err.row}-${err.reason}`} className="text-[11px] text-rose-700 dark:text-rose-300">
                  Row {err.row}: {err.reason}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          disabled={isSubmitting || csvText.trim().length < 3}
          onClick={() => onRunImport({ entityType, sourceFormat: 'octal_csv', dryRun: true, entryDate, csvText })}
        >
          Validate Dry-Run
        </Button>
        <Button
          variant="primary"
          disabled={isSubmitting || csvText.trim().length < 3}
          onClick={() => onRunImport({ entityType, sourceFormat: 'octal_csv', dryRun: false, entryDate, csvText, idempotencyKey: commitKeyRef.current })}
        >
          {isSubmitting ? 'Importing...' : 'Commit Import'}
        </Button>
      </div>
    </div>
  );
}
