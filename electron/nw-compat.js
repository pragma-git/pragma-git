/**
 * nw-compat.js - NW.js compatibility preload shim for Electron renderers
 *
 * Overview:
 *   This preload script is injected into every BrowserWindow created by
 *   `electron-main.js` (with `nodeIntegration: true`, `contextIsolation: false`).
 *   Its goal is to let existing NW.js HTML/JS files run with minimal changes.
 *
 *   What this file mimics:
 *     1. IPC serialization helpers (`safeCloneForIpc` / `restoreFromIpc`) that
 *        preserve Maps, Sets, and named properties attached to Arrays.
 *     2. Shared globals (`state`, allowlisted `localState`, `arguments`, cached
 *        status) synced live via recursive `Proxy` delta patches broadcast
 *        through `electron-main.js` (`nw-shared-patch` + version counters).
 *     3. `nw.Window` wrapper (`wrapBrowserWindow`) translating BrowserWindow APIs,
 *        close-event interception, and cross-window `win.window.*` calls.
 *     4. `nw.Menu`, `nw.MenuItem`, `nw.Tray`, `nw.App`, `nw.Shell`, and `nw.Screen`.
 *     5. `window.opener` proxy for child windows (local sync shims for `simpleGit`,
 *        `gitProvider`, `showWindow`, etc., plus async IPC forwarding to `main_win`).
 *     6. Node `Module._load` hook for `require('nw.gui')` and app-root-relative paths.
 *     7. DOM shims for `<input type="file" nwdirectory>` and Ctrl/Cmd+W / Ctrl/Cmd+Q.
 */
const Module = require('module');
const path = require('path');
const { ipcRenderer } = require('electron');
const remote = require('@electron/remote');

const APP_ROOT = path.resolve(__dirname, "..");
if (!global.CWD_INIT) {
    global.CWD_INIT = APP_ROOT;
}
if (!global.log) global.log = console.log;
if (!global.error) global.error = console.error;
if (!global.warn) global.warn = console.warn;

const currentBw = remote.getCurrentWindow();
const mainWinId = remote.getGlobal('__pragmaMainWinId');
const isChildWindow = !!(currentBw && mainWinId && currentBw.id !== mainWinId);

/**
 * Deep-clones an object into a plain IPC-safe structure, skipping DOM nodes,
 * functions, circular references, and Electron wrappers. Tags `Map`, `Set`,
 * and Arrays with custom named properties (e.g. `localState = []` with
 * `localState.stashMap`) so they are not lost during IPC transfer.
 *
 * Original NW.js: nw.Window.open('graph.html', opts); // shares JS objects directly
 * Electron:       ipcRenderer.sendSync('nw-set-shared', { key: 'localState', value: safeCloneForIpc(global.localState) });
 */
function safeCloneForIpc(val, seen = new WeakSet()) {
    if (val === null || val === undefined) return val;
    const t = typeof val;
    if (t === 'string' || t === 'number' || t === 'boolean') return val;
    if (t !== 'object') return undefined;
    if (seen.has(val)) return undefined;
    // Skip DOM nodes, EventEmitters, timers, and Electron wrappers
    if (typeof val.nodeType === 'number' || val === window || val === global) return undefined;
    seen.add(val);
    if (val instanceof Map) {
        const entries = [];
        for (const [k, v] of val.entries()) {
            entries.push([safeCloneForIpc(k, seen), safeCloneForIpc(v, seen)]);
        }
        return { __nwMap: true, entries };
    }
    if (val instanceof Set) {
        return { __nwSet: true, values: Array.from(val.values(), (v) => safeCloneForIpc(v, seen)) };
    }
    if (Array.isArray(val)) {
        const items = [];
        for (let i = 0; i < val.length; i++) {
            const v = safeCloneForIpc(val[i], seen);
            items.push(v === undefined ? null : v);
        }
        const namedKeys = Object.keys(val).filter((k) => String(Number(k)) !== k);
        if (namedKeys.length > 0) {
            const props = {};
            for (const k of namedKeys) {
                try {
                    const v = safeCloneForIpc(val[k], seen);
                    if (v !== undefined) props[k] = v;
                } catch {}
            }
            return { __nwArrayProps: true, items, props };
        }
        return items;
    }
    const out = {};
    for (const k of Object.keys(val)) {
        try {
            const v = safeCloneForIpc(val[k], seen);
            if (v !== undefined) out[k] = v;
        } catch {}
    }
    return out;
}

/**
 * Rebuilds `Map`, `Set`, and Arrays with named properties from tagged objects
 * produced by `safeCloneForIpc()` or `electron-main.js`'s `packForIpc()`.
 *
 * Original NW.js: const map = opener.localState.stashMap; // already a live Map
 * Electron:       global.localState = restoreFromIpc(ipcRenderer.sendSync('nw-get-shared', { key: 'localState' }));
 */
function restoreFromIpc(val) {
    if (val && typeof val === 'object') {
        if (val.__nwMap) {
            return new Map((val.entries || []).map(([k, v]) => [restoreFromIpc(k), restoreFromIpc(v)]));
        }
        if (val.__nwSet) {
            return new Set((val.values || []).map(restoreFromIpc));
        }
        if (val.__nwArrayProps) {
            const arr = (val.items || []).map(restoreFromIpc);
            if (val.props) {
                for (const k of Object.keys(val.props)) {
                    arr[k] = restoreFromIpc(val.props[k]);
                }
            }
            return arr;
        }
        if (Array.isArray(val)) return val.map(restoreFromIpc);
        const out = {};
        for (const k of Object.keys(val)) out[k] = restoreFromIpc(val[k]);
        return out;
    }
    return val;
}

/**
 * Explicit allowlist of `localState` keys that are synced across BrowserWindows
 * via `nw-shared-patch`. Keeps DOM element refs (`selectedDiv`, `pinnedDiv`,
 * `shiftSelectedDiv`) and single-file scratch keys strictly local.
 *
 * Original NW.js: All `localState.*` properties share one memory object.
 * Electron:       Only keys in SYNCED_LOCAL_STATE_KEYS are broadcast over IPC.
 */
