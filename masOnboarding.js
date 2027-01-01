/**
 * masOnboarding.js - Controller for Mac App Store folder-permission & settings import dialog
 */
const { ipcRenderer } = require('electron');

let shouldReloadMain = false;

function applyTheme() {
    try {
        const isDark = (typeof global.localState !== 'undefined' && global.localState && global.localState.dark)
            || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
        if (isDark) {
            document.body.classList.remove('light');
            document.body.classList.add('dark');
        } else {
            document.body.classList.remove('dark');
            document.body.classList.add('light');
        }
    } catch {}
}

function renderBookmarks(bookmarks) {
    const listEl = document.getElementById('bookmarks-list');
    const emptyEl = document.getElementById('bookmarks-empty');
    listEl.innerHTML = '';

    if (!bookmarks || bookmarks.length === 0) {
        emptyEl.style.display = 'block';
        return;
    }
    emptyEl.style.display = 'none';

    for (const folderPath of bookmarks) {
        const li = document.createElement('li');
        const span = document.createElement('span');
        span.textContent = folderPath;

        const btn = document.createElement('button');
        btn.className = 'small';
        btn.textContent = 'Remove';
        btn.addEventListener('click', async () => {
            const res = await ipcRenderer.invoke('mas-remove-bookmark', folderPath);
            renderBookmarks(res.bookmarks);
            renderUncovered(res.uncoveredFolders);
        });

        li.appendChild(span);
        li.appendChild(btn);
        listEl.appendChild(li);
    }
}

function renderUncovered(uncoveredFolders) {
    const box = document.getElementById('uncovered-box');
    const details = document.getElementById('import-details');
    const listEl = document.getElementById('uncovered-list');
    listEl.innerHTML = '';

    if (!uncoveredFolders || uncoveredFolders.length === 0) {
        box.style.display = 'none';
        return;
    }
    box.style.display = 'block';
    if (details) details.open = true;

    for (const folderPath of uncoveredFolders) {
        const li = document.createElement('li');
        const span = document.createElement('span');
        span.textContent = folderPath;

        const btn = document.createElement('button');
        btn.className = 'small';
        btn.textContent = 'Grant Access...';
        btn.addEventListener('click', async () => {
            const res = await ipcRenderer.invoke('mas-grant-folder-access', {
                title: `Grant Access to ${folderPath}`,
                defaultPath: folderPath
            });
            if (!res.canceled) {
                shouldReloadMain = true;
                renderBookmarks(res.bookmarks);
                renderUncovered(res.uncoveredFolders);
            }
        });

        li.appendChild(span);
        li.appendChild(btn);
        listEl.appendChild(li);
    }
}

function setImportStatus(text, type) {
    const el = document.getElementById('import-status');
    el.textContent = text || '';
    el.className = 'status' + (type ? ` ${type}` : '');
}

function setAddRepoStatus(text, type) {
    const el = document.getElementById('add-repo-status');
    el.textContent = text || '';
    el.className = 'status' + (type ? ` ${type}` : '');
}

function setFlowStepState(step, status) {
    const node = document.querySelector(`.flow-node[data-step="${step}"]`);
    const desc = document.querySelector(`.flow-desc[data-step-desc="${step}"]`);
    const arrow = document.querySelector(`.flow-arrow[data-step-arrow="${step}"]`);
    if (node) {
        node.classList.remove('active', 'done');
        if (status) node.classList.add(status);
    }
    if (desc) {
        desc.classList.remove('done');
        if (status === 'done') desc.classList.add('done');
    }
    if (arrow) {
        arrow.classList.remove('done');
        if (status === 'done') arrow.classList.add('done');
    }
}

function resetFlowSteps() {
    for (let s = 1; s <= 3; s++) setFlowStepState(s, '');
}

function markAllFlowStepsDone() {
    for (let s = 1; s <= 3; s++) setFlowStepState(s, 'done');
}

async function init() {
    applyTheme();

    const state = await ipcRenderer.invoke('mas-get-sandbox-state');
    renderBookmarks(state.bookmarks);
    renderUncovered(state.uncoveredFolders);

    document.getElementById('btn-grant-folder').addEventListener('click', async () => {
        const res = await ipcRenderer.invoke('mas-grant-folder-access', {
            title: 'Select Repository or Projects Folder'
        });
        if (!res.canceled) {
            shouldReloadMain = true;
            renderBookmarks(res.bookmarks);
            renderUncovered(res.uncoveredFolders);
        }
    });

    ipcRenderer.on('mas-tour-step', (_event, payload) => {
        if (!payload || typeof payload.step !== 'number') return;
        setFlowStepState(payload.step, payload.status || '');
    });

    document.getElementById('btn-add-repo').addEventListener('click', async () => {
        setAddRepoStatus('');
        resetFlowSteps();
        await ipcRenderer.invoke('mas-guide-add-repo');
    });

    document.getElementById('btn-import-settings').addEventListener('click', async () => {
        const res = await ipcRenderer.invoke('mas-import-settings');
        if (!res || res.canceled) return;
        if (!res.ok) {
            setImportStatus(`Import failed: ${res.error || 'Unknown error'}`, 'err');
            return;
        }
        shouldReloadMain = true;
        const uncoveredCount = (res.uncoveredFolders && res.uncoveredFolders.length) || 0;
        const msg = uncoveredCount > 0
            ? `Imported ${res.repoCount} repositor${res.repoCount === 1 ? 'y' : 'ies'}. Grant access to the folder${uncoveredCount === 1 ? '' : 's'} below.`
            : `Imported ${res.repoCount} repositor${res.repoCount === 1 ? 'y' : 'ies'}. Click Done to reload.`;
        setImportStatus(msg, 'ok');
        renderBookmarks(res.bookmarks);
        renderUncovered(res.uncoveredFolders);
    });

    document.getElementById('btn-done').addEventListener('click', async () => {
        if (shouldReloadMain) {
            await ipcRenderer.invoke('mas-reload-main');
        }
        window.close();
    });
}

window.addEventListener('DOMContentLoaded', init);
