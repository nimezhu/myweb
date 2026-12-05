import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import enUS from '@univerjs/preset-sheets-core/locales/en-US';
import '@univerjs/preset-sheets-core/lib/index.css';
import './ui/sheets.css';
import { MywebFiles, RecoveryCache } from './storage.js';
import { WorkbookSession } from './session.js';
import { newWorkbook, validateWorkbook, duplicateWorkbook, documentFor } from './workbooks.js';
import { parseDelimited, formatDelimited, rowsToCells, cellsToRows } from './csv.js';
import budgetPlugin, { budgetWorkbook } from './plugins/budget.js';
import { createShell, element, attachPlugins } from './ui/workbench.js';
import { attachRibbonTabs } from './ui/ribbon.js';
import workbooksPlugin from './plugins/workbooks.js';
import historyPlugin from './plugins/history.js';
import toolsPlugin from './plugins/tools.js';
import exchangePlugin from './plugins/exchange.js';

const $ = (id) => document.getElementById(id);
const remote = new MywebFiles();
const records = new Map(), commands = new Map();
const core = createShell($('app'));
const plugins = new Map();
let cache, session, univerAPI, univer, workbookListener;
let ribbonTabs;
let timer, saving, revision = 0, memoryDirty = false, mounting = false, actionPending = false;
let noticeTimer;

function notice(message, action, callback, transient = false) {
  clearTimeout(noticeTimer);
  const target = $('notice'); target.replaceChildren(element('span', message)); target.hidden = false;
  if (action) { const button = element('button', action); button.onclick = () => runAction(callback); target.append(button); }
  if (transient) noticeTimer = setTimeout(() => { target.hidden = true; }, 8000);
}

function dialog({ title, message, choices, input, content }) {
  return new Promise((resolve) => {
    const modal = core.modal, body = modal.content;
    const previousFocus = document.activeElement;
    const heading = element('h2', title); heading.id = 'sheets-dialog-title';
    body.classList.add('sheets-dialog'); body.setAttribute('role', 'dialog'); body.setAttribute('aria-modal', 'true'); body.setAttribute('aria-labelledby', heading.id);
    body.replaceChildren(heading);
    if (message) body.append(element('p', message));
    if (content) body.append(content);
    const actions = element('div', null, 'dialog-actions');
    let field;
    if (input !== undefined) {
      const label = element('label', 'Workbook name'); field = document.createElement('input');
      field.value = input; field.required = true; field.maxLength = 150; field.name = 'workbook-name'; label.append(field); body.append(label);
    }
    let finished = false;
    const finish = (action = 'cancel') => {
      if (finished) return;
      if (action !== 'cancel' && field && (!field.value.trim() || !field.reportValidity())) { field.focus(); return; }
      finished = true;
      const value = field?.value.trim();
      document.removeEventListener('keydown', keyboard, true); modal.removeEventListener('close', closed);
      body.classList.remove('sheets-dialog'); body.removeAttribute('role'); body.removeAttribute('aria-modal'); body.removeAttribute('aria-labelledby'); body.replaceChildren();
      modal.close_modal(); previousFocus?.focus(); resolve({ action, value });
    };
    const closed = () => finish('cancel');
    const keyboard = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(); }
      if (event.key === 'Enter' && event.target === field) { event.preventDefault(); finish(choices.find((choice) => choice.value !== 'cancel')?.value); }
      if (event.key === 'Tab') {
        const focusable = [...body.querySelectorAll('input, button, a[href], select')].filter((item) => !item.disabled);
        const first = focusable[0], last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    for (const { value, label, className } of choices) {
      const button = element('button', label, className); button.type = 'button'; button.onclick = () => finish(value); actions.append(button);
    }
    body.append(actions); modal.addEventListener('close', closed); document.addEventListener('keydown', keyboard, true);
    modal.mode = 1; modal.open_modal();
    if (field) { field.focus(); field.select(); }
    else actions.querySelector('button')?.focus();
  });
}

function controls() {
  core.events.emit('sheets:changed');
}

function displayState(state, error) {
  const target = $('save-status'); target.dataset.state = state;
  target.textContent = {
    saved: 'Saved to your myweb folder', local: 'Saved in this browser · saving to myweb…',
    editing: 'Unsaved edits…', conflict: 'Browser copy kept · file changed elsewhere',
    error: 'Browser copy kept · file save needs attention',
  }[state] || state;
  if (error) {
    if (error.status === 412) notice(error.message, 'Resolve', resolveConflict);
    else notice(error.message, 'Retry save', () => saveNow());
  }
  if (session?.current) {
    records.set(session.current.id, session.current);
    $('workbook-title').textContent = session.current.document.workbook.name || 'Untitled workbook';
    controls();
  }
}

