import { z } from 'zod';
import { LOCK_DATE_MODES, PAYMENT_MODES, RBAC_ACTIONS } from './enums.js';
import { memberLockSnapshot } from './member-locks.js';
import { decimalMoneySchema, isoDateSchema, minorStringSchema, minQtySchema, positiveMoneySchema } from './schemas.js';

export const auditUserIdSchema = z.union([z.string().uuid(), z.literal('system')]);

export const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(400).optional(),
});

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(400).nullable().optional(),
});

export const createMemberSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  initialPassword: z.string().min(8).max(120).optional(),
  roleId: z.string().uuid(),
  isOrgAdmin: z.boolean().default(false),
  lockMode: z.enum(LOCK_DATE_MODES).default('none'),
  fixedLockDate: isoDateSchema.nullable().optional(),
  rollingUnlockDays: z.number().int().min(0).max(3650).default(0),
  fixedSaleRate: z.boolean().default(false),
  fixedDiscount: z.boolean().default(false),
  restrictAboveCreditLimit: z.boolean().default(false),
  hideCostAndMargin: z.boolean().default(false),
});

export const setRolePermissionsSchema = z.object({
  permissions: z
    .array(
      z.object({
        permissionGroup: z.string().min(1).max(64),
        resourceKey: z.string().min(1).max(80),
        actions: z.array(z.enum(RBAC_ACTIONS)),
      })
    )
    .min(1),
});

export const updateMemberPolicySchema = z.object({
  expectedLock: memberLockSnapshot.optional(),
  roleId: z.string().uuid().optional(),
  lockMode: z.enum(LOCK_DATE_MODES).optional(),
  fixedLockDate: isoDateSchema.nullable().optional(),
  rollingUnlockDays: z.number().int().min(0).max(3650).optional(),
  fixedSaleRate: z.boolean().optional(),
  fixedDiscount: z.boolean().optional(),
  restrictAboveCreditLimit: z.boolean().optional(),
  hideCostAndMargin: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const createApprovalRequestSchema = z.object({
  entityType: z.string().trim().min(2).max(48),
  entityId: z.string().uuid(),
  notes: z.string().trim().max(500).optional(),
});

export const decideApprovalSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  notes: z.string().trim().max(500).optional(),
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional(),
  assigneeId: z.string().uuid().optional(),
  entityType: z.string().trim().max(48).optional(),
  entityId: z.string().uuid().optional(),
  dueDate: isoDateSchema.optional(),
});

export const updateTaskStatusSchema = z.object({
  status: z.enum(['open', 'in_progress', 'done']).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  dueDate: isoDateSchema.nullable().optional(),
});

export const POS_SALE_TYPES = ['paid', 'credit'] as const;
export type PosSaleType = (typeof POS_SALE_TYPES)[number];

const posQuoteSchema = z.object({
  priceListId: z.string().uuid().nullable(),
  totalMinor: minorStringSchema,
  lines: z.array(z.object({
    productId: z.string().uuid(),
    unitPriceMinor: minorStringSchema,
    discountMinor: minorStringSchema,
    lineTotalMinor: minorStringSchema,
  })).min(1),
});

export type PosQuote = z.infer<typeof posQuoteSchema>;

export const posCheckoutSchema = z.object({
  acceptedQuote: posQuoteSchema.optional(),
  capturedOffline: z.literal(true).optional(),
  customerId: z.string().uuid().optional(),
  priceListId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid().optional(),
  saleDate: isoDateSchema,
  saleType: z.enum(POS_SALE_TYPES).optional(),
  overrideCreditLimit: z.boolean().optional(),
  paymentMode: z.enum(PAYMENT_MODES).default('cash'),
  bankAccountCode: z.string().min(1).optional(),
  tenderedMajor: positiveMoneySchema.optional(),
  tenderedMinor: minorStringSchema.optional(),
  discountType: z.enum(['pct', 'amount']).optional(),
  discountValue: z.number().finite().min(0).max(100_000_000).optional(),
  clientOfflineId: z.string().trim().min(4).max(96).optional(),
  notes: z.string().max(500).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        uomId: z.string().uuid().optional(),
        qty: minQtySchema,
        unitPriceMajor: decimalMoneySchema.optional(),
        unitPriceMinor: minorStringSchema.optional(),
        discountPct: z.number().finite().min(0).max(100).optional(),
        taxRatePct: z.number().min(0).max(100).default(0),
      })
    )
    .min(1),
}).refine(
  (sale) => !sale.capturedOffline || Boolean(sale.clientOfflineId && sale.acceptedQuote && sale.saleType !== 'credit'),
  { message: 'Offline capture requires a paid sale, a retry ID and the accepted prices' }
);

export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
export type CreateMemberInput = z.infer<typeof createMemberSchema>;
export type SetRolePermissionsInput = z.infer<typeof setRolePermissionsSchema>;
export type UpdateMemberPolicyInput = z.infer<typeof updateMemberPolicySchema>;
export type CreateApprovalRequestInput = z.infer<typeof createApprovalRequestSchema>;
export type DecideApprovalInput = z.infer<typeof decideApprovalSchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskStatusInput = z.infer<typeof updateTaskStatusSchema>;
export type PosCheckoutInput = z.infer<typeof posCheckoutSchema>;
