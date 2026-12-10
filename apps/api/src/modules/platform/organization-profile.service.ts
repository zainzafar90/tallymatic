import { eq } from 'drizzle-orm';
import { auditLogs, organizations, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import type { FiscalMode, UpdateOrganizationProfileInput } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapOrganizationProfile(org: typeof organizations.$inferSelect) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    legalName: org.legalName ?? '',
    ntn: org.ntn ?? '',
    stn: org.stn ?? '',
    address: org.address ?? '',
    phone: org.phone ?? '',
    email: org.email ?? '',
    logoUrl: org.logoUrl ?? '',
    baseCurrency: org.baseCurrency,
    timezone: org.timezone,
    fiscalYearEndMmdd: org.fiscalYearEndMmdd,
    fiscalMode: org.fiscalMode as FiscalMode,
    fbrPosId: org.fbrPosId ?? '',
    businessUnitLabel: org.businessUnitLabel,
  };
}

export async function getOrganizationProfile(adminDb: TezAccountDb, organizationId: string) {
  const [org] = await adminDb
    .select()
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org) {
    throw new NotFoundError('Organization not found');
  }

  return mapOrganizationProfile(org);
}

export interface UpdateOrganizationProfileCommand extends UpdateOrganizationProfileInput {
  organizationId: string;
  actorId?: string;
}

export async function updateOrganizationProfile(
  adminDb: TezAccountDb,
  _appDb: TezAccountDb,
  input: UpdateOrganizationProfileCommand
) {
  return withTenantTx(adminDb, input.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .for('update');

    if (!existing) {
      throw new NotFoundError('Organization not found');
    }

    const patch: Partial<typeof organizations.$inferInsert> = { updatedAt: new Date() };

    if (input.name !== undefined) {
      patch.name = input.name;
    }

    if (input.legalName !== undefined) {
      patch.legalName = input.legalName || null;
    }

    if (input.ntn !== undefined) {
      patch.ntn = input.ntn || null;
    }

    if (input.stn !== undefined) {
      patch.stn = input.stn || null;
    }

    if (input.address !== undefined) {
      patch.address = input.address || null;
    }

    if (input.phone !== undefined) {
      patch.phone = input.phone || null;
    }

    if (input.email !== undefined) {
      patch.email = input.email || null;
    }

    if (input.logoUrl !== undefined) {
      patch.logoUrl = input.logoUrl || null;
    }

    if (input.fiscalYearEndMmdd !== undefined) {
      patch.fiscalYearEndMmdd = input.fiscalYearEndMmdd;
    }

    if (input.fiscalMode !== undefined) {
      patch.fiscalMode = input.fiscalMode;
    }

    if (input.fbrPosId !== undefined) {
      patch.fbrPosId = input.fbrPosId || null;
    }

    if (input.businessUnitLabel !== undefined) {
      patch.businessUnitLabel = input.businessUnitLabel;
    }

    const [updated] = await tx
      .update(organizations)
      .set(patch)
      .where(eq(organizations.id, input.organizationId))
      .returning();

    if (!updated) {
      throw new NotFoundError('Organization not found after update');
    }

    const actorUuid = input.actorId && UUID_RE.test(input.actorId) ? input.actorId : undefined;

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: actorUuid,
      eventType: 'update',
      entityType: 'organization',
      entityId: updated.id,
      diffJson: { name: updated.name, fiscalMode: updated.fiscalMode, ntn: updated.ntn, fbrPosId: updated.fbrPosId },
    });

    return { organization: mapOrganizationProfile(updated) };
  });
}
