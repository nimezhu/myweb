import { test, expect } from '@playwright/test';

async function openApp(page, hash = '') {
  await page.goto('/?token=rx-sheets-test-only' + hash);
  await page.waitForFunction(() => window.rxSheets?.ready);
}

async function newBudget(page) {
  await openApp(page);
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.locator('[data-command="budget"]').click();
  await expect(page.locator('#workbook-title')).toHaveText('Project budget');
  await expect.poll(() => page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('D8').getValue())).toBe(1020);
  await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  return page.evaluate(() => window.rxSheets.workbook.getId());
}

async function edit(page, range, value) {
  await page.evaluate(({ range, value }) => window.rxSheets.workbook.getActiveSheet().getRange(range).setValue(value), { range, value });
}

test('edits, formulas, formatting and multiple sheets survive save/reopen', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const id = await newBudget(page);
  await expect.poll(() => page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('D8').getValue())).toBe(1020);
  await edit(page, 'B4', 20);
  await expect.poll(() => page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('D8').getValue())).toBe(1300);
  await page.evaluate(() => {
    const workbook = window.rxSheets.workbook;
    workbook.getActiveSheet().getRange('A4').setFontWeight('bold');
    workbook.create('References', 30, 8).getRange('A1').setValue({ v: '001', t: 1 });
  });
  await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  const disk = await page.request.get(`/f/rx-sheets/workbooks/${id}.json`);
  expect(disk.ok()).toBeTruthy(); const snapshot = await disk.json();
  expect(snapshot.format).toBe('rx-sheets'); expect(snapshot.workbook.sheetOrder).toHaveLength(2);
  await page.reload(); await page.waitForFunction(() => window.rxSheets?.ready);
  await expect.poll(() => page.evaluate(() => window.rxSheets.workbook.getSheetByName('Budget').getRange('D8').getValue())).toBe(1300);
  expect(await page.evaluate(() => window.rxSheets.workbook.getSheetByName('References').getRange('A1').getValue())).toBe('001');
  await expect(page.locator('#editor canvas').first()).toBeVisible();
  await expect(page.getByText('Formulas', { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/rx-sheets-budget.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('sheet deletion confirms the target, supports Undo, persists, and keeps a visible sheet', async ({ page }) => {
  const id = await newBudget(page);
  await page.evaluate(() => {
    const workbook = window.rxSheets.workbook;
    const sheet = workbook.create('Scratch', 30, 8);
    sheet.getRange('A1').setValue('Keep this when undoing');
    workbook.setActiveSheet(sheet);
  });
  await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  async function requestDelete() {
    await expect(page.locator('#delete-worksheet')).toBeInViewport();
    await page.locator('#delete-worksheet').click();
  }
  await requestDelete();
  await expect(page.getByRole('dialog')).toContainText('Scratch');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => window.rxSheets.workbook.getSheets().length)).toBe(2);
  await requestDelete();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete worksheet', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.rxSheets.workbook.getSheets().length)).toBe(1);
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  let disk = await (await page.request.get(`/f/rx-sheets/workbooks/${id}.json`)).json();
  expect(disk.workbook.sheetOrder).toHaveLength(1);
  await page.evaluate(() => window.rxSheets.workbook.undo());
  await expect.poll(() => page.evaluate(() => window.rxSheets.workbook.getSheetByName('Scratch')?.getRange('A1').getValue())).toBe('Keep this when undoing');
  await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  await page.reload(); await page.waitForFunction(() => window.rxSheets?.ready);
  expect(await page.evaluate(() => window.rxSheets.workbook.getSheets().length)).toBe(2);
  await page.evaluate(() => window.rxSheets.workbook.setActiveSheet(window.rxSheets.workbook.getSheetByName('Scratch')));
  await requestDelete();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete worksheet', exact: true }).click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  await page.reload(); await page.waitForFunction(() => window.rxSheets?.ready);
  expect(await page.evaluate(() => window.rxSheets.workbook.getSheets().length)).toBe(1);
  await requestDelete();
  await expect(page.getByRole('dialog')).toContainText('at least one visible worksheet');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  disk = await (await page.request.get(`/f/rx-sheets/workbooks/${id}.json`)).json();
  expect(disk.workbook.sheetOrder).toHaveLength(1);
  expect(await page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getSheetName())).toBe('Budget');
});

