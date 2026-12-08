const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const STRONG_LTR = /[A-Za-z\u00C0-\u024F]/;
const DIGIT = /[0-9\u0660-\u0669\u06F0-\u06F9]/;
const NUMERIC_SEPARATOR = /[\u060C\u066B\u066C]/;
const ARABIC_FONT_NEUTRAL = /\s/;
const UNRENDERABLE = /[^\x20-\x7E\xA0-\xFF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFE]/g;
const SIGN = /[-+]/;
const OPENING_BRACKETS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const MIRRORED: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<' };

type Direction = 'rtl' | 'ltr';

export interface VisualPiece {
  text: string;
  arabic: boolean;
}

export function cleanPdfUnicodeText(raw: string | number | null | undefined, fallback = ''): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(UNRENDERABLE, '')
    .trim();

  return cleaned || fallback;
}

export function hasArabicScript(text: string): boolean {
  return ARABIC_SCRIPT.test(text);
}

function strongDirection(ch: string): Direction | null {
  if (DIGIT.test(ch) || STRONG_LTR.test(ch)) {
    return 'ltr';
  }

  return ARABIC_SCRIPT.test(ch) && !NUMERIC_SEPARATOR.test(ch) ? 'rtl' : null;
}

function nearestStrong(strong: Array<Direction | null>, from: number, step: 1 | -1): Direction {
  for (let i = from; i >= 0 && i < strong.length; i += step) {
    const dir = strong[i];

    if (dir) {
      return dir;
    }
  }

  return 'rtl';
}

function bracketPairs(chars: string[]): Array<[number, number]> {
  const openers: number[] = [];
  const pairs: Array<[number, number]> = [];

  chars.forEach((ch, i) => {
    if (Object.hasOwn(OPENING_BRACKETS, ch)) {
      openers.push(i);

      return;
    }

    for (let depth = openers.length - 1; depth >= 0; depth -= 1) {
      const open = openers[depth] ?? -1;

      if (OPENING_BRACKETS[chars[open] ?? ''] === ch) {
        pairs.push([open, i]);
        openers.length = depth;

        return;
      }
    }
  });

  return pairs.sort((a, b) => a[0] - b[0]);
}

/* UBA N0: matched brackets share one direction */
function resolveBracketPairs(chars: string[], strong: Array<Direction | null>): void {
  for (const [open, close] of bracketPairs(chars)) {
    const inside = strong.slice(open + 1, close);

    if (!inside.some(Boolean)) {
      continue;
    }

    const dir = inside.includes('rtl') ? 'rtl' : nearestStrong(strong, open - 1, -1);

    strong[open] = dir;
    strong[close] = dir;
  }
}

function resolveDirections(chars: string[]): Direction[] {
  const strong = chars.map((ch, i) => strongDirection(ch) ?? (SIGN.test(ch) && DIGIT.test(chars[i + 1] ?? '') ? 'ltr' : null));

  resolveBracketPairs(chars, strong);

  return strong.map((dir, i) => {
    if (dir) {
      return dir;
    }

    const before = nearestStrong(strong, i - 1, -1);
    const after = nearestStrong(strong, i + 1, 1);

    return before === 'ltr' && after === 'ltr' ? 'ltr' : 'rtl';
  });
}

function groupRuns(chars: string[], dirs: Direction[]): Array<{ text: string; dir: Direction }> {
  const runs: Array<{ text: string; dir: Direction }> = [];

  chars.forEach((ch, i) => {
    const dir = dirs[i] ?? 'rtl';
    const last = runs[runs.length - 1];

    if (last && last.dir === dir) {
      last.text += ch;
    } else {
      runs.push({ text: ch, dir });
    }
  });

  return runs;
}

function fontSegments(text: string, usesNaskh: (ch: string) => boolean): VisualPiece[] {
  const segments: VisualPiece[] = [];

  for (const ch of text) {
    const arabic = usesNaskh(ch);
    const last = segments[segments.length - 1];

    if (last && last.arabic === arabic) {
      last.text += ch;
    } else {
      segments.push({ text: ch, arabic });
    }
  }

  return segments;
}

const reversed = (text: string) => [...text].reverse().join('');

function rtlRunPieces(text: string): VisualPiece[] {
  const segments = fontSegments(text, (ch) => ARABIC_SCRIPT.test(ch) || ARABIC_FONT_NEUTRAL.test(ch));

  return segments.reverse().map((seg) =>
    seg.arabic ? seg : { text: [...seg.text].reverse().map((ch) => MIRRORED[ch] ?? ch).join(''), arabic: false }
  );
}

function ltrRunPieces(text: string): VisualPiece[] {
  /* fontkit lays out Arabic-script runs reversed */
  return fontSegments(text, (ch) => ARABIC_SCRIPT.test(ch)).map((seg) => (seg.arabic ? { text: reversed(seg.text), arabic: true } : seg));
}

/* Simplified UBA: RTL base, numbers stay LTR */
export function toVisualPieces(text: string): VisualPiece[] {
  if (!hasArabicScript(text)) {
    return text ? [{ text, arabic: false }] : [];
  }

  const chars = [...text];
  const runs = groupRuns(chars, resolveDirections(chars));

  return runs.reverse().flatMap((run) => (run.dir === 'ltr' ? ltrRunPieces(run.text) : rtlRunPieces(run.text)));
}
