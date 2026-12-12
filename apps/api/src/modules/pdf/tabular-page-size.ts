import type { ReportPaper } from '@tezaccount/shared';
import type { SheetColumn } from '../reports/ooxml-xlsx.js';

const DOCUMENT_COLUMNS = new Set([
  'number', 'voucher', 'document', 'docNumber', 'invoiceNo', 'chequeNumber', 'claimNo', 'jobNo',
  'cpr', 'ref', 'reference', 'shipmentRef', 'serial',
]);
const DOCUMENT_WIDTH = 84;
const MIN_COLUMN_SHARE = 0.9;

export function tabularPageSize(columns: number, paper: ReportPaper = 'auto') {
  if (paper === 'a3Landscape' || (paper === 'auto' && columns > 12)) {
    return { pageW: 1190.55, pageH: 841.89 };
  }

  const landscape = paper === 'a4Landscape' || (paper === 'auto' && columns > 6);

  return landscape ? { pageW: 841.89, pageH: 595.28 } : { pageW: 595.28, pageH: 841.89 };
}

export function tabularColumns(columns: SheetColumn[], contentWidth: number) {
  const documents = columns.filter(col => DOCUMENT_COLUMNS.has(col.key)).length;
  const others = columns.length - documents;
  const average = contentWidth / Math.max(1, columns.length);
  const preferred = Math.max(DOCUMENT_WIDTH, average);
  const regular = others ? Math.max(average * MIN_COLUMN_SHARE, (contentWidth - documents * preferred) / others) : average;
  const documentWidth = documents ? (contentWidth - others * regular) / documents : average;
  let offset = 0;

  return columns.map(col => {
    const identifier = DOCUMENT_COLUMNS.has(col.key);
    const width = identifier ? documentWidth : regular;
    const fit = identifier || col.type === 'number' || ['account', 'code', 'date'].includes(col.key);
    const cell = { ...col, width, offset, fit };

    offset += width;

    return cell;
  });
}
