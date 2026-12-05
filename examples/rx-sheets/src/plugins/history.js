import { button, element, icons, onChange, panel, selectPanel, toolbarButton } from '../ui/workbench.js';

function setup(core) {
  const content = element('section', null, 'sheets-panel');
  content.append(element('h2', 'Workbook history'));
  const help = element('p', 'Restore an earlier saved version. The replaced version stays in history.', 'panel-help');
  const list = element('div', null, 'history-list'); list.id = 'history-list';
  const refresh = button('Refresh history', 'refresh-history', () => core.sheets.run(load));
  content.append(help, refresh, list);
  const open = toolbarButton(core, { label: 'History', id: 'history', run: () => selectPanel(core, 'history') });
  let selected = false, sequence = 0, signature = '';
  async function load() {
    const token = ++sequence, id = core.sheets.current?.id;
    list.replaceChildren(element('p', id ? 'Loading saved versions…' : 'Open a workbook to see its history.', 'panel-help'));
    if (!id) return;
    try {
      const versions = await core.sheets.actions.history();
      if (token !== sequence || id !== core.sheets.current?.id) return;
      list.replaceChildren();
      for (const version of versions) {
        const row = element('div', null, 'history-row');
        row.append(element('span', `${new Date(version.time).toLocaleString()} · ${Math.ceil(version.size / 1024)} KB`), button('Restore', null, () => core.sheets.run(() => core.sheets.actions.restore(version))));
        list.append(row);
      }
      if (!versions.length) list.append(element('p', 'Previous saves will appear here after you edit and save this workbook.', 'panel-help'));
    } catch (error) { if (token === sequence) list.replaceChildren(element('p', error.message, 'panel-help')); }
  }
  const stop = onChange(core, () => {
    const { current, busy } = core.sheets; open.disabled = refresh.disabled = !current || busy;
    for (const item of list.querySelectorAll('button')) item.disabled = busy;
    const next = `${current?.id}:${current?.etag}:${current?.dirty}`;
    if (selected && !busy && next !== signature) { signature = next; load(); }
  });
  return panel(core, { id: 'history', name: 'History', icon: icons.history, content, onselect: () => { selected = true; signature = ''; load(); }, offselect: () => { selected = false; sequence++; }, onRemove: () => { sequence++; stop(); open.remove(); } });
}
export default { id: 'rx-sheets.history', title: 'History', version: '0.1.0', kind: 'app', setup };
