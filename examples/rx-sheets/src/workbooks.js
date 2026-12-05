export const UNIVER_VERSION = '1.6.3';

export function newWorkbook(name = 'Untitled workbook', cellData = {}) {
  const id = crypto.randomUUID(), sheetId = crypto.randomUUID();
  return {
    id, name, appVersion: UNIVER_VERSION, locale: 'enUS', styles: {}, sheetOrder: [sheetId],
    sheets: { [sheetId]: { id: sheetId, name: 'Sheet 1', rowCount: 1000, columnCount: 26, cellData } },
  };
}

export function validateWorkbook(value) {
  // Accept native Univer snapshots and this app's file envelope.
  if (value?.format === 'rx-sheets' && value.version !== 1) throw new Error('This workbook needs a newer version of RX Sheets.');
  const workbook = value?.format === 'rx-sheets' ? value.workbook : value;
  if (!workbook || typeof workbook !== 'object' || !Array.isArray(workbook.sheetOrder) || !workbook.sheetOrder.length || !workbook.sheets) {
    throw new Error('Choose a Univer workbook JSON file, a CSV, or a TSV.');
  }
  for (const id of workbook.sheetOrder) {
    if (typeof id !== 'string' || !Object.hasOwn(workbook.sheets, id) || typeof workbook.sheets[id] !== 'object' || workbook.sheets[id] === null) {
      throw new Error('The workbook contains an invalid sheet.');
    }
  }
  return workbook;
}

export function documentFor(workbook) {
  return { format: 'rx-sheets', version: 1, univerVersion: UNIVER_VERSION, savedAt: new Date().toISOString(), workbook };
}

export function duplicateWorkbook(workbook, name = `${workbook.name || 'Workbook'} — copy`) {
  return { ...structuredClone(workbook), id: crypto.randomUUID(), name };
}
