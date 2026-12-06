import { z } from 'zod';
import { decimalMoneySchema, isoDateSchema } from './schemas.js';

export const createProjectSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(180),
  budgetMajor: decimalMoneySchema.default(0),
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
  customerId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const updateProjectStatusSchema = z.object({
  status: z.enum(['active', 'on_hold', 'completed', 'cancelled']),
});

export const createBudgetSchema = z.object({
  name: z.string().trim().min(2).max(160),
  fiscalYear: z.string().trim().min(4).max(16),
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  projectId: z.string().uuid().optional(),
  businessUnitId: z.string().uuid().optional(),
  lines: z
    .array(
      z.object({
        accountCode: z.string().trim().min(3).max(20),
        annualBudgetMajor: decimalMoneySchema,
      })
    )
    .min(1),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectStatusInput = z.infer<typeof updateProjectStatusSchema>;
export type CreateBudgetInput = z.infer<typeof createBudgetSchema>;
