import { LocaleService } from '@univerjs/presets';
import { IRibbonService } from '@univerjs/ui';

// Keep Univer's ribbon state and command toolbar; render its tab schema in
// the substrate toolbar. This service bridge targets the pinned Univer version.
export function attachRibbonTabs(core, univer) {
  const injector = univer.__getInjector();
  const ribbon = injector.get(IRibbonService), locale = injector.get(LocaleService);
  const host = core.sheetsUI.ribbonTabs;
  const buttons = new Map();
  let tabs = [], active = 'ribbon.start';
  function updateSelection() {
    for (const [key, button] of buttons) {
      const selected = key === active;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
  }
  function render() {
    const keys = new Set(tabs.map((tab) => tab.key));
    for (const [key, button] of buttons) if (!keys.has(key)) { button.remove(); buttons.delete(key); }
    for (const tab of tabs) {
      let button = buttons.get(tab.key);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button'; button.className = 'rxk-tbtn sheets-ribbon-tab';
        button.setAttribute('role', 'tab'); button.dataset.ribbonTab = tab.key;
        button.onclick = () => ribbon.setActivatedTab(tab.key);
        buttons.set(tab.key, button);
      }
      button.textContent = locale.t(tab.title || tab.key);
      host.append(button);
    }
    updateSelection();
  }
  function keyboard(event) {
    const index = tabs.findIndex((tab) => buttons.get(tab.key) === event.target);
    if (index < 0) return;
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    ribbon.setActivatedTab(tabs[next].key); buttons.get(tabs[next].key).focus();
  }
  host.addEventListener('keydown', keyboard);
  const subscriptions = [
    ribbon.ribbon$.subscribe((value) => { tabs = value; render(); }),
    ribbon.activatedTab$.subscribe((value) => { active = value; updateSelection(); }),
    locale.localeChanged$.subscribe(render),
  ];
  core.workbench.root.dataset.ribbonIntegrated = 'true';
  return univer.onDispose(() => {
    for (const subscription of subscriptions) subscription.unsubscribe();
    host.removeEventListener('keydown', keyboard);
    for (const button of buttons.values()) button.remove();
    delete core.workbench.root.dataset.ribbonIntegrated;
  });
}
