/**
 * electron-main.js - Electron Main process entrypoint and IPC hub for Pragma-git
 *
 * Overview:
 *   NW.js runs the whole app inside one shared process where every window can
 *   directly call functions and read globals from every other window. Electron
 *   instead separates one Main process (Node.js + OS integration) from isolated
 *   Renderer processes (one per BrowserWindow).
 *
 *   This file acts as the Main process coordinator:
 *     - Initializes @electron/remote and a versioned shared state store
 *       (global.__pragmaShared, with stateVersion / localStateVersion).
 *     - Creates BrowserWindows configured to run existing NW.js renderer code
 *       with nw-compat.js injected as a preload script.
 *     - Handles synchronous and asynchronous IPC messages from nw-compat.js for
 *       window creation, close-event interception, shared state snapshots,
 *       field-level patch broadcasting (nw-shared-patch), and forwarding child
 *       window `opener.*` calls to `main_win`.
 *     - Manages the app lifecycle (ready, window-all-closed, activate).
 */
const { app, BrowserWindow, ipcMain, screen, Menu, MenuItem, Tray, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const remoteMain = require('@electron/remote/main');

remoteMain.initialize();

// Shared globals accessible from all renderers via @electron/remote
const APP_ROOT = path.resolve(__dirname, '..');
global.CWD_INIT = APP_ROOT;
global.__pragmaSshPool = null;
global.__pragmaShared = {
    state: null,
    localState: null,
    stateVersion: 0,
    localStateVersion: 0,
    windows: {}
};

// Track open BrowserWindows by id and webContents.id
const windowRegistry = new Map();

// ---------------------------------------------------------------------------
// Mac App Store (MAS) security-scoped bookmarks & onboarding state
// ---------------------------------------------------------------------------
const activeSecurityScopedStops = new Map();

function getMasSandboxStateFile() {
    return path.join(app.getPath('userData'), 'mas-sandbox.json');
}

function loadMasSandboxState() {
    try {
        const raw = fs.readFileSync(getMasSandboxStateFile(), 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            return {
                bookmarks: (parsed.bookmarks && typeof parsed.bookmarks === 'object') ? parsed.bookmarks : {}
            };
        }
    } catch {}
    return { bookmarks: {} };
}

function saveMasSandboxState(stateObj) {
    try {
        const filePath = getMasSandboxStateFile();
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, JSON.stringify({
            bookmarks: (stateObj && stateObj.bookmarks) || {}
        }, null, 2), 'utf8');
    } catch (err) {
        console.error('[electron-main] Failed to save mas-sandbox.json:', err && err.message ? err.message : err);
    }
}

function startAccessingBookmark(folderPath, bookmark) {
    if (!process.mas || !bookmark || typeof app.startAccessingSecurityScopedResource !== 'function') {
        return false;
    }
    if (activeSecurityScopedStops.has(folderPath)) {
        return true;
    }
    try {
        const stopFn = app.startAccessingSecurityScopedResource(bookmark);
        if (typeof stopFn === 'function') {
            activeSecurityScopedStops.set(folderPath, stopFn);
            return true;
        }
    } catch (err) {
        console.error(`[electron-main] startAccessingSecurityScopedResource failed for ${folderPath}:`, err && err.message ? err.message : err);
    }
    return false;
}

function restoreMasBookmarks() {
    if (!process.mas) return;
    const sb = loadMasSandboxState();
    for (const [folderPath, bookmark] of Object.entries(sb.bookmarks)) {
        startAccessingBookmark(folderPath, bookmark);
    }
}

function releaseMasBookmarks() {
    for (const stopFn of activeSecurityScopedStops.values()) {
        try { stopFn(); } catch {}
    }
    activeSecurityScopedStops.clear();
}

function saveAndStartMasBookmark(folderPath, bookmark) {
    if (!folderPath || !bookmark) return false;
    const normalized = path.resolve(folderPath);
    const sb = loadMasSandboxState();
    sb.bookmarks[normalized] = bookmark;
    saveMasSandboxState(sb);
    return startAccessingBookmark(normalized, bookmark);
}

function isPathCoveredByBookmarks(targetPath, bookmarkedPaths) {
    if (!targetPath || typeof targetPath !== 'string') return false;
    const normTarget = path.resolve(targetPath);
    return bookmarkedPaths.some((bmPath) => {
        const normBm = path.resolve(bmPath);
        if (normTarget === normBm) return true;
        const prefix = normBm.endsWith(path.sep) ? normBm : normBm + path.sep;
        return normTarget.startsWith(prefix);
    });
}

function getUncoveredLocalRepoFolders(bookmarkedPaths) {
    const settingsFile = path.join(app.getPath('home'), '.Pragma-git', 'settings.json');
    try {
        const raw = fs.readFileSync(settingsFile, 'utf8');
        const parsed = JSON.parse(raw);
        const repos = Array.isArray(parsed && parsed.repos) ? parsed.repos : [];
        const uncovered = [];
        const seen = new Set();
        for (const repo of repos) {
            const folder = repo && repo.localFolder;
            if (!folder || typeof folder !== 'string' || folder.startsWith('ssh:')) continue;
            const norm = path.resolve(folder);
            if (!seen.has(norm) && !isPathCoveredByBookmarks(norm, bookmarkedPaths)) {
                seen.add(norm);
                uncovered.push(norm);
            }
        }
        return uncovered;
    } catch {
        return [];
    }
}

function isMasOnboardingEnabled() {
    return Boolean(process.mas) || process.env.PRAGMA_TEST_MAS_ONBOARDING === '1';
}

