/* Official ISO/IEC 15417 Code 128 bar/space module patterns 0..106 */
const CODE128_PATTERNS: readonly string[] = [
  '212-222', '222-122', '222-221', '121-223', '121-322', '131-222', '122-213', '122-312', '132-212', '221-213',
  '221-312', '231-212', '112-232', '122-132', '122-231', '113-222', '123-122', '123-221', '223-211', '221-132',
  '221-231', '213-212', '223-112', '312-131', '311-222', '321-122', '321-221', '312-212', '322-112', '322-211',
  '212-123', '212-321', '232-121', '111-323', '131-123', '131-321', '112-313', '132-113', '132-311', '211-313',
  '231-113', '231-311', '112-133', '112-331', '132-131', '113-123', '113-321', '133-121', '313-121', '211-331',
  '231-131', '213-113', '213-311', '213-131', '311-123', '311-321', '331-121', '312-113', '312-311', '332-111',
  '314-111', '221-411', '431-111', '111-224', '111-422', '121-124', '121-421', '141-122', '141-221', '112-214',
  '112-412', '122-114', '122-411', '142-112', '142-211', '241-211', '221-114', '413-111', '241-112', '134-111',
  '111-242', '121-142', '121-241', '114-212', '124-112', '124-211', '411-212', '421-112', '421-211', '212-141',
  '214-121', '412-121', '111-143', '111-341', '131-141', '114-113', '114-311', '411-113', '411-311', '113-141',
  '114-131', '311-141', '411-131', '211-412', '211-214', '211-232', '233-1112',
].map((p) => p.replace('-', ''));

const START_CODE_B = 104;
const STOP_CODE = 106;
const QUIET_ZONE_MODULES = 10;

const PATTERN_TO_CODE = new Map<string, number>(CODE128_PATTERNS.map((p, idx) => [p, idx]));

export interface EncodedCode128 {
  text: string;
  codes: number[];
  modules: number[];
  totalModules: number;
  quietZone: number;
}

export function encodeCode128B(raw: string): EncodedCode128 {
  const sanitized = raw
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0);

      return code >= 32 && code <= 126;
    })
    .join('')
    .slice(0, 48);
  const text = sanitized || '0000';
  const codes: number[] = [START_CODE_B];
  let checksum = START_CODE_B;

  for (let i = 0; i < text.length; i += 1) {
    const val = text.charCodeAt(i) - 32;

    codes.push(val);
    checksum += val * (i + 1);
  }

  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  const modules: number[] = [];

  for (const sym of codes) {
    const pat = CODE128_PATTERNS[sym] ?? '';

    for (let i = 0; i < pat.length; i += 1) {
      modules.push(Number(pat[i]));
    }
  }

  const barsTotal = modules.reduce((sum, w) => sum + w, 0);

  return {
    text,
    codes,
    modules,
    totalModules: barsTotal + QUIET_ZONE_MODULES * 2,
    quietZone: QUIET_ZONE_MODULES,
  };
}

export function decodeCode128BModules(modules: number[]): string | null {
  if (modules.length < 19 || (modules.length - 7) % 6 !== 0) {
    return null;
  }

  const stopPat = modules.slice(-7).join('');

  if (PATTERN_TO_CODE.get(stopPat) !== STOP_CODE) {
    return null;
  }

  const bodyCount = (modules.length - 7) / 6;
  const codes: number[] = [];

  for (let i = 0; i < bodyCount; i += 1) {
    const sym = PATTERN_TO_CODE.get(modules.slice(i * 6, i * 6 + 6).join(''));

    if (sym === undefined) {
      return null;
    }

    codes.push(sym);
  }

  if (codes[0] !== START_CODE_B || codes.length < 3) {
    return null;
  }

  const dataCodes = codes.slice(1, -1);
  const expectedCheck = codes[codes.length - 1];
  let check = START_CODE_B;

  for (let i = 0; i < dataCodes.length; i += 1) {
    check += (dataCodes[i] ?? 0) * (i + 1);
  }

  if (check % 103 !== expectedCheck) {
    return null;
  }

  return dataCodes.map((c) => String.fromCharCode(c + 32)).join('');
}
