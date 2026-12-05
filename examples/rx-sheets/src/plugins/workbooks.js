import { button, element, icons, onChange, panel, toolbarButton, toolbarMenu } from '../ui/workbench.js';

function setup(core) {
  const { actions } = core.sheets;
  const content = element('section', null, 'sheets-panel');
  const create = button('＋ New workbook', 'new-workbook', () => core.sheets.run(actions.create), 'primary');
  const search = element('input'); search.id = 'search'; search.type = 'search'; search.placeholder = 'Find a workbook…'; search.setAttribute('aria-label', 'Find a workbook');
  const refresh = button('Refresh', 'refresh', () => core.sheets.run(actions.refresh));
  const list = element('nav'); list.id = 'workbook-list'; list.setAttribute('aria-label', 'Workbooks');
  const files = element('a', 'Open project files ↗'); files.href = '/_myweb/'; files.target = '_blank'; files.rel = 'noopener';
  content.append(create, search, refresh, list, files, element('p', 'Workbooks stay in your myweb data folder. Recent edits also stay in this browser.', 'panel-help'));
  const save = toolbarButton(core, { label: 'Save', id: 'save', run: () => core.sheets.run(actions.save) });
  const more = toolbarMenu(core, { label: 'Workbook', id: 'workbook-actions', items: [
    { label: 'Duplicate workbook', onClick: () => core.sheets.run(actions.duplicate) },
    { label: 'Delete workbook', onClick: () => core.sheets.run(actions.delete) },
  ] });
  const deleteWorksheet = toolbarButton(core, { label: 'Delete worksheet', id: 'delete-worksheet', run: () => core.sheets.run(actions.deleteSheet) });
  deleteWorksheet.classList.add('danger');
  deleteWorksheet.title = 'Delete the active worksheet';
  const stopDeleteSheet = core.commands.add({ id: 'delete-sheet', label: 'Delete worksheet…', needsWorkbook: true, run: actions.deleteSheet });
  const emptyNew = button('Create a workbook', 'empty-new', () => core.sheets.run(actions.create), 'primary');
  document.getElementById('empty-actions').append(emptyNew);
  const title = document.getElementById('workbook-title');
  title.onclick = () => { if (core.sheets.current && !core.sheets.busy) core.sheets.run(actions.rename); };
  title.onkeydown = (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); title.click(); } };
  function render() {
    const { current, busy, records } = core.sheets, filter = search.value.trim().toLowerCase();
    save.disabled = more.disabled = deleteWorksheet.disabled = !current || busy;
    title.setAttribute('aria-disabled', String(!current || busy));
    create.disabled = refresh.disabled = emptyNew.disabled = busy;
    title.textContent = current?.document.workbook.name || 'Choose a workbook';
    list.replaceChildren();
    const entries = [...records.values()].filter((record) => (record.document.workbook.name || '').toLowerCase().includes(filter)).sort((a, b) => (b.modified || '').localeCompare(a.modified || ''));
    for (const record of entries) {
      const item = button('', null, () => core.sheets.run(() => actions.open(record.id)), 'workbook-item' + (record.id === current?.id ? ' active' : ''));
      item.dataset.id = record.id; item.disabled = busy;
      item.append(element('strong', record.document.workbook.name || 'Untitled workbook'), element('span', record.conflict ? 'File changed · browser draft kept' : record.dirty ? 'Browser draft' : 'Saved in project files'));
      list.append(item);
    }
    if (!entries.length) list.append(element('p', filter ? 'No matching workbooks.' : 'Your workbooks will appear here.', 'panel-help'));
  }
  search.oninput = render;
  const stop = onChange(core, render);
  return panel(core, { id: 'workbooks', name: 'Workbooks', icon: icons.workbooks, content, onRemove: () => { stop(); stopDeleteSheet(); save.remove(); more.remove(); deleteWorksheet.remove(); emptyNew.remove(); } });
}
export default { id: 'rx-sheets.workbooks', title: 'Workbooks', version: '0.1.0', kind: 'app', setup };