function getConfiguredRepoCount() {
    const settingsFile = path.join(app.getPath('home'), '.Pragma-git', 'settings.json');
    try {
        const raw = fs.readFileSync(settingsFile, 'utf8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed && parsed.repos) ? parsed.repos.length : 0;
    } catch {
        return 0;
    }
}

function openMasOnboardingWindow(options = {}) {
    const existing = windowRegistry.get('mas_onboarding_win');
    if (existing && !existing.isDestroyed()) {
        existing.show();
        existing.focus();
        return existing;
    }
    return createNwCompatibleWindow('masOnboarding.html', {
        id: 'mas_onboarding_win',
        title: 'Pragma-git — Folder Access & Setup',
        width: 590,
        height: 730,
        min_width: 480,
        min_height: 460,
        resizable: true,
        position: 'center',
        show: true,
        focus: true,
        parent: options.parent
    });
}

// Persist window bounds by `options.id` (matching NW.js nw.Window.open({ id }) behavior)
let windowBoundsCache = null;

function getWindowBoundsFile() {
    return path.join(app.getPath('userData'), 'nw-window-bounds.json');
}

function getWindowBoundsCache() {
    if (windowBoundsCache !== null) return windowBoundsCache;
    try {
        const raw = fs.readFileSync(getWindowBoundsFile(), 'utf8');
        const parsed = JSON.parse(raw);
        windowBoundsCache = (parsed && typeof parsed === 'object') ? parsed : {};
    } catch {
        windowBoundsCache = {};
    }
    return windowBoundsCache;
}

function isBoundsVisibleOnAnyDisplay(bounds) {
    if (!bounds || typeof bounds.x !== 'number' || typeof bounds.y !== 'number' ||
        typeof bounds.width !== 'number' || typeof bounds.height !== 'number') {
        return false;
    }
    if (bounds.width < 100 || bounds.height < 60) return false;
    const displays = screen.getAllDisplays();
    return displays.some((d) => {
        const wa = d.workArea;
        return bounds.x < wa.x + wa.width - 40 &&
               bounds.x + bounds.width > wa.x + 40 &&
               bounds.y < wa.y + wa.height - 40 &&
               bounds.y + bounds.height > wa.y;
    });
}

function loadSavedWindowBounds(id) {
    if (!id || id === 'main_win') return null;
    const saved = getWindowBoundsCache()[id];
    return isBoundsVisibleOnAnyDisplay(saved) ? saved : null;
}

function saveWindowBounds(id, win) {
    if (!id || id === 'main_win' || !win || win.isDestroyed()) return;
    if (win.isMinimized() || win.isMaximized() || (typeof win.isFullScreen === 'function' && win.isFullScreen())) return;
    try {
        const b = win.getBounds();
        if (!isBoundsVisibleOnAnyDisplay(b)) return;
        const cache = getWindowBoundsCache();
        cache[id] = { x: b.x, y: b.y, width: b.width, height: b.height };
        fs.mkdirSync(path.dirname(getWindowBoundsFile()), { recursive: true });
        fs.writeFileSync(getWindowBoundsFile(), JSON.stringify(cache, null, 2), 'utf8');
    } catch {}
}

/**
 * Reads the `window` block from package.json so Electron opens `app.html` with
 * the same dimensions, frame, and icon settings originally defined for NW.js.
 *
 * Original NW.js: NW.js automatically reads `package.json -> "window"` at launch.
 * Electron:       const pkgWin = readPackageWindowConfig(); // passed to BrowserWindow
 */
function readPackageWindowConfig() {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
        return pkg.window || {};
    } catch {
        return {};
    }
}

/**
 * Creates a BrowserWindow configured to run existing NW.js HTML/JS pages with
 * Node.js integration enabled and `nw-compat.js` injected as a preload script.
 * Also tracks the window in `windowRegistry`, intercepts close events for
 * NW.js-style listeners, and preserves `#hash` fragments on local file URLs.
 *
 * Original NW.js: nw.Window.open('listChanged.html#/new_page', { width: 800, height: 600 }, cb)
 * Electron:       createNwCompatibleWindow('listChanged.html#/new_page', { width: 800, height: 600 })
 */
