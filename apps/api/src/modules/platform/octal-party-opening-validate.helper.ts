import { parseCsvIsoDate, sanitizeMoneyCsv } from './csv-parser.helper.js';
import type { ImportRowError } from './octal-opening-importer.helper.js';

export interface ValidPartyObRow {
  partyId: string;
  partyCode: string;
  partyName: string;
  unitId: string;
  amountMinor: bigint;
  docRef: string | null;
  docDate: string;
  dueDate: string;
}

export interface PartyLookupEntry {
  id: string;
  accountNumber: string;
  businessName: string;
}

export function normalizeOpeningRef(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();

  if (!trimmed || trimmed.toUpperCase() === 'OPENING-BALANCE') {
    return null;
  }

  return trimmed;
}

export function buildPartyOpeningDupKey(partyId: string, docRef: string | null, docDate: string): string {
  return docRef ? `ref::${partyId}::${docRef.toLowerCase()}` : `date::${partyId}::${docDate}`;
}

export function validatePartyOpeningRows(params: {
  side: 'customer' | 'supplier';
  entryDate: string;
  parsed: Array<Record<string, string>>;
  defaultUnitId: string | undefined;
  unitByCode: Map<string, string>;
  partyByCode: Map<string, PartyLookupEntry>;
  existingKeys: Set<string>;
}): { validRows: ValidPartyObRow[]; errors: ImportRowError[] } {
  const seenBatchKeys = new Set<string>();
  const validRows: ValidPartyObRow[] = [];
  const errors: ImportRowError[] = [];

  for (let i = 0; i < params.parsed.length; i++) {
    const r = params.parsed[i] ?? {};

    if (r.__overflowcols) {
      errors.push({ row: i + 2, reason: 'Row has extra unquoted comma columns; quote amounts containing commas' });
      continue;
    }

    const code = (r.accountnumber || r.accountno || r.code || '').toUpperCase().trim();
    const amountMinor = sanitizeMoneyCsv(r.amount ?? r.balance ?? r.openingbalance);
    const division = (r.divisioncode ?? '').trim().toUpperCase();
    const unitId = division ? params.unitByCode.get(division) : params.defaultUnitId;

    if (!unitId) {
      const reason = division
        ? `Unknown or inactive Business Unit code ${division}`
        : 'Specify divisionCode or configure one active default Business Unit';

      errors.push({ row: i + 2, reason });
      continue;
    }

    if (!code || amountMinor === null || amountMinor <= 0n) {
      errors.push({ row: i + 2, reason: 'Requires existing accountNumber/code and positive amount' });
      continue;
    }

    const rawRef = params.side === 'customer'
      ? (r.invoicenumber || r.invoiceno || r.docno || r.billno || r.billnumber || r.reference || '')
      : (r.billnumber || r.billno || r.docno || r.invoiceno || r.invoicenumber || r.reference || '');
    const docRef = normalizeOpeningRef(rawRef);

    if (docRef && docRef.length > 120) {
      errors.push({ row: i + 2, reason: 'Invoice/bill reference exceeds 120 characters' });
      continue;
    }

    const rawDocDate = (r.invoicedate || r.billdate || r.docdate || r.date || '').trim();
    const parsedDocDate = rawDocDate ? parseCsvIsoDate(rawDocDate) : params.entryDate;

    if (!parsedDocDate) {
      errors.push({ row: i + 2, reason: 'Invalid invoiceDate/billDate (use YYYY-MM-DD or DD-MM-YYYY)' });
      continue;
    }

    if (parsedDocDate > params.entryDate) {
      errors.push({ row: i + 2, reason: `Historical date ${parsedDocDate} cannot be after cutover date ${params.entryDate}` });
      continue;
    }

    const rawDueDate = (r.duedate || '').trim();
    const parsedDueDate = rawDueDate ? parseCsvIsoDate(rawDueDate) : parsedDocDate;

    if (!parsedDueDate) {
      errors.push({ row: i + 2, reason: 'Invalid dueDate (use YYYY-MM-DD or DD-MM-YYYY)' });
      continue;
    }

    const party = params.partyByCode.get(code);

    if (!party) {
      errors.push({ row: i + 2, reason: `${params.side === 'customer' ? 'Customer' : 'Supplier'} ${code} not found` });
      continue;
    }

    const dupKey = buildPartyOpeningDupKey(party.id, docRef, parsedDocDate);

    if (seenBatchKeys.has(dupKey) || params.existingKeys.has(dupKey)) {
      const reason = docRef
        ? `Opening balance bill ${docRef} already exists for ${code}`
        : `Opening balance already exists for ${code} on ${parsedDocDate}`;

      errors.push({ row: i + 2, reason });
      continue;
    }

    seenBatchKeys.add(dupKey);
    validRows.push({
      partyId: party.id,
      partyCode: party.accountNumber,
      partyName: party.businessName,
      unitId,
      amountMinor,
      docRef,
      docDate: parsedDocDate,
      dueDate: parsedDueDate,
    });
  }

  return { validRows, errors };
}
