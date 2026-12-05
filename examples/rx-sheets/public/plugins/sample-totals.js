// A normal substrate app plugin: no RX Sheets bundle imports required.
export default {
  id: 'rx-sheets.sample-totals', title: 'Sample totals', version: '0.1.0', kind: 'app',
  description: 'An example sidebar and command using the Sheets service.',
  setup(core) {
    const sheets = core.require('sheets');
    const body = core.addSidebarTab({ id: 'sample-totals', label: 'Sample totals', title: 'Sample totals' });
    const text = document.createElement('p'); text.textContent = 'Adds a SUM formula to D8 of the open workbook.';
    const button = document.createElement('button'); button.textContent = 'Write a sample total';
    button.className = 'rxk-tbtn';
    const unregister = core.commands.add({
      id: 'sample.total', label: 'Write a sample total', needsWorkbook: true,
      run() { sheets.workbook.getActiveSheet().getRange('D8').setValue({ f: '=SUM(D4:D6)' }); },
    });
    button.onclick = () => { if (sheets.current) core.commands.run('sample.total'); };
    body.append(text, button);
    return { destroy() { unregister(); core.workbench.removeActivity('sample-totals'); } };
  },
};