function createNwCompatibleWindow(targetUrl, options = {}) {
    const winOpts = {
        width: options.width || 800,
        height: options.height || 600,
        minWidth: options.min_width || options.minWidth || undefined,
        minHeight: options.min_height || options.minHeight || undefined,
        show: options.show !== undefined ? options.show : true,
        frame: options.frame !== undefined ? options.frame : true,
        resizable: options.resizable !== undefined ? options.resizable : true,
        alwaysOnTop: options.always_on_top || false,
        title: options.title || 'Pragma-git',
        icon: options.icon ? path.resolve(APP_ROOT, options.icon) : path.resolve(APP_ROOT, 'images/icon.png'),
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            nodeIntegrationInSubFrames: true,
            preload: path.join(__dirname, 'nw-compat.js')
        }
    };

    const savedBounds = loadSavedWindowBounds(options.id);
    if (savedBounds) {
        winOpts.x = savedBounds.x;
        winOpts.y = savedBounds.y;
        winOpts.width = savedBounds.width;
        winOpts.height = savedBounds.height;
    } else if (options.position === 'center') {
        winOpts.center = true;
    }

    const win = new BrowserWindow(winOpts);
    remoteMain.enable(win.webContents);

    // Save window size/position when moved, resized, or closed (for windows with an id)
    if (options.id && options.id !== 'main_win') {
        let saveBoundsTimer = null;
        const scheduleSaveBounds = () => {
            if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
            saveBoundsTimer = setTimeout(() => {
                saveBoundsTimer = null;
                saveWindowBounds(options.id, win);
            }, 250);
        };
        win.on('resize', scheduleSaveBounds);
        win.on('move', scheduleSaveBounds);
        win.on('close', () => {
            if (saveBoundsTimer) {
                clearTimeout(saveBoundsTimer);
                saveBoundsTimer = null;
            }
            saveWindowBounds(options.id, win);
        });
    }

    win.webContents.on('console-message', (event) => {
        if (event.level === 'warning' || event.level === 'error' || event.level >= 2) {
            console.error(`[renderer:${path.basename(event.sourceId || '')}:${event.lineNumber}] ${event.message}`);
        }
    });

    if (options.id) {
        windowRegistry.set(options.id, win);
        if (options.id === 'main_win') {
            global.__pragmaMainWinId = win.id;
        }
    }

    // Intercept NW.js-style close listeners if registered
    win.__nwCloseForce = false;
    win.on('close', (e) => {
        if (!win.__nwCloseForce && win.__nwHasCloseListener) {
            e.preventDefault();
            if (!win.isDestroyed()) {
                win.webContents.send('nw-window-close-request');
            }
        }
    });

    win.on('closed', () => {
        if (options.id) {
            windowRegistry.delete(options.id);
        }
        if (options.id === 'settingsWindowId' && isMasOnboardingEnabled()) {
            for (let s = 1; s <= 3; s++) sendMasTourStep(s, '');
        }
        if (options.id === 'main_win') {
            app.quit();
        }
    });

    // Resolve relative URLs against app root, preserving #hash fragments (e.g. listChanged.html#/new_page)
    let resolvedUrl;
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://') || targetUrl.startsWith('file://')) {
        resolvedUrl = targetUrl;
    } else {
        const hashIdx = targetUrl.indexOf('#');
        const filePart = hashIdx >= 0 ? targetUrl.slice(0, hashIdx) : targetUrl;
        const hashPart = hashIdx >= 0 ? targetUrl.slice(hashIdx) : '';
        resolvedUrl = `file://${path.resolve(APP_ROOT, filePart)}${hashPart}`;
    }

    win.loadURL(resolvedUrl);

    if (isMasOnboardingEnabled() && (options.id === 'main_win' || options.id === 'settingsWindowId')) {
        win.webContents.on('did-finish-load', () => {
            if (options.id === 'settingsWindowId') {
                sendMasTourStep(1, 'done');
                sendMasTourStep(2, 'active');
            }
            const trackerScript = options.id === 'main_win'
                ? `(function() {
                    if (window.__pragmaMasStepTracker) return;
                    window.__pragmaMasStepTracker = true;
                    const { ipcRenderer } = require('electron');
                    document.addEventListener('click', (e) => {
                        if (e.target && e.target.closest && e.target.closest('#bottom-titlebar-settings-icon')) {
                            ipcRenderer.send('mas-tour-user-step', { step: 1, status: 'done' });
                            ipcRenderer.send('mas-tour-user-step', { step: 2, status: 'active' });
                        }
                    }, true);
                })()`
                : `(function() {
                    if (window.__pragmaMasStepTracker) return;
                    window.__pragmaMasStepTracker = true;
                    const { ipcRenderer } = require('electron');
                    document.addEventListener('click', (e) => {
                        const t = e.target;
                        if (!t || !t.closest) return;
                        if (t.closest('#addTab')) {
                            ipcRenderer.send('mas-tour-user-step', { step: 1, status: 'done' });
                            ipcRenderer.send('mas-tour-user-step', { step: 2, status: 'done' });
                            ipcRenderer.send('mas-tour-user-step', { step: 3, status: 'active' });
                        } else if (t.closest('#addRepoButton') || t.closest('#addServerRepoButton')) {
                            ipcRenderer.send('mas-tour-user-step', { step: 1, status: 'done' });
                            ipcRenderer.send('mas-tour-user-step', { step: 2, status: 'done' });
                            ipcRenderer.send('mas-tour-user-step', { step: 3, status: 'done' });
                        }
                    }, true);
                })()`;
            win.webContents.executeJavaScript(trackerScript).catch(() => {});
        });
    }

    if (options.focus) {
        win.once('ready-to-show', () => {
            if (options.show !== false) {
                win.show();
                win.focus();
            }
        });
    }

    return win;
}

/**
 * Synchronously opens a new child BrowserWindow from a renderer's `nw.Window.open()`
 * call and returns its Electron window/webContents IDs immediately.
 *
 * Original NW.js: const win = nw.Window.open('settings.html', opts);
 * Electron:       const { id } = ipcRenderer.sendSync('nw-window-open', { url: 'settings.html', options: opts });
 */
ipcMain.on('nw-window-open', (event, { url, options }) => {
    const win = createNwCompatibleWindow(url, options || {});
    event.returnValue = {
        id: win.id,
        webContentsId: win.webContents.id
    };
});

/**
 * Flags whether a BrowserWindow has registered its own `win.on('close', ...)`
 * listener so Main knows whether to intercept the close event and ask the
 * renderer before destroying the window.
 *
 * Original NW.js: win.on('close', function() { this.hide(); });
 * Electron:       ipcRenderer.sendSync('nw-set-has-close-listener', { windowId: bw.id, hasListener: true });
 */
ipcMain.on('nw-set-has-close-listener', (event, { windowId, hasListener }) => {
    const win = BrowserWindow.fromId(windowId);
    if (win) {
        win.__nwHasCloseListener = !!hasListener;
    }
    event.returnValue = true;
});

/**
 * Bypasses close-listener interception and immediately closes the window.
 *
 * Original NW.js: win.close(true);
 * Electron:       ipcRenderer.sendSync('nw-force-close', { windowId: bw.id });
 */
ipcMain.on('nw-force-close', (event, { windowId }) => {
    const win = BrowserWindow.fromId(windowId);
    if (win && !win.isDestroyed()) {
        win.__nwCloseForce = true;
        win.close();
    }
    event.returnValue = true;
});

/**
 * Stores a serialized snapshot value in Main's `global.__pragmaShared` store so
 * other renderer processes can read it synchronously.
 *
 * Original NW.js: global.state = state; // directly visible to all windows
 * Electron:       ipcRenderer.sendSync('nw-set-shared', { key: 'state', value: safeCloneForIpc(global.state) });
 */
