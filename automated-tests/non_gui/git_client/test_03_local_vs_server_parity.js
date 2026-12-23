#!/usr/bin/env node
/**
 * test_03_local_vs_server_parity.js - Non-GUI Git Parity Test Suite (Local vs. Remote SSH Server)
 *
 * Compares core Git functions from app.js across:
 *   1) Local repository folder
 *   2) Remote SSH server repository folder (served over an ephemeral localhost sshd)
 *
 * Comprehensive coverage across:
 *   - gitStatus() on clean, untracked, modified, staged, and deleted files
 *   - gitShowHistorical() diff file list parsing and raw git diffs
 *   - gitHistory() commit logs and counts
 *   - gitBranchList() local/remote branch detection and show flags
 *   - gitCurrentCommit() (rev-parse HEAD) hash consistency and formatting
 *   - gitIsMergeCommit() single-parent vs. multi-parent merge commit detection
 *   - gitIsFirstCommitOldest() chronological ordering and internal cache memoization
 *   - Tag operations: tag creation (lightweight & annotated), listing (--list), rev-parse, and deletion
 *   - Branch switching & checkout: checkout branch, detached HEAD, and gitStatus().current tracking
 *   - Config listing & resolution: gitConfigList() and getConfig('init.defaultBranch')
 *   - Repository discovery & validation: checkIsRepo() on repo vs. non-repo directories
 *   - Working tree SHA-1 and full diff equivalence (byte-for-byte identical)
 *
 * NOTE: Operates 100% inside isolated temporary directories. Never touches ~/.Pragma-git or real user settings.
 */

