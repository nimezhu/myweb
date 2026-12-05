import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkbookSession } from '../src/session.js';
import { newWorkbook, documentFor } from '../src/workbooks.js';

const record = () => { const workbook = newWorkbook('Budget'); return { id: workbook.id, document: documentFor(workbook), etag: '"base"', dirty: false }; };

test('failed disk saves retain the recovery snapshot and its original ETag', async () => {
  let cached;
  const before = record(), edited = structuredClone(before.document.workbook); edited.name = 'Offline changes';
  const session = new WorkbookSession({ cache: { put: async (value) => { cached = structuredClone(value); } }, remote: { write: async () => { throw new Error('Disconnected'); } } });
  session.adopt(before);
  await assert.rejects(session.save(edited), /Disconnected/);
  assert.equal(cached.document.workbook.name, 'Offline changes'); assert.equal(cached.etag, '"base"'); assert.equal(cached.dirty, true);
  let usedEtag;
  session.remote.write = async (id, doc, etag) => { usedEtag = etag; return '"next"'; };
  await session.save(edited);
  assert.equal(usedEtag, '"base"'); assert.equal(cached.etag, '"next"'); assert.equal(cached.dirty, false);
});

test('queued saves use the ETag returned by the preceding write', async () => {
  const writes = [], cached = [];
  const session = new WorkbookSession({ cache: { put: async (value) => cached.push(structuredClone(value)) }, remote: { write: async (id, doc, etag) => { writes.push({ etag, name: doc.workbook.name }); return `"v${writes.length}"`; } } });
  const before = record(); session.adopt(before);
  await Promise.all([session.save({ ...before.document.workbook, name: 'First' }), session.save({ ...before.document.workbook, name: 'Second' })]);
  assert.deepEqual(writes, [{ etag: '"base"', name: 'First' }, { etag: '"v1"', name: 'Second' }]);
  assert.equal(cached.at(-1).document.workbook.name, 'Second');
});

test('a conflict keeps the unmerged draft and does not accept the competing version', async () => {
  let cached;
  const session = new WorkbookSession({ cache: { put: async (value) => { cached = structuredClone(value); } }, remote: { write: async () => { throw Object.assign(new Error('Changed elsewhere'), { status: 412 }); } } });
  const before = record(); session.adopt(before);
  await assert.rejects(session.save({ ...before.document.workbook, name: 'My draft' }), /Changed/);
  assert.equal(cached.conflict, true); assert.equal(cached.document.workbook.name, 'My draft'); assert.equal(cached.etag, '"base"');
});

test('failure to save a recovery copy stops the remote write', async () => {
  let writes = 0;
  const session = new WorkbookSession({ cache: { put: async () => { throw new Error('Quota exceeded'); } }, remote: { write: async () => { writes++; } } });
  const before = record(); session.adopt(before);
  await assert.rejects(session.save({ ...before.document.workbook, name: 'New change' }), /Quota exceeded/); assert.equal(writes, 0);
});

test('saving an unchanged clean workbook does not create another disk revision', async () => {
  let writes = 0;
  const session = new WorkbookSession({ cache: { put: async () => {} }, remote: { write: async () => { writes++; } } });
  const before = record(); session.adopt(before);
  await session.save(before.document.workbook); assert.equal(writes, 0);
});