ipcMain.on('nw-set-shared', (event, { key, value }) => {
    global.__pragmaShared[key] = value;
    event.returnValue = true;
});

/**
 * Reads a serialized snapshot value synchronously from Main's `global.__pragmaShared`
 * store (used on child window startup and for cached status reads).
 *
 * Original NW.js: const st = opener.state;
 * Electron:       const st = restoreFromIpc(ipcRenderer.sendSync('nw-get-shared', { key: 'state' }));
 */
ipcMain.on('nw-get-shared', (event, { key }) => {
    event.returnValue = global.__pragmaShared[key];
});

/**
 * Applies a field-level patch (`set` or `delete`) to a serialized snapshot object
 * stored in `global.__pragmaShared` (handling `__nwArrayProps` wrappers when an
 * array carries custom named properties).
 *
 * Original NW.js: state.repos[0].alias = 'foo'; // mutates shared memory directly
 * Electron:       applyPatchToStore(global.__pragmaShared.state, ['repos', '0', 'alias'], 'set', 'foo');
 */
function applyPatchToStore(root, pathKeys, op, value) {
    if (!root || typeof root !== 'object' || !Array.isArray(pathKeys) || pathKeys.length === 0) {
        return false;
    }
    let cur = root;
    for (let i = 0; i < pathKeys.length - 1; i++) {
        const key = pathKeys[i];
        if (cur && typeof cur === 'object' && cur.__nwArrayProps) {
            cur = String(Number(key)) === key ? cur.items : cur.props;
        }
        if (!cur || typeof cur !== 'object') return false;
        if (cur[key] === undefined || cur[key] === null || typeof cur[key] !== 'object') {
            if (op === 'delete') return false;
            cur[key] = {};
        }
        cur = cur[key];
    }
    const lastKey = pathKeys[pathKeys.length - 1];
    if (cur && typeof cur === 'object' && cur.__nwArrayProps) {
        cur = String(Number(lastKey)) === lastKey ? cur.items : cur.props;
    }
    if (!cur || typeof cur !== 'object') return false;
    if (op === 'delete') {
        delete cur[lastKey];
    } else {
        cur[lastKey] = value;
    }
    return true;
}

/**
 * Receives a field-level delta patch from any renderer's Proxy-wrapped `state`
 * or allowlisted `localState`, updates Main's canonical snapshot, increments the
 * monotonic version counter, and broadcasts the patch to every other open
 * BrowserWindow (skipping the sender so it never echoes back).
 *
 * Original NW.js: localState.dark = true; // instantly visible in all windows
 * Electron:       ipcRenderer.send('nw-shared-patch', { store: 'localState', path: ['dark'], op: 'set', value: true });
 */
ipcMain.on('nw-shared-patch', (event, payload) => {
    if (!payload || (payload.store !== 'state' && payload.store !== 'localState')) return;
    const { store, path: pathKeys, op, value } = payload;
    if (!Array.isArray(pathKeys) || pathKeys.length === 0) return;

    if (!global.__pragmaShared[store] || typeof global.__pragmaShared[store] !== 'object') {
        global.__pragmaShared[store] = store === 'localState' ? { __nwArrayProps: true, items: [], props: {} } : {};
    }

    const applied = applyPatchToStore(global.__pragmaShared[store], pathKeys, op, value);
    if (!applied) return;

    const versionKey = store === 'state' ? 'stateVersion' : 'localStateVersion';
    const nextVersion = (global.__pragmaShared[versionKey] || 0) + 1;
    global.__pragmaShared[versionKey] = nextVersion;

    const senderId = event.sender ? event.sender.id : -1;
    const out = { store, path: pathKeys, op, value, version: nextVersion };
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && win.webContents && win.webContents.id !== senderId) {
            win.webContents.send('nw-shared-patch', out);
        }
    }
});

/**
 * Pushes a child window's modified `global.state` back into `main_win`'s live
 * `window.state` object (used before `updateWithNewSettings()` / `saveSettings()`).
 *
 * Original NW.js: state.repos[0].alias = 'foo'; opener.saveSettings(); // same object
 * Electron:       await ipcRenderer.invoke('nw-apply-state', safeCloneForIpc(global.state));
 */
ipcMain.handle('nw-apply-state', async (_event, incomingState) => {
    const mainWin = windowRegistry.get('main_win');
    if (!mainWin || mainWin.isDestroyed() || !mainWin.webContents || !incomingState) return false;
    global.__pragmaShared.state = incomingState;
    global.__pragmaShared.stateVersion = (global.__pragmaShared.stateVersion || 0) + 1;
    const code = `(function(){
        const next = ${JSON.stringify(incomingState)};
        if (window.state && typeof window.state === 'object') {
            Object.assign(window.state, next);
        } else {
            window.state = next;
        }
        return true;
    })()`;
    try {
        return await mainWin.webContents.executeJavaScript(code);
    } catch (err) {
        console.error('[electron-main] nw-apply-state failed:', err && err.message ? err.message : err);
        return false;
    }
});

/**
 * Executes a function (or reads a property) on `main_win` on behalf of a child
 * window's `window.opener` proxy. Packs Arrays with named properties so they
 * survive IPC JSON serialization, and handles the special `__nwReloadMain` signal.
 *
 * Original NW.js: const creds = await opener.getCredential(url);
 * Electron:       const creds = await ipcRenderer.invoke('nw-opener-call', { method: 'getCredential', args: [url] });
 */
