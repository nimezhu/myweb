import { createWorkbench, createCoreBase, createEventHub, attachThemeToggle, attachPluginInstaller, setupCenteredTitle } from '../../vendor/rx-substrate/RxSubstrate.js';

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function button(label, id, run, className) {
  const node = element('button', label, className);
  node.classList.add('rxk-tbtn');
  if (id) node.id = id;
  node.type = 'button'; node.onclick = run;
  return node;
}

export function toolbarButton(core, { label, id, run, side = 'left' }) {
  const node = core.workbench.addToolbarButton(side, { label, title: label, onClick: run });
  if (id) node.id = id;
  node.setAttribute('aria-label', label);
  if (side === 'right') core.workbench.toolbarRight.insertBefore(node, core.sheetsUI.themeButton);
  return node;
}

export function toolbarMenu(core, { label, id, items }) {
  const node = core.workbench.addToolbarDropdown('left', { label, title: label, items });
  if (id) node.id = id;
  node.setAttribute('aria-label', label);
  return node;
}

export function createShell(mount) {
  const workbench = createWorkbench({ title: 'Choose a workbook', settingsSections: { document: false, canvasSize: false, background: false, canvas: false } });
  const core = createCoreBase({ type: 'rx-sheets', mode: 'sheets', workbench, events: createEventHub() });
  core.workbench = workbench;
  workbench.root.classList.add('rx-sheets', 'rxk-no-right');
  workbench.root.dataset.shell = 'rx-substrate';
  workbench.removeActivity('explorer'); workbench.removeActivity('settings');
  mount.append(workbench.root);
  const title = workbench.root.querySelector('.rxk-title');
  title.id = 'workbook-title'; title.contentEditable = 'false'; title.setAttribute('role', 'button'); title.setAttribute('tabindex', '0'); title.title = 'Rename workbook';
  const status = workbench.root.querySelector('.rxk-status-left'); status.id = 'save-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  workbench.setStatus('Connecting to myweb…', 'RX Sheets');
  const workspace = element('div', null, 'sheets-workspace');
  const notice = element('div'); notice.id = 'notice'; notice.hidden = true; notice.setAttribute('role', 'status');
  const empty = element('section', null, 'empty'); empty.id = 'empty';
  empty.innerHTML = '<span class="empty-icon" aria-hidden="true">▦</span><p class="eyebrow">RX SHEETS</p><h1>Your project, in a workbook.</h1><p>Open a workbook from the Workbooks panel, import a CSV,<br>or try the budget example.</p><div id="empty-actions"></div>';
  const editor = element('section'); editor.id = 'editor'; editor.hidden = true; editor.setAttribute('aria-label', 'Spreadsheet editor');
  workspace.append(notice, empty, editor);
  // Univer owns its editor surface; the workbench's canvas viewport is unused.
  workbench.viewport.hidden = true;
  workbench.viewport.parentElement.append(workspace);
  const input = document.createElement('input'); input.id = 'import-file'; input.type = 'file'; input.accept = '.json,.csv,.tsv,text/csv,text/tab-separated-values,application/json'; input.hidden = true;
  workbench.root.append(input);
  core.sheetsUI = { workspace, panels: new Map() };
  core.sheetsUI.theme = attachThemeToggle(workbench);
  core.sheetsUI.themeButton = workbench.toolbarRight.querySelector('button');
  const ribbonTabs = element('div', null, 'sheets-ribbon-tabs');
  ribbonTabs.setAttribute('role', 'tablist'); ribbonTabs.setAttribute('aria-label', 'Spreadsheet ribbon');
  workbench.toolbarRight.prepend(ribbonTabs); core.sheetsUI.ribbonTabs = ribbonTabs;
  workbench.toolbarLeft.classList.add('sheets-workbook-actions');
  const refreshTitle = setupCenteredTitle(workbench);
  const titleObserver = new ResizeObserver(refreshTitle);
  titleObserver.observe(workbench.toolbarLeft); titleObserver.observe(workbench.toolbarRight);
  new MutationObserver(() => core.events.emit('theme:changed', workbench.root.dataset.theme)).observe(workbench.root, { attributes: true, attributeFilter: ['data-theme'] });
  const manager = workbench.root.querySelector('.rxk-activity-btn[title="Plugin Manager"]');
  manager.setAttribute('role', 'button'); manager.setAttribute('aria-label', 'Plugin Manager'); manager.tabIndex = 0;
  manager.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); manager.click(); } });
  return core;
}

// Panel creation and selection belong to the real substrate. This adapter adds
// selection notifications and teardown for this app's setup(core) plugins.
export function panel(core, { id, name, icon, content, onselect, offselect, onRemove }) {
  const body = core.addSidebarTab({ id, label: name, title: name, icon });
  body.append(content);
  const container = body.parentElement;
  const tab = [...core.workbench.root.querySelectorAll('.rxk-activity-btn')].find((node) => node.title === name);
  tab.id = 'panel-tab-' + id; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-label', name); tab.setAttribute('aria-selected', 'false'); tab.tabIndex = 0;
  container.id = 'panel-' + id; container.setAttribute('role', 'tabpanel'); container.setAttribute('aria-labelledby', tab.id); tab.setAttribute('aria-controls', container.id);
  let selected = false, removed = false;
  const observer = new MutationObserver(() => {
    const active = container.classList.contains('is-active');
    tab.setAttribute('aria-selected', String(active));
    if (active === selected) return;
    selected = active;
    if (active) onselect?.(); else offselect?.();
  });
  observer.observe(container, { attributes: true, attributeFilter: ['class'] });
  const handle = {
    id, title: name,
    select() {
      if (!container.classList.contains('is-active') || core.workbench.root.classList.contains('rxk-no-left')) core.workbench.setActivity(id, true);
      if (core.workbench.root.classList.contains('rxk-compact-phone')) core.workbench.root.classList.add('rxk-phone-menu-open');
    },
    destroy() {
      if (removed) return;
      removed = true; observer.disconnect();
      if (selected) offselect?.();
      core.sheetsUI.panels.delete(id); core.workbench.removeActivity(id); onRemove?.();
    },
  };
  tab.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); handle.select(); } });
  core.sheetsUI.panels.set(id, handle);
  return handle;
}

export function selectPanel(core, id) { core.sheetsUI.panels.get(id)?.select(); }
export function onChange(core, update) { const off = core.events.on('sheets:changed', update); update(); return off; }

export function attachPlugins(core) {
  const installer = attachPluginInstaller({
    core, workbench: core.workbench, persistKey: 'rx-sheets-plugin-urls',
    opts: { store: { host: 'rx-sheets', indexUrls: [] }, importPlugin: async (url) => {
      const module = await import(/* @vite-ignore */ url);
      const plugin = module.default;
      if (!plugin || typeof plugin.setup !== 'function' || typeof plugin.id !== 'string') throw new Error('RX Sheets requires an app plugin: { id, setup(core) }.');
      return module;
    } },
  });
  core.installer = installer;
  return installer;
}

export const icons = {
  workbooks: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/></svg>',
  history: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 12a9 9 0 1 0 2-6M3 3v5h5M12 7v6l4 2"/></svg>',
  tools: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M10 6h4M6 10v4M10 18h4M18 10v4"/><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M9 9h6v6H9z"/></svg>',
  exchange: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 8h15l-4-4M20 16H5l4 4M19 8l-4 4M5 16l4-4"/></svg>',
  examples: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/></svg>',
};
