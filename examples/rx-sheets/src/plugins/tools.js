import { button, element, icons, onChange, panel, selectPanel, toolbarButton } from '../ui/workbench.js';

function setup(core) {
  const content = element('section', null, 'sheets-panel'); content.append(element('h2', 'Tools'));
  content.append(element('p', 'Commands contributed by the installed plugins.', 'panel-help'));
  const list = element('div', null, 'command-list'); list.id = 'plugin-commands';
  const plugins = element('div', null, 'plugin-list');
  content.append(list, element('h3', 'Installed plugins'), plugins);
  const open = toolbarButton(core, { label: 'Tools', id: 'tools', run: () => selectPanel(core, 'tools') });
  const stop = onChange(core, () => {
    open.disabled = core.sheets.busy; list.replaceChildren(); plugins.replaceChildren();
    for (const command of core.commands.list()) {
      const item = button(command.label, null, () => core.commands.run(command.id)); item.dataset.command = command.id;
      item.disabled = core.sheets.busy || (command.needsWorkbook && !core.sheets.current); list.append(item);
    }
    for (const plugin of core.plugins.list()) {
      const item = element('div', plugin.title, 'plugin-entry'); item.dataset.plugin = plugin.id; plugins.append(item);
    }
  });
  return panel(core, { id: 'tools', name: 'Tools', icon: icons.tools, content, onRemove: () => { stop(); open.remove(); } });
}
export default { id: 'rx-sheets.tools', title: 'Tools', version: '0.1.0', kind: 'app', setup };