ipcMain.handle('nw-opener-call', async (_event, { method, args }) => {
    const mainWin = windowRegistry.get('main_win');
    if (!mainWin || mainWin.isDestroyed() || !mainWin.webContents) return undefined;
    if (method === '__nwReloadMain') {
        setTimeout(() => {
            if (!mainWin.isDestroyed() && mainWin.webContents) {
                mainWin.webContents.reload();
            }
        }, 150);
        return true;
    }
    const serializedArgs = (args || []).map((a) => {
        try { return JSON.stringify(a); } catch { return 'undefined'; }
    }).join(',');
    const code = `(async function(){
        function packForIpc(val) {
            if (Array.isArray(val)) {
                const keys = Object.keys(val).filter(k => String(Number(k)) !== k);
                if (keys.length > 0) {
                    const props = {};
                    for (const k of keys) {
                        props[k] = packForIpc(val[k]);
                    }
                    return { __nwArrayProps: true, items: val.map(packForIpc), props };
                }
                return val.map(packForIpc);
            }
            if (val && typeof val === 'object') {
                const out = {};
                for (const k of Object.keys(val)) {
                    const v = val[k];
                    if (typeof v !== 'function') {
                        out[k] = packForIpc(v);
                    }
                }
                return out;
            }
            return val;
        }
        const fn = window[${JSON.stringify(method)}];
        if (typeof fn === 'function') {
            const res = await fn.apply(window, [${serializedArgs}]);
            if (${JSON.stringify(method)} === 'cacheBranchList' && window.cachedBranchList && window.cachedBranchList.remoteRepos) {
                try {
                    const { ipcRenderer } = require('electron');
                    ipcRenderer.sendSync('nw-set-shared', { key: 'cachedRemoteRepos', value: JSON.parse(JSON.stringify(window.cachedBranchList.remoteRepos)) });
                } catch {}
            }
            if (res === undefined) return undefined;
            try { return JSON.parse(JSON.stringify(packForIpc(res))); } catch { return undefined; }
        }
        const val = window[${JSON.stringify(method)}];
        if (val === undefined) return undefined;
        try { return JSON.parse(JSON.stringify(packForIpc(val))); } catch { return undefined; }
    })()`;
    try {
        return await mainWin.webContents.executeJavaScript(code);
    } catch (err) {
        console.error(`[electron-main] nw-opener-call ${method} failed:`, err && err.message ? err.message : err);
        return undefined;
    }
});

// ---------------------------------------------------------------------------
// MAS bookmark & onboarding IPC handlers
// ---------------------------------------------------------------------------
ipcMain.handle('mas-get-sandbox-state', async () => {
    const sb = loadMasSandboxState();
    const bookmarkedPaths = Object.keys(sb.bookmarks);
    return {
        isMas: isMasOnboardingEnabled(),
        repoCount: getConfiguredRepoCount(),
        bookmarks: bookmarkedPaths,
        uncoveredFolders: getUncoveredLocalRepoFolders(bookmarkedPaths)
    };
});

ipcMain.handle('mas-add-repo', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || undefined;
    const result = await dialog.showOpenDialog(win, {
        title: 'Select a Git Repository Folder',
        buttonLabel: 'Add Repository',
        properties: ['openDirectory'],
        securityScopedBookmarks: Boolean(process.mas)
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { canceled: true };
    }
    const folderPath = path.resolve(result.filePaths[0]);
    const bookmark = (result.bookmarks && result.bookmarks[0]) || null;

    // Save bookmark before checking .git so the sandbox allows reading it
    let hasBookmark = false;
    if (process.mas && bookmark) {
        hasBookmark = saveAndStartMasBookmark(folderPath, bookmark);
    }

    const gitDir = path.join(folderPath, '.git');
    if (!fs.existsSync(gitDir)) {
        const sb = loadMasSandboxState();
        const bookmarkedPaths = Object.keys(sb.bookmarks);
        return {
            canceled: false,
            ok: false,
            error: `Not a git repository (no .git found in ${folderPath}). Use "Show me in Settings" to clone or initialize one.`,
            bookmarks: bookmarkedPaths,
            uncoveredFolders: getUncoveredLocalRepoFolders(bookmarkedPaths)
        };
    }

    const mainWin = windowRegistry.get('main_win');
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents) {
        try {
            await mainWin.webContents.executeJavaScript(
                `(async () => { if (typeof window.addExistingRepo === 'function') { await window.addExistingRepo(${JSON.stringify(folderPath)}); return true; } return false; })()`
            );
        } catch (err) {
            return {
                canceled: false,
                ok: false,
                error: err && err.message ? err.message : String(err)
            };
        }
    }

    const sb = loadMasSandboxState();
    const bookmarkedPaths = Object.keys(sb.bookmarks);
    return {
        canceled: false,
        ok: true,
        folderPath,
        hasBookmark,
        repoCount: getConfiguredRepoCount(),
        bookmarks: bookmarkedPaths,
        uncoveredFolders: getUncoveredLocalRepoFolders(bookmarkedPaths)
    };
});