const { execSync, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const simpleGitDefault = require(path.join(REPO_ROOT, 'lib/simpleGitWithRetry.js'));
const { assertPass, assertFail, printSuiteResult } = require(path.join(REPO_ROOT, 'automated-tests/test_setup.js'));

console.log('Running Suite: Git Parity Tests (Local vs Remote SSH Server)');

const appCode = fs.readFileSync(path.join(REPO_ROOT, 'app.js'), 'utf8');
const mergeCode = fs.readFileSync(path.join(REPO_ROOT, 'merge/pragma-merge.js'), 'utf8');

function extractFunction(name) {
    const regex = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{');
    const match = appCode.match(regex);
    if (!match) throw new Error('Could not find function ' + name + ' in app.js');
    const start = match.index;
    let openBraces = 0, started = false, end = start;
    for (let i = start; i < appCode.length; i++) {
        if (appCode[i] === '{') { openBraces++; started = true; }
        else if (appCode[i] === '}') { openBraces--; if (started && openBraces === 0) { end = i + 1; break; } }
    }
    return appCode.slice(start, end);
}

function extractFunctionFromMerge(name) {
    const regex = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{');
    const match = mergeCode.match(regex);
    if (!match) throw new Error('Could not find function ' + name + ' in merge/pragma-merge.js');
    const start = match.index;
    let openBraces = 0, started = false, end = start;
    for (let i = start; i < mergeCode.length; i++) {
        if (mergeCode[i] === '{') { openBraces++; started = true; }
        else if (mergeCode[i] === '}') { openBraces--; if (started && openBraces === 0) { end = i + 1; break; } }
    }
    return mergeCode.slice(start, end);
}


const { windowsToGitBashPath } = require(path.join(REPO_ROOT, 'ssh_folder/ssh-folder-lib.js'));
const sshLib = require(path.join(REPO_ROOT, 'ssh_folder/ssh-folder-lib.js'));
const gitattributesHelper = require(path.join(REPO_ROOT, 'lib/gitattributesHelper.js'));

function gitCommitWithDate(repoDir, message, dateStr) {
    execSync(`git -C "${repoDir}" commit --date="${dateStr}" -m "${message}"`, {
        env: Object.assign({}, process.env, {
            GIT_COMMITTER_DATE: dateStr,
            GIT_AUTHOR_DATE: dateStr
        })
    });
}

function gitMergeWithDate(repoDir, branchName, message, dateStr) {
    execSync(`git -C "${repoDir}" merge --no-ff "${branchName}" -m "${message}"`, {
        env: Object.assign({}, process.env, {
            GIT_COMMITTER_DATE: dateStr,
            GIT_AUTHOR_DATE: dateStr
        })
    });
}

function runSshHelper(args) {
    if (process.platform === 'win32') {
        const helperJs = path.join(REPO_ROOT, 'automated-tests/ssh_test_server.js');
        const res = spawnSync(process.execPath, [helperJs, ...args], { encoding: 'utf8' });
        if (res.status !== 0) {
            throw new Error(`node ${helperJs} ${args.join(' ')} failed (exit ${res.status}): ${res.stderr || res.stdout}`);
        }
        return res.stdout || '';
    } else {
        const helperScript = path.join(REPO_ROOT, 'automated-tests/ssh_test_server.sh');
        const res = spawnSync('bash', [helperScript, ...args], { encoding: 'utf8' });
        if (res.status !== 0) {
            throw new Error(`bash ${helperScript} ${args.join(' ')} failed (exit ${res.status}): ${res.stderr || res.stdout}`);
        }
        return res.stdout || '';
    }
}

// 1. Setup Ephemeral OpenSSH Server & Temporary Sandboxes
let sshdPort = null;
let sshdPid = null;
let sshdDir = null;
let tmpBaseDir = null;
const origSshTempLocation = global.SSH_TEMP_FILE_LOCATION;

function cleanup() {
    global.SSH_TEMP_FILE_LOCATION = origSshTempLocation;
    try {
        const { getSshConnectionPool } = require(path.join(REPO_ROOT, 'ssh_folder/ssh-connection-pool.js'));
        getSshConnectionPool().closeAll();
    } catch (e) {}
    if (sshdPid && sshdPort && sshdDir) {
        try {
            runSshHelper(['stop', String(sshdPort), String(sshdPid), String(sshdDir)]);
        } catch (e) {}
    }
    if (tmpBaseDir && fs.existsSync(tmpBaseDir)) {
        try {
            fs.rmSync(tmpBaseDir, { recursive: true, force: true });
        } catch (e) {}
    }
}

process.on('SIGINT', () => { cleanup(); process.exit(1); });
process.on('SIGTERM', () => { cleanup(); process.exit(1); });

async function main() {
    try {
        // Start ephemeral SSH server via clean CLI helper
        const startOut = runSshHelper(['start']);

        const portMatch = startOut.match(/PORT:(\d+)/);
        const pidMatch = startOut.match(/PID:(\d+)/);
        const dirMatch = startOut.match(/DIR:([^\r\n]+)/);
        const userMatch = startOut.match(/USER:([^\r\n]+)/);

        if (!portMatch || !pidMatch) {
            throw new Error(`Failed to start test sshd: ${startOut}`);
        }
        sshdPort = parseInt(portMatch[1], 10);
        sshdPid = parseInt(pidMatch[1], 10);
        sshdDir = dirMatch ? dirMatch[1].trim() : '';
        const sshUser = userMatch ? userMatch[1].trim() : ((os.userInfo().username || process.env.USER || process.env.USERNAME || '').replace(/^.*\\/, ''));

        // Create temporary sandboxes
        tmpBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pragma_parity_'));
        const clientKey = path.join(tmpBaseDir, 'test_key');
        execSync(`ssh-keygen -q -t ed25519 -N "" -f "${clientKey}"`);

        // Inject client key into ephemeral sshd authorized_keys via CLI helper
        runSshHelper(['inject-key', sshdDir, clientKey + '.pub']);
        const activeClientKey = clientKey;
        process.env.PRAGMA_SSH_KEY = activeClientKey;

        const localRepoDir = path.join(tmpBaseDir, 'local_repo');
        const serverRepoDir = path.join(tmpBaseDir, 'server_repo');
        const nonRepoDir = path.join(tmpBaseDir, 'non_repo_folder');
        fs.mkdirSync(localRepoDir, { recursive: true });
        fs.mkdirSync(serverRepoDir, { recursive: true });
        fs.mkdirSync(nonRepoDir, { recursive: true });

        // Initialize identical git setups
        for (const dir of [localRepoDir, serverRepoDir]) {
            execSync(`git -C "${dir}" init -b main`);
            execSync(`git -C "${dir}" config user.name "Parity Tester"`);
            execSync(`git -C "${dir}" config user.email "parity@tester.local"`);
            execSync(`git -C "${dir}" config init.defaultBranch "main"`);
        }

        const serverRepoPath = process.platform === 'win32' ? windowsToGitBashPath(serverRepoDir) : serverRepoDir;
        const nonRepoPath = process.platform === 'win32' ? windowsToGitBashPath(nonRepoDir) : nonRepoDir;
        const sshUrl = `ssh://${sshUser}@127.0.0.1:${sshdPort}${serverRepoPath}`;
        const sshNonRepoUrl = `ssh://${sshUser}@127.0.0.1:${sshdPort}${nonRepoPath}`;

        // Create isolated VM runtime for app.js functions
        function createRepoVM(repoPath) {
            const isSsh = repoPath.startsWith('ssh:');
            const sandbox = {
                simpleGitDefault,
                STARTDIR: REPO_ROOT,
                GIT_CONFIG_FOLDER: path.join(REPO_ROOT, 'gitconfigs'),
                pathsep: path.sep,
                os: { EOL: '\n' },
                process: {
                    platform: process.platform,
                    env: Object.assign({}, process.env, isSsh ? {
                        PRAGMA_SSH_KEY: activeClientKey
                    } : {})
                },
                localState: { historyHash: 'HEAD', pinnedCommit: '' },
                state: { repos: [{ localFolder: repoPath, sshKey: isSsh ? activeClientKey : '' }], repoNumber: 0, FirstParent: false, StashPop: true },
                configFilePath: (folder) => {
                    if (folder && folder.startsWith('ssh:')) {
                        return '$HOME/.Pragma-git/pragma-git-config-ssh';
                    }
                    return path.join(REPO_ROOT, 'gitconfigs', process.platform === 'darwin' ? 'pragma-git-config_mac' : (process.platform === 'win32' ? 'pragma-git-config_win' : 'pragma-git-config_linux'));
                },
                sshKeyEnv: () => (isSsh ? {
                    PRAGMA_SSH_KEY: activeClientKey
                } : {}),
                console: { log: () => {}, error: () => {}, warn: () => {} },
                document: {
                    getElementById: (id) => ({
                        value: '',
                        style: { visibility: 'hidden' },
                        checked: false
                    })
                },
                URL: global.URL,
                Promise: global.Promise,
                global: { localState: { historyHash: '' } },
                fs: fs,
                ROOT: repoPath,
                BASE: '',
                SSH_TEMP_FILE_LOCATION: '/tmp/pragma-git-ssh-folders'
            };

            const fns = [
                'simpleGit',
                'gitStatus',
                'gitHistory',
                'gitBranchList',
                'localVersionExists',
                'gitCurrentCommit',
                'gitIsMergeCommit',
                'gitIsFirstCommitOldest',
                'gitShowHistorical',
                'gitConfigList'
            ];

            let compiled = '';
            fns.forEach(fn => compiled += extractFunction(fn) + '\n');
            compiled += extractFunctionFromMerge('stripSshTempPrefix') + '\n';
            compiled += extractFunctionFromMerge('getExecutableFlags') + '\n';
            vm.runInNewContext(compiled, sandbox);
            return sandbox;
        }

        const localVM = createRepoVM(localRepoDir);
        const serverVM = createRepoVM(sshUrl);

        // -------------------------------------------------------------
        // Test 1: Initial Clean State Status Parity
        // -------------------------------------------------------------
        const localSt1 = await localVM.gitStatus();
        const serverSt1 = await serverVM.gitStatus();

        if (localSt1.current === serverSt1.current &&
            localSt1.current === 'main' &&
            Array.isArray(localSt1.not_added) &&
            localSt1.not_added.length === 0 &&
            serverSt1.not_added.length === 0) {
            assertPass('1: gitStatus() on empty/initial repo reports identical clean state & branch (main)');
        } else {
            assertFail('1: gitStatus() clean state parity', `Local: ${JSON.stringify(localSt1)}, Server: ${JSON.stringify(serverSt1)}`);
        }

        // -------------------------------------------------------------
        // Test 2: Untracked Files Status Parity
        // -------------------------------------------------------------
        fs.writeFileSync(path.join(localRepoDir, 'untracked_alpha.txt'), 'Hello Local\n');
        fs.writeFileSync(path.join(serverRepoDir, 'untracked_alpha.txt'), 'Hello Server\n');

        const localSt2 = await localVM.gitStatus();
        const serverSt2 = await serverVM.gitStatus();

        if (JSON.stringify(localSt2.not_added) === JSON.stringify(serverSt2.not_added) &&
            localSt2.not_added.includes('untracked_alpha.txt')) {
            assertPass('2: gitStatus() detects identical untracked files (not_added)');
        } else {
            assertFail('2: gitStatus() untracked files mismatch', `Local: ${localSt2.not_added}, Server: ${serverSt2.not_added}`);
        }

        // -------------------------------------------------------------
        // Test 3: Staged & Committed State Parity
        // -------------------------------------------------------------
        execSync(`git -C "${localRepoDir}" add untracked_alpha.txt`);
        gitCommitWithDate(localRepoDir, 'Commit 1', '2026-11-03T10:00:00');
        execSync(`git -C "${serverRepoDir}" add untracked_alpha.txt`);
        gitCommitWithDate(serverRepoDir, 'Commit 1', '2026-11-03T10:00:00');

        const localSt3 = await localVM.gitStatus();
        const serverSt3 = await serverVM.gitStatus();

        if (localSt3.not_added.length === 0 &&
            serverSt3.not_added.length === 0 &&
            localSt3.modified.length === 0 &&
            serverSt3.modified.length === 0) {
            assertPass('3: gitStatus() on committed files reports identical clean tracking state');
        } else {
            assertFail('3: gitStatus() post-commit mismatch', `Local: ${JSON.stringify(localSt3)}, Server: ${JSON.stringify(serverSt3)}`);
        }

        // -------------------------------------------------------------
        // Test 4: Modified and Deleted Files Status Parity
        // -------------------------------------------------------------
        fs.writeFileSync(path.join(localRepoDir, 'untracked_alpha.txt'), 'Modified Content\n');
        fs.writeFileSync(path.join(serverRepoDir, 'untracked_alpha.txt'), 'Modified Content\n');

        fs.writeFileSync(path.join(localRepoDir, 'to_delete.txt'), 'Delete me\n');
        fs.writeFileSync(path.join(serverRepoDir, 'to_delete.txt'), 'Delete me\n');
        execSync(`git -C "${localRepoDir}" add to_delete.txt`);
        gitCommitWithDate(localRepoDir, 'Commit 2', '2026-11-03T10:01:00');
        execSync(`git -C "${serverRepoDir}" add to_delete.txt`);
        gitCommitWithDate(serverRepoDir, 'Commit 2', '2026-11-03T10:01:00');

        fs.unlinkSync(path.join(localRepoDir, 'to_delete.txt'));
        fs.unlinkSync(path.join(serverRepoDir, 'to_delete.txt'));

        const localSt4 = await localVM.gitStatus();
        const serverSt4 = await serverVM.gitStatus();

        const modEqual = JSON.stringify(localSt4.modified.sort()) === JSON.stringify(serverSt4.modified.sort());
        const delEqual = JSON.stringify(localSt4.deleted.sort()) === JSON.stringify(serverSt4.deleted.sort());

        if (modEqual && delEqual && localSt4.modified.includes('untracked_alpha.txt') && localSt4.deleted.includes('to_delete.txt')) {
            assertPass('4: gitStatus() detects identical modified and deleted files');
        } else {
            assertFail('4: gitStatus() modified/deleted mismatch', `Local: mod=${localSt4.modified} del=${localSt4.deleted}; Server: mod=${serverSt4.modified} del=${serverSt4.deleted}`);
        }

        // -------------------------------------------------------------
        // Test 5: Historical Diff Parity (gitShowHistorical)
        // -------------------------------------------------------------
        execSync(`git -C "${localRepoDir}" add -u`);
        gitCommitWithDate(localRepoDir, 'Commit 3: updates', '2026-11-03T10:02:00');
        execSync(`git -C "${serverRepoDir}" add -u`);
        gitCommitWithDate(serverRepoDir, 'Commit 3: updates', '2026-11-03T10:02:00');

        localVM.localState.historyHash = 'HEAD';
        serverVM.localState.historyHash = 'HEAD';

        const localDiff = await localVM.gitShowHistorical();
        const serverDiff = await serverVM.gitShowHistorical();

        const diffFilesMatch = JSON.stringify(localDiff.files) === JSON.stringify(serverDiff.files);
        const diffModifiedMatch = JSON.stringify(localDiff.modified) === JSON.stringify(serverDiff.modified);
        const diffDeletedMatch = JSON.stringify(localDiff.deleted) === JSON.stringify(serverDiff.deleted);

        if (diffFilesMatch && diffModifiedMatch && diffDeletedMatch) {
            assertPass('5: gitShowHistorical() parses identical diff files, modified, and deleted structures');
        } else {
            assertFail('5: gitShowHistorical() mismatch', `Local: ${JSON.stringify(localDiff)}, Server: ${JSON.stringify(serverDiff)}`);
        }

        // -------------------------------------------------------------
        // Test 6: Commit History Log Parity (gitHistory)
        // -------------------------------------------------------------
        const localHist = await localVM.gitHistory();
        const serverHist = await serverVM.gitHistory();

        if (localHist.length === serverHist.length &&
            localHist.length === 3 &&
            localHist[0].message === serverHist[0].message &&
            localHist[1].message === serverHist[1].message &&
            localHist[2].message === serverHist[2].message) {
            assertPass('6: gitHistory() returns identical commit count (3) and commit messages');
        } else {
            assertFail('6: gitHistory() mismatch', `Local len: ${localHist ? localHist.length : 0}, Server len: ${serverHist ? serverHist.length : 0}`);
        }

        // -------------------------------------------------------------
        // Test 7: Branch List Parity (gitBranchList)
        // -------------------------------------------------------------
        execSync(`git -C "${localRepoDir}" branch feature-local-test`);
        execSync(`git -C "${serverRepoDir}" branch feature-local-test`);

        const localBranches = await localVM.gitBranchList();
        const serverBranches = await serverVM.gitBranchList();

        const localBranchAll = localBranches.all.sort();
        const serverBranchAll = serverBranches.all.sort();
        const branchesEqual = JSON.stringify(localBranchAll) === JSON.stringify(serverBranchAll);

        if (branchesEqual && localBranches.current === serverBranches.current && localBranches.current === 'main') {
            assertPass('7: gitBranchList() returns identical branches and current branch');
        } else {
            assertFail('7: gitBranchList() mismatch', `Local: ${JSON.stringify(localBranches)}, Server: ${JSON.stringify(serverBranches)}`);
        }

        // -------------------------------------------------------------
        // Test 8: gitCurrentCommit (rev-parse HEAD)
        // -------------------------------------------------------------
        const localHead = await localVM.gitCurrentCommit();
        const serverHead = await serverVM.gitCurrentCommit();

        if (typeof localHead === 'string' && /^[0-9a-f]{40}$/.test(localHead) &&
            typeof serverHead === 'string' && /^[0-9a-f]{40}$/.test(serverHead)) {
            assertPass(`8: gitCurrentCommit() returns valid 40-char SHA format on both targets`);
        } else {
            assertFail('8: gitCurrentCommit() format error', `Local: ${localHead}, Server: ${serverHead}`);
        }

        // -------------------------------------------------------------
        // Test 9: gitIsMergeCommit (single-parent vs multi-parent merge)
        // -------------------------------------------------------------
        const localIsMergeBefore = await localVM.gitIsMergeCommit(localHead);
        const serverIsMergeBefore = await serverVM.gitIsMergeCommit(serverHead);

        // Create a merge commit on both with distinct commit timestamps
        for (const dir of [localRepoDir, serverRepoDir]) {
            execSync(`git -C "${dir}" checkout -b branch-for-merge`);
            fs.writeFileSync(path.join(dir, 'merge_side.txt'), 'branch-for-merge content\n');
            execSync(`git -C "${dir}" add merge_side.txt`);
            gitCommitWithDate(dir, 'Side commit', '2026-11-03T10:03:00');
            execSync(`git -C "${dir}" checkout main`);
            gitMergeWithDate(dir, 'branch-for-merge', 'Merge branch-for-merge into main', '2026-11-03T10:04:00');
        }

        const localHeadAfterMerge = await localVM.gitCurrentCommit();
        const serverHeadAfterMerge = await serverVM.gitCurrentCommit();

        const localIsMergeAfter = await localVM.gitIsMergeCommit(localHeadAfterMerge);
        const serverIsMergeAfter = await serverVM.gitIsMergeCommit(serverHeadAfterMerge);

        if (localIsMergeBefore === false && serverIsMergeBefore === false &&
            localIsMergeAfter === true && serverIsMergeAfter === true) {
            assertPass('9: gitIsMergeCommit() correctly distinguishes normal commit (false) and merge commit (true)');
        } else {
            assertFail('9: gitIsMergeCommit() parity failure', `Before: local=${localIsMergeBefore} server=${serverIsMergeBefore}; After: local=${localIsMergeAfter} server=${serverIsMergeAfter}`);
        }

        // -------------------------------------------------------------
        // Test 10: gitIsFirstCommitOldest (chronological order & cache memoization)
        // -------------------------------------------------------------
        const localOldest = await localVM.gitIsFirstCommitOldest(localHead, localHeadAfterMerge);
        const serverOldest = await serverVM.gitIsFirstCommitOldest(serverHead, serverHeadAfterMerge);

        // Verify cache hit returns identical value
        const localCachedOldest = await localVM.gitIsFirstCommitOldest(localHead, localHeadAfterMerge);
        const serverCachedOldest = await serverVM.gitIsFirstCommitOldest(serverHead, serverHeadAfterMerge);

        if (localOldest === true && serverOldest === true &&
            localCachedOldest === true && serverCachedOldest === true) {
            assertPass('10: gitIsFirstCommitOldest() detects chronological order and cache memoization equivalently');
        } else {
            assertFail('10: gitIsFirstCommitOldest() mismatch', `Local: ${localOldest} (${localCachedOldest}), Server: ${serverOldest} (${serverCachedOldest})`);
        }

        // -------------------------------------------------------------
        // Test 11: Tag Operations (create, list, rev-parse, delete)
        // -------------------------------------------------------------
        // 1. Create annotated tag
        await localVM.simpleGit(localRepoDir).tag(['-a', 'v1.0.0', '-m', 'Release 1.0.0']);
        await serverVM.simpleGit(sshUrl).tag(['-a', 'v1.0.0', '-m', 'Release 1.0.0']);

        // 2. Create lightweight tag
        await localVM.simpleGit(localRepoDir).tag(['v1.0.1']);
        await serverVM.simpleGit(sshUrl).tag(['v1.0.1']);

        const localTagList = (await localVM.simpleGit(localRepoDir).tag(['--list'])).trim().split(/\r?\n/).sort();
        const serverTagList = (await serverVM.simpleGit(sshUrl).tag(['--list'])).trim().split(/\r?\n/).sort();

        // 3. Resolve tag commit SHA (rev-parse tag^{commit})
        const localTagSha = (await localVM.simpleGit(localRepoDir).raw(['rev-parse', 'v1.0.0^{commit}'])).trim();
        const serverTagSha = (await serverVM.simpleGit(sshUrl).raw(['rev-parse', 'v1.0.0^{commit}'])).trim();

        // 4. Delete tag
        await localVM.simpleGit(localRepoDir).raw(['tag', '-d', 'v1.0.1']);
        await serverVM.simpleGit(sshUrl).raw(['tag', '-d', 'v1.0.1']);

        const localTagListPost = (await localVM.simpleGit(localRepoDir).tag(['--list'])).trim();
        const serverTagListPost = (await serverVM.simpleGit(sshUrl).tag(['--list'])).trim();

        if (JSON.stringify(localTagList) === JSON.stringify(serverTagList) &&
            localTagList.includes('v1.0.0') && localTagList.includes('v1.0.1') &&
            /^[0-9a-f]{40}$/.test(localTagSha) && /^[0-9a-f]{40}$/.test(serverTagSha) &&
            localTagListPost === 'v1.0.0' && serverTagListPost === 'v1.0.0') {
            assertPass('11: Tag operations (annotated, lightweight, listing, rev-parse, delete) match identically');
        } else {
            assertFail('11: Tag parity mismatch', `Tags: local=${localTagList} server=${serverTagList}; Post: local=${localTagListPost} server=${serverTagListPost}`);
        }

        // -------------------------------------------------------------
        // Test 12: Branch Switching & Checkout Parity
        // -------------------------------------------------------------
        // Switch branch to feature-local-test
        await localVM.simpleGit(localRepoDir).checkout('feature-local-test');
        await serverVM.simpleGit(sshUrl).checkout('feature-local-test');

        const localStBranch = await localVM.gitStatus();
        const serverStBranch = await serverVM.gitStatus();

        // Checkout detached HEAD
        await localVM.simpleGit(localRepoDir).checkout(localHead);
        await serverVM.simpleGit(sshUrl).checkout(serverHead);

        const localStDetached = await localVM.gitStatus();
        const serverStDetached = await serverVM.gitStatus();

        // Return to main branch
        await localVM.simpleGit(localRepoDir).checkout('main');
        await serverVM.simpleGit(sshUrl).checkout('main');

        const localStMain = await localVM.gitStatus();
        const serverStMain = await serverVM.gitStatus();

        if (localStBranch.current === 'feature-local-test' && serverStBranch.current === 'feature-local-test' &&
            localStDetached.detached === true && serverStDetached.detached === true &&
            localStMain.current === 'main' && serverStMain.current === 'main') {
            assertPass('12: Branch checkout & detached HEAD state navigation update gitStatus().current equivalently');
        } else {
            assertFail('12: Checkout parity mismatch', `Branch: local=${localStBranch.current} server=${serverStBranch.current}; Detached: local=${localStDetached.detached} server=${serverStDetached.detached}`);
        }

        // -------------------------------------------------------------
        // Test 13: Git Config Listing & Value Resolution
        // -------------------------------------------------------------
        const localCfg = await localVM.gitConfigList(localRepoDir);
        const serverCfg = await serverVM.gitConfigList(sshUrl);

        const localDefBranch = await localVM.simpleGit(localRepoDir).getConfig('init.defaultBranch');
        const serverDefBranch = await serverVM.simpleGit(sshUrl).getConfig('init.defaultBranch');

        if (localCfg['user.name'] === 'Parity Tester' && serverCfg['user.name'] === 'Parity Tester' &&
            localCfg['user.email'] === 'parity@tester.local' && serverCfg['user.email'] === 'parity@tester.local' &&
            localDefBranch.value === 'main' && serverDefBranch.value === 'main') {
            assertPass('13: gitConfigList() and getConfig("init.defaultBranch") resolve identically');
        } else {
            assertFail('13: Config resolution parity mismatch', `Local: ${JSON.stringify(localCfg)}, Server: ${JSON.stringify(serverCfg)}`);
        }

        // -------------------------------------------------------------
        // Test 14: Repository Discovery & Validation (checkIsRepo)
        // -------------------------------------------------------------
        const localIsRepo = await localVM.simpleGit(localRepoDir).checkIsRepo();
        const serverIsRepo = await serverVM.simpleGit(sshUrl).checkIsRepo();

        const localNonRepoCheck = await localVM.simpleGit(nonRepoDir).checkIsRepo();
        const serverNonRepoCheck = await serverVM.simpleGit(sshNonRepoUrl).checkIsRepo();

        if (localIsRepo === true && serverIsRepo === true &&
            localNonRepoCheck === false && serverNonRepoCheck === false) {
            assertPass('14: checkIsRepo() detects valid git repositories (true) and non-repos (false) on both targets');
        } else {
            assertFail('14: checkIsRepo parity failure', `Repos: local=${localIsRepo} server=${serverIsRepo}; Non-repos: local=${localNonRepoCheck} server=${serverNonRepoCheck}`);
        }

        // -------------------------------------------------------------
        // Test 15: Working Tree Content & Git Diff Equivalence
        // -------------------------------------------------------------
        const localTreeSha = execSync(`git -C "${localRepoDir}" log -1 --format=%T HEAD`).toString().trim();
        const serverTreeSha = execSync(`git -C "${serverRepoDir}" log -1 --format=%T HEAD`).toString().trim();

        if (localTreeSha === serverTreeSha) {
            assertPass(`15: Working tree SHA-1 hashes match perfectly between local and server (${localTreeSha})`);
        } else {
            assertFail('15: Working tree hash mismatch', `Local: ${localTreeSha}, Server: ${serverTreeSha}`);
        }

        const treeDiff = execSync(`git -C "${localRepoDir}" diff ${localTreeSha} ${serverTreeSha}`).toString().trim();
        if (treeDiff === '') {
            assertPass('16: Full raw git diff between local and server trees is 100% empty (byte-for-byte equal)');
        } else {
            assertFail('16: Raw tree diff has differences', treeDiff);
        }

        // -------------------------------------------------------------
        // Test 17: getExecutableFlags Parity (Local and Remote SSH)
        // -------------------------------------------------------------
        // Create an executable script and a non-executable text file in both repos
        const testScriptRel = 'scripts/run.sh';
        const testTextRel = 'docs/notes.txt';

        fs.mkdirSync(path.join(localRepoDir, 'scripts'), { recursive: true });
        fs.mkdirSync(path.join(serverRepoDir, 'scripts'), { recursive: true });
        fs.mkdirSync(path.join(localRepoDir, 'docs'), { recursive: true });
        fs.mkdirSync(path.join(serverRepoDir, 'docs'), { recursive: true });

        const localScriptPath = path.join(localRepoDir, testScriptRel);
        const serverScriptPath = path.join(serverRepoDir, testScriptRel);
        const localTextPath = path.join(localRepoDir, testTextRel);
        const serverTextPath = path.join(serverRepoDir, testTextRel);

        fs.writeFileSync(localScriptPath, '#!/bin/sh\necho "hello"\n', { mode: 0o755 });
        fs.writeFileSync(serverScriptPath, '#!/bin/sh\necho "hello"\n', { mode: 0o755 });
        fs.writeFileSync(localTextPath, 'plain text notes\n', { mode: 0o644 });
        fs.writeFileSync(serverTextPath, 'plain text notes\n', { mode: 0o644 });

        // Stage files in both git indexes (explicitly mark executable on index for Windows/cross-platform parity)
        execSync(`git -C "${localRepoDir}" add "${testScriptRel}" "${testTextRel}"`);
        execSync(`git -C "${serverRepoDir}" add "${testScriptRel}" "${testTextRel}"`);
        execSync(`git -C "${localRepoDir}" update-index --chmod=+x "${testScriptRel}"`);
        execSync(`git -C "${serverRepoDir}" update-index --chmod=+x "${testScriptRel}"`);

        // Configure sandbox BASE pointers for local testing
        localVM.BASE = localScriptPath;
        const localScriptFlags = await localVM.getExecutableFlags(testScriptRel);

        serverVM.BASE = serverScriptPath;
        const serverScriptFlags = await serverVM.getExecutableFlags(testScriptRel);

        localVM.BASE = localTextPath;
        const localTextFlags = await localVM.getExecutableFlags(testTextRel);

        serverVM.BASE = serverTextPath;
        const serverTextFlags = await serverVM.getExecutableFlags(testTextRel);

        if (localScriptFlags.uncommitted === true && serverScriptFlags.uncommitted === true &&
            localTextFlags.uncommitted === false && serverTextFlags.uncommitted === false) {
            assertPass('17: getExecutableFlags() detects executable bit (+x) and non-executable bit (-x) identically for local and SSH');
        } else {
            assertFail('17: getExecutableFlags() parity mismatch',
                `Script uncommitted: local=${localScriptFlags.uncommitted} server=${serverScriptFlags.uncommitted}; ` +
                `Text uncommitted: local=${localTextFlags.uncommitted} server=${serverTextFlags.uncommitted}`);
        }

        // Clean up staged scripts/docs from Test 17 before write/sync tests
        await localVM.simpleGit(localRepoDir).reset(['--hard', 'HEAD']);
        await serverVM.simpleGit(sshUrl).reset(['--hard', 'HEAD']);

        // -------------------------------------------------------------
        // Test 18: Write Git Operations Parity (add, commit, stash, stash pop, checkout --)
        // -------------------------------------------------------------
        fs.writeFileSync(path.join(localRepoDir, 'write_parity.txt'), 'line 1\n', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, 'write_parity.txt'), 'line 1\n', 'utf8');

        const commitMsg = 'Write parity commit with "quotes" and spaces';
        await localVM.simpleGit(localRepoDir).add('write_parity.txt');
        await localVM.simpleGit(localRepoDir).commit(commitMsg);
        await serverVM.simpleGit(sshUrl).add('write_parity.txt');
        await serverVM.simpleGit(sshUrl).commit(commitMsg);

        const localStWrite = await localVM.gitStatus();
        const serverStWrite = await serverVM.gitStatus();
        const localHistWrite = await localVM.gitHistory();
        const serverHistWrite = await serverVM.gitHistory();

        // Modify tracked file -> stash -> verify clean -> stash pop -> verify modified -> checkout -- discard
        fs.writeFileSync(path.join(localRepoDir, 'write_parity.txt'), 'line 1\nmodified for stash\n', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, 'write_parity.txt'), 'line 1\nmodified for stash\n', 'utf8');

        await localVM.simpleGit(localRepoDir).stash();
        await serverVM.simpleGit(sshUrl).stash();
        const localStStashed = await localVM.gitStatus();
        const serverStStashed = await serverVM.gitStatus();

        await localVM.simpleGit(localRepoDir).stash(['pop']);
        await serverVM.simpleGit(sshUrl).stash(['pop']);
        const localStPopped = await localVM.gitStatus();
        const serverStPopped = await serverVM.gitStatus();

        await localVM.simpleGit(localRepoDir).checkout(['--', 'write_parity.txt']);
        await serverVM.simpleGit(sshUrl).checkout(['--', 'write_parity.txt']);
        const localStDiscarded = await localVM.gitStatus();
        const serverStDiscarded = await serverVM.gitStatus();

        if (localStWrite.isClean() && serverStWrite.isClean() &&
            localHistWrite[0].message === commitMsg && serverHistWrite[0].message === commitMsg &&
            localStStashed.isClean() && serverStStashed.isClean() &&
            localStPopped.modified.includes('write_parity.txt') && serverStPopped.modified.includes('write_parity.txt') &&
            localStDiscarded.isClean() && serverStDiscarded.isClean()) {
            assertPass('18: Write Git operations (add, commit with quotes/spaces, stash, stash pop, checkout --) match identically');
        } else {
            assertFail('18: Write Git operations parity mismatch',
                `hist=${localHistWrite[0]?.message}/${serverHistWrite[0]?.message}; stashed=${localStStashed.isClean()}/${serverStStashed.isClean()}; popped=${localStPopped.modified}/${serverStPopped.modified}`);
        }

        // -------------------------------------------------------------
        // Test 19: Remote Sync Parity (remote add, push, fetch, pull, ahead/behind)
        // -------------------------------------------------------------
        const bareOriginDir = path.join(tmpBaseDir, 'bare_origin.git');
        execSync(`git init -b main --bare "${bareOriginDir}"`);
        const bareOriginRemotePath = process.platform === 'win32' ? windowsToGitBashPath(bareOriginDir) : bareOriginDir;

        // Seed bare origin from localRepoDir, then align serverRepoDir to same history
        await localVM.simpleGit(localRepoDir).addRemote('origin', bareOriginDir);
        await localVM.simpleGit(localRepoDir).push(['-u', 'origin', 'main']);

        await serverVM.simpleGit(sshUrl).addRemote('origin', bareOriginRemotePath);
        await serverVM.simpleGit(sshUrl).fetch('origin');
        await serverVM.simpleGit(sshUrl).raw(['reset', '--hard', 'origin/main']);
        await serverVM.simpleGit(sshUrl).raw(['branch', '--set-upstream-to=origin/main', 'main']);

        // Push a new commit from local, fetch on SSH -> verify behind === 1, then pull
        fs.writeFileSync(path.join(localRepoDir, 'sync_from_local.txt'), 'from local\n', 'utf8');
        await localVM.simpleGit(localRepoDir).add('sync_from_local.txt');
        await localVM.simpleGit(localRepoDir).commit('Sync commit from local');
        await localVM.simpleGit(localRepoDir).push('origin', 'main');

        await serverVM.simpleGit(sshUrl).fetch('origin');
        const serverStBehind = await serverVM.gitStatus();
        await serverVM.simpleGit(sshUrl).pull('origin', 'main');

        // Push a new commit from SSH, fetch on local -> verify behind === 1, then pull
        fs.writeFileSync(path.join(serverRepoDir, 'sync_from_ssh.txt'), 'from ssh\n', 'utf8');
        await serverVM.simpleGit(sshUrl).add('sync_from_ssh.txt');
        await serverVM.simpleGit(sshUrl).commit('Sync commit from ssh');
        await serverVM.simpleGit(sshUrl).push('origin', 'main');

        await localVM.simpleGit(localRepoDir).fetch('origin');
        const localStBehind = await localVM.gitStatus();
        await localVM.simpleGit(localRepoDir).pull('origin', 'main');

        const localSyncHead = await localVM.gitCurrentCommit();
        const serverSyncHead = await serverVM.gitCurrentCommit();

        if (serverStBehind.behind === 1 && localStBehind.behind === 1 &&
            localSyncHead === serverSyncHead &&
            fs.existsSync(path.join(localRepoDir, 'sync_from_ssh.txt')) &&
            fs.existsSync(path.join(serverRepoDir, 'sync_from_local.txt'))) {
            assertPass('19: Remote sync (remote add, push, fetch, behind detection, pull) converges to identical HEAD');
        } else {
            assertFail('19: Remote sync parity mismatch',
                `behind: server=${serverStBehind.behind} local=${localStBehind.behind}; heads: ${localSyncHead} vs ${serverSyncHead}`);
        }

        // -------------------------------------------------------------
        // Test 20: Merge Conflict Detection & Resolution Parity
        // -------------------------------------------------------------
        fs.writeFileSync(path.join(localRepoDir, 'conflict_test.txt'), 'base line\n', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, 'conflict_test.txt'), 'base line\n', 'utf8');
        await localVM.simpleGit(localRepoDir).add('conflict_test.txt');
        await localVM.simpleGit(localRepoDir).commit('Add conflict_test.txt');
        await serverVM.simpleGit(sshUrl).add('conflict_test.txt');
        await serverVM.simpleGit(sshUrl).commit('Add conflict_test.txt');

        // Diverge on branch 'conflict-branch'
        await localVM.simpleGit(localRepoDir).checkoutLocalBranch('conflict-branch');
        fs.writeFileSync(path.join(localRepoDir, 'conflict_test.txt'), 'branch change\n', 'utf8');
        await localVM.simpleGit(localRepoDir).add('conflict_test.txt');
        await localVM.simpleGit(localRepoDir).commit('Branch change');
        await localVM.simpleGit(localRepoDir).checkout('main');
        fs.writeFileSync(path.join(localRepoDir, 'conflict_test.txt'), 'main change\n', 'utf8');
        await localVM.simpleGit(localRepoDir).add('conflict_test.txt');
        await localVM.simpleGit(localRepoDir).commit('Main change');

        await serverVM.simpleGit(sshUrl).checkoutLocalBranch('conflict-branch');
        fs.writeFileSync(path.join(serverRepoDir, 'conflict_test.txt'), 'branch change\n', 'utf8');
        await serverVM.simpleGit(sshUrl).add('conflict_test.txt');
        await serverVM.simpleGit(sshUrl).commit('Branch change');
        await serverVM.simpleGit(sshUrl).checkout('main');
        fs.writeFileSync(path.join(serverRepoDir, 'conflict_test.txt'), 'main change\n', 'utf8');
        await serverVM.simpleGit(sshUrl).add('conflict_test.txt');
        await serverVM.simpleGit(sshUrl).commit('Main change');

        let localMergeThrew = false;
        let serverMergeThrew = false;
        try { await localVM.simpleGit(localRepoDir).merge(['conflict-branch']); } catch (_) { localMergeThrew = true; }
        try { await serverVM.simpleGit(sshUrl).merge(['conflict-branch']); } catch (_) { serverMergeThrew = true; }

        const localStConflict = await localVM.gitStatus();
        const serverStConflict = await serverVM.gitStatus();

        // Resolve conflict identically on both
        fs.writeFileSync(path.join(localRepoDir, 'conflict_test.txt'), 'resolved line\n', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, 'conflict_test.txt'), 'resolved line\n', 'utf8');
        await localVM.simpleGit(localRepoDir).add('conflict_test.txt');
        await localVM.simpleGit(localRepoDir).commit('Resolve merge conflict');
        await serverVM.simpleGit(sshUrl).add('conflict_test.txt');
        await serverVM.simpleGit(sshUrl).commit('Resolve merge conflict');

        const localStResolved = await localVM.gitStatus();
        const serverStResolved = await serverVM.gitStatus();

        if (localMergeThrew && serverMergeThrew &&
            localStConflict.conflicted.includes('conflict_test.txt') &&
            serverStConflict.conflicted.includes('conflict_test.txt') &&
            localStResolved.conflicted.length === 0 && serverStResolved.conflicted.length === 0) {
            assertPass('20: Merge conflict detection and resolution behave identically on local and SSH');
        } else {
            assertFail('20: Merge conflict parity mismatch',
                `threw=${localMergeThrew}/${serverMergeThrew}; conflicted=${localStConflict.conflicted}/${serverStConflict.conflicted}`);
        }

        // -------------------------------------------------------------
        // Test 21: Binary Diff (--numstat) & ls-tree -l Size Parsing Parity
        // -------------------------------------------------------------
        const binaryPayload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0xff, 0x42]);
        fs.mkdirSync(path.join(localRepoDir, 'assets'), { recursive: true });
        fs.mkdirSync(path.join(serverRepoDir, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(localRepoDir, 'assets', 'logo.bin'), binaryPayload);
        fs.writeFileSync(path.join(serverRepoDir, 'assets', 'logo.bin'), binaryPayload);
        fs.writeFileSync(path.join(localRepoDir, 'file with spaces.txt'), 'hello spaces\n', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, 'file with spaces.txt'), 'hello spaces\n', 'utf8');

        await localVM.simpleGit(localRepoDir).add(['assets/logo.bin', 'file with spaces.txt']);
        await localVM.simpleGit(localRepoDir).commit('Add binary and spaced files');
        await serverVM.simpleGit(sshUrl).add(['assets/logo.bin', 'file with spaces.txt']);
        await serverVM.simpleGit(sshUrl).commit('Add binary and spaced files');

        const localNumstat = (await localVM.simpleGit(localRepoDir).raw(['-c', 'core.quotepath=false', 'diff', '--numstat', 'HEAD~1', 'HEAD'])).trim();
        const serverNumstat = (await serverVM.simpleGit(sshUrl).raw(['-c', 'core.quotepath=false', 'diff', '--numstat', 'HEAD~1', 'HEAD'])).trim();

        const localLsTree = await localVM.simpleGit(localRepoDir).raw(['-c', 'core.quotepath=false', 'ls-tree', '-r', '-l', 'HEAD']);
        const serverLsTree = await serverVM.simpleGit(sshUrl).raw(['-c', 'core.quotepath=false', 'ls-tree', '-r', '-l', 'HEAD']);
        const localTreeSizes = gitattributesHelper.parseLsTreeSizes(localLsTree);
        const serverTreeSizes = gitattributesHelper.parseLsTreeSizes(serverLsTree);

        if (localNumstat === serverNumstat &&
            localNumstat.includes('-\t-\tassets/logo.bin') &&
            localTreeSizes.get('assets/logo.bin') === binaryPayload.length &&
            serverTreeSizes.get('assets/logo.bin') === binaryPayload.length &&
            localTreeSizes.get('file with spaces.txt') === serverTreeSizes.get('file with spaces.txt')) {
            assertPass('21: Binary diff (--numstat) and ls-tree -l size parsing match identically');
        } else {
            assertFail('21: Binary diff / ls-tree parity mismatch',
                `numstat local=${localNumstat} server=${serverNumstat}`);
        }

        // -------------------------------------------------------------
        // Test 22: .gitattributes, check-attr -a, and add --renormalize Parity
        // -------------------------------------------------------------
        const gitattrContent = '*.psd filter=lfs diff=lfs merge=lfs -text\n*.sh text eol=lf\n';
        fs.writeFileSync(path.join(localRepoDir, '.gitattributes'), gitattrContent, 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, '.gitattributes'), gitattrContent, 'utf8');
        fs.writeFileSync(path.join(localRepoDir, 'design.psd'), 'fake-psd', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, 'design.psd'), 'fake-psd', 'utf8');
        fs.mkdirSync(path.join(localRepoDir, 'scripts'), { recursive: true });
        fs.mkdirSync(path.join(serverRepoDir, 'scripts'), { recursive: true });
        fs.writeFileSync(path.join(localRepoDir, 'scripts', 'build.sh'), '#!/bin/sh\necho ok\n', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, 'scripts', 'build.sh'), '#!/bin/sh\necho ok\n', 'utf8');

        const localCheckAttr = await localVM.simpleGit(localRepoDir).raw(['-c', 'core.quotepath=false', 'check-attr', '-a', '--', 'design.psd', 'scripts/build.sh']);
        const serverCheckAttr = await serverVM.simpleGit(sshUrl).raw(['-c', 'core.quotepath=false', 'check-attr', '-a', '--', 'design.psd', 'scripts/build.sh']);
        const localClassified = gitattributesHelper.classifyCheckedAttributes(gitattributesHelper.parseCheckAttrOutput(localCheckAttr));
        const serverClassified = gitattributesHelper.classifyCheckedAttributes(gitattributesHelper.parseCheckAttrOutput(serverCheckAttr));

        await localVM.simpleGit(localRepoDir).raw(['add', '--renormalize', '.']);
        await serverVM.simpleGit(sshUrl).raw(['add', '--renormalize', '.']);

        if (JSON.stringify(localClassified.lfsFiles) === JSON.stringify(serverClassified.lfsFiles) &&
            localClassified.lfsFiles.includes('design.psd') &&
            JSON.stringify(localClassified.otherAttrFiles) === JSON.stringify(serverClassified.otherAttrFiles) &&
            localClassified.otherAttrFiles.some(e => e.filePath === 'scripts/build.sh')) {
            assertPass('22: git check-attr -a and git add --renormalize . match identically for local and SSH');
        } else {
            assertFail('22: check-attr / renormalize parity mismatch',
                `local=${JSON.stringify(localClassified)} server=${JSON.stringify(serverClassified)}`);
        }

        // -------------------------------------------------------------
        // Test 23: fs_existsSync & fs_getFileSizes 3-Way Parity (Local fs vs SFTP vs SFTP-fallback)
        // -------------------------------------------------------------
        const pool = require(path.join(REPO_ROOT, 'ssh_folder/ssh-connection-pool.js')).getSshConnectionPool();
        const origGetSftp = pool._getSftp.bind(pool);
        const mapToSortedJson = (m) => JSON.stringify(Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0])));

        const localExistsRepo = await sshLib.fs_existsSync(localRepoDir);
        const serverExistsRepo = await sshLib.fs_existsSync(sshUrl);
        const localExistsFile = await sshLib.fs_existsSync(path.join(localRepoDir, 'assets', 'logo.bin'));
        const serverExistsFile = await sshLib.fs_existsSync(`${sshUrl}/assets/logo.bin`);
        const localMissingFile = await sshLib.fs_existsSync(path.join(localRepoDir, 'no_such_file.xyz'));
        const serverMissingFile = await sshLib.fs_existsSync(`${sshUrl}/no_such_file.xyz`);

        const sizeTargets = ['assets/logo.bin', 'file with spaces.txt', 'no_such_file.xyz'];
        const localSizes = await sshLib.fs_getFileSizes(localRepoDir, sizeTargets);
        const serverSizes = await sshLib.fs_getFileSizes(sshUrl, sizeTargets);

        let fallbackExistsRepo, fallbackExistsFile, fallbackMissingFile, fallbackSizes;
        try {
            pool._getSftp = async () => { throw new Error('Unable to start subsystem: sftp'); };
            fallbackExistsRepo = await sshLib.fs_existsSync(sshUrl);
            fallbackExistsFile = await sshLib.fs_existsSync(`${sshUrl}/assets/logo.bin`);
            fallbackMissingFile = await sshLib.fs_existsSync(`${sshUrl}/no_such_file.xyz`);
            fallbackSizes = await sshLib.fs_getFileSizes(sshUrl, sizeTargets);
        } finally {
            pool._getSftp = origGetSftp;
        }

        if (localExistsRepo === true && serverExistsRepo === true && fallbackExistsRepo === true &&
            localExistsFile === true && serverExistsFile === true && fallbackExistsFile === true &&
            localMissingFile === false && serverMissingFile === false && fallbackMissingFile === false &&
            localSizes.get('assets/logo.bin') === binaryPayload.length &&
            mapToSortedJson(localSizes) === mapToSortedJson(serverSizes) &&
            mapToSortedJson(localSizes) === mapToSortedJson(fallbackSizes)) {
            assertPass('23: fs_existsSync() and fs_getFileSizes() match identically across local fs, SFTP, and SFTP-fallback');
        } else {
            assertFail('23: fs_existsSync / fs_getFileSizes 3-way parity mismatch',
                `exists: ${localExistsRepo}/${serverExistsRepo}/${fallbackExistsRepo}, ${localExistsFile}/${serverExistsFile}/${fallbackExistsFile}, ${localMissingFile}/${serverMissingFile}/${fallbackMissingFile}; ` +
                `sizes: local=${mapToSortedJson(localSizes)} sftp=${mapToSortedJson(serverSizes)} fallback=${mapToSortedJson(fallbackSizes)}`);
        }

        // -------------------------------------------------------------
        // Test 24: File Read/Write Round-Trip 3-Way Parity (fs vs SFTP vs SFTP-fallback)
        // -------------------------------------------------------------
        const localSshTempDir = path.join(tmpBaseDir, 'ssh_temp');
        fs.mkdirSync(localSshTempDir, { recursive: true });
        global.SSH_TEMP_FILE_LOCATION = localSshTempDir;

        const spacedRel = 'sub dir/my notes.txt';
        fs.mkdirSync(path.join(localRepoDir, 'sub dir'), { recursive: true });
        fs.mkdirSync(path.join(serverRepoDir, 'sub dir'), { recursive: true });
        fs.writeFileSync(path.join(localRepoDir, spacedRel), 'initial\n', 'utf8');
        fs.writeFileSync(path.join(serverRepoDir, spacedRel), 'initial\n', 'utf8');

        const downloadedPath = await sshLib.sshGet(sshUrl, spacedRel);
        const downloadedContent = fs.readFileSync(downloadedPath, 'utf8');
        const updatedContent = 'updated via SFTP round-trip\n';
        fs.writeFileSync(path.join(localRepoDir, spacedRel), updatedContent, 'utf8');
        fs.writeFileSync(downloadedPath, updatedContent, 'utf8');
        await sshLib.sshPut(sshUrl, spacedRel);

        const localFinalContent = fs.readFileSync(path.join(localRepoDir, spacedRel), 'utf8');
        const serverSftpContent = fs.readFileSync(path.join(serverRepoDir, spacedRel), 'utf8');

        let fallbackDownloadedContent, serverFallbackContent;
        const fallbackContent = 'updated via no-SFTP fallback round-trip\n';
        try {
            pool._getSftp = async () => { throw new Error('Unable to start subsystem: sftp'); };
            const fbDownloadedPath = await sshLib.sshGet(sshUrl, spacedRel);
            fallbackDownloadedContent = fs.readFileSync(fbDownloadedPath, 'utf8');
            fs.writeFileSync(path.join(localRepoDir, spacedRel), fallbackContent, 'utf8');
            fs.writeFileSync(fbDownloadedPath, fallbackContent, 'utf8');
            await sshLib.sshPut(sshUrl, spacedRel);
            serverFallbackContent = fs.readFileSync(path.join(serverRepoDir, spacedRel), 'utf8');
        } finally {
            pool._getSftp = origGetSftp;
        }
        const localFallbackContent = fs.readFileSync(path.join(localRepoDir, spacedRel), 'utf8');

        if (downloadedContent === 'initial\n' &&
            localFinalContent === updatedContent &&
            serverSftpContent === updatedContent &&
            fallbackDownloadedContent === updatedContent &&
            localFallbackContent === fallbackContent &&
            serverFallbackContent === fallbackContent) {
            assertPass('24: File read/write round-trip (fs vs SFTP vs SFTP-fallback) with spaced paths matches byte-for-byte');
        } else {
            assertFail('24: File round-trip 3-way parity mismatch',
                `sftp=${JSON.stringify(serverSftpContent)} fallback=${JSON.stringify(serverFallbackContent)}`);
        }

    } catch (err) {
        assertFail('Fatal error during parity suite execution', err.stack || err.message);
    } finally {
        cleanup();
        printSuiteResult();
    }
}

main();
