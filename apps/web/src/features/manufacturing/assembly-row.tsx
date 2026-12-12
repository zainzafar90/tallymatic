import { useTranslation } from 'react-i18next';
import type { ManufacturingOverviewDto } from './manufacturing.api';

export function AssemblyRow({ job, unitCost }: { unitCost: string; job: ManufacturingOverviewDto['assemblyJobs'][number] }) {
  const { t } = useTranslation('manufacturing');

  return (
    <tr>
      <td className="px-3 py-2 font-mono-num">
        <div className="font-semibold">{job.jobNumber}</div>
        <div>{job.jobDate}</div>
      </td>
      <td className="max-w-xs break-words px-3 py-2">
        <div className="font-medium">{job.finishedProductName}</div>
        <div>{[job.warehouseName, job.lotCode].filter(Boolean).join(' · ')}</div>
        {job.notes && <div className="text-zinc-600 dark:text-zinc-300">{job.notes}</div>}
      </td>
      <td className="px-3 py-2 text-end font-mono-num">
        {job.qtyProduced}
        {job.actualWastageQty > 0 && <div>{t('bom.wasted', { qty: job.actualWastageQty })}</div>}
      </td>
      <td className="px-3 py-2 text-end font-mono-num font-semibold">{unitCost}</td>
    </tr>
  );
}