function buildSpotlightScript(selector, label, opts = {}) {
    const pad = Number.isFinite(opts.pad) ? opts.pad : 8;
    const durationMs = Number.isFinite(opts.durationMs) ? opts.durationMs : 1500;
    const persistUntilClick = Boolean(opts.persistUntilClick);
    const clickAfter = Boolean(opts.clickAfter);
    const scrollIntoView = Boolean(opts.scrollIntoView);
    const radius = Number.isFinite(opts.radius) ? opts.radius : 12;
    const directOutline = Boolean(opts.directOutline);
    const waitForTargetClick = Boolean(opts.waitForTargetClick);

    if (directOutline) {
        return `(function() {
            return new Promise((resolve) => {
                const target = document.querySelector(${JSON.stringify(selector)});
                if (!target) {
                    resolve('missing');
                    return;
                }

                const prevBadge = document.getElementById('pragma-tour-badge');
                if (prevBadge) prevBadge.remove();
                const prevStyle = document.getElementById('pragma-tour-style');
                if (prevStyle) prevStyle.remove();

                const style = document.createElement('style');
                style.id = 'pragma-tour-style';
                style.textContent = \`
                    @keyframes pragma-tour-outline-blink {
                        0%   { outline-color: rgba(229, 57, 53, 0); box-shadow: 0 0 0 0 rgba(229, 57, 53, 0); }
                        25%  { outline-color: rgba(229, 57, 53, 1); box-shadow: 0 0 0 6px rgba(229, 57, 53, 0.28); }
                        50%  { outline-color: rgba(229, 57, 53, 0.12); box-shadow: 0 0 0 2px rgba(229, 57, 53, 0.08); }
                        75%  { outline-color: rgba(229, 57, 53, 1); box-shadow: 0 0 0 6px rgba(229, 57, 53, 0.28); }
                        100% { outline-color: rgba(229, 57, 53, 1); box-shadow: 0 0 0 6px rgba(229, 57, 53, 0.28); }
                    }
                    .pragma-tour-direct-target {
                        outline: 3px solid #e53935 !important;
                        outline-offset: 4px !important;
                        border-radius: ${radius}px !important;
                        animation: pragma-tour-outline-blink 1.1s ease-in-out 1 forwards !important;
                    }
                    #pragma-tour-badge {
                        position: fixed;
                        right: 8px;
                        bottom: 36px;
                        background: #e53935;
                        color: #ffffff;
                        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
                        font-size: 12px;
                        font-weight: 600;
                        padding: 4px 9px;
                        border-radius: 999px;
                        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.28);
                        pointer-events: none;
                        z-index: 100000;
                        white-space: nowrap;
                    }
                \`;
                document.head.appendChild(style);
                target.classList.add('pragma-tour-direct-target');

                const badge = document.createElement('div');
                badge.id = 'pragma-tour-badge';
                badge.textContent = ${JSON.stringify(label)};
                document.body.appendChild(badge);

                let done = false;
                const cleanup = (reason) => {
                    if (done) return;
                    done = true;
                    if (autoTimer) clearTimeout(autoTimer);
                    document.removeEventListener('mousedown', onDismiss, true);
                    document.removeEventListener('click', onTargetClick, true);
                    target.classList.remove('pragma-tour-direct-target');
                    if (badge.parentNode) badge.remove();
                    if (style.parentNode) style.remove();
                    if (reason === 'next' && ${clickAfter}) {
                        try { target.click(); } catch {}
                    }
                    resolve(reason);
                };

                const onTargetClick = (e) => {
                    if (e.target && e.target.closest && e.target.closest(${JSON.stringify(selector)})) {
                        cleanup('clicked');
                    }
                };
                const onDismiss = (e) => {
                    if (${waitForTargetClick}) {
                        if (e.target && e.target.closest && e.target.closest(${JSON.stringify(selector)})) {
                            cleanup('clicked');
                        }
                        return;
                    }
                    cleanup('dismissed');
                };

                let autoTimer = null;
                if (${waitForTargetClick}) {
                    document.addEventListener('click', onTargetClick, true);
                } else {
                    setTimeout(() => {
                        document.addEventListener('mousedown', onDismiss, true);
                    }, 180);
                    if (!${persistUntilClick}) {
                        autoTimer = setTimeout(() => cleanup('next'), ${durationMs});
                    }
                }
            });
        })()`;
    }

    return `(function() {
        return new Promise((resolve) => {
            const target = document.querySelector(${JSON.stringify(selector)});
            if (!target) {
                resolve('missing');
                return;
            }
            if (${scrollIntoView}) {
                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }

            const prev = document.getElementById('pragma-tour-ring');
            if (prev) prev.remove();
            const prevBadge = document.getElementById('pragma-tour-badge');
            if (prevBadge) prevBadge.remove();
            const prevStyle = document.getElementById('pragma-tour-style');
            if (prevStyle) prevStyle.remove();

            const style = document.createElement('style');
            style.id = 'pragma-tour-style';
            style.textContent = \`
                @keyframes pragma-tour-blink-twice {
                    0%   { opacity: 0; transform: scale(1.06); }
                    25%  { opacity: 1; transform: scale(1); }
                    50%  { opacity: 0.12; transform: scale(1.02); }
                    75%  { opacity: 1; transform: scale(1); }
                    100% { opacity: 1; transform: scale(1); }
                }
                #pragma-tour-ring {
                    position: fixed;
                    box-sizing: border-box;
                    margin: 0;
                    padding: 0;
                    border: 3px solid #e53935;
                    border-radius: ${radius}px;
                    box-shadow: 0 0 0 4px rgba(229, 57, 53, 0.24);
                    transform-origin: center center;
                    pointer-events: none;
                    z-index: 99999;
                    animation: pragma-tour-blink-twice 1.1s ease-in-out 1 forwards;
                }
                #pragma-tour-badge {
                    position: fixed;
                    background: #e53935;
                    color: #ffffff;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
                    font-size: 12px;
                    font-weight: 600;
                    padding: 4px 9px;
                    border-radius: 999px;
                    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.28);
                    pointer-events: none;
                    z-index: 100000;
                    white-space: nowrap;
                }
            \`;
            document.head.appendChild(style);

            const ring = document.createElement('div');
            ring.id = 'pragma-tour-ring';
            document.body.appendChild(ring);

            const badge = document.createElement('div');
            badge.id = 'pragma-tour-badge';
            badge.textContent = ${JSON.stringify(label)};
            document.body.appendChild(badge);

            const positionAll = () => {
                const r = target.getBoundingClientRect();
                const width = Math.max(28, r.width + ${pad * 2});
                const height = Math.max(28, r.height + ${pad * 2});
                const cx = r.left + r.width / 2;
                const cy = r.top + r.height / 2;
                const left = Math.round(cx - width / 2);
                const top = Math.round(cy - height / 2);
                ring.style.left = left + 'px';
                ring.style.top = top + 'px';
                ring.style.width = width + 'px';
                ring.style.height = height + 'px';

                const bw = badge.offsetWidth || 160;
                const bh = badge.offsetHeight || 24;
                const badgeLeft = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - bw - 8));
                const aboveTop = top - bh - 8;
                const badgeTop = aboveTop >= 6 ? aboveTop : Math.min(window.innerHeight - bh - 6, top + height + 8);
                badge.style.left = badgeLeft + 'px';
                badge.style.top = badgeTop + 'px';
            };

            positionAll();
            const posTimer = setInterval(positionAll, 50);
            const onMove = () => positionAll();
            window.addEventListener('scroll', onMove, true);
            window.addEventListener('resize', onMove);

            let done = false;
            const cleanup = (reason) => {
                if (done) return;
                done = true;
                clearInterval(posTimer);
                if (autoTimer) clearTimeout(autoTimer);
                window.removeEventListener('scroll', onMove, true);
                window.removeEventListener('resize', onMove);
                document.removeEventListener('mousedown', onDismiss, true);
                document.removeEventListener('click', onTargetClick, true);
                if (ring.parentNode) ring.remove();
                if (badge.parentNode) badge.remove();
                if (style.parentNode) style.remove();
                if (reason === 'next' && ${clickAfter}) {
                    try { target.click(); } catch {}
                }
                resolve(reason);
            };

            const onTargetClick = (e) => {
                if (e.target && e.target.closest && e.target.closest(${JSON.stringify(selector)})) {
                    cleanup('clicked');
                }
            };
            const onDismiss = () => cleanup('dismissed');

            let autoTimer = null;
            if (${waitForTargetClick}) {
                document.addEventListener('click', onTargetClick, true);
            } else {
                setTimeout(() => {
                    document.addEventListener('mousedown', onDismiss, true);
                }, 180);
                if (!${persistUntilClick}) {
                    autoTimer = setTimeout(() => cleanup('next'), ${durationMs});
                }
            }
        });
    })()`;
}

