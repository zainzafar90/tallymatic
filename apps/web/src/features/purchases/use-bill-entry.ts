import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BillDraft, SavedDocumentDraft } from '@tezaccount/shared';
import { todayPktIsoDate } from '../../app/format-date';
import { useDocumentDraft } from '../drafts/use-document-draft';
import type { Settlement } from '../sales/settlement-plan';
import type { PurchasesOverviewDto } from './purchases.types';
import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';
import { buildRowsFromPo, canBillOrderDirectly, emptyBillProdRow } from './supplier-bill-rows';

export function useBillEntry(data: PurchasesOverviewDto | undefined, initialPoId?: string) {
  const { t } = useTranslation('purchases');
  const draft = useDocumentDraft();
  const [supplierId, setSupplierId] = useState('');
  const [sourcePoId, setSourcePoId] = useState(initialPoId ?? '');
  const [allowOverbilling, setAllowOverbilling] = useState(false);
  const [hdr, setHdr] = useState(() => ({ billDate: todayPktIsoDate(), dueDate: '', reference: '', notes: '' }));
  const [fxFields, setFxFields] = useState({ currencyCode: 'PKR', exchangeRate: '', shipmentRef: '' });
  const [prodRows, setProdRows] = useState<BillProdRow[]>([emptyBillProdRow('p-1')]);
  const [expRows, setExpRows] = useState<BillExpRow[]>([]);
  const [settlement, setSettlement] = useState<Settlement>('later');
  const [pay, setPay] = useState({ amount: '', bank: '', mode: 'cash' });
  const [moreOpen, setMoreOpen] = useState(Boolean(initialPoId));
  const poPrefilledRef = useRef(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    if (!initialPoId || poPrefilledRef.current || !data) {
      return;
    }

    const po = data.purchaseOrders.find((o) => o.id === initialPoId);

    if (po && canBillOrderDirectly(po)) {
      poPrefilledRef.current = true;
      setSupplierId(po.supplierId);
      setSourcePoId(po.id);
      setFxFields(prev => ({ ...prev, currencyCode: po.currencyCode, exchangeRate: po.exchangeRate }));
      setProdRows(buildRowsFromPo(po));
    }
  }, [initialPoId, data]);

  const openPos = (data?.purchaseOrders ?? []).filter(po => po.supplierId === supplierId && canBillOrderDirectly(po));
  const payload: BillDraft = { kind: 'bill', supplierId, sourcePoId, hdr, fxFields, prodRows, expRows, settlement, pay };

  function restore({ payload: saved, template }: SavedDocumentDraft) {
    if (saved.kind !== 'bill' || saved.receipt || (saved.sourcePoId && !data?.purchaseOrders.some(po =>
      po.id === saved.sourcePoId && po.supplierId === saved.supplierId && canBillOrderDirectly(po)))) {
      throw new Error(t('goods.stale'));
    }

    poPrefilledRef.current = true;
    idemKeyRef.current = crypto.randomUUID();
    setSupplierId(saved.supplierId);
    setSourcePoId(saved.sourcePoId);
    setHdr(template ? { ...saved.hdr, billDate: todayPktIsoDate() } : saved.hdr);
    setFxFields(saved.fxFields);
    setProdRows(saved.prodRows);
    setExpRows(saved.expRows);
    setSettlement(saved.settlement);
    setPay(saved.pay);
    setAllowOverbilling(false);
    setMoreOpen(true);
  }

  function handleCurrencyChange(next: string) {
    if (next === fxFields.currencyCode) {
      return;
    }

    setProdRows((rows) => rows.map((r) => (r.unitCost ? { ...r, unitCost: '' } : r)));
    setPay(prev => ({ ...prev, amount: '' }));
    setExpRows((rows) => rows.map((r) => (r.amount ? { ...r, amount: '' } : r)));
    setFxFields((f) => ({ ...f, currencyCode: next, exchangeRate: '' }));
  }

  function handleSelectPo(nextPoId: string) {
    setAllowOverbilling(false);

    if (sourcePoId && !nextPoId) {
      setProdRows([emptyBillProdRow('p-1')]);
      setHdr(prev => ({ ...prev, reference: '' }));
    }

    setSourcePoId(nextPoId);
    const po = openPos.find((o) => o.id === nextPoId);

    if (po) {
      handleCurrencyChange(po.currencyCode);
      setFxFields(prev => ({ ...prev, exchangeRate: po.exchangeRate }));
      setProdRows(buildRowsFromPo(po));
    }
  }

  function reset(keepSupplier: boolean) {
    idemKeyRef.current = crypto.randomUUID();
    setProdRows([emptyBillProdRow(`p-${Date.now()}`)]);
    setExpRows([]);
    setHdr((prev) => ({ ...prev, dueDate: '', reference: '', notes: '' }));
    setSourcePoId('');
    setAllowOverbilling(false);
    setPay({ amount: '', bank: '', mode: 'cash' });
    draft.reset();
    setFxFields((prev) => (keepSupplier ? { ...prev, shipmentRef: '' } : { currencyCode: 'PKR', exchangeRate: '', shipmentRef: '' }));

    if (!keepSupplier) {
      setSupplierId('');
      setSettlement('later');
    }
  }

  return {
    payload, draft, restore, openPos, idemKeyRef, handleCurrencyChange, handleSelectPo, reset,
    setSupplierId, setPay, setHdr, setFxFields, setProdRows, setExpRows, setSettlement,
    moreOpen, setMoreOpen, allowOverbilling, setAllowOverbilling,
  };
}