const SYNCED_LOCAL_STATE_KEYS = new Set([
    // Theme & app info
    'dark',
    'gitVersion',
    'LATEST_RELEASE',

    // Active mode / repo / branch / commit state
    'mode',
    'droppedRepoFolder',
    'branchNumber',
    'historyHash',
    'pinnedCommit',
    'historyLength',
    'historyNumber',
    'historyString',
    'unstaged',
    'arrayTagList',
    'tagListButton',

    // Window-open flags (booleans)
    'settings',
    'graphWindow',
    'fileListWindow',
    'conflictsWindow',
    'gitattributesWindow',
    'gitCreateRemoteRepoWindow',
    'gitignoreWindow',
    'notesWindow',
    'tagListWindow',

    // Complex (Map — serialized via safeCloneForIpc / restoreFromIpc)
    'stashMap'
]);

const __nwRawRoots = { state: null, localState: null };
const __nwProxyRoots = { state: null, localState: null };
const __nwProxyCache = new WeakMap();
const __nwProxyRaw = new WeakMap();
let __nwApplyingRemotePatch = false;

function isPlainSyncableContainer(val) {
    if (!val || typeof val !== 'object') return false;
    if (typeof val.nodeType === 'number') return false;
    if (val instanceof Map || val instanceof Set || val instanceof Date || val instanceof RegExp || val instanceof Error) {
        return false;
    }
    if (val === window || val === global) return false;
    return Array.isArray(val) || Object.getPrototypeOf(val) === Object.prototype || Object.getPrototypeOf(val) === null;
}

/**
 * Wraps a plain object or array (`state` or `localState`) in a recursive `Proxy`
 * that intercepts `set` and `deleteProperty` and sends only the changed field
 * (`{ store, path, op, value }`) to `electron-main.js` for broadcast to other
 * open BrowserWindows.
 *
 * Original NW.js: state.repos[0].alias = 'foo'; // immediately visible in all windows
 * Electron:       Proxy trap sends ipcRenderer.send('nw-shared-patch', { store: 'state', path: ['repos', '0', 'alias'], op: 'set', value: 'foo' });
 */
function createSyncedProxy(target, storeName, basePath = [], allowedTopKeys = null) {
    if (!isPlainSyncableContainer(target)) return target;
    if (__nwProxyRaw.has(target)) return target;
    const raw = target;
    const cacheKeyPath = basePath.join('\0');
    let cached = __nwProxyCache.get(raw);
    if (cached && cached.__nwPathKey === cacheKeyPath && cached.__nwStore === storeName) {
        return cached;
    }

    const shouldSyncPath = (pathKeys) => {
        if (!allowedTopKeys) return true;
        return pathKeys.length > 0 && allowedTopKeys.has(String(pathKeys[0]));
    };

    const proxy = new Proxy(raw, {
        get(t, prop, receiver) {
            if (prop === '__nwIsSyncedProxy') return true;
            if (prop === '__nwRawTarget') return t;
            if (prop === '__nwPathKey') return cacheKeyPath;
            if (prop === '__nwStore') return storeName;
            const val = Reflect.get(t, prop, receiver);
            if (typeof prop === 'symbol') return val;
            const nextPath = basePath.concat(String(prop));
            if (shouldSyncPath(nextPath) && isPlainSyncableContainer(val)) {
                return createSyncedProxy(val, storeName, nextPath, allowedTopKeys);
            }
            return val;
        },
        set(t, prop, value, receiver) {
            const unwrapped = (value && value.__nwIsSyncedProxy) ? value.__nwRawTarget : value;
            const ok = Reflect.set(t, prop, unwrapped, receiver);
            if (ok && !__nwApplyingRemotePatch && typeof prop !== 'symbol') {
                // Skip redundant array length updates when assigning past end
                if (Array.isArray(t) && prop === 'length') return ok;
                const nextPath = basePath.concat(String(prop));
                if (shouldSyncPath(nextPath)) {
                    const cloned = safeCloneForIpc(unwrapped);
                    if (cloned !== undefined || unwrapped === undefined) {
                        try {
                            ipcRenderer.send('nw-shared-patch', {
                                store: storeName,
                                path: nextPath,
                                op: 'set',
                                value: cloned
                            });
                        } catch {}
                    }
                }
            }
            return ok;
        },
        deleteProperty(t, prop) {
            const ok = Reflect.deleteProperty(t, prop);
            if (ok && !__nwApplyingRemotePatch && typeof prop !== 'symbol') {
                const nextPath = basePath.concat(String(prop));
                if (shouldSyncPath(nextPath)) {
                    try {
                        ipcRenderer.send('nw-shared-patch', {
                            store: storeName,
                            path: nextPath,
                            op: 'delete'
                        });
                    } catch {}
                }
            }
            return ok;
        }
    });

    __nwProxyCache.set(raw, proxy);
    __nwProxyRaw.set(proxy, raw);
    return proxy;
}

/**
 * Installs a getter/setter on `global` for `state` or `localState` so that any
 * assignment (`var state = ...` or `localState = []`) is automatically wrapped
 * in `createSyncedProxy()`. Incoming patches from Main are applied directly to
 * `__nwRawRoots[storeName]` so they never echo back.
 *
 * Original NW.js: var state = {}; var localState = [];
 * Electron:       installSyncedGlobal('state'); installSyncedGlobal('localState', SYNCED_LOCAL_STATE_KEYS);
 */
function installSyncedGlobal(storeName, allowedTopKeys = null) {
    Object.defineProperty(global, storeName, {
        configurable: true,
        enumerable: true,
        get() {
            return __nwProxyRoots[storeName];
        },
        set(val) {
            if (isPlainSyncableContainer(val)) {
                const raw = val.__nwIsSyncedProxy ? val.__nwRawTarget : val;
                __nwRawRoots[storeName] = raw;
                __nwProxyRoots[storeName] = createSyncedProxy(raw, storeName, [], allowedTopKeys);
            } else {
                __nwRawRoots[storeName] = val;
                __nwProxyRoots[storeName] = val;
            }
        }
    });
}

