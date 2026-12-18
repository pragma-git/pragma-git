#!/usr/bin/env node
/**
 * test_04_draft_message.js - Test repository-specific draft/mental note memory from app.js
 *
 * Verifies:
 *   1. getRepoDraftMessage returns empty string when no draft or invalid index
 *   2. getRepoDraftMessage returns repository-specific draft note
 *   3. saveCurrentRepoDraftMessage saves current draft note at HEAD
 *   4. saveCurrentRepoDraftMessage does NOT overwrite draft when in HISTORY mode
 *   5. restoreRepoDraftMessage populates message and updates mode when at HEAD
 *   6. Multi-repo draft switching preserves distinct drafts per repository
 *   7. Committing clears draftMessage for active repository
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const appJsPath = path.join(REPO_ROOT, 'app.js');

if (!fs.existsSync(appJsPath)) {
    console.error('FAIL: app.js not found at ' + appJsPath);
    process.exit(1);
}

const appCode = fs.readFileSync(appJsPath, 'utf8');

function extractFunction(name) {
    const match = appCode.match(new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{'));
    if (!match) throw new Error('Could not find function ' + name + ' in app.js');
    const start = match.index;
    let openBraces = 0;
    let started = false;
    let end = start;
    for (let i = start; i < appCode.length; i++) {
        if (appCode[i] === '{') {
            openBraces++;
            started = true;
        } else if (appCode[i] === '}') {
            openBraces--;
            if (started && openBraces === 0) {
                end = i + 1;
                break;
            }
        }
    }
    return appCode.slice(start, end);
}

// Set up sandbox environment mirroring app.js runtime
let savedSettingsCallCount = 0;
let currentMode = 'NO_FILES_TO_COMMIT';

const messageElement = {
    value: '',
    placeholder: '',
    readOnly: false,
    offsetWidth: 500,
    clientWidth: 500,
    scrollHeight: 100,
    clientHeight: 100,
    style: {}
};

const editCommitTextElement = {
    innerHTML: '',
    style: { visibility: 'hidden', right: '5px' },
    attributes: {},
    setAttribute: function(name, val) { this.attributes[name] = val; },
    removeAttribute: function(name) { delete this.attributes[name]; }
};

const amendCommitElement = {
    style: { visibility: 'hidden', right: '5px' }
};

const sandbox = {
    state: {
        repoNumber: 0,
        repos: [
            { localFolder: '/repo-alpha', draftMessage: '' },
            { localFolder: '/repo-beta', draftMessage: 'Working on login page' }
        ]
    },
    localState: {
        historyNumber: -1,
        mode: 'NO_FILES_TO_COMMIT'
    },
    textOutput: {
        value: '',
        placeholder: '',
        readOnly: false
    },
    document: {
        getElementById: (id) => {
            if (id === 'message') return messageElement;
            if (id === 'edit_commit_text_div') return editCommitTextElement;
            if (id === 'amend_commit_div') return amendCommitElement;
            return { value: '', style: {}, textContent: '', setAttribute: () => {}, removeAttribute: () => {} };
        }
    },
    window: {
        _msgAllowAction: true,
        _messageHadFocus: false
    },
    _draftInactivityTimer: null,
    _draftInactivityExpired: false,
    getMode: () => currentMode,
    _setMode: (mode) => { currentMode = mode; sandbox.localState.mode = mode; },
    saveSettings: () => { savedSettingsCallCount++; },
    clearTimeout: global.clearTimeout,
    setTimeout: global.setTimeout,
    _saveDraftTimeout: null,
    os: require('os'),
    console: console
};

const fnNames = [
    'adjustMessageOverlayOffset',
    'readMessage',
    'writeTextOutput',
    'getRepoDraftMessage',
    'saveCurrentRepoDraftMessage',
    'restoreRepoDraftMessage',
    'updateEditCommitTextDiv'
];

let compiledCode = '';
for (const fn of fnNames) {
    compiledCode += extractFunction(fn) + '\n';
}

vm.runInNewContext(compiledCode, sandbox);

const { assertPass, assertFail, printSuiteResult } = require(path.join(REPO_ROOT, 'automated-tests/test_setup.js'));

function assert(condition, message) {
    if (condition) {
        assertPass(message);
    } else {
        assertFail(message);
    }
}

async function runTests() {
    if (process.env.VERBOSE === 'true') {
        console.log('--- Running test_04_draft_message.js ---');
    }

    // Test 1: getRepoDraftMessage returns empty string when empty or invalid
    assert(
        sandbox.getRepoDraftMessage(0) === '' &&
        sandbox.getRepoDraftMessage(-1) === '' &&
        sandbox.getRepoDraftMessage(99) === '',
        'getRepoDraftMessage returns empty string for repos with no draft or invalid index'
    );

    // Test 2: getRepoDraftMessage returns existing repo draft note
    assert(
        sandbox.getRepoDraftMessage(1) === 'Working on login page',
        'getRepoDraftMessage returns repository-specific draft note'
    );

    // Test 3: saveCurrentRepoDraftMessage saves current draft note at HEAD
    messageElement.value = 'Fixing auth bug #42';
    sandbox.saveCurrentRepoDraftMessage(true, 0);
    assert(
        sandbox.state.repos[0].draftMessage === 'Fixing auth bug #42' &&
        savedSettingsCallCount > 0,
        'saveCurrentRepoDraftMessage saves draft message to active repo state and invokes saveSettings'
    );

    // Test 4: saveCurrentRepoDraftMessage does NOT overwrite draft when in HISTORY mode
    sandbox.localState.historyNumber = 2;
    currentMode = 'HISTORY';
    messageElement.value = 'Historical commit message from 2024';
    sandbox.saveCurrentRepoDraftMessage(true, 0);
    assert(
        sandbox.state.repos[0].draftMessage === 'Fixing auth bug #42',
        'saveCurrentRepoDraftMessage ignores updates while browsing commit history'
    );

    // Test 5: restoreRepoDraftMessage populates message and updates mode when at HEAD
    sandbox.localState.historyNumber = -1;
    currentMode = 'CHANGED_FILES';
    messageElement.value = '';
    sandbox.restoreRepoDraftMessage(0);
    assert(
        messageElement.value === 'Fixing auth bug #42' &&
        currentMode === 'CHANGED_FILES_TEXT_ENTERED',
        'restoreRepoDraftMessage restores note into textarea and elevates mode to CHANGED_FILES_TEXT_ENTERED'
    );

    // Test 6: Multi-repo draft switching preserves distinct drafts per repository
    // Save draft for repo 0
    messageElement.value = 'Alpha draft note';
    sandbox.saveCurrentRepoDraftMessage(true, 0);
    // Switch active repo to 1
    sandbox.state.repoNumber = 1;
    sandbox.restoreRepoDraftMessage(1);
    const repo1Restored = messageElement.value;
    // Switch back to 0
    sandbox.state.repoNumber = 0;
    sandbox.restoreRepoDraftMessage(0);
    const repo0Restored = messageElement.value;
    assert(
        repo1Restored === 'Working on login page' &&
        repo0Restored === 'Alpha draft note' &&
        sandbox.state.repos[0].draftMessage === 'Alpha draft note' &&
        sandbox.state.repos[1].draftMessage === 'Working on login page',
        'Multi-repo draft switching preserves distinct mental notes per repository'
    );

    // Test 7: Committing clears draftMessage for active repository
    sandbox.state.repos[0].draftMessage = '';
    sandbox.restoreRepoDraftMessage(0);
    assert(
        sandbox.getRepoDraftMessage(0) === '' &&
        messageElement.value === '',
        'Committing clears draftMessage and resets scratch textarea'
    );

    // Test 8: restoreRepoDraftMessage on empty draft restores editable state and placeholder when returning to HEAD
    sandbox.localState.historyNumber = -1;
    currentMode = 'HISTORY';
    messageElement.value = 'Historical commit from history';
    messageElement.placeholder = '';
    messageElement.readOnly = true;
    sandbox.restoreRepoDraftMessage(0);
    assert(
        messageElement.value === '' &&
        messageElement.readOnly === false &&
        messageElement.placeholder === 'No previous commits',
        'restoreRepoDraftMessage immediately clears historical text and sets default fallback placeholder when unset'
    );

    // Test 9: saveCurrentRepoDraftMessage does NOT overwrite draft when editing previous commit message via double-click (_msgAllowAction === false in NO_FILES_TO_COMMIT)
    currentMode = 'NO_FILES_TO_COMMIT';
    sandbox.window._msgAllowAction = false;
    sandbox.state.repos[0].draftMessage = '';
    messageElement.value = 'Amended commit message from double-click';
    sandbox.saveCurrentRepoDraftMessage(true, 0);
    assert(
        sandbox.state.repos[0].draftMessage === '',
        'saveCurrentRepoDraftMessage ignores updates while amending previous commit message via double-click in NO_FILES_TO_COMMIT mode'
    );
    sandbox.window._msgAllowAction = true;

    // Test 10: updateEditCommitTextDiv shows (draft) badge on blur or idle, and (double-click to change) when empty at HEAD
    currentMode = 'CHANGED_FILES';
    messageElement.value = 'WIP notes for refactoring';
    sandbox.window._messageHadFocus = false;
    sandbox.updateEditCommitTextDiv();
    assert(
        editCommitTextElement.innerHTML === '(draft)' &&
        editCommitTextElement.style.visibility === 'visible' &&
        editCommitTextElement.attributes['data-tooltip'] === 'Draft note for this repository (edit when ready to commit)',
        'updateEditCommitTextDiv displays (draft) when text is entered and textarea is not focused'
    );

    // When focused and active typing (not idle), (draft) is hidden
    sandbox.window._messageHadFocus = true;
    sandbox._draftInactivityExpired = false;
    sandbox.updateEditCommitTextDiv();
    assert(
        editCommitTextElement.style.visibility === 'hidden',
        'updateEditCommitTextDiv hides (draft) while actively typing in focus'
    );

    // When idle for 6s while focused, (draft) becomes visible
    sandbox._draftInactivityExpired = true;
    sandbox.updateEditCommitTextDiv();
    assert(
        editCommitTextElement.innerHTML === '(draft)' &&
        editCommitTextElement.style.visibility === 'visible',
        'updateEditCommitTextDiv reveals (draft) when idle for 6s even if focused'
    );

    // In NO_FILES_TO_COMMIT with no draft: shows (double-click to change)
    currentMode = 'NO_FILES_TO_COMMIT';
    messageElement.value = '';
    sandbox.updateEditCommitTextDiv();
    assert(
        editCommitTextElement.innerHTML === '(double-click to change)' &&
        editCommitTextElement.style.visibility === 'visible' &&
        !editCommitTextElement.attributes['data-tooltip'],
        'updateEditCommitTextDiv restores (double-click to change) when message area is empty at HEAD'
    );

    // In HISTORY mode: hidden
    currentMode = 'HISTORY';
    sandbox.localState.historyNumber = 2;
    sandbox.updateEditCommitTextDiv();
    assert(
        editCommitTextElement.style.visibility === 'hidden',
        'updateEditCommitTextDiv is hidden in HISTORY mode'
    );
    sandbox.localState.historyNumber = -1;

    // Test 11: adjustMessageOverlayOffset dynamically moves overlay badges left when vertical scrollbar is present
    messageElement.offsetWidth = 500;
    messageElement.clientWidth = 485; // 15px scrollbar width
    messageElement.scrollHeight = 300;
    messageElement.clientHeight = 100; // scrollHeight > clientHeight (hasVerticalScroll)
    sandbox.adjustMessageOverlayOffset();
    assert(
        editCommitTextElement.style.right === '20px' &&
        amendCommitElement.style.right === '20px',
        'adjustMessageOverlayOffset offsets right position by scrollbarWidth + 5px (20px) when scrollbar is present'
    );

    // When there is no vertical scrollbar, offset returns to 5px
    messageElement.offsetWidth = 500;
    messageElement.clientWidth = 500;
    messageElement.scrollHeight = 100;
    messageElement.clientHeight = 100;
    sandbox.adjustMessageOverlayOffset();
    assert(
        editCommitTextElement.style.right === '5px' &&
        amendCommitElement.style.right === '5px',
        'adjustMessageOverlayOffset resets right position to 5px when no vertical scrollbar is present'
    );

    printSuiteResult();
}

runTests();