test('two editors keep a competing file intact and offer a separate recovered workbook', async ({ browser }) => {
  const first = await browser.newContext(), second = await browser.newContext();
  const a = await first.newPage(), b = await second.newPage();
  try {
    const id = await newBudget(a);
    await openApp(b, '#workbook=' + id);
    await edit(a, 'A4', 'Changed by first editor'); await a.locator('#save').click();
    await expect(a.locator('#save-status')).toHaveText('Saved to your myweb folder');
    await edit(b, 'A4', 'My competing draft'); await b.locator('#save').click();
    await expect(b.locator('#save-status')).toHaveAttribute('data-state', 'conflict');
    let disk = await (await a.request.get(`/f/rx-sheets/workbooks/${id}.json`)).json();
    expect(disk.workbook.sheets[disk.workbook.sheetOrder[0]].cellData[3][0].v).toBe('Changed by first editor');
    await b.reload(); await b.waitForFunction(() => window.rxSheets?.ready);
    await expect(b.locator('#save-status')).toHaveAttribute('data-state', 'conflict');
    expect(await b.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('A4').getValue())).toBe('My competing draft');
    await b.getByRole('button', { name: 'Resolve', exact: true }).click();
    await b.getByRole('button', { name: 'Save as another workbook', exact: true }).click();
    await expect(b.locator('#workbook-title')).toContainText('recovered copy');
    await expect(b.locator('#save-status')).toHaveText('Saved to your myweb folder');
    const copyId = await b.evaluate(() => window.rxSheets.workbook.getId()); expect(copyId).not.toBe(id);
    const copy = await (await b.request.get(`/f/rx-sheets/workbooks/${copyId}.json`)).json();
    expect(copy.workbook.sheets[copy.workbook.sheetOrder[0]].cellData[3][0].v).toBe('My competing draft');
    disk = await (await a.request.get(`/f/rx-sheets/workbooks/${id}.json`)).json();
    expect(disk.workbook.sheets[disk.workbook.sheetOrder[0]].cellData[3][0].v).toBe('Changed by first editor');
  } finally { await first.close(); await second.close(); }
});

test('an interrupted save survives reload and can be retried', async ({ page }) => {
  const id = await newBudget(page);
  await page.route('**/w/rx-sheets/workbooks/**', (route) => route.abort());
  await edit(page, 'A4', 'Work while myweb is unavailable'); await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveAttribute('data-state', 'error');
  await page.reload(); await page.waitForFunction(() => window.rxSheets?.ready);
  expect(await page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('A4').getValue())).toBe('Work while myweb is unavailable');
  await page.unroute('**/w/rx-sheets/workbooks/**'); await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  const disk = await (await page.request.get(`/f/rx-sheets/workbooks/${id}.json`)).json();
  expect(disk.workbook.sheets[disk.workbook.sheetOrder[0]].cellData[3][0].v).toBe('Work while myweb is unavailable');
});

test('CSV exchange preserves IDs and exports calculated values into project files', async ({ page }) => {
  await openApp(page);
  await page.locator('#import-file').setInputFiles({ name: 'Research.csv', mimeType: 'text/csv', buffer: Buffer.from('ID,Note,Count\r\n001,"a,b",12\r\n002,=literal,4\r\n') });
  await expect(page.locator('#workbook-title')).toHaveText('Research');
  expect(await page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('A2').getValue())).toBe('001');
  expect(await page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('B3').getValue())).toBe('=literal');
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.locator('[data-command="export-project-csv"]').click();
  await expect(page.locator('#notice')).toContainText('/rx-sheets/exports/');
  const id = await page.evaluate(() => window.rxSheets.workbook.getId());
  const files = await (await page.request.get(`/ls/rx-sheets/exports/${id}`)).json();
  const csv = await (await page.request.get(`/f/rx-sheets/exports/${id}/${files[0].name}`)).text();
  expect(csv).toContain('001,"a,b",12'); expect(csv).toContain('002,=literal,4');
});