ipcRenderer.on('nw-shared-patch', (_event, payload) => {
    if (!payload) return;
    const { store, path: pathKeys, op, value } = payload;
    const root = __nwRawRoots[store];
    if (!root || typeof root !== 'object' || !Array.isArray(pathKeys) || pathKeys.length === 0) return;

    __nwApplyingRemotePatch = true;
    try {
        let cur = root;
        for (let i = 0; i < pathKeys.length - 1; i++) {
            const key = pathKeys[i];
            if (cur[key] === undefined || cur[key] === null || typeof cur[key] !== 'object') {
                if (op === 'delete') return;
                cur[key] = {};
            }
            cur = cur[key];
        }
        const lastKey = pathKeys[pathKeys.length - 1];
        if (op === 'delete') {
            delete cur[lastKey];
        } else {
            cur[lastKey] = restoreFromIpc(value);
        }
    } finally {
        __nwApplyingRemotePatch = false;
    }
});

installSyncedGlobal('state', null);
installSyncedGlobal('localState', SYNCED_LOCAL_STATE_KEYS);

// In child windows, hydrate global.state, global.localState, and global.arguments from Main's snapshot
if (isChildWindow) {
    try {
        global.state = restoreFromIpc(ipcRenderer.sendSync('nw-get-shared', { key: 'state' }));
        global.localState = restoreFromIpc(ipcRenderer.sendSync('nw-get-shared', { key: 'localState' }));
        global.arguments = restoreFromIpc(ipcRenderer.sendSync('nw-get-shared', { key: 'arguments' })) || [];
    } catch {}
} else {
    // Keep main_win's cachedRemoteOrigins & cachedBranchList.remoteRepos synced to Main
    setInterval(() => {
        try {
            if (window.cachedRemoteOrigins && window.cachedRemoteOrigins.isActiveRemote) {
                ipcRenderer.sendSync('nw-set-shared', {
                    key: 'cachedRemoteOrigins',
                    value: safeCloneForIpc(window.cachedRemoteOrigins)
                });
            }
            if (window.cachedBranchList && window.cachedBranchList.remoteRepos) {
                ipcRenderer.sendSync('nw-set-shared', {
                    key: 'cachedRemoteRepos',
                    value: safeCloneForIpc(window.cachedBranchList.remoteRepos)
                });
            }
        } catch {}
    }, 1500);
}

/**
 * Wraps an Electron `BrowserWindow` instance in an object matching the `nw.Window`
 * API (position/size getters & setters, show/hide/close, devTools, `eval`, event
 * listeners, and `win.window` cross-window proxy for remote calls).
 *
 * Note on `isSelf`: close interception (`win.on('close', ...)`) is only enabled
 * when a window attaches a close listener to itself (`isSelf === true`), so
 * listeners attached by `app.js` onto child windows do not block closing.
 *
 * Original NW.js: const win = nw.Window.get(); win.resizeTo(900, 600);
 * Electron:       const win = wrapBrowserWindow(remote.getCurrentWindow(), true); win.resizeTo(900, 600);
 */
