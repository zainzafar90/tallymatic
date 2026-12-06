import { z } from 'zod';
import { decimalMoneySchema, isoDateSchema, positiveMoneySchema } from './schemas.js';

export const createEmployeeSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(200),
  email: z.string().email().optional(),
  phone: z.string().trim().max(40).optional(),
  commissionEligible: z.boolean().default(true),
  commissionRatePct: z.number().min(0).max(100).default(0),
});

export const createSalesTargetSchema = z.object({
  employeeId: z.string().uuid(),
  periodType: z.enum(['monthly', 'quarterly', 'yearly']).default('monthly'),
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  revenueTargetMajor: positiveMoneySchema,
  countTarget: z.number().int().min(0).default(0),
  notes: z.string().trim().max(500).optional(),
});

export const accrueCommissionSchema = z.object({
  employeeId: z.string().uuid(),
  periodStart: isoDateSchema,
  periodEnd: isoDateSchema,
  accrualDate: isoDateSchema,
  businessUnitId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const payCommissionSchema = z.object({
  paidDate: isoDateSchema,
  bankAccountCode: z.string().min(1).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const createRecurringTemplateSchema = z.object({
  templateType: z.enum(['JN', 'EP', 'ER', 'SI']),
  name: z.string().trim().min(2).max(160),
  processAsDraft: z.boolean().default(true),
  pattern: z.enum(['daily', 'weekly', 'monthly', 'ordinal', 'yearly']),
  intervalCount: z.number().int().min(1).max(365).default(1),
  leadDays: z.number().int().min(0).max(90).default(0),
  nextRunDate: isoDateSchema,
  endDate: isoDateSchema.optional(),
  ordinalWeek: z.number().int().refine((v) => v === -1 || (v >= 1 && v <= 4), 'Expected 1..4 or -1').optional(),
  ordinalWeekday: z.number().int().min(0).max(6).optional(),
  remainingOccurrences: z.number().int().min(1).max(1000).optional(),
  payload: z.object({
    memo: z.string().trim().max(300).optional(),
    offsetAccountCode: z.string().min(1).optional(),
    bankAccountCode: z.string().min(1).optional(),
    amountMajor: decimalMoneySchema.optional(),
    businessUnitId: z.string().uuid().optional(),
    projectId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    invoiceLines: z
      .array(
        z.object({
          productId: z.string().uuid(),
          qty: z.number().positive(),
          unitPriceMajor: decimalMoneySchema.optional(),
          taxRatePct: z.number().min(0).max(100).default(0),
        })
      )
      .optional(),
    journalLines: z
      .array(
        z.object({
          accountCode: z.string().min(1),
          debitMajor: decimalMoneySchema.default(0),
          creditMajor: decimalMoneySchema.default(0),
          description: z.string().max(240).optional(),
        })
      )
      .optional(),
  }),
});

export const executeRecurringSchema = z.object({
  scheduledDate: isoDateSchema.optional(),
  asOfDate: isoDateSchema.optional(),
});

export const updateRecurringStatusSchema = z.object({
  status: z.enum(['active', 'paused', 'cancelled']),
});

export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;
export type CreateSalesTargetInput = z.infer<typeof createSalesTargetSchema>;
export type AccrueCommissionInput = z.infer<typeof accrueCommissionSchema>;
export type PayCommissionInput = z.infer<typeof payCommissionSchema>;
export type CreateRecurringTemplateInput = z.infer<typeof createRecurringTemplateSchema>;
export type ExecuteRecurringInput = z.infer<typeof executeRecurringSchema>;
export type UpdateRecurringStatusInput = z.infer<typeof updateRecurringStatusSchema>;