async function refresh() {
  // Clean copies are shared; a pending draft belongs to the tab that made it.
  const local = await cache.list();
  for (const record of local.filter((r) => !r.dirty || r.owner === cache.owner)) {
    const previous = records.get(record.id);
    if (!previous || record.dirty || !previous.dirty) records.set(record.id, record);
  }
  try {
    const entries = await remote.list(), remoteIds = new Set(entries.map((entry) => entry.id));
    await Promise.all(entries.map(async ({ id, modified }) => {
      if (records.get(id)?.dirty || id === session.current?.id) return;
      try {
        const { document, etag } = await remote.read(id);
        const record = { id, document, etag, modified, dirty: false };
        records.set(id, record); await cache.put(record);
      } catch (error) { notice(`Could not open a project file: ${error.message}`); }
    }));
    for (const [id, record] of records) {
      if (!remoteIds.has(id) && !record.dirty && id !== session.current?.id) { records.delete(id); await cache.remove(id); }
    }
    if (!session.current) $('save-status').textContent = 'Connected to myweb · files stay on your disk';
  } catch (error) {
    notice(error.message, 'Reconnect', refresh);
    if (!session.current) $('save-status').textContent = 'Showing workbooks kept in this browser';
  }
  controls();
}

function editor() {
  if (!univerAPI) {
    ({ univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US, locales: { [LocaleType.EN_US]: mergeLocales(enUS) },
      presets: [UniverSheetsCorePreset({ container: 'editor' })],
    }));
    univerAPI.toggleDarkMode(core.workbench.root.dataset.theme === 'dark');
  }
  return univerAPI;
}

function mount(record) {
  mounting = true;
  clearTimeout(timer); workbookListener?.dispose();
  $('empty').hidden = true; $('editor').hidden = false;
  const api = editor(), previous = api.getActiveWorkbook();
  if (previous) api.disposeUnit(previous.getId());
  const snapshot = structuredClone(validateWorkbook(record.document)); snapshot.id = record.id;
  const workbook = api.createWorkbook(snapshot);
  if (!ribbonTabs) ribbonTabs = attachRibbonTabs(core, univer);
  session.adopt(record); revision++; memoryDirty = false;
  // Mutation commands include formatting, structural edits and undo/redo, as well as values.
  workbookListener = workbook.onCommandExecuted((command) => {
    if (mounting || command.type !== 2) return;
    revision++; memoryDirty = true;
    displayState('editing'); clearTimeout(timer);
    timer = setTimeout(() => saveNow().catch(() => {}), 700);
  });
  mounting = false;
  history.replaceState(null, '', '#workbook=' + encodeURIComponent(record.id));
  controls();
  if (record.conflict) displayState('conflict', { status: 412, message: 'This workbook changed elsewhere. Your browser draft has been kept.' });
}

async function saveNow() {
  clearTimeout(timer);
  if (!session.current || !univerAPI?.getActiveWorkbook()) return;
  if (saving) { await saving.catch(() => {}); if (!memoryDirty) return; }
  const currentRevision = revision, snapshot = univerAPI.getActiveWorkbook().save();
  const text = JSON.stringify(snapshot);
  saving = session.save(snapshot);
  try { await saving; if (!memoryDirty || revision === currentRevision) $('notice').hidden = true; }
  finally {
    // A failed remote save is still safe to leave once this exact snapshot reached IndexedDB.
    if (JSON.stringify(session.current?.document.workbook) === text && revision === currentRevision) memoryDirty = false;
    saving = null;
  }
  if (memoryDirty) return saveNow();
}

async function beforeSwitch() {
  clearTimeout(timer);
  if (memoryDirty) {
    try { await saveNow(); }
    catch (error) { if (memoryDirty) throw error; }
  }
  await session.flush();
}

async function openNew(snapshot) {
  await beforeSwitch();
  const record = { id: snapshot.id, document: documentFor(snapshot), etag: null, dirty: true, modified: new Date().toISOString() };
  await cache.put(record); mount(record);
  memoryDirty = true;
  try { await saveNow(); } catch (error) { if (memoryDirty) throw error; }
  return record.id;
}