function wrapBrowserWindow(bw, isSelf = false) {
    if (!bw) return null;
    if (bw.__nwWrapper) return bw.__nwWrapper;

    const closeHandlers = [];

    if (isSelf) {
        ipcRenderer.on('nw-window-close-request', () => {
            if (closeHandlers.length === 0) {
                ipcRenderer.sendSync('nw-force-close', { windowId: bw.id });
                return;
            }
            for (const fn of closeHandlers) {
                try {
                    fn.call(wrapper, undefined);
                } catch (err) {
                    console.error('[nw-compat] close handler error:', err);
                }
            }
        });
    }

    const remoteWindowProxy = isSelf
        ? window
        : new Proxy({}, {
              get(_target, prop) {
                  if (prop === 'then') return undefined;
                  if (prop === 'location') {
                      return {
                          reload: () => bw.webContents && !bw.isDestroyed() && bw.webContents.reload()
                      };
                  }
                  if (prop === 'document') {
                      const runInRemote = (code) => {
                          if (!bw || bw.isDestroyed() || !bw.webContents) return;
                          bw.webContents.executeJavaScript(code).catch(() => {});
                      };
                      return {
                          __nwRemoteDocument: true,
                          get title() {
                              return bw && !bw.isDestroyed() ? bw.getTitle() : '';
                          },
                          addEventListener: () => {},
                          removeEventListener: () => {},
                          getElementById: () => null,
                          body: {
                              classList: {
                                  add: (cls) => {
                                      const c = JSON.stringify(cls);
                                      runInRemote(`document.body && document.body.classList.add(${c})`);
                                      if (cls === 'dark' || cls === 'light') {
                                          runInRemote(`(function(){var f=document.getElementById('iframe');if(f&&f.contentWindow&&f.contentWindow.document&&f.contentWindow.document.body){f.contentWindow.document.body.classList.add(${c});}})()`);
                                      }
                                  },
                                  remove: (cls) => {
                                      const c = JSON.stringify(cls);
                                      runInRemote(`document.body && document.body.classList.remove(${c})`);
                                      if (cls === 'dark' || cls === 'light') {
                                          runInRemote(`(function(){var f=document.getElementById('iframe');if(f&&f.contentWindow&&f.contentWindow.document&&f.contentWindow.document.body){f.contentWindow.document.body.classList.remove(${c});}})()`);
                                      }
                                  },
                                  contains: () => false
                              },
                              style: new Proxy({}, {
                                  set(_t, styleProp, styleVal) {
                                      runInRemote(`document.body && (document.body.style[${JSON.stringify(String(styleProp))}] = ${JSON.stringify(String(styleVal))})`);
                                      return true;
                                  }
                              })
                          },
                          documentElement: {
                              style: {
                                  setProperty: (k, v) => runInRemote(`document.documentElement && document.documentElement.style.setProperty(${JSON.stringify(k)}, ${JSON.stringify(String(v))})`)
                              }
                          }
                      };
                  }
                  // Return an async invoker for fire-and-forget cross-window function calls
                  return (...args) => {
                      if (!bw || bw.isDestroyed() || !bw.webContents) return;
                      const serializedArgs = args.map((a) => {
                          if (a && a.__nwRemoteDocument) return 'document';
                          try { return JSON.stringify(a); } catch { return 'undefined'; }
                      }).join(',');
                      const code = `(function(){ if (typeof window[${JSON.stringify(String(prop))}] === 'function') { return window[${JSON.stringify(String(prop))}](${serializedArgs}); } })()`;
                      return bw.webContents.executeJavaScript(code).catch((err) => {
                          console.warn(`[nw-compat] remote call window.${String(prop)} failed:`, err);
                      });
                  };
              }
          });

    const wrapper = {
        _bw: bw,
        get window() {
            return isSelf ? window : remoteWindowProxy;
        },
        get x() {
            return bw.isDestroyed() ? 0 : bw.getPosition()[0];
        },
        set x(val) {
            if (!bw.isDestroyed()) bw.setPosition(Math.round(val), bw.getPosition()[1]);
        },
        get y() {
            return bw.isDestroyed() ? 0 : bw.getPosition()[1];
        },
        set y(val) {
            if (!bw.isDestroyed()) bw.setPosition(bw.getPosition()[0], Math.round(val));
        },
        get width() {
            return bw.isDestroyed() ? 0 : bw.getSize()[0];
        },
        set width(val) {
            if (!bw.isDestroyed()) bw.setSize(Math.round(val), bw.getSize()[1]);
        },
        get height() {
            return bw.isDestroyed() ? 0 : bw.getSize()[1];
        },
        set height(val) {
            if (!bw.isDestroyed()) bw.setSize(bw.getSize()[0], Math.round(val));
        },
        get title() {
            return bw.isDestroyed() ? '' : bw.getTitle();
        },
        set title(val) {
            if (!bw.isDestroyed()) bw.setTitle(String(val));
        },
        get menu() {
            return bw.__nwMenu || null;
        },
        set menu(nwMenu) {
            bw.__nwMenu = nwMenu;
            if (process.platform === 'darwin' && nwMenu && nwMenu._menu) {
                remote.Menu.setApplicationMenu(nwMenu._menu);
            } else if (!bw.isDestroyed() && nwMenu && nwMenu._menu) {
                bw.setMenu(nwMenu._menu);
            }
        },
        show(isShow = true) {
            if (bw.isDestroyed()) return;
            if (isShow) bw.show();
            else bw.hide();
        },
        hide() {
            if (!bw.isDestroyed()) bw.hide();
        },
        focus() {
            if (!bw.isDestroyed()) bw.focus();
        },
        blur() {
            if (!bw.isDestroyed()) bw.blur();
        },
        minimize() {
            if (!bw.isDestroyed()) bw.minimize();
        },
        maximize() {
            if (!bw.isDestroyed()) bw.maximize();
        },
        unmaximize() {
            if (!bw.isDestroyed()) bw.unmaximize();
        },
        restore() {
            if (!bw.isDestroyed()) bw.restore();
        },
        close(force = false) {
            if (bw.isDestroyed()) return;
            if (force) {
                ipcRenderer.sendSync('nw-force-close', { windowId: bw.id });
            } else {
                bw.close();
            }
        },
        resizeTo(w, h) {
            if (!bw.isDestroyed()) bw.setSize(Math.round(w), Math.round(h));
        },
        resizeBy(dw, dh) {
            if (!bw.isDestroyed()) {
                const [w, h] = bw.getSize();
                bw.setSize(Math.round(w + dw), Math.round(h + dh));
            }
        },
        moveTo(x, y) {
            if (!bw.isDestroyed()) bw.setPosition(Math.round(x), Math.round(y));
        },
        moveBy(dx, dy) {
            if (!bw.isDestroyed()) {
                const [x, y] = bw.getPosition();
                bw.setPosition(Math.round(x + dx), Math.round(y + dy));
            }
        },
        setMinimumSize(w, h) {
            if (!bw.isDestroyed()) bw.setMinimumSize(Math.round(w), Math.round(h));
        },
        setMaximumSize(w, h) {
            if (!bw.isDestroyed()) bw.setMaximumSize(Math.round(w), Math.round(h));
        },
        setResizable(flag) {
            if (!bw.isDestroyed()) bw.setResizable(!!flag);
        },
        setAlwaysOnTop(flag) {
            if (!bw.isDestroyed()) bw.setAlwaysOnTop(!!flag);
        },
        canSetVisibleOnAllWorkspaces() {
            return process.platform === 'darwin';
        },
        setVisibleOnAllWorkspaces(flag) {
            if (!bw.isDestroyed() && typeof bw.setVisibleOnAllWorkspaces === 'function') {
                bw.setVisibleOnAllWorkspaces(!!flag);
            }
        },
        showDevTools(_iframe, cb) {
            if (!bw.isDestroyed() && bw.webContents) {
                bw.webContents.openDevTools({ mode: 'detach' });
                if (typeof cb === 'function') cb();
            }
        },
        closeDevTools() {
            if (!bw.isDestroyed() && bw.webContents) {
                bw.webContents.closeDevTools();
            }
        },
        eval(_frame, script) {
            if (!bw.isDestroyed() && bw.webContents) {
                return bw.webContents.executeJavaScript(script);
            }
        },
        on(event, fn) {
            if (typeof fn !== 'function') return;
            if (event === 'close' && isSelf) {
                closeHandlers.push(fn);
                ipcRenderer.sendSync('nw-set-has-close-listener', { windowId: bw.id, hasListener: true });
                return;
            }
            if (event === 'loaded') {
                if (bw.webContents && !bw.webContents.isLoading()) {
                    setTimeout(() => fn.call(wrapper), 0);
                } else if (bw.webContents) {
                    bw.webContents.once('did-finish-load', () => fn.call(wrapper));
                }
                return;
            }
            if (!bw.isDestroyed()) {
                bw.on(event, (...args) => {
                    if ((event === 'focus' || event === 'blur') && !document.body) {
                        window.addEventListener('DOMContentLoaded', () => fn.apply(wrapper, args), { once: true });
                        return;
                    }
                    fn.apply(wrapper, args);
                });
            }
        },
        once(event, fn) {
            if (typeof fn !== 'function') return;
            if (event === 'loaded') {
                if (bw.webContents && !bw.webContents.isLoading()) {
                    setTimeout(() => fn.call(wrapper), 0);
                } else if (bw.webContents) {
                    bw.webContents.once('did-finish-load', () => fn.call(wrapper));
                }
                return;
            }
            if (!bw.isDestroyed()) {
                bw.once(event, (...args) => fn.apply(wrapper, args));
            }
        },
        removeAllListeners(event) {
            if (event === 'close') {
                closeHandlers.length = 0;
                ipcRenderer.sendSync('nw-set-has-close-listener', { windowId: bw.id, hasListener: false });
            } else if (!bw.isDestroyed()) {
                bw.removeAllListeners(event);
            }
        }
    };

    bw.__nwWrapper = wrapper;
    return wrapper;
}

