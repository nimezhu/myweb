import { documentFor } from './workbooks.js';

// All persistence for an open workbook is serialized. A browser save records the base ETag,
// so restarting after a failed disk save cannot silently overwrite another writer.
export class WorkbookSession {
  constructor({ remote, cache, onState = () => {} }) {
    this.remote = remote; this.cache = cache; this.onState = onState;
    this.current = null; this.tail = Promise.resolve();
  }
  run(operation) {
    const result = this.tail.then(operation);
    this.tail = result.catch(() => {});
    return result;
  }
  adopt(record) { this.current = structuredClone(record); this.onState(this.current.dirty ? 'local' : 'saved'); }
  save(workbook) {
    const snapshot = structuredClone(workbook), id = this.current?.id;
    return this.run(async () => {
      if (!this.current || this.current.id !== id) throw new Error('The open workbook changed before its save completed.');
      if (!this.current.dirty && JSON.stringify(snapshot) === JSON.stringify(this.current.document.workbook)) {
        this.onState('saved');
        return this.current;
      }
      const record = { ...this.current, document: documentFor(snapshot), dirty: true, modified: new Date().toISOString() };
      // Failure here must remain visible, even if the server happens to be reachable.
      await this.cache.put(record);
      this.current = record; this.onState('local');
      try {
        const etag = await this.remote.write(id, record.document, record.etag);
        const saved = { ...record, etag, dirty: false, conflict: false };
        // Keep the returned ETag even if a second IndexedDB transaction fails.
        this.current = saved;
        await this.cache.put(saved);
        this.onState('saved');
        return saved;
      } catch (error) {
        if (error.status === 412) {
          record.conflict = true; this.current = record;
          await this.cache.put(record); this.onState('conflict', error);
        } else this.onState('error', error);
        throw error;
      }
    });
  }
  async flush() { await this.tail; }
}