function waitForSettingsWindow(mainWin, timeoutMs = 4000) {
    return new Promise((resolve) => {
        const existing = windowRegistry.get('settingsWindowId');
        if (existing && !existing.isDestroyed()) {
            if (existing.webContents.isLoading()) {
                existing.webContents.once('did-finish-load', () => setTimeout(() => resolve(existing), 250));
            } else {
                resolve(existing);
            }
            return;
        }
        mainWin.webContents.executeJavaScript('window.showSettings && window.showSettings()').catch(() => {});
        const started = Date.now();
        const poll = setInterval(() => {
            const sw = windowRegistry.get('settingsWindowId');
            if (sw && !sw.isDestroyed()) {
                clearInterval(poll);
                if (sw.webContents.isLoading()) {
                    sw.webContents.once('did-finish-load', () => setTimeout(() => resolve(sw), 250));
                } else {
                    setTimeout(() => resolve(sw), 250);
                }
            } else if (Date.now() - started >= timeoutMs) {
                clearInterval(poll);
                resolve(null);
            }
        }, 80);
    });
}

function sendMasTourStep(step, status) {
    const onboardingWin = windowRegistry.get('mas_onboarding_win');
    if (onboardingWin && !onboardingWin.isDestroyed() && onboardingWin.webContents) {
        onboardingWin.webContents.send('mas-tour-step', { step, status });
    }
}

ipcMain.on('mas-tour-user-step', (_event, payload) => {
    if (!payload || typeof payload.step !== 'number') return;
    sendMasTourStep(payload.step, payload.status || '');
});

ipcMain.handle('mas-guide-add-repo', async () => {
    const mainWin = windowRegistry.get('main_win');
    if (!mainWin || mainWin.isDestroyed() || !mainWin.webContents) return false;

    // Step 1: Main window -> Settings gear icon
    sendMasTourStep(1, 'active');
    mainWin.show();
    mainWin.focus();
    const step1 = await mainWin.webContents.executeJavaScript(
        buildSpotlightScript('#bottom-titlebar-settings-icon', '1/3  Click Settings', {
            directOutline: true,
            waitForTargetClick: true,
            radius: 999
        })
    ).catch(() => 'missing');
    if (step1 === 'dismissed') {
        sendMasTourStep(1, '');
        return true;
    }
    sendMasTourStep(1, 'done');

    // Open Settings window and wait for it to finish loading
    const settingsWin = await waitForSettingsWindow(mainWin);
    if (!settingsWin || settingsWin.isDestroyed()) return false;
    settingsWin.show();
    settingsWin.focus();

    // Quietly ensure the Repository tab is selected (no separate tour step)
    await settingsWin.webContents.executeJavaScript(
        `(function() { const t = document.querySelector('.tab-button[data-id="foldableDiv1"]'); if (t && !t.classList.contains('active')) t.click(); })()`
    ).catch(() => {});

    // Step 2: Settings -> Add Repo sub-tab (stays highlighted until user clicks Add Repo)
    sendMasTourStep(2, 'active');
    const step2 = await settingsWin.webContents.executeJavaScript(
        buildSpotlightScript('#addTab', '2/3  Click Add Repo', {
            pad: 6,
            radius: 10,
            waitForTargetClick: true
        })
    ).catch(() => 'missing');
    if (step2 === 'dismissed' || step2 === 'missing' || settingsWin.isDestroyed()) {
        if (step2 === 'dismissed') sendMasTourStep(2, '');
        return true;
    }
    sendMasTourStep(2, 'done');

    // Step 3: Settings -> Add Repo controls (scroll into view, blink twice, stay until click;
    // step 3 is marked done by the click tracker only when the Add button is clicked)
    sendMasTourStep(3, 'active');
    await settingsWin.webContents.executeJavaScript(
        buildSpotlightScript('#addDiv .toolTable', '3/3  Click Get Folder, then Add', {
            pad: 10,
            radius: 14,
            scrollIntoView: true,
            persistUntilClick: true
        })
    ).catch(() => 'missing');

    return true;
});