async function createBlank() {
  const result = await dialog({ title: 'New workbook', input: 'Untitled workbook', choices: [{ value: 'cancel', label: 'Cancel' }, { value: 'create', label: 'Create workbook', className: 'primary' }] });
  if (result.action === 'create' && result.value) await openNew(newWorkbook(result.value));
}

async function openExisting(id) {
  await beforeSwitch();
  const cached = await cache.get(id);
  let record;
  try {
    const { document, etag } = await remote.read(id);
    const alreadySaved = cached?.dirty && JSON.stringify(cached.document.workbook) === JSON.stringify(document.workbook);
    record = cached?.dirty && !alreadySaved ? { ...cached, conflict: cached.etag !== etag } : { id, document, etag, dirty: false, modified: document.savedAt || new Date().toISOString() };
  } catch (error) {
    if (!cached || (error.status === 404 && !cached.dirty)) throw error;
    record = { ...cached, conflict: cached.conflict || (error.status === 404 && !!cached.etag) };
    notice(error.message, 'Retry save', saveNow);
  }
  await cache.put(record); mount(record);
  if (record.dirty && !record.conflict) {
    notice('Recovered your most recent browser edits.');
    memoryDirty = true;
    try { await saveNow(); } catch (error) { if (memoryDirty) throw error; }
  }
}

async function resolveConflict() {
  const result = await dialog({ title: 'Keep both versions', message: 'The project file changed after this tab opened it. Save your edits as a separate workbook, or download a copy before reopening the project file.', choices: [{ value: 'cancel', label: 'Keep editing' }, { value: 'download', label: 'Download my copy' }, { value: 'copy', label: 'Save as another workbook', className: 'primary' }] });
  if (result.action === 'download') return download('json');
  if (result.action !== 'copy') return;
  const oldId = session.current.id;
  const snapshot = duplicateWorkbook(univerAPI.getActiveWorkbook().save(), `${univerAPI.getActiveWorkbook().getName()} — recovered copy`);
  await openNew(snapshot);
  if (!session.current.dirty) {
    await cache.remove(oldId); records.delete(oldId); await refresh();
    notice('Your edits were saved as another workbook. The other version is unchanged.', null, null, true);
  }
}

async function rename() {
  const workbook = univerAPI.getActiveWorkbook();
  const result = await dialog({ title: 'Rename workbook', input: workbook.getName(), choices: [{ value: 'cancel', label: 'Cancel' }, { value: 'rename', label: 'Rename', className: 'primary' }] });
  if (result.action === 'rename' && result.value) { workbook.setName(result.value); revision++; memoryDirty = true; await saveNow(); }
}

async function deleteSheet() {
  const workbook = univerAPI?.getActiveWorkbook(), sheet = workbook?.getActiveSheet();
  if (!sheet) return;
  if (workbook.getSheets().filter((item) => !item.isSheetHidden()).length < 2) {
    await dialog({
      title: 'Keep one visible worksheet',
      message: 'A workbook needs at least one visible worksheet. Add another with the + beside the bottom sheet tabs, or unhide one, before deleting this worksheet. To delete the whole file instead, use Workbook → Delete workbook.',
      choices: [{ value: 'cancel', label: 'Close' }],
    });
    return;
  }
  await beforeSwitch();
  const result = await dialog({
    title: 'Delete this worksheet?',
    message: `Remove “${sheet.getSheetName()}” from “${workbook.getName()}”? You can recover it with Undo or workbook history.`,
    choices: [{ value: 'cancel', label: 'Cancel' }, { value: 'delete', label: 'Delete worksheet', className: 'danger' }],
  });
  if (result.action !== 'delete') return;
  if (!workbook.deleteSheet(sheet)) throw new Error('This sheet could not be deleted. Check its permissions and keep at least one visible sheet.');
  await saveNow();
}