test('history restores a version through a conditional save and delete uses myweb trash', async ({ page }) => {
  const id = await newBudget(page);
  await edit(page, 'A4', 'A later change'); await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  await page.locator('#history').click();
  await expect(page.getByRole('heading', { name: 'Workbook history' })).toBeVisible();
  await page.getByRole('button', { name: 'Restore', exact: true }).last().click();
  await expect(page.locator('#notice')).toContainText('Earlier version restored');
  expect(await page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('A4').getValue())).toBe('Sample preparation');
  await page.locator('#workbook-actions').click();
  await page.getByText('Delete workbook', { exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete workbook', exact: true }).click();
  await expect(page.locator('#save-status')).toHaveText('Workbook moved to myweb trash');
  expect((await page.request.get(`/f/rx-sheets/workbooks/${id}.json`)).status()).toBe(404);
  const response = await page.request.post('/cmd/trash', { data: {} });
  expect(JSON.stringify(await response.json())).toContain(id + '.json');
});

test('uses substrate panels, preserves the editor, and tears down native app plugins', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const id = await newBudget(page);
  await expect(page.locator('[data-shell="rx-substrate"]')).toHaveCount(1);
  for (const name of ['Workbooks', 'History', 'Data', 'Tools', 'Examples']) {
    await page.getByRole('tab', { name, exact: true }).click();
    await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(await page.evaluate(() => window.rxSheets.workbook.getId())).toBe(id);
    await expect(page.locator('#editor')).toBeVisible();
  }
  await page.evaluate(() => {
    const plugin = {
      id: 'example.native-panel', title: 'Native extension', kind: 'app',
      setup(core) {
        const sheets = core.require('sheets');
        const body = core.addSidebarTab({ id: 'native-extension', label: 'Native extension', title: 'Native extension' });
        body.textContent = 'A native rx-substrate extension';
        const unregister = core.commands.add({ id: 'example.native-command', label: 'Native extension command', needsWorkbook: true, run: () => sheets.workbook.getActiveSheet().getRange('A20').setValue('Plugin wrote this') });
        return { destroy() { unregister(); core.workbench.removeActivity('native-extension'); } };
      },
    };
    window.rxSheets.testPlugin = window.rxSheets.registerPlugin(plugin);
    window.rxSheets.core.workbench.setActivity('native-extension', true);
  });
  await expect(page.getByText('A native rx-substrate extension', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.rxSheets.core.plugins.get('example.native-panel').title)).toBe('Native extension');
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.locator('[data-command="example.native-command"]').click();
  expect(await page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('A20').getValue())).toBe('Plugin wrote this');
  await page.evaluate(() => window.rxSheets.testPlugin.destroy());
  await expect(page.locator('[data-command="example.native-command"]')).toHaveCount(0);
  await expect(page.locator('.rxk-activity-btn[title="Native extension"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.rxSheets.workbook.getId())).toBe(id);
  await page.locator('#save').click();
  expect(errors).toEqual([]);
});

test('the shared phone drawer and modal support creating a workbook', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await expect(page.locator('.rxk-root')).toHaveClass(/rxk-compact-phone/);
  await page.getByRole('button', { name: 'Open the menu', exact: true }).click();
  await expect(page.locator('.rxk-root')).toHaveClass(/rxk-phone-menu-open/);
  await expect(page.getByRole('tab', { name: 'Workbooks', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.locator('#new-workbook').click();
  const modal = page.getByRole('dialog'); await expect(modal).toBeVisible();
  await modal.getByRole('textbox', { name: 'Workbook name' }).fill('Phone workbook');
  await modal.getByRole('button', { name: 'Create workbook', exact: true }).click();
  await expect(page.locator('#workbook-title')).toHaveText('Phone workbook');
  await page.evaluate(() => window.rxSheets.core.workbench.closeLeft());
  await expect(page.locator('#editor')).toBeVisible();
  await expect(page.locator('#delete-worksheet')).toBeInViewport({ ratio: 1 });
  await page.locator('#delete-worksheet').click();
  await expect(page.getByRole('dialog')).toContainText('at least one visible worksheet');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('the native Plugin Manager installs a URL, reloads it, and uninstalls its panel and command', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  await newBudget(page);
  await page.getByRole('button', { name: 'Plugin Manager', exact: true }).click();
  await page.getByRole('button', { name: 'Add plugin by URL…', exact: true }).click();
  const url = new URL('/plugins/sample-totals.js', page.url()).href;
  await page.getByPlaceholder('Paste plugin URL (https://…)').fill(url);
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.rxSheets.core.plugins.get('rx-sheets.sample-totals')?.title)).toBe('Sample totals');
  await page.reload(); await page.waitForFunction(() => window.rxSheets?.ready);
  expect(await page.evaluate(() => window.rxSheets.core.plugins.get('rx-sheets.sample-totals')?.title)).toBe('Sample totals');
  await edit(page, 'D8', 'Replace this with the plugin formula');
  await page.evaluate(() => window.rxSheets.run('sample.total'));
  await expect.poll(() => page.evaluate(() => window.rxSheets.workbook.getActiveSheet().getRange('D8').getValue())).toBe(1020);
  await page.locator('#save').click();
  await expect(page.locator('#save-status')).toHaveText('Saved to your myweb folder');
  await page.getByRole('button', { name: 'Plugin Manager', exact: true }).click();
  await page.locator('.rxk-pm-manage').click();
  await page.getByText('Sample totals', { exact: true }).last().click();
  await page.getByTitle('Uninstall plugin\n' + url, { exact: true }).click();
  await expect(page.locator('.rxk-activity-btn[title="Sample totals"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.rxSheets.core.commands.list().some((command) => command.id === 'sample.total'))).toBeFalsy();
  expect(await page.evaluate((url) => window.rxSheets.installer.savedPluginUrls.includes(url), url)).toBeFalsy();
  await page.reload(); await page.waitForFunction(() => window.rxSheets?.ready);
  expect(await page.evaluate(() => !!window.rxSheets.core.plugins.get('rx-sheets.sample-totals'))).toBeFalsy();
  expect(errors).toEqual([]);
});

test('the shared theme toggle updates Univer and persists after reload', async ({ page }) => {
  await newBudget(page);
  await page.getByTitle('Switch to dark theme', { exact: true }).click();
  await expect(page.locator('.rxk-root')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => page.evaluate(() => window.rxSheets.api.isDarkMode())).toBeTruthy();
  await page.reload(); await page.waitForFunction(() => window.rxSheets?.ready);
  await expect(page.locator('.rxk-root')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => window.rxSheets.api.isDarkMode())).toBeTruthy();
  await page.getByTitle('Switch to light theme', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.rxSheets.api.isDarkMode())).toBeFalsy();
});
