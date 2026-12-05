# RX Sheets

A local spreadsheet app built with Univer and myweb. This independent Vite app starts here as an example;
it can move into its own `rx-sheets` repository without changes to the Go server.

## Run locally

From this directory, with Node.js 22.12+ and a recent myweb binary:

```sh
npm ci
npm run build
myweb -web ./dist -p 8491 -other-apps=false
```

Myweb opens the app. By default files live in `~/.myweb/data`; give `-d /your/project` to use another
existing folder. Its file manager stays at `/_myweb/`. The app needs myweb's ETags and conditional writes.
It does not need a Univer server, Node server, database, or internet connection to edit local workbooks.
All editor assets are included in `dist/`.

To build myweb from this checkout, run `go build -o /tmp/rx-sheets-myweb .` at the repository root,
then use `/tmp/rx-sheets-myweb` instead of `myweb` above.

For development, start a dedicated myweb server, then Vite in a second terminal:

```sh
myweb -p 8433 -other-apps=false -no-open
npm run dev
```

Open `http://127.0.0.1:8490`. Vite proxies the file and command APIs to myweb;
`MYWEB_URL=http://127.0.0.1:9000 npm run dev` chooses another server. When auth is enabled,
first open myweb's sign-in link on the same hostname. Its cookie is also sent through the Vite proxy.

## First version

- Create, rename, duplicate, delete, and find workbooks.
- Edit cells, formulas, styles, and multiple sheets with Univer's open-source core preset.
- The visible **Delete worksheet** top-bar button removes the active worksheet after confirmation; Undo and workbook
  history can recover it. A workbook must keep at least one visible sheet.
- Autosave document mutations after a short debounce. Ctrl/Cmd+S saves immediately.
- Persist a recovery copy in IndexedDB before writing a project file.
- Use `If-Match` on existing files and `If-None-Match: *` on new ones. A conflict keeps the browser
  draft and offers a separate recovered workbook; it never automatically replaces the competing file.
- Recover a pending draft after reload. **Tools → Recover browser drafts** can open drafts from
  other tabs as copies. Drafts are separate per tab so competing editors keep their recovery data.
- Browse myweb's history and restore through a conditional save. Deleted files go to myweb's trash.
- Import workbook JSON, CSV, and TSV. CSV imports keep leading-zero identifiers, large integers,
  and formula-like text as literal values; plain numeric values become numbers.
- Download workbook JSON or the active sheet as CSV/TSV. The **Tools** commands also save CSV/TSV into
  the project folder for other apps or scripts.
- Workbooks, History, Data, Tools, and Examples are `rx-substrate` app plugins. The shared
  workbench provides the toolbar, status bar, sidebar, phone drawer, modal, themes, and Plugin Manager.
- A budget example demonstrates formulas and an app plugin.

This version targets a personal myweb instance. Serving it from a remote myweb also works with that
server's existing authentication and proxy setup, but does not synchronize that remote data folder
with another local myweb. Browser recovery is not a complete offline-first synchronization engine:
there is no service worker for offline startup, no automatic merge of simultaneous edits, and no
background queue for workbooks that are closed. Open a draft and save again to retry a failed write.

Excel import/export, real-time collaboration, and Pro features are outside this first version.
Large workbook performance and migrations across Univer versions need further validation.
Imports are limited to 20 MB and text imports to one million populated fields. CSV/TSV exports contain
the active sheet's calculated values and text; workbook JSON preserves formulas, styles, other sheets,
and the resources saved by installed Univer plugins.

## Data on disk

```text
<myweb data>/rx-sheets/
  workbooks/<workbook-id>.json
  exports/<workbook-id>/<timestamp>-<sheet-name>.csv
```

Each workbook file is a small envelope around Univer's native JSON snapshot:

```json
{
  "format": "rx-sheets",
  "version": 1,
  "univerVersion": "1.6.3",
  "savedAt": "2026-12-04T00:00:00.000Z",
  "workbook": { "id": "...", "name": "...", "sheetOrder": [], "sheets": {} }
}
```

The snapshot is serialized directly, with no numeric-string coercion. Recovery copies retain the ETag
of the last file version that tab saw. They use the current browser origin's IndexedDB and contain the
workbook contents; clearing browser storage removes them. Saved project files remain on disk.

The UI reads file names and workbook metadata from the data folder when it opens or Refresh is pressed.
There is no shared mutable catalog file that could overwrite another workbook's entry.

## Shell and plugins

`src/ui/workbench.js` uses the actual `createWorkbench`, `createCoreBase`, and `attachPluginInstaller`
exports from rx-substrate's public lean entry. `index.html` contains only the mount point.
The plugins in `src/plugins/` add toolbar actions and sidebar panels; persistence and editor state
stay in `src/main.js`. Univer occupies the workbench editor area, so changing sidebar panels keeps
the same editor and workbook. Dialogs use `core.modal` with app-specific keyboard focus management.

