import { and, eq } from 'drizzle-orm';
import { branches, orgMemberPolicies, orgSmartSettings, organizations, type TezAccountTx } from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
import { hasActorPermission } from '../../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import type { CostActorContext } from '../pdf/pdf-access.helper.js';

export type InvoicePriceActor = Pick<CostActorContext, 'actorId' | 'permissions' | 'isOrgAdmin'>;

export function invoiceActor({ actorId, isOrgAdmin, permissions, organizationId }: InvoicePriceActor & { organizationId: string }) {
  return { actorId, isOrgAdmin, permissions, organizationId };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadActorInvoicePolicyTx(
  tx: TezAccountTx,
  organizationId: string,
  actorId?: string
) {
  if (!actorId || !UUID_RE.test(actorId)) {
    return null;
  }

  const [policy] = await tx
    .select({
      isOrgAdmin: orgMemberPolicies.isOrgAdmin,
      fixedSaleRate: orgMemberPolicies.fixedSaleRate,
      fixedDiscount: orgMemberPolicies.fixedDiscount,
      restrictAboveCreditLimit: orgMemberPolicies.restrictAboveCreditLimit,
    })
    .from(orgMemberPolicies)
    .where(and(eq(orgMemberPolicies.organizationId, organizationId), eq(orgMemberPolicies.userId, actorId)))
    .limit(1);

  return policy ?? null;
}

export function canOverrideInvoicePrice(
  actor: InvoicePriceActor | undefined,
  policy: { fixedSaleRate: boolean; isOrgAdmin: boolean } | null
) {
  return hasActorPermission(actor, 'price_override', 'approve') && (!policy?.fixedSaleRate || policy.isOrgAdmin);
}

export async function assertActorInvoiceGuardrailsTx(
  tx: TezAccountTx,
  params: InvoicePriceActor & {
    organizationId: string;
    lines: Array<{
      unitPriceMinor?: string;
      unitPriceMajor?: string | number;
      discountPct?: number;
      discountMinor?: string;
      resolvedUnitPriceMinor?: bigint;
      permittedUnitPriceMinor?: bigint;
      appliedDiscountBps?: number;
      permittedDiscountBps?: number;
    }>;
    overrideCreditLimit?: boolean;
    skipPriceDiscountGuard?: boolean;
  }
): Promise<{ allowCreditOverride: boolean }> {
  const policy = await loadActorInvoicePolicyTx(tx, params.organizationId, params.actorId);

  const hasPriceOverride = params.lines.some((l) => {
    if (l.unitPriceMinor === undefined && l.unitPriceMajor === undefined) {
      return false;
    }

    if (l.resolvedUnitPriceMinor !== undefined && l.permittedUnitPriceMinor !== undefined) {
      return l.resolvedUnitPriceMinor !== l.permittedUnitPriceMinor;
    }

    return true;
  });

  if (!params.skipPriceDiscountGuard && hasPriceOverride && !canOverrideInvoicePrice(params, policy)) {
    throw new ForbiddenError('Your account policy does not allow changing item sale prices');
  }

  if (!policy || policy.isOrgAdmin) {
    return { allowCreditOverride: Boolean(params.overrideCreditLimit) };
  }

  const hasDiscountOverride = params.lines.some((l) => {
    const hasFlatDiscount = l.discountMinor !== undefined && BigInt(l.discountMinor) > 0n;

    if (!hasFlatDiscount && (l.discountPct === undefined || l.discountPct <= 0)) {
      return false;
    }

    if (l.appliedDiscountBps !== undefined && l.permittedDiscountBps !== undefined) {
      return l.appliedDiscountBps !== l.permittedDiscountBps;
    }

    return true;
  });

  if (!params.skipPriceDiscountGuard && policy.fixedDiscount && hasDiscountOverride) {
    throw new ForbiddenError('Your account policy does not allow entering manual invoice discounts');
  }

  if (policy.restrictAboveCreditLimit && params.overrideCreditLimit) {
    throw new ForbiddenError('Your account policy does not allow overriding customer credit limits');
  }

  return { allowCreditOverride: Boolean(params.overrideCreditLimit) && !policy.restrictAboveCreditLimit };
}

export async function resolveInvoiceBranchIdTx(
  tx: TezAccountTx,
  orgId: string,
  defaultBranchId: string,
  requestedBranchId?: string
): Promise<string> {
  if (!requestedBranchId || requestedBranchId === defaultBranchId) {
    return defaultBranchId;
  }

  const [branchRow] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.id, requestedBranchId), eq(branches.organizationId, orgId)));

  if (!branchRow) {
    throw new NotFoundError(`Branch not found: ${requestedBranchId}`);
  }

  return branchRow.id;
}

export async function assertCustomerCreditLimitTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    customerId: string;
    customerName: string;
    creditLimitMinor: bigint;
    invoiceTotalMinor: bigint;
    inlineReceiptMajor?: string | number;
    overrideCreditLimit?: boolean;
    skipZeroCreditLimitBlock?: boolean;
  }
): Promise<void> {
  if (params.overrideCreditLimit) {
    return;
  }

  const paidNow = params.inlineReceiptMajor ? toMinor(params.inlineReceiptMajor) : 0n;

  if (paidNow >= params.invoiceTotalMinor) {
    return;
  }

  if (params.creditLimitMinor <= 0n) {
    if (params.skipZeroCreditLimitBlock) {
      return;
    }

    const [settingsRow] = await tx
      .select({ preferencesJson: orgSmartSettings.preferencesJson })
      .from(orgSmartSettings)
      .where(eq(orgSmartSettings.organizationId, params.organizationId))
      .limit(1);

    if (settingsRow?.preferencesJson?.zeroCreditLimitPolicy !== 'block_credit') {
      return;
    }
  }

  const balMap = await queryPartyBalancesAsOfTx(tx, params.organizationId, 'customer');
  const currentNet = balMap.get(params.customerId) ?? 0n;

  if (currentNet + params.invoiceTotalMinor - paidNow > params.creditLimitMinor) {
    if (params.creditLimitMinor <= 0n) {
      throw new DomainError(
        `${params.customerName} has no credit limit set; set a credit limit, take full payment, or use manager override`,
        400,
        'CREDIT_LIMIT_NOT_SET'
      );
    }

    throw new DomainError(
      `Invoice exceeds ${params.customerName}'s credit limit; manager override or immediate payment required`,
      400,
      'CREDIT_LIMIT_EXCEEDED'
    );
  }
}

export async function assertBaseCurrencySalesDocTx(
  tx: TezAccountTx,
  organizationId: string,
  currencyCode?: string | null
): Promise<void> {
  if (!currencyCode) {
    return;
  }

  const [org] = await tx
    .select({ baseCurrency: organizations.baseCurrency })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const baseCurrency = (org?.baseCurrency ?? 'PKR').toUpperCase();

  if (currencyCode.toUpperCase() !== baseCurrency) {
    throw new DomainError(
      `Foreign-currency sales documents (${currencyCode.toUpperCase()}) are not yet supported; use ${baseCurrency}`,
      400,
      'FOREIGN_SALES_UNSUPPORTED'
    );
  }
}
