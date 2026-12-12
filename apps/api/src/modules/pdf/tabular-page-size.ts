export function tabularPageSize(columns: number) {
  if (columns > 12) {
    return { pageW: 1190.55, pageH: 841.89 };
  }

  return columns > 6 ? { pageW: 841.89, pageH: 595.28 } : { pageW: 595.28, pageH: 841.89 };
}