The shared top bar holds workbook and sheet actions on the left, the workbook name in the center,
and Univer's ribbon tabs on the right. `src/ui/ribbon.js` subscribes to Univer's ribbon schema and active-tab
service; clicking a tab changes the native command toolbar below it. The duplicate editor tab row
is hidden. This bridge uses the pinned Univer service API, and needs checking when upgrading Univer.
The substrate's centered-title helper falls back to an inline title on narrow windows.

Plugins use the substrate app format `{ id, kind: 'app', setup(core) }`. For example:

```js
export default {
  id: 'example.totals', title: 'Totals', kind: 'app',
  setup(core) {
    const sheets = core.require('sheets');
    const body = core.addSidebarTab({ id: 'totals', label: 'Totals', title: 'Totals' });
    const button = document.createElement('button');
    button.textContent = 'Write a total';
    button.onclick = () => { if (sheets.current) core.commands.run('example.total'); };
    body.append(button);
    const unregister = core.commands.add({
      id: 'example.total', label: 'Write a total', needsWorkbook: true,
      run() { sheets.workbook.getActiveSheet().getRange('D8').setValue({ f: '=SUM(D4:D6)' }); },
    });
    return { destroy() { unregister(); core.workbench.removeActivity('totals'); } };
  },
};
```

Use the native **Plugin Manager** to install a module URL. `/plugins/sample-totals.js` is a working
example included with the app. Installed URLs are remembered in this browser; removing a plugin
runs its teardown. Local bundled modules can also call `window.rxSheets.registerPlugin(plugin)`,
which returns `{ id, destroy() }`. The `panel()` helper in `src/ui/workbench.js` adds accessible
tab labels, selection callbacks, and cleanup around the native sidebar API.

Plugins share:

- `core.workbench`, `core.addSidebarTab()`, and `core.modal`: substrate UI APIs;
- `core.require('sheets')` (also `core.sheets`): current workbook record, workbook Facade, Univer API/instance, busy state,
  `run(action)`, and the app's workbook/import/export/history actions;
- `core.commands.add({ id, label, needsWorkbook, run })`: register a command, returning a cleanup
  function; `core.commands.list()` and `.run(id)` back the Tools panel;
- `core.plugins`: native plugin metadata registry used by Plugin Manager;
- `core.events`: `sheets:changed` signals workbook, persistence, and command updates;
  `plugins:changed` is the substrate registry event.

Use the getters inside a command's `run()` so a plugin acts on the workbook that is open now.
No external plugin catalog is configured by default. Plugins requiring the Sheets service work
here; other substrate app plugins need their own required services. Univer's class-based editor
plugins are separate and must match the pinned Univer package version.

### Updating rx-substrate

The vendored ESM bundle is built from rx-substrate's public `src/substrateLean.js` entry. Its
license notices, source checkout revision, and bundle SHA-256 are kept under `vendor/rx-substrate/`.
Normal builds need no sibling checkout or CDN. To refresh it, use a source checkout with its build
dependencies installed, then run here:

```sh
npm run sync:substrate
# Or choose a different checkout:
RX_SUBSTRATE_ROOT=/path/to/rx-substrate npm run sync:substrate
```

The default checkout is `~/rx-substrate` with this workspace's directory layout. The script reads
the shared source and webpack configuration and writes only this app's vendor directory.
Rebuild and run the browser suite after updating the substrate.

## Publish as a myweb app

`myweb-publish.json` names the app `rx-sheets` and declares only `/rx-sheets` as its data folder.
From this directory:

```sh
npm run build
myweb-publish init -name rx-sheets -dir dist -folder /rx-sheets
myweb-publish build -version 0.1.0 -notes "First RX Sheets preview"
```

Keep `app.key` secret. Upload `release/` through your normal app-distribution workflow.
This checkout creates no signing key and publishes nothing automatically.

## Verification

```sh
npm test
npx playwright install chromium
npm run test:browser
# Or use an installed Chrome:
CHROME_PATH=/usr/bin/google-chrome npm run test:browser
```

Browser tests build the current Go server, create a fresh temporary data folder, and use port 18490.
They exercise real myweb writes and history, not a mock backend: formulas and multi-sheet round trips,
two-editor conflict recovery, failed writes across reload, CSV exchange, restore, and deletion into trash.
They also cover substrate panel selection, URL plugin persistence and removal, command cleanup,
theme switching, the phone drawer, and workbook creation in the shared modal.
They do not use your normal data folder. Test output and screenshots stay under `test-results/`.

Upstream: [Univer](https://github.com/dream-num/univer),
[save/load API](https://docs.univer.ai/guides/sheets/features/core/sheets-api), and
[myweb HTTP API](../../README.md#http-api).
