export function prorateReturnMinor(total: bigint, sold: bigint, quantity: bigint, prior = 0n): bigint {
  if (sold <= 0n || quantity <= 0n || prior < 0n || prior >= sold) {
    return 0n;
  }

  const value = (qty: bigint) => qty >= sold ? total : (total * qty + sold / 2n) / sold;

  return value(prior + quantity) - value(prior);
}

export function projectReturn(input: {
  amount: bigint;
  invoiceDue: bigint;
  unitDue: bigint;
  customerBalance?: bigint;
  crossOffset: boolean;
  refundCash: boolean;
}) {
  const { amount, invoiceDue, unitDue, customerBalance } = input;
  const available = input.crossOffset ? invoiceDue : unitDue;
  const applied = amount > available ? available : amount;
  const surplus = amount > unitDue ? amount - unitDue : 0n;
  const cashRefund = input.refundCash ? amount - applied : 0n;

  return {
    applied,
    surplus,
    invoiceAfter: invoiceDue - applied,
    customerAfter: customerBalance === undefined ? undefined : customerBalance - amount + cashRefund,
  };
}
