import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDelimited, formatDelimited, rowsToCells, cellsToRows } from '../src/csv.js';
import { newWorkbook, validateWorkbook, duplicateWorkbook, documentFor } from '../src/workbooks.js';

test('CSV round trip retains quotes, embedded newlines, Unicode and empty fields', () => {
  const rows = [['ID', 'Note', '空'], ['001', 'A, B\n"quoted"', ''], ['', '末尾', '']];
  assert.deepEqual(parseDelimited('\uFEFF' + formatDelimited(rows)), rows);
  assert.deepEqual(parseDelimited('a\tb\r\n"c\td"\te', '\t'), [['a', 'b'], ['c\td', 'e']]);
  assert.throws(() => parseDelimited('"unfinished'), /closing quote/);
  assert.deepEqual(parseDelimited(''), []);
});

test('CSV imports preserve identifiers and formula-like data as literal text', () => {
  const cells = rowsToCells([['001', '1e10', '=HYPERLINK("bad")', '42', '-2.5', '9007199254740993']]);
  assert.deepEqual(cells[0][0], { v: '001', t: 1 });
  assert.deepEqual(cells[0][1], { v: '1e10', t: 1 });
  assert.deepEqual(cells[0][2], { v: '=HYPERLINK("bad")', t: 1 });
  assert.deepEqual(cells[0][3], { v: 42, t: 2 });
  assert.deepEqual(cells[0][4], { v: -2.5, t: 2 });
  assert.deepEqual(cells[0][5], { v: '9007199254740993', t: 1 });
});

test('text exports use calculated values, preserve sparse positions and rich text', () => {
  const sheet = { cellData: { 0: { 0: { v: 'Count' } }, 2: { 1: { f: '=1+2', v: 3 }, 2: { p: { body: { dataStream: 'A note\r\n' } } } } } };
  assert.deepEqual(cellsToRows(sheet), [['Count', '', ''], ['', '', ''], ['', 3, 'A note']]);
  assert.deepEqual(cellsToRows({ cellData: {} }), []);
  assert.throws(() => cellsToRows({ cellData: { 999999: { 100: { v: 1 } } } }), /too large/);
});

test('JSON snapshots preserve numeric-looking strings, plugin resources and separate identities', () => {
  const book = newWorkbook('研究'); book.sheets[book.sheetOrder[0]].cellData = { 0: { 0: { v: '001', t: 1 } } };
  book.resources = [{ name: 'plugin.example', data: '{"value":"001"}' }];
  const restored = validateWorkbook(JSON.parse(JSON.stringify(documentFor(book))));
  assert.deepEqual(restored, book);
  const copy = duplicateWorkbook(book); copy.sheets[copy.sheetOrder[0]].cellData[0][0].v = '002';
  assert.notEqual(copy.id, book.id); assert.equal(book.sheets[book.sheetOrder[0]].cellData[0][0].v, '001');
  assert.throws(() => validateWorkbook({ sheets: {}, sheetOrder: ['missing'] }), /invalid sheet/);
});
