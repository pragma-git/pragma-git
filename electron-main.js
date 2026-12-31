const { app, BrowserWindow, ipcMain, screen, Menu, MenuItem, Tray, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const remoteMain = require('@electron/remote/main');

remoteMain.initialize();

// Shared globals accessible from all renderers via @electron/remote
global.CWD_INIT = __dirname;
global.__pragmaSshPool = null;
global.__pragmaShared = {
    state: null,
    localState: null,
    windows: {}
};

// Track open BrowserWindows by id and webContents.id
const windowRegistry = new Map();

function readPackageWindowConfig() {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
        return pkg.window || {};
    } catch {
        return {};
    }
}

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
        icon: options.icon ? path.resolve(__dirname, options.icon) : path.resolve(__dirname, 'images/icon.png'),
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            nodeIntegrationInSubFrames: true,
            preload: path.join(__dirname, 'nw-compat.js')
        }
    };

    if (options.position === 'center') {
        winOpts.center = true;
    }

    const win = new BrowserWindow(winOpts);
    remoteMain.enable(win.webContents);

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
        resolvedUrl = `file://${path.resolve(__dirname, filePart)}${hashPart}`;
    }

    win.loadURL(resolvedUrl);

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

ipcMain.on('nw-window-open', (event, { url, options }) => {
    const win = createNwCompatibleWindow(url, options || {});
    event.returnValue = {
        id: win.id,
        webContentsId: win.webContents.id
    };
});

ipcMain.on('nw-set-has-close-listener', (event, { windowId, hasListener }) => {
    const win = BrowserWindow.fromId(windowId);
    if (win) {
        win.__nwHasCloseListener = !!hasListener;
    }
    event.returnValue = true;
});

ipcMain.on('nw-force-close', (event, { windowId }) => {
    const win = BrowserWindow.fromId(windowId);
    if (win && !win.isDestroyed()) {
        win.__nwCloseForce = true;
        win.close();
    }
    event.returnValue = true;
});

ipcMain.on('nw-set-shared', (event, { key, value }) => {
    global.__pragmaShared[key] = value;
    event.returnValue = true;
});

ipcMain.on('nw-get-shared', (event, { key }) => {
    event.returnValue = global.__pragmaShared[key];
});

ipcMain.handle('nw-apply-state', async (_event, incomingState) => {
    const mainWin = windowRegistry.get('main_win');
    if (!mainWin || mainWin.isDestroyed() || !mainWin.webContents || !incomingState) return false;
    global.__pragmaShared.state = incomingState;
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

app.whenReady().then(() => {
    const pkgWin = readPackageWindowConfig();
    createNwCompatibleWindow('app.html', {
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
