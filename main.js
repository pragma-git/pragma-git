/**
 * main.js - Shared entrypoint for both NW.js and Electron
 *
 * Detects the active runtime:
 *   - Electron: delegates to ./electron/electron-main.js
 *   - NW.js:    opens app.html with the window options from package.json
 */
const isElectron = Boolean(
    typeof process !== 'undefined' && process.versions && process.versions.electron
);

if (isElectron) {
    require('./electron/electron-main.js');
} else {
    const pkg = require('./package.json');
    const winOpts = Object.assign({ id: 'main_win' }, pkg.window || {});
    delete winOpts.toolbar; // Legacy manifest field rejected by nw.Window.open()
    nw.Window.open('app.html', winOpts, function (mainWin) {
        if (mainWin && typeof mainWin.on === 'function') {
            mainWin.on('closed', function () {
                if (typeof nw !== 'undefined' && nw.App && typeof nw.App.quit === 'function') {
                    nw.App.quit();
                }
            });
        }
    });
}
