import { formatCurrency } from '../../app/format-currency';
import type { SalesInvoiceDetailResponse } from './sales-register.api';

export type PrintTemplateKind = 'mini' | 'urdu' | 'a4_en' | 'journal_fifo' | 'delivery_note';

export function InvoiceMiniTemplate({ data }: { data: SalesInvoiceDetailResponse }) {
  const c = data.org.currency;

  return (
    <div className="mx-auto max-w-[320px] rounded-lg border border-zinc-300 bg-white p-4 font-mono text-xs text-zinc-950">
      <div className="border-b border-dashed border-zinc-400 pb-2 text-center">
        <p className="text-sm font-bold">{data.org.name}</p>
        <p className="text-[11px] text-zinc-600">{data.invoice.docType === 'SC' ? 'SALES CREDIT SLIP' : 'COUNTER SALE SLIP'}</p>
        <p className="mt-1 font-semibold">{data.invoice.invoiceNumber} · {data.invoice.invoiceDate}</p>
      </div>
      <div className="border-b border-dashed border-zinc-400 py-2 text-[11px]">
        <p><strong>Party:</strong> {data.customer.name}</p>
        {data.customer.phone && <p><strong>Phone:</strong> {data.customer.phone}</p>}
      </div>
      <div className="divide-y divide-dashed divide-zinc-300 py-2">
        {data.lines.map((l) => (
          <div key={l.id} className="py-1">
            <p className="font-semibold">{l.productName}</p>
            <div className="flex justify-between text-[11px] text-zinc-700">
              <span>{l.qty} × {formatCurrency(l.unitPrice, '')} ({l.unitName})</span>
              <span className="font-semibold text-zinc-950">{formatCurrency(l.lineTotal, '')}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-1 border-t border-dashed border-zinc-400 pt-2">
        <div className="flex justify-between"><span>Subtotal</span><span>{formatCurrency(data.invoice.subtotal, c)}</span></div>
        {data.invoice.discount > 0 && <div className="flex justify-between"><span>Discount</span><span>-{formatCurrency(data.invoice.discount, c)}</span></div>}
        {data.invoice.tax > 0 && <div className="flex justify-between"><span>Tax</span><span>{formatCurrency(data.invoice.tax, c)}</span></div>}
        <div className="flex justify-between border-t border-zinc-400 pt-1 text-sm font-bold">
          <span>TOTAL</span><span>{formatCurrency(data.invoice.total, c)}</span>
        </div>
        <div className="flex justify-between text-[11px]"><span>Paid</span><span>{formatCurrency(data.invoice.paid, c)}</span></div>
        <div className="flex justify-between text-[11px] font-bold"><span>Balance Due</span><span>{formatCurrency(data.invoice.balanceDue, c)}</span></div>
      </div>
    </div>
  );
}

export function InvoiceUrduTemplate({ data }: { data: SalesInvoiceDetailResponse }) {
  return (
    <div dir="rtl" className="mx-auto max-w-xl rounded-lg border border-zinc-300 bg-white p-6 text-right text-sm text-zinc-950">
      <div className="flex items-start justify-between border-b border-zinc-300 pb-3">
        <div>
          <h3 className="text-lg font-bold">{data.org.name}</h3>
          <p className="text-xs text-zinc-600">{data.invoice.docType === 'SC' ? 'سیلز کریڈٹ / واپسی رسید' : 'سیلز انوائس / بل'}</p>
        </div>
        <div className="font-mono-num text-left text-xs">
          <p><strong>بل نمبر:</strong> {data.invoice.invoiceNumber}</p>
          <p><strong>تاریخ:</strong> {data.invoice.invoiceDate}</p>
          <p><strong>آخری تاریخ:</strong> {data.invoice.dueDate}</p>
        </div>
      </div>
      <div className="my-3 rounded bg-zinc-50 p-2.5 text-xs">
        <p><strong>کسٹمر / پارٹی:</strong> {data.customer.name} ({data.customer.accountNumber})</p>
        {data.customer.phone && <p><strong>فون:</strong> {data.customer.phone}</p>}
      </div>
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="border-y border-zinc-300 bg-zinc-50">
            <th className="py-1.5 text-right">آئٹم / تفصیل</th>
            <th className="py-1.5 text-center">تعداد</th>
            <th className="py-1.5 text-left">ریٹ</th>
            <th className="py-1.5 text-left">کل رقم</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200">
          {data.lines.map((l) => (
            <tr key={l.id}>
              <td className="py-1.5">{l.productName} <span className="text-zinc-500">({l.unitName})</span></td>
              <td className="font-mono-num py-1.5 text-center">{l.qty}</td>
              <td className="font-mono-num py-1.5 text-left">{formatCurrency(l.unitPrice, '')}</td>
              <td className="font-mono-num py-1.5 text-left font-semibold">{formatCurrency(l.lineTotal, '')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 space-y-1 border-t border-zinc-300 pt-3 text-xs">
        <div className="flex justify-between"><span>کل بل:</span><strong className="font-mono-num">{formatCurrency(data.invoice.total, 'روپے')}</strong></div>
        <div className="flex justify-between"><span>وصول شدہ:</span><span className="font-mono-num">{formatCurrency(data.invoice.paid, 'روپے')}</span></div>
        <div className="flex justify-between text-sm font-bold"><span>بقایا رقم:</span><span className="font-mono-num">{formatCurrency(data.invoice.balanceDue, 'روپے')}</span></div>
      </div>
    </div>
  );
}

export function InvoiceA4Template({ data, deliveryOnly }: { data: SalesInvoiceDetailResponse; deliveryOnly?: boolean }) {
  const c = data.org.currency;
  const docLabel = data.invoice.docType === 'SC' ? 'SALES CREDIT NOTE' : 'SALES INVOICE';

  return (
    <div className="rounded-lg border border-zinc-300 bg-white p-6 text-xs text-zinc-950">
      <div className="flex items-start justify-between border-b border-zinc-200 pb-4">
        <div>
          <h3 className="text-lg font-bold tracking-tight">{data.org.name}</h3>
          <p className="text-zinc-500">{deliveryOnly ? 'DELIVERY NOTE / DISPATCH CHALLAN' : docLabel}</p>
        </div>
        <div className="font-mono-num text-end">
          <p className="text-sm font-bold">{data.invoice.invoiceNumber}</p>
          <p>Date: {data.invoice.invoiceDate}</p>
          {!deliveryOnly && <p>Due: {data.invoice.dueDate}</p>}
        </div>
      </div>
      <div className="my-4 grid grid-cols-2 gap-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Bill / Ship To</p>
          <p className="mt-1 text-sm font-semibold">{data.customer.name}</p>
          <p className="text-zinc-600">{data.customer.accountNumber} {data.customer.phone ? `· ${data.customer.phone}` : ''}</p>
        </div>
        {data.slices.length > 0 && !deliveryOnly && (
          <div className="text-end">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Division Breakdown</p>
            {data.slices.map((s) => (
              <p key={s.unitName} className="font-mono-num text-zinc-700">{s.unitName}: {formatCurrency(s.original, c)}</p>
            ))}
          </div>
        )}
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-y border-zinc-300 bg-zinc-50 text-left">
            <th className="py-2 pe-2">Item</th>
            <th className="py-2 px-2">Batch / Division</th>
            <th className="py-2 px-2 text-end">Qty</th>
            {!deliveryOnly && <th className="py-2 px-2 text-end">Rate</th>}
            {!deliveryOnly && <th className="py-2 ps-2 text-end">Amount</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200">
          {data.lines.map((l) => (
            <tr key={l.id}>
              <td className="py-2 pe-2 font-medium">{l.productCode} · {l.productName}</td>
              <td className="py-2 px-2 text-zinc-600">{l.lotCode || 'FIFO'} · {l.unitName}</td>
              <td className="font-mono-num py-2 px-2 text-end">{l.qty}</td>
              {!deliveryOnly && <td className="font-mono-num py-2 px-2 text-end">{formatCurrency(l.unitPrice, '')}</td>}
              {!deliveryOnly && <td className="font-mono-num py-2 ps-2 text-end font-semibold">{formatCurrency(l.lineTotal, '')}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {deliveryOnly ? (
        <div className="mt-10 grid grid-cols-2 gap-8 border-t border-zinc-200 pt-4 text-zinc-600">
          <div>Prepared / Dispatched By: ______________________</div>
          <div className="text-end">Received In Good Order By: ______________________</div>
        </div>
      ) : (
        <div className="mt-4 ms-auto max-w-xs space-y-1 border-t border-zinc-200 pt-3">
          <div className="flex justify-between"><span>Subtotal</span><span className="font-mono-num">{formatCurrency(data.invoice.subtotal, c)}</span></div>
          <div className="flex justify-between"><span>Discount</span><span className="font-mono-num">-{formatCurrency(data.invoice.discount, c)}</span></div>
          <div className="flex justify-between"><span>Tax</span><span className="font-mono-num">{formatCurrency(data.invoice.tax, c)}</span></div>
          <div className="flex justify-between border-t border-zinc-300 pt-1 text-sm font-bold"><span>Total</span><span className="font-mono-num">{formatCurrency(data.invoice.total, c)}</span></div>
          <div className="flex justify-between text-emerald-700"><span>Balance Due</span><span className="font-mono-num font-bold">{formatCurrency(data.invoice.balanceDue, c)}</span></div>
        </div>
      )}
    </div>
  );
}

export function InvoiceJournalFifoTemplate({ data }: { data: SalesInvoiceDetailResponse }) {
  const c = data.org.currency;
  const totalDr = data.journalLines.reduce((a, b) => a + b.debit, 0);
  const totalCr = data.journalLines.reduce((a, b) => a + b.credit, 0);

  return (
    <div className="space-y-4 rounded-lg border border-zinc-300 bg-white p-5 text-xs text-zinc-950">
      <div>
        <h4 className="font-semibold">Posted General Ledger Entries — {data.invoice.invoiceNumber}</h4>
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr className="border-y border-zinc-300 bg-zinc-50 text-left">
              <th className="py-1.5">Account</th>
              <th className="py-1.5">Memo</th>
              <th className="py-1.5 text-end">Debit</th>
              <th className="py-1.5 text-end">Credit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {data.journalLines.map((jl, idx) => (
              <tr key={`${jl.code}-${idx}`}>
                <td className="py-1.5 font-medium">{jl.code} · {jl.account}</td>
                <td className="py-1.5 text-zinc-600">{jl.description}</td>
                <td className="font-mono-num py-1.5 text-end">{jl.debit > 0 ? formatCurrency(jl.debit, '') : '—'}</td>
                <td className="font-mono-num py-1.5 text-end">{jl.credit > 0 ? formatCurrency(jl.credit, '') : '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-zinc-400 font-bold">
              <td colSpan={2} className="py-1.5">Balanced Journal Total</td>
              <td className="font-mono-num py-1.5 text-end">{formatCurrency(totalDr, c)}</td>
              <td className="font-mono-num py-1.5 text-end">{formatCurrency(totalCr, c)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div>
        <h4 className="font-semibold">FIFO Cost Layer Consumptions ({data.fifoConsumptions.length} layer(s))</h4>
        {data.fifoConsumptions.length === 0 ? (
          <p className="mt-1 text-zinc-500">No FIFO stock layers consumed on this document.</p>
        ) : (
          <div className="mt-2 space-y-1">
            {data.fifoConsumptions.map((fc, idx) => (
              <div key={idx} className="flex justify-between rounded bg-zinc-50 px-3 py-1.5 font-mono-num">
                <span>Layer #{idx + 1} · Qty {fc.qtyConsumed}</span>
                <span>Unit Cost {formatCurrency(fc.unitCost, c)} · COGS {formatCurrency(fc.totalCost, c)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
