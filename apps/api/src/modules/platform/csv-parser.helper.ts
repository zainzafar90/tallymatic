export function parseCsvTable(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }

      row.push(field.trim());

      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }

      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());

    if (row.some((c) => c.length > 0)) {
      rows.push(row);
    }
  }

  if (rows.length < 2) {
    return [];
  }

  const headers = (rows[0] ?? []).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));

  return rows.slice(1).map((cols) => {
    const rec: Record<string, string> = {};

    headers.forEach((key, idx) => {
      rec[key] = cols[idx] ?? '';
    });

    return rec;
  });
}