/**
 * Wraps an NW.js-style menu item definition into an object backed by Electron
 * `MenuItem` options, keeping `label`, `enabled`, and `checked` mutable.
 *
 * Original NW.js: const item = new nw.MenuItem({ label: 'Open', click: () => {} });
 * Electron:       const item = new NwMenuItem({ label: 'Open', click: () => {} }); // exposed as nw.MenuItem
 */
class NwMenuItem {
    constructor(options = {}) {
        this._options = options;
        const clickFn = options.click;
        const hasSubmenu = Boolean(options.submenu && options.submenu._menu);
        this._electronOpts = {
            label: options.label || '',
            type: hasSubmenu ? 'submenu' : (options.type || 'normal'),
            checked: options.checked,
            enabled: options.enabled !== undefined ? options.enabled : true,
            submenu: hasSubmenu ? options.submenu._menu : undefined,
            click: (!hasSubmenu && clickFn) ? () => clickFn.call(this) : undefined
        };
        if (options.icon) {
            try {
                const img = remote.nativeImage.createFromPath(path.resolve(APP_ROOT, options.icon));
                this._electronOpts.icon = (img && !img.isEmpty())
                    ? img.resize({ width: 16, height: 16 })
                    : img;
            } catch {}
        }
    }
    get label() { return this._options.label; }
    set label(v) { this._options.label = v; this._electronOpts.label = v; }
    get enabled() { return this._electronOpts.enabled; }
    set enabled(v) { this._electronOpts.enabled = !!v; }
    get checked() { return this._electronOpts.checked; }
    set checked(v) { this._electronOpts.checked = !!v; }
}

/**
 * Wraps Electron's `Menu` to match `nw.Menu` (including `_items` array tracking,
 * `append`/`insert`/`remove`/`removeAt`, `popup(x, y)`, and `createMacBuiltin()`).
 *
 * Original NW.js: const menu = new nw.Menu({ type: 'menubar' }); menu.createMacBuiltin('Pragma-git');
 * Electron:       const menu = new NwMenu({ type: 'menubar' }); menu.createMacBuiltin('Pragma-git'); // exposed as nw.Menu
 */
class NwMenu {
    constructor(options = {}) {
        this._items = [];
        this._options = options;
        this._menu = new remote.Menu();
    }
    get items() {
        return this._items;
    }
    append(item) {
        this._items.push(item);
        this._menu.append(new remote.MenuItem(item._electronOpts));
    }
    insert(item, i) {
        this._items.splice(i, 0, item);
        this._menu.insert(i, new remote.MenuItem(item._electronOpts));
    }
    remove(item) {
        const idx = this._items.indexOf(item);
        if (idx >= 0) this.removeAt(idx);
    }
    removeAt(i) {
        this._items.splice(i, 1);
        const rebuilt = new remote.Menu();
        for (const it of this._items) rebuilt.append(new remote.MenuItem(it._electronOpts));
        this._menu = rebuilt;
    }
    popup(x, y) {
        const bw = remote.getCurrentWindow();
        if (typeof x === 'number' && typeof y === 'number') {
            this._menu.popup({ window: bw, x: Math.round(x), y: Math.round(y) });
        } else {
            this._menu.popup({ window: bw });
        }
    }
    createMacBuiltin(appName = 'Pragma-git', opts = {}) {
        if (process.platform !== 'darwin') return;
        const template = [
            {
                label: appName,
                submenu: [
                    { role: 'about' },
                    { type: 'separator' },
                    { role: 'services' },
                    { type: 'separator' },
                    { role: 'hide' },
                    { role: 'hideOthers' },
                    { role: 'unhide' },
                    { type: 'separator' },
                    { role: 'quit' }
                ]
            }
        ];
        if (!opts.hideEdit) {
            template.push({
                label: 'Edit',
                submenu: [
                    { role: 'undo' },
                    { role: 'redo' },
                    { type: 'separator' },
                    { role: 'cut' },
                    { role: 'copy' },
                    { role: 'paste' },
                    { role: 'selectAll' }
                ]
            });
        }
        if (!opts.hideWindow) {
            template.push({
                label: 'Window',
                role: 'windowMenu'
            });
        }
        const appMenu = remote.Menu.buildFromTemplate(template);
        for (const item of appMenu.items) {
            this._menu.append(item);
            const wrappedItem = new NwMenuItem({ label: item.label });
            wrappedItem._rawItem = item;
            this._items.push(wrappedItem);
        }
    }
}

/**
 * Wraps Electron's `Tray` to match `nw.Tray` (icon resolution against APP_ROOT,
 * context menu setter, tooltip setter, event forwarding, and `remove()`).
 *
 * Original NW.js: const tray = new nw.Tray({ icon: 'images/iconx32.png' }); tray.menu = menu;
 * Electron:       const tray = new NwTray({ icon: 'images/iconx32.png' }); tray.menu = menu; // exposed as nw.Tray
 */
