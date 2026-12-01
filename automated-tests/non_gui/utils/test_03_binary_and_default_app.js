#!/usr/bin/env node
// test_03_binary_and_default_app.js - Unit tests for util_module non-text detection & OS default app helper

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const util = require(path.join(REPO_ROOT, 'util_module.js'));
const { assertPass, assertFail, printSuiteResult } = require(path.join(REPO_ROOT, 'automated-tests/test_setup.js'));

console.log('Running Suite: util_module Non-Text Detection & OS Default App Helper');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pragma-util-bin-test-'));

try {
    // Test 3.1: isNonTextFile on empty, missing, and directory inputs
    try {
        const emptyFile = path.join(tmpDir, 'empty.txt');
        fs.writeFileSync(emptyFile, '');
        assert.strictEqual(util.isNonTextFile(emptyFile), false, '0-byte file should be treated as text');
        assert.strictEqual(util.isNonTextFile(Buffer.alloc(0)), false, 'Empty buffer should be treated as text');
        assert.strictEqual(util.isNonTextFile(path.join(tmpDir, 'does_not_exist.bin')), false, 'Missing file should return false');
        assert.strictEqual(util.isNonTextFile(tmpDir), false, 'Directory path should return false');
        assert.strictEqual(util.isNonTextFile(null), false, 'null should return false');
        assertPass('3.1: isNonTextFile safely treats empty, missing, null, and directory inputs as non-binary');
    } catch (err) {
        assertFail('3.1: isNonTextFile edge cases', err.message);
    }

    // Test 3.2: isNonTextFile on text files and text buffers
    try {
        const textFile = path.join(tmpDir, 'notes.md');
        const textContent = 'Hello Pragma-git!\nLine 2 with UTF-8: åäö\n';
        fs.writeFileSync(textFile, textContent, 'utf8');
        assert.strictEqual(util.isNonTextFile(textFile), false, 'UTF-8 text file should return false');
        assert.strictEqual(util.isNonTextFile(Buffer.from(textContent, 'utf8')), false, 'UTF-8 text buffer should return false');
        assertPass('3.2: isNonTextFile identifies UTF-8 text files and buffers as text');
    } catch (err) {
        assertFail('3.2: isNonTextFile text detection', err.message);
    }

    // Test 3.3: isNonTextFile on binary files and buffers
    try {
        const binFile = path.join(tmpDir, 'sample.png');
        const pngHeaderAndBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
        fs.writeFileSync(binFile, pngHeaderAndBytes);
        assert.strictEqual(util.isNonTextFile(binFile), true, 'PNG binary file should return true');
        assert.strictEqual(util.isNonTextFile(pngHeaderAndBytes), true, 'PNG binary buffer should return true');
        assertPass('3.3: isNonTextFile identifies binary files and buffers as non-text');
    } catch (err) {
        assertFail('3.3: isNonTextFile binary detection', err.message);
    }

    // Test 3.4: openInOsDefaultApp handles missing files gracefully without throwing
    (async () => {
        try {
            const missingPath = path.join(tmpDir, 'nonexistent_file.xyz123');
            const res = await util.openInOsDefaultApp(missingPath, { openItem: () => false });
            assert.strictEqual(res.opened, false, 'Missing file should return opened: false');
            assertPass('3.4: openInOsDefaultApp returns { opened: false } gracefully for missing files');
        } catch (err) {
            assertFail('3.4: openInOsDefaultApp missing file handling', err.message);
        } finally {
            try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
            printSuiteResult();
        }
    })();
} catch (err) {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    assertFail('Suite setup error', err.message);
    printSuiteResult();
}
