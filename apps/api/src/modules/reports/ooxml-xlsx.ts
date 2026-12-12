import { buildZipBuffer, verifyZipEntries } from './zip-store.js';

export interface SheetColumn {
  key: string;
  label: string;
  type?: 'string' | 'number';
}

export interface SheetExportSpec {
  sheetName: string;
  title: string;
  columns: SheetColumn[];
  rows: Array<Record<string, string | number | null | undefined>>;
}

function stripXmlIllegalControlChars(value: string): string {
  let out = '';

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const allowed = code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0xfffe && code !== 0xffff);

    if (allowed) {
      out += value[i];
    }
  }

  return out;
}

function escapeXml(value: string): string {
  return stripXmlIllegalControlChars(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function neutralizeSpreadsheetFormula(value: string): string {
  return /^[\s\t\r\n]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
}

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';

  while (n > 0) {
    const rem = (n - 1) % 26;

    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }

  return out;
}

function buildWorksheetXml(spec: SheetExportSpec): string {
  const headerCells = spec.columns
    .map(
      (col, idx) =>
        `<c r="${colLetters(idx)}1" t="inlineStr" s="1"><is><t>${escapeXml(neutralizeSpreadsheetFormula(col.label))}</t></is></c>`
    )
    .join('');
  const dataRows = spec.rows.map((row, rowIdx) => {
    const r = rowIdx + 2;
    const cells = spec.columns
      .map((col, colIdx) => {
        const ref = `${colLetters(colIdx)}${r}`;
        const raw = row[col.key];

        if (raw === null || raw === undefined || raw === '') {
          return `<c r="${ref}" s="0"/>`;
        }

        if (col.type === 'number' && typeof raw === 'number' && Number.isFinite(raw)) {
          return `<c r="${ref}" s="2"><v>${raw}</v></c>`;
        }

        const safe = escapeXml(neutralizeSpreadsheetFormula(String(raw)));

        return `<c r="${ref}" t="inlineStr" s="0"><is><t>${safe}</t></is></c>`;
      })
      .join('');

    return `<row r="${r}">${cells}</row>`;
  });

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<sheetData>',
    `<row r="1">${headerCells}</row>`,
    ...dataRows,
    '</sheetData>',
    '</worksheet>',
  ].join('');
}

export function buildStrictXlsxBuffer(spec: SheetExportSpec): Buffer {
  const cleanedName = spec.sheetName
    .replace(/[\\/*?:[\]]/g, '')
    .trim()
    .replace(/^'+|'+$/g, '')
    .slice(0, 31);
  const safeSheetName = !cleanedName || cleanedName.toLowerCase() === 'history' ? 'Report' : cleanedName;
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const wbRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';
  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${escapeXml(safeSheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00########"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0"/></cellXfs>' +
    '</styleSheet>';

  return buildZipBuffer([
    { name: '[Content_Types].xml', content: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', content: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from(wbRels, 'utf8') },
    { name: 'xl/styles.xml', content: Buffer.from(stylesXml, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', content: Buffer.from(buildWorksheetXml(spec), 'utf8') },
  ]);
}

export function serializeSafeCsv(
  columns: SheetColumn[],
  rows: Array<Record<string, string | number | null | undefined>>
): string {
  const esc = (val: unknown): string => {
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }

    const raw = val === null || val === undefined ? '' : String(val);
    const safe = neutralizeSpreadsheetFormula(raw);

    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };

  return [
    columns.map((c) => esc(c.label)).join(','),
    ...rows.map((row) => columns.map((c) => esc(row[c.key])).join(',')),
  ].join('\r\n');
}

export { verifyZipEntries };
