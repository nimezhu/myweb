// Quoted fields may contain delimiters, escaped quotes, and line breaks.
export function parseDelimited(text, delimiter = ',') {
  text = text.replace(/^\uFEFF/, '');
  if (!text) return [];
  const rows = [];
  let row = [], field = '', quoted = false, ended = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    ended = false;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && !field) quoted = true;
    else if (char === delimiter) { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = ''; ended = true;
    } else field += char;
  }
  if (quoted) throw new Error('A quoted field is missing its closing quote.');
  if (!ended) { row.push(field); rows.push(row); }
  return rows;
}

export function formatDelimited(rows, delimiter = ',') {
  return rows.map((row) => row.map((value) => {
    const text = String(value ?? '');
    return /["\r\n]/.test(text) || text.includes(delimiter) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(delimiter)).join('\r\n') + '\r\n';
}

export function rowsToCells(rows) {
  return Object.fromEntries(rows.map((row, r) => [r, Object.fromEntries(row.map((value, c) => {
    // Imported CSV is data: preserve identifiers (001, 1e10) and formula-like strings.
    const number = Number(value);
    const precise = value.includes('.') ? value.replace(/[-.]/g, '').replace(/^0+/, '').length <= 15 : Number.isSafeInteger(number);
    const numeric = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && Number.isFinite(number) && precise;
    return [c, numeric ? { v: Number(value), t: 2 } : { v: value, t: 1 }];
  }))]));
}

export function cellsToRows(sheet) {
  const data = sheet.cellData || {};
  let lastRow = -1, lastCol = -1;
  for (const [r, cells] of Object.entries(data)) {
    for (const [c, cell] of Object.entries(cells || {})) {
      if (cell && (cell.v != null || cell.f || cell.p)) {
        lastRow = Math.max(lastRow, Number(r)); lastCol = Math.max(lastCol, Number(c));
      }
    }
  }
  if (lastRow < 0) return [];
  if ((lastRow + 1) * (lastCol + 1) > 2_000_000) throw new Error('This sheet is too large for a text export. Copy a smaller range into another sheet first.');
  return Array.from({ length: lastRow + 1 }, (_, r) => Array.from({ length: lastCol + 1 }, (_, c) => {
    const cell = data[r]?.[c];
    if (cell?.v != null) return cell.v;
    return cell?.p?.body?.dataStream?.replace(/\r\n$/, '') ?? '';
  }));
}
