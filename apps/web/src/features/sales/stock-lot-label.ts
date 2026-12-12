export function stockLotLabel({ lotCode, serialNumber }: { lotCode: string; serialNumber?: string | null }) {
  const serial = serialNumber?.trim();

  if (!serial || serial.toLowerCase() === lotCode.trim().toLowerCase()) {
    return lotCode;
  }

  return lotCode ? lotCode + ' · ' + serial : serial;
}
