=====================================
Pragma-git — Electron Support Notes
=====================================

    Running
    -------
      npm start              # NW.js (default)
      npm run start:electron # Standard Electron build
      npm run start:mas      # Electron MAS build in /Applications/electron-mas


=====================================
NW.js to Electron Compatibility Layer
=====================================
    
    Pragma-git supports running on both NW.js and Electron (including Mac App
    Store `electron-mas` builds) from the same codebase via a shared entrypoint
    (`main.js`) and this isolated compatibility layer inside `electron/`.
    
    History
    -------
    - Merged from `experiment/electron` into `develop` in commit `34481cef`:
      "Merge experiment/electron: make Pragma-git compatible with both NW.js
      and Electron".
    
    Files
    -----
    - main.js (root)           Shared entrypoint: dispatches to
                               ./electron/electron-main.js under Electron and
                               opens app.html directly under NW.js.
                               
    - electron/electron-main.js Electron Main process entrypoint, IPC hub, and
                               child window bounds persistence.
                               
    - electron/nw-compat.js    Preload script injected into every BrowserWindow
                               to emulate NW.js APIs and shared-memory semantics.
                               
    - electron/electron-builder.yml Electron Builder packaging configuration.
    
    - make_binaries/build-electron Packaging/signing/notarizing script for
                               Electron builds (including --mas).
                               
    - package.json             Keeps "start" for NW.js, adds "start:electron"
                               and "start:mas", and includes electron,
                               @electron/remote, and @electron/rebuild.
    
    How NW.js Specialties Are Mimicked
    ----------------------------------
    
    1. Node.js inside Renderer windows
       Each BrowserWindow runs with:
         nodeIntegration: true
         contextIsolation: false
         nodeIntegrationInSubFrames: true
         preload: path.join(__dirname, 'nw-compat.js')
       This allows existing renderer HTML/JS files to keep calling require()
       directly without rewriting them to contextBridge/preload IPC.
    
    2. require('nw.gui') and root-relative require()
       NW.js exposes a virtual 'nw.gui' module and resolves non-relative paths
       (such as require('lib/simpleGitWithRetry')) from the app root.
       nw-compat.js hooks Node's Module._load to:
       - Return the nwCompat shim object when 'nw.gui' is requested.
       - Fall back to APP_ROOT when a bare module path is not found in
         node_modules but exists under the application root directory.
    
    3. Shared globals across windows (state, localState, arguments)
       NW.js runs all windows in a single V8/Node process with shared globals.
       Electron isolates each BrowserWindow in its own renderer process.
       To mimic sharing without rewriting callers:
       - Main keeps a versioned shared store (global.__pragmaShared, with
         stateVersion and localStateVersion) accessed via nw-set-shared /
         nw-get-shared IPC messages.
       - When nw.Window.open() is called, nw-compat.js snapshots global.state,
         global.localState, global.arguments, and titlebar text into Main.
       - Child windows hydrate global.state, global.localState, and
         global.arguments from Main on preload startup.
       - global.state and global.localState are wrapped with a recursive Proxy
         (installSyncedGlobal / createSyncedProxy). Writes and deletes send
         only the changed field ({ store, path, op, value }) over IPC via
         nw-shared-patch. Main applies the patch, increments the version
         counter, and broadcasts it to every other open BrowserWindow
         (skipping the sender). Incoming patches are applied directly to the
         raw target object so they never echo back.
       - All of global.state is synced. For global.localState, only the
         24-key SYNCED_LOCAL_STATE_KEYS allowlist is synced (theme, mode,
         history/pin/branch fields, window-open flags, and stashMap). DOM
         element refs (selectedDiv, pinnedDiv, shiftSelectedDiv) and
         single-file scratch keys stay strictly local.
       - Because Electron's structured clone / JSON drops named properties on
         Arrays (used by localState = [] and gitShowHistorical()) and strips
         Map/Set (used by localState.stashMap), safeCloneForIpc() and
         restoreFromIpc() wrap and restore them using __nwArrayProps, __nwMap,
         and __nwSet tags.
       - When a child window calls opener.updateWithNewSettings() or
         opener.saveSettings(), nw-compat.js also pushes global.state into
         main_win via nw-apply-state first (bumping stateVersion).
       - main_win periodically syncs cachedRemoteOrigins and
         cachedBranchList.remoteRepos to Main (and immediately after
         cacheBranchList runs) so Settings reads live status synchronously.
    
    4. Window management (nw.Window, close handling, shortcuts)
       - wrapBrowserWindow() wraps Electron's BrowserWindow with NW.js methods
         and properties (show, hide, focus, close, resizeTo, moveTo, x/y,
         width/height, title, menu, setAlwaysOnTop,
         canSetVisibleOnAllWorkspaces, setVisibleOnAllWorkspaces, showDevTools,
         eval, on/once).
       - nw.Window.getAll() defers its callback until DOMContentLoaded if
         document.body is not yet parsed.
       - URLs containing #hash fragments (e.g. listChanged.html#/new_page) are
         split before path.resolve() so the fragment is not URL-encoded.
       - NW.js close interception (preventing close until close(true) is
         called) is only enabled when a window registers a 'close' listener on
         itself (isSelf === true). Listeners attached by app.js onto child
         windows do not block closing.
       - Child window size and position are persisted by `options.id` in
         `nw-window-bounds.json` under `app.getPath('userData')`, validated
         against connected displays on restore, and saved on debounced
         `resize`/`move` and `close`.
       - Closing main_win (or window-all-closed) calls app.quit() on macOS.
       - Ctrl/Cmd+W closes child windows and Ctrl/Cmd+Q is prevented inside
         child windows.
    
    5. Cross-window calls (win.window.* and window.opener)
       - remoteWindowProxy forwards fire-and-forget calls like
         win.window.injectIntoJs(win.window.document) using
         webContents.executeJavaScript(). A tagged document proxy translates
         remote document arguments back to the target window's real document,
         exposes a `title` getter via `bw.getTitle()`, and provides
         body.classList (also syncing dark/light classes to child `#iframe`
         elements), body.style, and documentElement.style.setProperty()
         proxies for dark mode and zoom.
       - Because remote `document.getElementById()` returns `null` in Electron,
         cross-window DOM updates use shared helper functions directly on the
         target window (e.g. `setHelpContent`, `setDialogContent`,
         `setJsonContent`, `refreshSettingsRepoTable`, `openSettingsTab`,
         `syncGitignoreText`, `syncGitattributesText`, `applyCreatedRemoteUrl`,
         `togglePinForHash`, `selectCommitByHash`).
       - In child windows, window.opener is a Proxy that:
         * Implements simpleGit / simpleGitLog locally using
           lib/simpleGitWithRetry so real simple-git instances are returned,
           and forwards `resolveBundledGitToolchain()`.
         * Exposes `opener.CWD_INIT` from `global.CWD_INIT` / `APP_ROOT`.
         * Implements gitProvider locally using
           apis_github_and_others/general_git_rest_api.js so provider methods
           like getValue() remain intact.
         * Implements showWindow(targetWin), getSensibleWindowSize(), and
           registerDefaultBranch(doc) synchronously/locally.
         * Exposes cachedRemoteOrigins and cachedBranchList.remoteRepos
           synchronously from Main's shared store.
         * Forwards remaining opener.* calls to main_win via the
           nw-opener-call IPC handler, packing/unpacking Array named
           properties, Map, and Set across the boundary.
         * Handles opener.win.reload() via __nwReloadMain (delayed 150ms so
           saveSettings() completes before reload).
    
    6. Menus, Tray, Screen, Shell, App, and nwdirectory
       - nw.Menu, nw.MenuItem, nw.Tray wrap Electron's equivalents, including
         createMacBuiltin() with hideEdit / hideWindow options and populated
         _items arrays.
       - nw.Screen.screens maps Electron screen.getAllDisplays().
       - nw.Shell maps openExternal / openItem / showItemInFolder.
       - nw.App maps dataPath and argv.
       - <input type="file" nwdirectory> is intercepted on click and backed by
         dialog.showOpenDialogSync({ properties: ['openDirectory'] }).
    
    
