import { button, element, icons, onChange, panel, toolbarButton, toolbarMenu } from '../ui/workbench.js';

function setup(core) {
  const content = element('section', null, 'sheets-panel'); content.append(element('h2', 'Data exchange'));
  content.append(element('p', 'Bring in JSON, CSV, or TSV. Save a sheet into your project to use it in another app.', 'panel-help'));
  const runImport = () => document.getElementById('import-file').click();
  const importButton = toolbarButton(core, { label: 'Import', id: 'import', run: runImport });
  const panelImport = button('Import a workbook or table', null, runImport);
  const exportMenu = toolbarMenu(core, { label: 'Export', id: 'export', items: [['json', 'Workbook JSON'], ['csv', 'Current sheet · CSV'], ['tsv', 'Current sheet · TSV']].map(([kind, label]) => ({ label, onClick: () => core.sheets.run(() => core.sheets.actions.download(kind)) })) });
  const input = document.getElementById('import-file');
  input.onchange = () => { const file = input.files[0]; input.value = ''; core.sheets.run(() => core.sheets.actions.import(file)); };
  content.append(panelImport);
  const localButtons = [];
  const stops = [core.commands.add({ id: 'export-project-csv', label: 'Save current sheet as a project CSV', needsWorkbook: true, run: () => core.sheets.actions.exportToProject(',') }), core.commands.add({ id: 'export-project-tsv', label: 'Save current sheet as a project TSV', needsWorkbook: true, run: () => core.sheets.actions.exportToProject('\t') })];
  for (const [label, run] of [['Save a project CSV', () => core.sheets.actions.exportToProject(',')], ['Save a project TSV', () => core.sheets.actions.exportToProject('\t')], ['Download workbook JSON', () => core.sheets.actions.download('json')]]) {
    const item = button(label, null, () => core.sheets.run(run)); localButtons.push(item); content.append(item);
  }
  const stop = onChange(core, () => {
    importButton.disabled = panelImport.disabled = core.sheets.busy;
    exportMenu.disabled = core.sheets.busy || !core.sheets.current;
    for (const item of localButtons) item.disabled = exportMenu.disabled;
  });
  return panel(core, { id: 'exchange', name: 'Data', icon: icons.exchange, content, onRemove: () => { stop(); stops.forEach((dispose) => dispose()); importButton.remove(); exportMenu.remove(); input.onchange = null; } });
}
export default { id: 'rx-sheets.exchange', title: 'Data exchange', version: '0.1.0', kind: 'app', setup };
