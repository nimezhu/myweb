import { newWorkbook } from '../workbooks.js';
import { button, element, icons, onChange, panel } from '../ui/workbench.js';

export function budgetWorkbook() {
  const cellData = {
    0: { 0: { v: 'PROJECT BUDGET', t: 1, s: { bl: 1, fs: 14, cl: { rgb: '#246b49' } } } },
    2: { 0: { v: 'Item', t: 1 }, 1: { v: 'Quantity', t: 1 }, 2: { v: 'Unit cost', t: 1 }, 3: { v: 'Total', t: 1 } },
    3: { 0: { v: 'Sample preparation', t: 1 }, 1: { v: 12, t: 2 }, 2: { v: 35, t: 2 }, 3: { f: '=B4*C4', t: 2 } },
    4: { 0: { v: 'Analysis', t: 1 }, 1: { v: 8, t: 2 }, 2: { v: 60, t: 2 }, 3: { f: '=B5*C5', t: 2 } },
    5: { 0: { v: 'Publication figures', t: 1 }, 1: { v: 3, t: 2 }, 2: { v: 40, t: 2 }, 3: { f: '=B6*C6', t: 2 } },
    7: { 0: { v: 'Project total', t: 1, s: { bl: 1 } }, 3: { f: '=SUM(D4:D6)', t: 2, s: { bl: 1 } } },
    10: { 0: { v: 'Edit quantities or costs. Export the sheet as CSV for your other apps.', t: 1 } },
  };
  const workbook = newWorkbook('Project budget', cellData), sheet = workbook.sheets[workbook.sheetOrder[0]];
  sheet.name = 'Budget'; sheet.columnData = { 0: { w: 240 }, 1: { w: 100 }, 2: { w: 110 }, 3: { w: 120 } };
  for (let c = 0; c < 4; c++) cellData[2][c].s = { bl: 1, bg: { rgb: '#e7f0e6' }, cl: { rgb: '#246b49' } };
  return workbook;
}

function setup(core) {
  const content = element('section', null, 'sheets-panel'); content.append(element('h2', 'Examples'));
  content.append(element('p', 'A project budget with quantities, unit costs, formulas, and a calculated total.', 'panel-help'));
  const run = () => core.sheets.run(core.sheets.actions.example);
  const create = button('New project budget', null, run, 'primary'); content.append(create);
  const empty = button('Try the budget example', 'example', run); document.getElementById('empty-actions').append(empty);
  const removeCommand = core.commands.add({ id: 'budget', label: 'New project budget', run: core.sheets.actions.example });
  const stop = onChange(core, () => { create.disabled = empty.disabled = core.sheets.busy; });
  return panel(core, { id: 'examples', name: 'Examples', icon: icons.examples, content, onRemove: () => { stop(); removeCommand(); empty.remove(); } });
}
export default { id: 'rx-sheets.budget', title: 'Examples', version: '0.1.0', kind: 'app', setup };