class NwTray {
    constructor(options = {}) {
        const iconPath = options.icon ? path.resolve(APP_ROOT, options.icon) : path.resolve(APP_ROOT, 'images/iconx32.png');
        this._tray = new remote.Tray(iconPath);
        this._menu = null;
    }
    set menu(nwMenu) {
        this._menu = nwMenu;
        if (nwMenu && nwMenu._menu) {
            this._tray.setContextMenu(nwMenu._menu);
        }
    }
    get menu() { return this._menu; }
    set tooltip(t) { this._tray.setToolTip(String(t)); }
    on(evt, fn) { this._tray.on(evt, fn); }
    remove() { this._tray.destroy(); }
}

/**
 * Emulates the `nw` / `require('nw.gui')` namespace (`App`, `Shell`, `Screen`,
 * `Menu`, `MenuItem`, `Tray`, and `Window`) by delegating to Electron and
 * `@electron/remote` APIs.
 *
 * Original NW.js: const gui = require('nw.gui'); gui.Shell.openExternal(url);
 * Electron:       nwCompat.Shell.openExternal(url); // returned by hooked require('nw.gui') and window.nw
 */
const nwCompat = {
    __dirname: APP_ROOT,
    App: {
        get dataPath() {
            return remote.app.getPath('userData');
        },
        get argv() {
            return remote.process.argv.slice(1);
        },
        quit() {
            remote.app.quit();
        }
    },
    Shell: {
        openExternal(url) {
            return remote.shell.openExternal(url);
        },
        openItem(itemPath) {
            return remote.shell.openPath(itemPath);
        },
        showItemInFolder(itemPath) {
            return remote.shell.showItemInFolder(itemPath);
        }
    },
    Screen: {
        Init() {},
        get screens() {
            return remote.screen.getAllDisplays().map((d) => ({
                id: d.id,
                bounds: d.bounds,
                work_area: d.workArea,
                scaleFactor: d.scaleFactor
            }));
        }
    },
    Menu: NwMenu,
    MenuItem: NwMenuItem,
    Tray: NwTray,
    Window: {
        getAll(cb) {
            const run = () => {
                const currentId = remote.getCurrentWindow().id;
                const list = remote.BrowserWindow.getAllWindows().map((bw) => wrapBrowserWindow(bw, bw.id === currentId));
                if (typeof cb === 'function') cb(list);
                return list;
            };
            if (typeof cb === 'function' && !document.body) {
                window.addEventListener('DOMContentLoaded', run, { once: true });
                return [];
            }
            return run();
        },
        get(domWin) {
            if (domWin && domWin !== window) {
                // Best-effort lookup by title or fallback to current
                return wrapBrowserWindow(remote.getCurrentWindow(), true);
            }
            return wrapBrowserWindow(remote.getCurrentWindow(), true);
        },
        open(url, options = {}, callback) {
            try {
                if (global.state) ipcRenderer.sendSync('nw-set-shared', { key: 'state', value: safeCloneForIpc(global.state) });
                if (global.localState) ipcRenderer.sendSync('nw-set-shared', { key: 'localState', value: safeCloneForIpc(global.localState) });
                if (global.arguments !== undefined) ipcRenderer.sendSync('nw-set-shared', { key: 'arguments', value: safeCloneForIpc(global.arguments) });
                if (typeof window.cachedRemoteOrigins !== 'undefined') {
                    ipcRenderer.sendSync('nw-set-shared', { key: 'cachedRemoteOrigins', value: safeCloneForIpc(window.cachedRemoteOrigins) });
                }
                const repoEl = document.getElementById('top-titlebar-repo-text');
                const branchEl = document.getElementById('top-titlebar-branch-text');
                if (repoEl || branchEl) {
                    ipcRenderer.sendSync('nw-set-shared', {
                        key: 'titlebarText',
                        value: {
                            'top-titlebar-repo-text': repoEl ? repoEl.innerText : '',
                            'top-titlebar-branch-text': branchEl ? branchEl.innerText : ''
                        }
                    });
                }
            } catch {}
            const { id } = ipcRenderer.sendSync('nw-window-open', { url, options });
            const bw = remote.BrowserWindow.fromId(id);
            const wrapped = wrapBrowserWindow(bw, false);
            if (typeof callback === 'function') {
                if (bw && bw.webContents) {
                    bw.webContents.once('did-finish-load', () => callback(wrapped));
                } else {
                    callback(wrapped);
                }
            }
            return wrapped;
        }
    }
};

// Expose globally like NW.js
window.nw = nwCompat;
global.nw = nwCompat;