async function remove() {
  await beforeSwitch();
  const record = session.current;
  if (record.dirty && record.etag) throw new Error('Save or resolve this browser draft before deleting its project file.');
  const result = await dialog({ title: 'Delete this workbook?', message: record.etag ? 'Myweb will move its file to the trash. You can restore it through the file manager.' : 'This workbook has only been saved in this browser. Deleting it discards this draft.', choices: [{ value: 'cancel', label: 'Cancel' }, { value: 'delete', label: 'Delete workbook', className: 'danger' }] });
  if (result.action !== 'delete') return;
  if (record.etag) await remote.remove(record.id, record.etag);
  await cache.remove(record.id); records.delete(record.id);
  workbookListener?.dispose(); univerAPI.disposeUnit(univerAPI.getActiveWorkbook().getId());
  session.current = null; memoryDirty = false;
  $('editor').hidden = true; $('empty').hidden = false; $('workbook-title').textContent = 'Choose a workbook';
  $('save-status').textContent = record.etag ? 'Workbook moved to myweb trash' : 'Browser draft deleted';
  $('notice').hidden = true; history.replaceState(null, '', location.pathname + location.search);
  controls();
}

async function getHistory() {
  await beforeSwitch();
  if (session.current.dirty) throw new Error('Save or resolve the browser draft before restoring a version.');
  return remote.history(session.current.id);
}

async function restoreVersion(version) {
  await beforeSwitch();
  if (session.current.dirty) throw new Error('Save or resolve the browser draft before restoring a version.');
  const old = await remote.readVersion(version.url), snapshot = structuredClone(validateWorkbook(old));
  snapshot.id = session.current.id;
  const record = { ...session.current, document: documentFor(snapshot), dirty: true, modified: new Date().toISOString() };
  await cache.put(record); mount(record); memoryDirty = true; await saveNow();
  notice('Earlier version restored. The replaced version remains in history.', null, null, true);
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) throw new Error('Import a file smaller than 20 MB.');
  const text = await file.text(), name = file.name.replace(/\.(json|csv|tsv)$/i, '') || 'Imported workbook';
  let snapshot;
  if (/\.json$/i.test(file.name)) snapshot = duplicateWorkbook(validateWorkbook(JSON.parse(text)), name);
  else {
    const rows = parseDelimited(text, /\.tsv$/i.test(file.name) ? '\t' : ',');
    if (rows.length > 100_000 || rows.reduce((n, row) => n + row.length, 0) > 1_000_000) throw new Error('This file is too large. Import a smaller table.');
    snapshot = newWorkbook(name, rowsToCells(rows));
    const sheet = snapshot.sheets[snapshot.sheetOrder[0]];
    sheet.rowCount = Math.max(1000, rows.length + 10); sheet.columnCount = rows.reduce((max, row) => Math.max(max, row.length), 26);
  }
  await openNew(snapshot);
}

function activeSheetText(delimiter) {
  const workbook = univerAPI.getActiveWorkbook(), snapshot = workbook.save();
  const id = workbook.getActiveSheet().getSheetId(), sheet = snapshot.sheets[id];
  return { text: formatDelimited(cellsToRows(sheet), delimiter), name: sheet.name || 'Sheet', workbook: snapshot };
}

