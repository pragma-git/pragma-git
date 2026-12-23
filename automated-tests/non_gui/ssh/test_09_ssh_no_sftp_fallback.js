#!/usr/bin/env node
/**
 * test_09_ssh_no_sftp_fallback.js - Tests all SshConnectionPool execCommand fallbacks
 * when the remote SSH server does not provide an SFTP subsystem.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, startEphemeralSshServer } = require('./ssh_test_helper.js');
const sshLib = require(path.join(REPO_ROOT, 'ssh_folder/ssh-folder-lib.js'));
const { getSshConnectionPool } = require(path.join(REPO_ROOT, 'ssh_folder/ssh-connection-pool.js'));
const { assertPass, assertFail, printSuiteResult } = require(path.join(REPO_ROOT, 'automated-tests/test_setup.js'));

console.log('Running Suite: SSH Non-SFTP Fallback Operations Tests');

(async () => {
    const env = startEphemeralSshServer();
    const pool = getSshConnectionPool();
    const origGetSftp = pool._getSftp.bind(pool);
    const origTempLocation = global.SSH_TEMP_FILE_LOCATION;

    try {
        // Force all SFTP channel attempts to fail so every method exercises its execCommand fallback
        pool._getSftp = async () => {
            throw new Error('Unable to start subsystem: sftp');
        };

        const localTempBase = path.join(env.sandboxDir, 'local_ssh_temp');
        fs.mkdirSync(localTempBase, { recursive: true });
        global.SSH_TEMP_FILE_LOCATION = localTempBase;

        const remoteDir = path.join(env.sandboxDir, 'no_sftp_repo');
        const nestedRemoteDir = path.join(remoteDir, 'nested dir');
        const sshUrl = env.makeSshUrl(remoteDir);
        const nestedSshUrl = env.makeSshUrl(nestedRemoteDir);

        // 9.1: fs_mkdir fallback (mkdir -p)
        await sshLib.fs_mkdir(nestedSshUrl);
        if (fs.existsSync(nestedRemoteDir)) {
            assertPass('9.1: fs_mkdir() creates nested directory with spaces via execCommand fallback');
        } else {
            assertFail('9.1: fs_mkdir() fallback failed', `Missing: ${nestedRemoteDir}`);
        }

        // 9.2: fs_existsSync fallback (test -e)
        const existsTrue = await sshLib.fs_existsSync(nestedSshUrl);
        const existsFalse = await sshLib.fs_existsSync(env.makeSshUrl(path.join(remoteDir, 'does_not_exist')));
        if (existsTrue === true && existsFalse === false) {
            assertPass('9.2: fs_existsSync() detects existing and missing paths via execCommand fallback');
        } else {
            assertFail('9.2: fs_existsSync() fallback failed', `existsTrue=${existsTrue}, existsFalse=${existsFalse}`);
        }

        // 9.3: sshPut fallback (cat > file) including spaced path
        const relFile = 'nested dir/payload with spaces.txt';
        const localTempFile = path.join(localTempBase, 'nested dir', 'payload with spaces.txt');
        fs.mkdirSync(path.dirname(localTempFile), { recursive: true });
        const payload = 'No-SFTP fallback payload\nline 2\n';
        fs.writeFileSync(localTempFile, payload, 'utf8');

        await sshLib.sshPut(sshUrl, relFile);
        const remoteFile = path.join(remoteDir, 'nested dir', 'payload with spaces.txt');
        if (fs.existsSync(remoteFile) && fs.readFileSync(remoteFile, 'utf8') === payload) {
            assertPass('9.3: sshPut() uploads spaced file via execCommand fallback');
        } else {
            assertFail('9.3: sshPut() fallback failed');
        }

        // 9.4: sshPutSimple fallback with +x on pragma-merge helper
        const localHelper = path.join(env.sandboxDir, 'pragma-merge-test');
        fs.writeFileSync(localHelper, '#!/bin/sh\necho ok\n', 'utf8');
        const remoteHelper = path.join(remoteDir, 'pragma-merge-test');
        await sshLib.sshPutSimple(localHelper, env.makeSshUrl(remoteHelper));
        const helperMode = fs.existsSync(remoteHelper) ? (fs.statSync(remoteHelper).mode & 0o111) : 0;
        if (fs.existsSync(remoteHelper) && (process.platform === 'win32' || helperMode !== 0)) {
            assertPass('9.4: sshPutSimple() uploads and marks pragma-merge helper executable via fallback');
        } else {
            assertFail('9.4: sshPutSimple() fallback failed', `mode=${helperMode}`);
        }

        // 9.5: sshGet fallback (cat file)
        fs.unlinkSync(localTempFile);
        const downloaded = await sshLib.sshGet(sshUrl, relFile);
        if (fs.existsSync(downloaded) && fs.readFileSync(downloaded, 'utf8') === payload) {
            assertPass('9.5: sshGet() downloads spaced file via execCommand fallback');
        } else {
            assertFail('9.5: sshGet() fallback failed');
        }

        // 9.6: sshLs fallback (ls -1Ap)
        const entries = await sshLib.sshLs(sshUrl, 'nested dir');
        if (entries.some(e => e.name === 'payload with spaces.txt' && !e.isDirectory)) {
            assertPass('9.6: sshLs() lists directory entries via execCommand fallback');
        } else {
            assertFail('9.6: sshLs() fallback failed', JSON.stringify(entries));
        }

        // 9.7: fs_getFileSizes fallback (wc -c)
        const binRel = 'nested dir/data.bin';
        const binBuf = Buffer.from([0x00, 0x01, 0x02, 0xff, 0x10]);
        fs.writeFileSync(path.join(remoteDir, binRel), binBuf);
        const sizes = await sshLib.fs_getFileSizes(sshUrl, [relFile, binRel, 'missing.txt']);
        if (sizes.get(relFile) === Buffer.byteLength(payload, 'utf8') &&
            sizes.get(binRel) === binBuf.length &&
            !sizes.has('missing.txt')) {
            assertPass('9.7: fs_getFileSizes() returns accurate byte sizes via execCommand fallback');
        } else {
            assertFail('9.7: fs_getFileSizes() fallback failed', JSON.stringify(Array.from(sizes.entries())));
        }
    } catch (err) {
        assertFail('9.x: Unexpected error in non-SFTP fallback suite', err.stack || err.message);
    } finally {
        pool._getSftp = origGetSftp;
        global.SSH_TEMP_FILE_LOCATION = origTempLocation;
        env.stop();
        printSuiteResult();
    }
})();
