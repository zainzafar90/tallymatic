export function formatCurrency(amount: number, prefix = 'PKR'): string {
  const formatted = amount.toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${prefix} ${formatted}`;
}

export function formatPkr(amount: number): string {
  return formatCurrency(amount, 'PKR');
}
