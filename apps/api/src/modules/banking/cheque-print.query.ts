import { and, eq } from 'drizzle-orm';
import { pdcMachine } from '@tezaccount/accounting-core';
import {
  accounts, DEFAULT_COA_ACCOUNTS, organizations, orgSmartSettings, postDatedCheques, suppliers, type TezAccountTx,
} from '@tezaccount/db';
import { ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { assertPermissionOrRole, type AuthenticatedContext } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { DEFAULT_SMART_MODULES } from '../platform/smart-settings-defaults.js';

const seededBanks = new Set(DEFAULT_COA_ACCOUNTS.filter(a => a.isBankOrCash && a.code !== NOMINAL_CODES.CASH_ON_HAND).map(a => a.code));

export function printableCheque(
  pdc: typeof postDatedCheques.$inferSelect, bank: typeof accounts.$inferSelect | undefined, baseCurrency: string
) {
  return pdc.direction === 'PDCP' && pdc.partyType === 'supplier' && pdc.status === pdcMachine.initial
    && pdc.amountMinor > 0n && !pdc.clearedSettlementId && baseCurrency === 'PKR'
    && bank?.currencyCode === baseCurrency && bank.code !== NOMINAL_CODES.CASH_ON_HAND
    && (seededBanks.has(bank.code) || Boolean(bank.bankName?.trim() || bank.bankAccountNo?.trim() || bank.iban?.trim()))
    && bank.status === 'active' && bank.isBankOrCash && bank.allowPaymentReceipt;
}

export async function printableChequeTx(tx: TezAccountTx, actor: AuthenticatedContext, id: string, lock: boolean) {
  const { organizationId, actorRole, actorId, permissions, isOrgAdmin, hideCostAndMargin } = actor;

  assertPermissionOrRole(permissions, isOrgAdmin, actorRole, 'bank_accounts', 'view', 'owner', 'manager');
  assertPermissionOrRole(permissions, isOrgAdmin, actorRole, 'pdc_payable', 'view', 'owner', 'manager');
  assertPermissionOrRole(permissions, isOrgAdmin, actorRole, 'pdc_payable', 'print', 'owner', 'manager');

  if (await isCostHiddenForActorTx(tx, organizationId, actorId, actorRole, permissions, hideCostAndMargin)) {
    throw new ForbiddenError('Supplier cheque amounts are restricted');
  }

  const query = tx.select({
    pdc: postDatedCheques, bank: accounts, partyName: suppliers.businessName,
    baseCurrency: organizations.baseCurrency, modules: orgSmartSettings.modulesJson,
  }).from(postDatedCheques)
    .innerJoin(organizations, eq(organizations.id, postDatedCheques.organizationId))
    .innerJoin(accounts, eq(accounts.id, postDatedCheques.bankAccountId))
    .innerJoin(suppliers, eq(suppliers.id, postDatedCheques.partyId))
    .leftJoin(orgSmartSettings, eq(orgSmartSettings.organizationId, organizations.id))
    .where(and(
      eq(postDatedCheques.id, id), eq(postDatedCheques.organizationId, organizationId), eq(postDatedCheques.direction, 'PDCP')
    ));

  const [row] = await (lock ? query.for('update', { of: postDatedCheques }) : query);

  if (!row) {
    throw new NotFoundError('Supplier cheque not found');
  }

  const modules = { ...DEFAULT_SMART_MODULES, ...row.modules };

  if (!modules.pdc || !modules.chequePrinting) {
    throw new ForbiddenError('Cheque printing is disabled');
  }

  const { pdc, partyName, bank } = row;

  if (!printableCheque(pdc, bank, row.baseCurrency) || !partyName.trim()) {
    throw new StateConflictError('Only unpresented PKR Supplier cheques on active banks can be printed');
  }

  return {
    id: pdc.id, partyName, chequeNumber: pdc.chequeNumber, chequeDate: pdc.chequeDate,
    bankAccountCode: bank.code, issuingBankName: pdc.issuingBankName, amountMinor: pdc.amountMinor.toString(),
  };
}
