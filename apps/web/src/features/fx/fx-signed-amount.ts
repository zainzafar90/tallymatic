export function isSignedNonZeroForeignAmount(raw: string): boolean {
  return /^-?\d+(\.\d{1,4})?$/.test(raw.trim()) && Number(raw) !== 0;
}
