import { Pencil } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { DirectoryRow } from './masters-directory-rows';

export interface MastersDirectoryTableProps {
  rows: DirectoryRow[];
  isProducts: boolean;
  currencyPrefix: string;
  onEdit: (row: DirectoryRow) => void;
  onToggleStatus: (row: DirectoryRow) => void;
}

export function MastersDirectoryTable({
  rows,
  isProducts,
  currencyPrefix,
  onEdit,
  onToggleStatus,
}: MastersDirectoryTableProps) {
  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-3 text-start">Code</th>
            <th className="px-4 py-3 text-start">Name</th>
            {isProducts ? (
              <>
                <th className="px-4 py-3 text-start">Category</th>
                <th className="px-4 py-3 text-end">Sale Price</th>
                <th className="px-4 py-3 text-end">Qty on Hand</th>
              </>
            ) : (
              <th className="px-4 py-3 text-start">Details</th>
            )}
            <th className="px-4 py-3 text-start">Status</th>
            <th className="px-4 py-3 text-end">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={isProducts ? 7 : 5} className="px-4 py-8 text-center text-xs text-zinc-500">
                No matching records found.
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id}>
                <td className="px-4 py-3 font-mono-num text-xs text-zinc-500">{row.code}</td>
                <td className="px-4 py-3 font-medium text-zinc-950 dark:text-white">{row.name}</td>
                {isProducts ? (
                  <>
                    <td className="px-4 py-3 text-xs text-zinc-500">{row.categoryLabel ?? '—'}</td>
                    <td className="px-4 py-3 text-end font-mono-num text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {formatCurrency(row.salePrice ?? 0, currencyPrefix)}
                    </td>
                    <td className="px-4 py-3 text-end font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                      {row.qtyOnHand ?? 0}
                    </td>
                  </>
                ) : (
                  <td className="px-4 py-3 text-xs text-zinc-500">{row.details}</td>
                )}
                <td className="px-4 py-3"><StatusBadge status={row.status} /></td>
                <td className="px-4 py-3 text-end">
                  <div className="inline-flex items-center gap-1.5">
                    <Button size="xs" variant="outline" onClick={() => onEdit(row)}>
                      <Pencil className="size-3" /> Edit
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => onToggleStatus(row)}>
                      {row.status === 'active' ? 'Archive' : 'Activate'}
                    </Button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </TableContainer>
  );
}