function download(kind) {
  const workbook = univerAPI.getActiveWorkbook();
  let text, name;
  if (kind === 'json') { text = JSON.stringify(documentFor(workbook.save()), null, 2); name = workbook.getName() + '.json'; }
  else { const sheet = activeSheetText(kind === 'tsv' ? '\t' : ','); text = sheet.text; name = sheet.name + '.' + kind; }
  const url = URL.createObjectURL(new Blob([text], { type: kind === 'json' ? 'application/json' : 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportToProject(delimiter) {
  const sheet = activeSheetText(delimiter), extension = delimiter === '\t' ? 'tsv' : 'csv';
  const path = await remote.exportSheet(session.current.id, `${sheet.name}.${extension}`, sheet.text);
  notice(`Saved ${path}. Open project files to use it in another app.`, null, null, true);
  return path;
}

async function recoverOtherDrafts() {
  const drafts = (await cache.list()).filter((record) => record.dirty && record.owner !== cache.owner);
  const list = element('div', null, 'history-list');
  for (const [index, draft] of drafts.entries()) {
    const row = element('div', null, 'history-row');
    row.append(element('span', draft.document.workbook.name || 'Untitled workbook'));
    const button = element('button', 'Open as copy'); button.value = 'draft-' + index; row.append(button); list.append(row);
  }
  if (!drafts.length) list.append(element('p', 'There are no pending browser drafts from other tabs.'));
  const result = await dialog({ title: 'Recover browser drafts', message: 'These drafts may belong to another open tab. Opening one creates a separate workbook and keeps the original draft.', content: list, choices: [{ value: 'cancel', label: 'Close' }] });
  if (result.action.startsWith('draft-')) {
    const draft = drafts[Number(result.action.slice(6))];
    if (draft) await openNew(duplicateWorkbook(draft.document.workbook, `${draft.document.workbook.name} — recovered copy`));
  }
}

function registerCommand(command) {
  if (!command.id || commands.has(command.id) || typeof command.run !== 'function') throw new Error('Plugin commands need a unique ID and a run function.');
  commands.set(command.id, command);
  controls();
  return () => { commands.delete(command.id); controls(); };
}

function registerPlugin(plugin, { builtin = false } = {}) {
  if (!plugin || typeof plugin.setup !== 'function') throw new Error('Use a substrate app plugin: { id, setup(core) }.');
  const id = plugin.id;
  if (!id || plugins.has(id)) throw new Error('Plugins need a unique id.');
  if (core.plugins.get(id)) throw new Error('A plugin with this ID is already installed.');
  const handle = plugin.setup(core);
  const destroy = () => {
    if (!plugins.has(id)) return;
    if (typeof handle === 'function') handle(); else (handle?.destroy || handle?.dispose)?.call(handle);
    plugins.delete(id); core.plugins.remove(id); controls();
  };
  plugins.set(id, handle);
  core.plugins.register({ ...plugin, kind: 'app', onUninstall: builtin ? null : destroy });
  controls();
  return { id, destroy };
}

async function runAction(action) {
  if (actionPending) return;
  actionPending = true; controls(); $('editor').inert = true;
  try { return await action(); }
  catch (error) {
    if (error.status === 412) notice(error.message, 'Resolve', resolveConflict);
    else notice(error.message || String(error), session?.current ? 'Download browser copy' : null, () => download('json'));
  }
  finally { actionPending = false; $('editor').inert = false; controls(); }
}

async function start() {
  cache = new RecoveryCache();
  await cache.open();
  session = new WorkbookSession({ remote, cache, onState: displayState });
  core.provide('sheets', {
    apiVersion: 1,
    get current() { return session.current; }, get records() { return records; }, get busy() { return actionPending; },
    get api() { return univerAPI; }, get univer() { return univer; },
    get workbook() { return univerAPI?.getActiveWorkbook(); },
    run: runAction,
    actions: {
      create: createBlank, open: openExisting, refresh, save: saveNow, rename, delete: remove, deleteSheet,
      duplicate: () => openNew(duplicateWorkbook(univerAPI.getActiveWorkbook().save())),
      example: () => openNew(budgetWorkbook()), history: getHistory, restore: restoreVersion,
      import: importFile, download, exportToProject, openNew, newWorkbook, recover: recoverOtherDrafts,
    },
  });
  core.commands = { add: registerCommand, list: () => [...commands.values()], run: (id) => runAction(() => commands.get(id)?.run()) };
  core.events.on('plugins:changed', controls);
  core.events.on('theme:changed', (theme) => univerAPI?.toggleDarkMode(theme === 'dark'));
  for (const plugin of [workbooksPlugin, historyPlugin, exchangePlugin, toolsPlugin, budgetPlugin]) registerPlugin(plugin, { builtin: true });
  registerCommand({ id: 'recover-drafts', label: 'Recover browser drafts…', run: recoverOtherDrafts });
  core.workbench.setActivity('workbooks', true);
  if (core.workbench.root.classList.contains('rxk-compact-left')) core.workbench.closeLeft();
  const installer = attachPlugins(core);
  // Public app integration surface, also useful to agents and browser tests.
  window.rxSheets = { core, installer, openNew, newWorkbook, save: saveNow, get api() { return univerAPI; }, get univer() { return univer; }, get workbook() { return univerAPI?.getActiveWorkbook(); }, registerPlugin, run: core.commands.run, ready: false };
  window.addEventListener('beforeunload', (event) => { if (memoryDirty) { event.preventDefault(); event.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && memoryDirty) saveNow().catch(() => {}); });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); runAction(saveNow); }
  }, true);
  window.addEventListener('online', () => {
    if (session.current?.dirty && !session.current.conflict) saveNow().catch(() => {});
  });
  controls(); await refresh(); await installer.ready;
  const id = new URLSearchParams(location.hash.slice(1)).get('workbook');
  if (id && records.has(id)) await openExisting(id);
  window.rxSheets.ready = true;
}

start().catch((error) => {
  $('save-status').textContent = 'RX Sheets could not start';
  notice(`${error.message} Enable browser storage and reload to keep recovery copies.`);
  console.error(error);
});
