import { useState } from 'react';
import { History } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { TableContainer } from '../../components/ui/table-container';
import { useAuditLogs } from '../governance/governance.queries';

const ENTITY_OPTIONS = [
  { value: '', label: 'All Records' },
  { value: 'sales_invoice', label: 'Sales Invoices' },
  { value: 'supplier_bill', label: 'Supplier Bills' },
  { value: 'bank_reconciliation', label: 'Bank Reconciliations' },
  { value: 'org_member_policy', label: 'Team Member Access' },
  { value: 'role', label: 'Staff Roles' },
  { value: 'task', label: 'Tasks' },
  { value: 'account', label: 'Accounts' },
];

const EVENT_OPTIONS = [
  { value: '', label: 'All Actions' },
  { value: 'post', label: 'Posted' },
  { value: 'create', label: 'Created' },
  { value: 'update', label: 'Updated' },
  { value: 'void', label: 'Voided' },
  { value: 'reconcile', label: 'Reconciled' },
  { value: 'delete', label: 'Deleted' },
];

function formatEntity(raw: string): string {
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function SettingsActivityPanel() {
  const [entityType, setEntityType] = useState('');
  const [eventType, setEventType] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const query = useAuditLogs({
    entityType: entityType || undefined,
    eventType: eventType || undefined,
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
  });

  const rows = query.data?.rows ?? [];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-3 flex items-center gap-2">
          <History className="size-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Activity History</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Every invoice posted, permission changed, bank reconciled, or setting saved is logged permanently.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select label="Record Type" value={entityType} options={ENTITY_OPTIONS} onChange={setEntityType} />
          <Select label="Action" value={eventType} options={EVENT_OPTIONS} onChange={setEventType} />
          <Input id="audit-from" type="date" label="From Date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input id="audit-to" type="date" label="To Date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>
      </div>

      {query.isError ? (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
          Only business owners and managers can view the organization activity history.
        </div>
      ) : (
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">Date &amp; Time</th>
                <th className="px-4 py-2.5 text-start">User</th>
                <th className="px-4 py-2.5 text-start">Action</th>
                <th className="px-4 py-2.5 text-start">Record</th>
                <th className="px-4 py-2.5 text-end">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                    {query.isPending ? 'Loading activity history...' : 'No matching activity records found.'}
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const isOpen = expandedId === row.id;

                  return (
                    <tr key={row.id} className="align-top hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                      <td className="px-4 py-2.5 font-mono-num text-zinc-500">
                        {row.createdAt.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-zinc-900 dark:text-white">{row.actorName}</td>
                      <td className="px-4 py-2.5">
                        <Badge color="zinc">{formatEntity(row.eventType)}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">
                        {formatEntity(row.entityType)}
                        {isOpen && row.diffJson && (
                          <pre className="mt-2 max-w-md overflow-x-auto rounded-lg bg-zinc-100 p-2 font-mono-num text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                            {JSON.stringify(row.diffJson, null, 2)}
                          </pre>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-end">
                        {row.diffJson && (
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : row.id)}
                            className="cursor-pointer text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                          >
                            {isOpen ? 'Hide' : 'View'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableContainer>
      )}
    </div>
  );
}
