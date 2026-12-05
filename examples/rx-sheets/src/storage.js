import { validateWorkbook, documentFor } from './workbooks.js';

export class StorageError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'StorageError'; this.status = status; }
}

const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;
export function workbookPath(id) {
  if (!idPattern.test(id)) throw new Error('Invalid workbook ID.');
  return `/rx-sheets/workbooks/${id}.json`;
}

// Small raw-file adapter: snapshots must survive JSON round trips without type coercion.
export class MywebFiles {
  constructor(base = '') { this.base = base.replace(/\/$/, ''); }
  async request(path, options = {}) {
    let response;
    try { response = await fetch(this.base + path, { credentials: 'same-origin', cache: 'no-store', ...options }); }
    catch { throw new StorageError('Myweb is unavailable. Your browser copy is kept.'); }
    if (!response.ok) {
      const messages = { 401: 'Sign in to myweb to save this workbook.', 403: 'Myweb refused this change. Check read-only mode and folder access.', 404: 'This workbook is no longer in the data folder.', 412: 'The file changed elsewhere. Both copies have been kept.' };
      throw new StorageError(messages[response.status] || `Myweb returned HTTP ${response.status}.`, response.status);
    }
    return response;
  }
  async status() { return (await this.request('/cmd/status')).json(); }
  async list() {
    try {
      const entries = await (await this.request('/ls/rx-sheets/workbooks')).json();
      return entries.filter((entry) => !entry.isdir && entry.name.endsWith('.json') && idPattern.test(entry.name.slice(0, -5))).map((entry) => ({ id: entry.name.slice(0, -5), modified: entry.modtime }));
    } catch (error) { if (error.status === 404) return []; throw error; }
  }
  async read(id) {
    const response = await this.request('/f' + workbookPath(id));
    const etag = response.headers.get('ETag');
    if (!etag) throw new Error('This myweb server does not provide file versions. Upgrade myweb before editing.');
    const raw = await response.json(), workbook = validateWorkbook(raw);
    const document = raw.format === 'rx-sheets' ? raw : documentFor(workbook);
    return { document, etag };
  }
  async write(id, document, etag) {
    const response = await this.request('/w' + workbookPath(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) },
      body: JSON.stringify(document),
    });
    const next = response.headers.get('ETag');
    if (!next) throw new Error('The save response has no ETag. Reopen the workbook before saving again.');
    return next;
  }
  async remove(id, etag) {
    if (!etag) throw new Error('Reopen this workbook before deleting its file.');
    await this.request('/rm' + workbookPath(id), { method: 'POST', headers: { 'If-Match': etag } });
  }
  async command(name, params) {
    const response = await this.request('/cmd/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) });
    const value = await response.json();
    if (!value.success) throw new Error(value.error || 'The command failed.');
    return value.result;
  }
  async history(id) { return (await this.command('history', { path: workbookPath(id) })).versions; }
  async readVersion(url) {
    if (!url.startsWith('/f/.myweb/history/rx-sheets/workbooks/')) throw new Error('Invalid history location.');
    const value = await (await this.request(url)).json();
    validateWorkbook(value);
    return value;
  }
  async exportSheet(id, filename, text) {
    workbookPath(id);
    filename = filename.replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '_').slice(0, 100) || 'sheet.csv';
    const path = `/rx-sheets/exports/${id}/${Date.now()}-${filename}`;
    await this.request('/w' + path.split('/').map(encodeURIComponent).join('/'), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8', 'If-None-Match': '*' }, body: text });
    return path;
  }
}

// Only resolve after the transaction commits, so "saved in browser" means durable storage.
export class RecoveryCache {
  constructor(name = 'rx-sheets-recovery') {
    this.name = name; this.database = null;
    // A separate draft per tab prevents two conflicting tabs erasing each other's recovery copy.
    this.owner = sessionStorage.getItem('rx-sheets-tab') || crypto.randomUUID();
    sessionStorage.setItem('rx-sheets-tab', this.owner);
  }
  async open() {
    if (!this.database) this.database = new Promise((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('workbooks');
      request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); this.database = null; }; resolve(request.result); };
      request.onerror = () => { this.database = null; reject(request.error); };
      request.onblocked = () => { this.database = null; reject(new Error('Close older RX Sheets tabs so recovery storage can open.')); };
    });
    return this.database;
  }
  async transaction(mode, operation) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('workbooks', mode), request = operation(transaction.objectStore('workbooks'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Browser recovery storage was interrupted.'));
    });
  }
  async get(id) { return (await this.transaction('readonly', (store) => store.get(`${id}:${this.owner}`))) || this.transaction('readonly', (store) => store.get(id)); }
  list() { return this.transaction('readonly', (store) => store.getAll()); }
  put(record) {
    return this.transaction('readwrite', (store) => {
      if (!record.dirty) store.delete(`${record.id}:${this.owner}`);
      return store.put({ ...record, owner: record.dirty ? this.owner : null }, record.dirty ? `${record.id}:${this.owner}` : record.id);
    });
  }
  remove(id) { return this.transaction('readwrite', (store) => { store.delete(`${id}:${this.owner}`); return store.delete(id); }); }
}