ipcMain.handle('mas-save-bookmark', async (_event, { folderPath, bookmark }) => {
    if (!process.mas || !folderPath || !bookmark) return false;
    return saveAndStartMasBookmark(folderPath, bookmark);
});

ipcMain.handle('mas-grant-folder-access', async (event, options = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender) || undefined;
    const dialogOpts = {
        title: options.title || 'Grant Pragma-git Access to Folder',
        buttonLabel: 'Grant Access',
        properties: ['openDirectory'],
        securityScopedBookmarks: Boolean(process.mas)
    };
    if (options.defaultPath && typeof options.defaultPath === 'string') {
        dialogOpts.defaultPath = options.defaultPath;
    }
    const result = await dialog.showOpenDialog(win, dialogOpts);
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        const sb = loadMasSandboxState();
        const bookmarkedPaths = Object.keys(sb.bookmarks);
        return {
            canceled: true,
            bookmarks: bookmarkedPaths,
            uncoveredFolders: getUncoveredLocalRepoFolders(bookmarkedPaths)
        };
    }
    const folderPath = path.resolve(result.filePaths[0]);
    const bookmark = (result.bookmarks && result.bookmarks[0]) || null;
    let saved = false;
    if (process.mas && bookmark) {
        saved = saveAndStartMasBookmark(folderPath, bookmark);
    } else if (!process.mas) {
        const sb = loadMasSandboxState();
        sb.bookmarks[folderPath] = '';
        saveMasSandboxState(sb);
        saved = true;
    }
    const sb = loadMasSandboxState();
    const bookmarkedPaths = Object.keys(sb.bookmarks);
    return {
        canceled: false,
        folderPath,
        hasBookmark: saved,
        bookmarks: bookmarkedPaths,
        uncoveredFolders: getUncoveredLocalRepoFolders(bookmarkedPaths)
    };
});

ipcMain.handle('mas-remove-bookmark', async (_event, folderPath) => {
    if (!folderPath) return { bookmarks: [], uncoveredFolders: [] };
    const normalized = path.resolve(folderPath);
    const stopFn = activeSecurityScopedStops.get(normalized);
    if (stopFn) {
        try { stopFn(); } catch {}
        activeSecurityScopedStops.delete(normalized);
    }
    const sb = loadMasSandboxState();
    delete sb.bookmarks[normalized];
    saveMasSandboxState(sb);
    const bookmarkedPaths = Object.keys(sb.bookmarks);
    return {
        bookmarks: bookmarkedPaths,
        uncoveredFolders: getUncoveredLocalRepoFolders(bookmarkedPaths)
    };
});

ipcMain.handle('mas-import-settings', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || undefined;
    const result = await dialog.showOpenDialog(win, {
        title: 'Import Existing Pragma-git settings.json',
        buttonLabel: 'Import',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { canceled: true };
    }
    const srcPath = result.filePaths[0];
    try {
        const raw = fs.readFileSync(srcPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { canceled: false, ok: false, error: 'Selected file is not a valid Pragma-git settings JSON object.' };
        }
        const destDir = path.join(app.getPath('home'), '.Pragma-git');
        fs.mkdirSync(destDir, { recursive: true });
        const destFile = path.join(destDir, 'settings.json');
        fs.writeFileSync(destFile, JSON.stringify(parsed, null, 2), 'utf8');
        const repoCount = Array.isArray(parsed.repos) ? parsed.repos.length : 0;
        const sb = loadMasSandboxState();
        const bookmarkedPaths = Object.keys(sb.bookmarks);
        return {
            canceled: false,
            ok: true,
            repoCount,
            bookmarks: bookmarkedPaths,
            uncoveredFolders: getUncoveredLocalRepoFolders(bookmarkedPaths)
        };
    } catch (err) {
        return {
            canceled: false,
            ok: false,
            error: err && err.message ? err.message : String(err)
        };
    }
});

ipcMain.handle('mas-open-onboarding', async () => {
    openMasOnboardingWindow();
    return true;
});

ipcMain.handle('mas-reload-main', async () => {
    const mainWin = windowRegistry.get('main_win');
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents) {
        mainWin.webContents.reload();
        return true;
    }
    return false;
});

app.whenReady().then(() => {
    // Restore persisted MAS security-scoped folder bookmarks before opening app.html
    restoreMasBookmarks();

    const pkgWin = readPackageWindowConfig();
    const mainWin = createNwCompatibleWindow('app.html', {
        id: 'main_win',
        width: pkgWin.width || 775,
        height: pkgWin.height || 148,
        min_width: pkgWin.min_width || 850,
        min_height: pkgWin.min_height || 148,
        frame: pkgWin.frame !== undefined ? pkgWin.frame : false,
        show: pkgWin.show !== undefined ? pkgWin.show : false,
        position: pkgWin.position || 'center',
        icon: pkgWin.icon || './images/icon.png'
    });

    if (isMasOnboardingEnabled()) {
        const sb = loadMasSandboxState();
        const forceTest = process.env.PRAGMA_TEST_MAS_ONBOARDING === '1';
        if (forceTest || Object.keys(sb.bookmarks).length === 0 || getConfiguredRepoCount() === 0) {
            mainWin.webContents.once('did-finish-load', () => {
                setTimeout(() => openMasOnboardingWindow(), 500);
            });
        }
    }
});

app.on('will-quit', () => {
    releaseMasBookmarks();
});

app.on('window-all-closed', () => {
    app.quit();
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        const pkgWin = readPackageWindowConfig();
        createNwCompatibleWindow('app.html', {
            id: 'main_win',
            width: pkgWin.width || 775,
            height: pkgWin.height || 148,
            min_width: pkgWin.min_width || 850,
            min_height: pkgWin.min_height || 148,
            frame: pkgWin.frame !== undefined ? pkgWin.frame : false,
            show: true,
            position: pkgWin.position || 'center',
            icon: pkgWin.icon || './images/icon.png'
        });
    }
});
