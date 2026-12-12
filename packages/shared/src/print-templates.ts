import { z } from 'zod';

const invoice = ['mini', 'urdu', 'a4_en'] as const;
const voucher = ['a4', 'mini80mm'] as const;
const receipt = ['a4'] as const;
const delivery = ['delivery_note'] as const;

export const PRINT_STYLES = {
  SI: invoice, SC: invoice, SO: voucher, SR: voucher, GDNSI: delivery, GDNSO: voucher,
  VI: voucher, VC: voucher, PO: voucher, VP: voucher, GRNPO: receipt, GRNVI: receipt,
  CUS: voucher, SUP: voucher, PRD: voucher, FA: voucher, LC: voucher, LND: voucher,
};

const fields = {
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(64).regex(/^[^<>:"/\\|?*\p{Cc}]+$/u),
  active: z.boolean(),
  isDefault: z.boolean(),
};

const templateSchema = z.union([
  z.object({ ...fields, type: z.enum(['SI', 'SC']), style: z.enum(invoice) }),
  z.object({ ...fields, type: z.literal('GDNSI'), style: z.enum(delivery) }),
  z.object({ ...fields, type: z.enum(['SO', 'SR', 'GDNSO', 'VI', 'VC', 'PO', 'VP', 'CUS', 'SUP', 'PRD', 'FA', 'LC', 'LND']), style: z.enum(voucher) }),
  z.object({ ...fields, type: z.enum(['GRNPO', 'GRNVI']), style: z.enum(receipt) }),
]);

export type PrintTemplate = z.infer<typeof templateSchema>;
export type PrintDocument = PrintTemplate['type'];
export type VoucherDocument = Exclude<PrintDocument, 'SI' | 'SC' | 'GDNSI'>;

export const printTemplatesSchema = z.array(templateSchema).max(200).superRefine((rows, ctx) => {
  const ids = new Set<string>();
  const names = new Set<string>();
  const defaults = new Set<PrintDocument>();

  for (const [i, row] of rows.entries()) {
    const key = row.type + ':' + row.name.toLowerCase();

    if (ids.has(row.id) || names.has(key)) {
      ctx.addIssue({ code: 'custom', path: [i, 'name'], message: 'Use a unique template name for this document' });
    }

    if (row.isDefault) {
      if (!row.active || defaults.has(row.type)) {
        ctx.addIssue({ code: 'custom', path: [i, 'isDefault'], message: 'Only one active default per document is allowed' });
      }

      defaults.add(row.type);
    }

    ids.add(row.id);
    names.add(key);
  }
});
