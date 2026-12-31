#!/usr/bin/env node
/**
 * test_02_ssh_folder_validation.js - Tests fs_existsSync and remote folder/repo/error detection
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { REPO_ROOT, startEphemeralSshServer } = require('./ssh_test_helper.js');
const sshLib = require(path.join(REPO_ROOT, 'ssh_folder/ssh-folder-lib.js'));
const { assertPass, assertFail, printSuiteResult } = require(path.join(REPO_ROOT, 'automated-tests/test_setup.js'));

console.log('Running Suite: SSH Folder & Repository Validation Tests');

(async () => {
    const env = startEphemeralSshServer();
    try {
        // Test 1: Existing directory on server
        const existingDir = path.join(env.sandboxDir, 'existing_dir');
        fs.mkdirSync(existingDir, { recursive: true });
        const exists1 = await sshLib.fs_existsSync(env.makeSshUrl(existingDir));
        if (exists1 === true && sshLib.fs_existsSync.lastReason === '') {
            assertPass('2.1: Existing directory on server detected accurately');
        } else {
            assertFail('2.1: Existing directory detection', `exists=${exists1}, reason=${sshLib.fs_existsSync.lastReason}`);
        }

        // Test 2: Non-existing directory on server
        const missingDir = path.join(env.sandboxDir, 'missing_dir_xyz');
        const exists2 = await sshLib.fs_existsSync(env.makeSshUrl(missingDir));
        if (exists2 === false && sshLib.fs_existsSync.lastReason === 'not a folder') {
            assertPass('2.2: Non-existing directory detected as missing (reason: not a folder)');
        } else {
            assertFail('2.2: Non-existing directory detection', `exists=${exists2}, reason=${sshLib.fs_existsSync.lastReason}`);
        }

        // Test 3: Existing non-repo directory (missing .git/HEAD)
        const plainDir = path.join(env.sandboxDir, 'plain_dir');
        fs.mkdirSync(plainDir, { recursive: true });
        const exists3 = await sshLib.fs_existsSync(`${env.makeSshUrl(plainDir)}/.git/HEAD`);
        if (exists3 === false) {
            assertPass('2.3: Non-repo folder identified accurately (missing .git/HEAD)');
        } else {
            assertFail('2.3: Non-repo folder check', `exists=${exists3}`);
        }

        // Test 4: Existing valid Git repo (.git/HEAD exists)
        const repoDir = path.join(env.sandboxDir, 'valid_git_repo');
        fs.mkdirSync(repoDir, { recursive: true });
        execSync(`git -C "${repoDir}" init -b main`, { stdio: 'ignore' });
        const exists4 = await sshLib.fs_existsSync(`${env.makeSshUrl(repoDir)}/.git/HEAD`);
        if (exists4 === true) {
            assertPass('2.4: Valid Git repo identified accurately (.git/HEAD exists)');
        } else {
            assertFail('2.4: Valid Git repo check', `exists=${exists4}`);
        }

        // Test 5: Rejected key sets lastReason = 'key not accepted' (or 'key rejected')
        const badKey = path.join(env.sandboxDir, 'unauth_key');
        sshLib.generateLocalSshKey(badKey);
        const exists5 = await sshLib.fs_existsSync(env.makeSshUrl(existingDir), badKey);
        if (exists5 === false && (sshLib.fs_existsSync.lastReason === 'key not accepted' || sshLib.fs_existsSync.lastReason === 'key rejected')) {
            assertPass('2.5: Unauthorized SSH key sets fs_existsSync.lastReason = "key not accepted"');
        } else {
            assertFail('2.5: Rejected key classification', `exists=${exists5}, reason=${sshLib.fs_existsSync.lastReason}`);
        }

        // Test 6: Unreachable host sets lastReason = 'no network'
        const exists6 = await sshLib.fs_existsSync(`ssh://${env.user}@invalid-host-pragma-test.invalid/tmp`, env.defaultKey);
        if (exists6 === false && sshLib.fs_existsSync.lastReason === 'no network') {
            assertPass('2.6: Inaccessible host handled cleanly (reason: no network)');
        } else {
            assertFail('2.6: Inaccessible host classification', `exists=${exists6}, reason=${sshLib.fs_existsSync.lastReason}`);
        }

        // Test 7: fs_isGitRepo detects standard Git repo (local and SSH)
        const isRepoLocal7 = await sshLib.fs_isGitRepo(repoDir);
        const isRepoSsh7 = await sshLib.fs_isGitRepo(env.makeSshUrl(repoDir));
        if (isRepoLocal7 === true && isRepoSsh7 === true) {
            assertPass('2.7: fs_isGitRepo() detects standard Git repo on local and SSH');
        } else {
            assertFail('2.7: fs_isGitRepo() standard repo detection', `local=${isRepoLocal7}, ssh=${isRepoSsh7}`);
        }

        // Test 8: fs_isGitRepo detects Git worktree (.git pointer file) on local and SSH
        execSync(`git -C "${repoDir}" -c user.name="Test" -c user.email="test@example.com" commit --allow-empty -m "init"`, { stdio: 'ignore' });
        const worktreeDir = path.join(env.sandboxDir, 'linked_worktree');
        execSync(`git -C "${repoDir}" worktree add -b wt-branch "${worktreeDir}"`, { stdio: 'ignore' });
        const isWtLocal8 = await sshLib.fs_isGitRepo(worktreeDir);
        const isWtSsh8 = await sshLib.fs_isGitRepo(env.makeSshUrl(worktreeDir));
        if (isWtLocal8 === true && isWtSsh8 === true) {
            assertPass('2.8: fs_isGitRepo() detects Git worktree (.git file) on local and SSH');
        } else {
            assertFail('2.8: fs_isGitRepo() worktree detection', `local=${isWtLocal8}, ssh=${isWtSsh8}`);
        }

        // Test 9: fs_isGitRepo rejects plain directory and broken .git gitdir pointer
        const brokenWtDir = path.join(env.sandboxDir, 'broken_worktree');
        fs.mkdirSync(brokenWtDir, { recursive: true });
        fs.writeFileSync(path.join(brokenWtDir, '.git'), 'gitdir: ../nonexistent_gitdir\n', 'utf8');
        const isPlainLocal9 = await sshLib.fs_isGitRepo(plainDir);
        const isPlainSsh9 = await sshLib.fs_isGitRepo(env.makeSshUrl(plainDir));
        const isBrokenLocal9 = await sshLib.fs_isGitRepo(brokenWtDir);
        const isBrokenSsh9 = await sshLib.fs_isGitRepo(env.makeSshUrl(brokenWtDir));
        if (isPlainLocal9 === false && isPlainSsh9 === false && isBrokenLocal9 === false && isBrokenSsh9 === false) {
            assertPass('2.9: fs_isGitRepo() rejects plain dir and broken .git pointer on local and SSH');
        } else {
            assertFail('2.9: fs_isGitRepo() negative checks', `plainLocal=${isPlainLocal9}, plainSsh=${isPlainSsh9}, brokenLocal=${isBrokenLocal9}, brokenSsh=${isBrokenSsh9}`);
        }
    } catch (err) {
        assertFail('2.x: Unexpected error in folder validation suite', err.stack || err.message);
    } finally {
        env.stop();
        printSuiteResult();
    }
})();