// Provide window.opener proxy for child windows so opener.simpleGit, opener.gitShowHistorical, etc. work
if (!window.opener && isChildWindow) {
    /**
     * Creates a `simple-git` instance inside a child window using the same dev/OS
     * gitconfig template and SSH URL handling that `app.js` uses in `main_win`,
     * so `opener.simpleGit(pwd)` returns a real, usable `simple-git` object.
     *
     * Original NW.js: const git = opener.simpleGit(repoPath);
     * Electron:       const git = createChildSimpleGit(repoPath); // returned by window.opener proxy
     */
    const createChildSimpleGit = (pwd) => {
        const simpleGitDefault = require(path.join(APP_ROOT, 'lib/simpleGitWithRetry'));
        const os = require('os');
        const fsLocal = require('fs');
        const devCfg = path.join(os.homedir(), '.Pragma-git', 'pragma-git-config-dev');
        const plat = process.platform === 'darwin' ? 'mac' : (process.platform === 'win32' ? 'win' : 'linux');
        const defaultCfg = path.join(APP_ROOT, 'gitconfigs', 'pragma-git-config_' + plat);
        const cfgFile = fsLocal.existsSync(devCfg) ? devCfg : defaultCfg;

        if (pwd === undefined) {
            return simpleGitDefault({ config: ['include.path=' + cfgFile] });
        }
        if (typeof pwd === 'string' && pwd.startsWith('ssh:')) {
            return simpleGitDefault({
                baseDir: process.cwd(),
                sshUrl: pwd,
                config: [`include.path=${cfgFile}`, `SSHURL=${pwd}`]
            });
        }
        return simpleGitDefault(pwd, { config: ['include.path=' + cfgFile] });
    };
    createChildSimpleGit.resolveBundledGitToolchain = () => {
        const simpleGitDefault = require(path.join(APP_ROOT, 'lib/simpleGitWithRetry'));
        return typeof simpleGitDefault.resolveBundledGitToolchain === 'function'
            ? simpleGitDefault.resolveBundledGitToolchain()
            : null;
    };

    /**
     * Emulates `window.opener` inside child windows. Provides synchronous local
     * implementations for objects/helpers that cannot cross IPC (like `simpleGit`,
     * `gitProvider`, `showWindow`, `getSensibleWindowSize`), mirrors cached status
     * from Main, and forwards all other calls asynchronously to `main_win` via
     * `ipcRenderer.invoke('nw-opener-call', ...)`.
     *
     * Original NW.js: await opener.saveSettings(); // direct call into main_win
     * Electron:       window.opener.saveSettings(); // syncs state, then invokes IPC on main_win (returns Promise)
     */
    window.opener = new Proxy({}, {
        get(_target, prop) {
            if (prop === 'simpleGit' || prop === 'simpleGitLog') {
                return createChildSimpleGit;
            }
            if (prop === 'gitProvider') {
                return async (giturl, initialize = true) => {
                    const General_git_rest_api = require(path.join(APP_ROOT, 'apis_github_and_others/general_git_rest_api.js'));
                    let provider;
                    if (initialize) {
                        const creds = await ipcRenderer.invoke('nw-opener-call', { method: 'getCredential', args: [giturl] });
                        const TOKEN = creds ? creds.password : undefined;
                        const username = creds ? creds.username : undefined;
                        provider = new General_git_rest_api(giturl, username, TOKEN);
                        await provider.initialize(initialize);
                    } else {
                        await General_git_rest_api.detectProvider(giturl);
                        provider = new General_git_rest_api(giturl);
                    }
                    return provider;
                };
            }
            if (prop === 'state') return global.state;
            if (prop === 'localState') return global.localState;
            if (prop === 'cachedRemoteOrigins') {
                return restoreFromIpc(ipcRenderer.sendSync('nw-get-shared', { key: 'cachedRemoteOrigins' })) || {};
            }
            if (prop === 'cachedBranchList') {
                return {
                    get remoteRepos() {
                        return restoreFromIpc(ipcRenderer.sendSync('nw-get-shared', { key: 'cachedRemoteRepos' })) || { fetch: { names: [], URLs: [] }, push: { names: [], URLs: [] } };
                    }
                };
            }
            if (prop === 'STARTDIR') return process.cwd();
            if (prop === 'CWD_INIT') return global.CWD_INIT || APP_ROOT;
            if (prop === 'window') {
                return {
                    document: {
                        getElementById: (id) => {
                            const tb = ipcRenderer.sendSync('nw-get-shared', { key: 'titlebarText' }) || {};
                            return { innerText: tb[id] || '', value: tb[id] || '', style: {} };
                        }
                    }
                };
            }
            if (prop === 'win') {
                return {
                    reload: () => ipcRenderer.invoke('nw-opener-call', { method: '__nwReloadMain', args: [] })
                };
            }
            if (prop === 'showWindow') {
                return (targetWin) => {
                    const w = (targetWin && typeof targetWin.show === 'function') ? targetWin : nwCompat.Window.get();
                    if (w) {
                        w.show();
                        w.focus();
                    }
                };
            }
            if (prop === 'getSensibleWindowSize') {
                return (desiredW = 1000, desiredH = 800) => {
                    try {
                        const displays = remote.screen.getAllDisplays();
                        const area = (displays && displays[0] && displays[0].workArea) || { width: 1440, height: 900 };
                        return {
                            width: Math.min(desiredW, Math.round(area.width * 0.9)),
                            height: Math.min(desiredH, Math.round(area.height * 0.9))
                        };
                    } catch {
                        return { width: desiredW, height: desiredH };
                    }
                };
            }
            if (prop === 'registerDefaultBranch') {
                return async (doc) => {
                    try {
                        const targetDoc = doc || document;
                        const el = targetDoc.getElementById('defaultBranchName');
                        if (!el || !global.state || !global.state.repos) return;
                        const folder = global.state.repos[global.state.repoNumber].localFolder;
                        const defBranch = await createChildSimpleGit(folder).getConfig('init.defaultBranch');
                        el.innerHTML = (defBranch && defBranch.value) ? defBranch.value : 'master';
                    } catch {}
                };
            }
            if (prop === 'then') return undefined;
            /**
             * Unpacks IPC-serialized return values from `nw-opener-call`, restoring custom
             * named properties attached to Arrays (`__nwArrayProps`).
             *
             * Original NW.js: const rows = await opener.gitShowHistorical(...); // Array with extra props
             * Electron:       ipcRenderer.invoke('nw-opener-call', ...).then(unpackFromIpc);
             */
            const unpackFromIpc = (val) => {
                if (val && typeof val === 'object') {
                    if (val.__nwArrayProps) {
                        const arr = (val.items || []).map(unpackFromIpc);
                        if (val.props) {
                            for (const k of Object.keys(val.props)) {
                                arr[k] = unpackFromIpc(val.props[k]);
                            }
                        }
                        return arr;
                    }
                    if (Array.isArray(val)) return val.map(unpackFromIpc);
                    const out = {};
                    for (const k of Object.keys(val)) out[k] = unpackFromIpc(val[k]);
                    return out;
                }
                return val;
            };
            return (...args) => {
                const methodName = String(prop);
                const safeArgs = args.map((a) => {
                    if (a === undefined || a === null) return a;
                    const t = typeof a;
                    if (t === 'string' || t === 'number' || t === 'boolean') return a;
                    try { return JSON.parse(JSON.stringify(a)); } catch { return null; }
                });
                const shouldSyncState = methodName === 'updateWithNewSettings' || methodName === 'saveSettings';
                if (shouldSyncState && global.state) {
                    return ipcRenderer.invoke('nw-apply-state', safeCloneForIpc(global.state))
                        .then(() => ipcRenderer.invoke('nw-opener-call', { method: methodName, args: safeArgs }))
                        .then(unpackFromIpc);
                }
                return ipcRenderer.invoke('nw-opener-call', { method: methodName, args: safeArgs }).then(unpackFromIpc);
            };
        }
    });
}

