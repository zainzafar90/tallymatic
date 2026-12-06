export function formatCurrency(amount: number, prefix = 'PKR'): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const formatted = safeAmount.toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return prefix ? `${prefix} ${formatted}` : formatted;
}

export function formatPkr(amount: number): string {
  return formatCurrency(amount, 'PKR');
}