// Hook require('nw.gui') and root-relative requires (NW.js puts APP_ROOT on module search path)
const fs = require('fs');
const originalLoad = Module._load;
/**
 * Hooks Node's `Module._load` to:
 *   1. Intercept `require('nw.gui')` and return `nwCompat`.
 *   2. Fall back to `APP_ROOT` for bare module paths (since NW.js puts the app
 *      root directory on the module search path, whereas Electron does not).
 *
 * Original NW.js: const gui = require('nw.gui'); const s = require('lib/simpleGitWithRetry');
 * Electron:       Module._load returns nwCompat / APP_ROOT/lib/simpleGitWithRetry seamlessly
 */
Module._load = function (request, parent, isMain) {
    if (request === 'nw.gui') {
        return nwCompat;
    }
    try {
        return originalLoad.apply(this, arguments);
    } catch (err) {
        if (
            err &&
            err.code === 'MODULE_NOT_FOUND' &&
            typeof request === 'string' &&
            !request.startsWith('/') &&
            !request.startsWith('../')
        ) {
            const candidate = path.join(APP_ROOT, request);
            if (fs.existsSync(candidate) || fs.existsSync(candidate + '.js') || fs.existsSync(path.join(candidate, 'index.js'))) {
                return originalLoad.call(this, candidate, parent, isMain);
            }
        }
        throw err;
    }
};

/**
 * Emulates NW.js-specific DOM behaviors after the document loads:
 *   - Ctrl/Cmd+W closes child windows; Ctrl/Cmd+Q is blocked inside child windows.
 *   - `<input type="file" nwdirectory>` opens Electron's native folder picker and
 *     defines `value` / `files` getters before dispatching a `change` event.
 *
 * Original NW.js: <input type="file" nwdirectory onchange="handleFolder(this.value)">
 * Electron:       Click intercepted -> remote.dialog.showOpenDialogSync({ properties: ['openDirectory'] })
 */
window.addEventListener('DOMContentLoaded', () => {
    // In Electron with nodeIntegration:true, find-in-nw.js's UMD wrapper assigns
    // findAndReplaceDOMText to module.exports instead of window.findAndReplaceDOMText.
    // Evaluate only the UMD part with a local module object so window.findAndReplaceDOMText is always defined.
    if (typeof window.findAndReplaceDOMText !== 'function') {
        try {
            const fsLocal = require('fs');
            const findInNwFile = path.join(APP_ROOT, 'node_modules', 'findinnw', 'dist', 'find-in-nw.js');
            if (fsLocal.existsSync(findInNwFile)) {
                const src = fsLocal.readFileSync(findInNwFile, 'utf8');
                const splitIdx = src.indexOf('const findInNw=');
                if (splitIdx > 0) {
                    const fakeModule = { exports: {} };
                    new Function('module', 'exports', 'define', 'document', 'window', src.slice(0, splitIdx))(
                        fakeModule, fakeModule.exports, undefined, document, window
                    );
                    if (typeof fakeModule.exports === 'function') {
                        window.findAndReplaceDOMText = fakeModule.exports;
                    }
                }
            }
        } catch (err) {
            console.warn('[nw-compat] Failed to expose window.findAndReplaceDOMText:', err);
        }
    }
    if (isChildWindow) {
        document.addEventListener('keydown', (evt) => {
            if ((evt.ctrlKey || evt.metaKey) && evt.keyCode === 87) {
                nwCompat.Window.get().close();
            }
            if ((evt.ctrlKey || evt.metaKey) && evt.keyCode === 81) {
                evt.preventDefault();
            }
        });
    }
    document.addEventListener('click', (e) => {
        const target = e.target;
        if (target && target.tagName === 'INPUT' && target.type === 'file' && target.hasAttribute('nwdirectory')) {
            e.preventDefault();
            e.stopPropagation();
            const applyChosenFolder = (folderPath) => {
                try {
                    Object.defineProperty(target, 'value', {
                        configurable: true,
                        get: () => folderPath
                    });
                    Object.defineProperty(target, 'files', {
                        configurable: true,
                        get: () => [{ path: folderPath, name: path.basename(folderPath) }]
                    });
                } catch {}
                target.dispatchEvent(new Event('change', { bubbles: true }));
            };

            if (process.mas) {
                remote.dialog.showOpenDialog(remote.getCurrentWindow(), {
                    properties: ['openDirectory'],
                    securityScopedBookmarks: true
                }).then((result) => {
                    if (!result || result.canceled || !result.filePaths || result.filePaths.length === 0) return;
                    const folderPath = result.filePaths[0];
                    const bookmark = (result.bookmarks && result.bookmarks[0]) || null;
                    if (bookmark) {
                        ipcRenderer.invoke('mas-save-bookmark', { folderPath, bookmark })
                            .catch(() => {})
                            .finally(() => applyChosenFolder(folderPath));
                    } else {
                        applyChosenFolder(folderPath);
                    }
                }).catch((err) => {
                    console.warn('[nw-compat] MAS folder picker failed:', err);
                });
            } else {
                const chosen = remote.dialog.showOpenDialogSync(remote.getCurrentWindow(), {
                    properties: ['openDirectory']
                });
                if (chosen && chosen.length > 0) {
                    applyChosenFolder(chosen[0]);
                }
            }
        }
    }, true);
});
