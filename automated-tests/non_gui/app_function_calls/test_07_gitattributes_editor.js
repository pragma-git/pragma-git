#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '../../..');
const helper = require(path.join(repoRoot, 'lib', 'gitattributesHelper.js'));

let passed = 0;
let failed = 0;

function assert(condition, description, details) {
    if (condition) {
        console.log(`[PASS] ${description}`);
        passed++;
    } else {
        console.log(`[FAIL] ${description}${details ? ' — ' + details : ''}`);
        failed++;
    }
}

// 1. formatGitattributesRule
assert(
    helper.formatGitattributesRule('*.psd', 'lfs') === '*.psd filter=lfs diff=lfs merge=lfs -text',
    'formatGitattributesRule formats Git LFS rule'
);
assert(
    helper.formatGitattributesRule('my asset file.bin', 'lfs') === 'my[[:space:]]asset[[:space:]]file.bin filter=lfs diff=lfs merge=lfs -text',
    'formatGitattributesRule escapes spaces with [[:space:]]'
);
assert(
    helper.formatGitattributesRule('', 'text-auto') === '* text=auto',
    'formatGitattributesRule defaults empty pattern to * for text-auto'
);
assert(
    helper.formatGitattributesRule('', 'lfs') === null,
    'formatGitattributesRule returns null for empty pattern on lfs preset'
);
assert(
    helper.formatGitattributesRule('*.sh', 'text-lf') === '*.sh text eol=lf',
    'formatGitattributesRule formats text-lf rule'
);
assert(
    helper.formatGitattributesRule('*.png', 'binary') === '*.png binary',
    'formatGitattributesRule formats binary rule'
);

// 2. appendGitattributesRule
const app1 = helper.appendGitattributesRule('', '*.psd filter=lfs diff=lfs merge=lfs -text');
assert(
    app1.added === true && app1.content === '*.psd filter=lfs diff=lfs merge=lfs -text\n',
    'appendGitattributesRule adds rule to empty content'
);
const app2 = helper.appendGitattributesRule(app1.content, '*.psd filter=lfs diff=lfs merge=lfs -text');
assert(
    app2.added === false && app2.content === app1.content,
    'appendGitattributesRule skips duplicate rule'
);
const app3 = helper.appendGitattributesRule('*.sh text eol=lf', '*.bin binary');
assert(
    app3.added === true && app3.content === '*.sh text eol=lf\n*.bin binary\n',
    'appendGitattributesRule inserts newline separator when missing'
);

// 3. hasLfsRule
assert(
    helper.hasLfsRule('*.psd filter=lfs diff=lfs merge=lfs -text\n') === true,
    'hasLfsRule detects active filter=lfs rule'
);
assert(
    helper.hasLfsRule('# *.psd filter=lfs diff=lfs merge=lfs -text\n*.sh text eol=lf\n') === false,
    'hasLfsRule ignores commented-out filter=lfs lines'
);
assert(
    helper.hasLfsRule('* text=auto\n*.png binary\n') === false,
    'hasLfsRule returns false when no LFS rule is present'
);

// 4. chunkFilePaths
const chunks = helper.chunkFilePaths(['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'], 2, 1000);
assert(
    chunks.length === 3 && chunks[0].length === 2 && chunks[2].length === 1,
    'chunkFilePaths splits arrays by maxFilesPerChunk'
);

// 5. parseCheckAttrOutput & classifyCheckedAttributes
const sampleCheckAttr = [
    'assets/model.psd: text: unset',
    'assets/model.psd: diff: lfs',
    'assets/model.psd: merge: lfs',
    'assets/model.psd: filter: lfs',
    'scripts/build.sh: text: set',
    'scripts/build.sh: eol: lf',
    'docs/readme.md: filter: unspecified',
    'dir:name/file.bin: binary: set',
    'dir:name/file.bin: text: unset'
].join('\n');

const parsed = helper.parseCheckAttrOutput(sampleCheckAttr);
const classified = helper.classifyCheckedAttributes(parsed);
assert(
    classified.lfsFiles.length === 1 && classified.lfsFiles[0] === 'assets/model.psd',
    'classifyCheckedAttributes identifies LFS files'
);
assert(
    classified.otherAttrFiles.length === 2 &&
    classified.otherAttrFiles.some(e => e.filePath === 'scripts/build.sh') &&
    classified.otherAttrFiles.some(e => e.filePath === 'dir:name/file.bin'),
    'classifyCheckedAttributes separates non-LFS attributes and preserves colons in paths'
);

// 6. Real git check-attr integration test
(async () => {
const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'pragma-git-attr-test-'));
try {
    execFileSync('git', ['init', '-q'], { cwd: tmpRepo });
    fs.writeFileSync(
        path.join(tmpRepo, '.gitattributes'),
        '*.psd filter=lfs diff=lfs merge=lfs -text\n*.sh text eol=lf\n',
        'utf8'
    );
    fs.writeFileSync(path.join(tmpRepo, 'design.psd'), 'fake-binary', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'run.sh'), '#!/bin/sh\necho ok\n', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'notes.txt'), 'plain', 'utf8');

    const attrOut = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'check-attr', '-a', '--', 'design.psd', 'run.sh', 'notes.txt'],
        { cwd: tmpRepo, encoding: 'utf8' }
    );
    const liveParsed = helper.parseCheckAttrOutput(attrOut);
    const liveClassified = helper.classifyCheckedAttributes(liveParsed);

    assert(
        liveClassified.lfsFiles.length === 1 && liveClassified.lfsFiles[0] === 'design.psd',
        'Real git check-attr matches LFS file via .gitattributes'
    );
    assert(
        liveClassified.otherAttrFiles.length === 1 &&
        liveClassified.otherAttrFiles[0].filePath === 'run.sh' &&
        liveClassified.otherAttrFiles[0].attrs.some(a => a.attr === 'eol' && a.value === 'lf'),
        'Real git check-attr matches eol=lf attribute on .sh file'
    );

    const { fs_getFileSizes } = require(path.join(repoRoot, 'ssh_folder', 'ssh-folder-lib.js'));
    const sizes = await fs_getFileSizes(tmpRepo, ['design.psd', 'run.sh', 'missing.bin']);
    assert(
        sizes.get('design.psd') === Buffer.byteLength('fake-binary', 'utf8') &&
        sizes.has('run.sh') &&
        !sizes.has('missing.bin'),
        'fs_getFileSizes returns byte sizes for local files and skips missing paths'
    );

    const lsTreeSample = [
        '100644 blob e69de29bb2d1d6434b8b29ae775ad8c2e48c5391    1024\tassets/icon.png',
        '160000 commit 0123456789abcdef0123456789abcdef01234567       -\tsubmod'
    ].join('\n');
    const lsSizes = helper.parseLsTreeSizes(lsTreeSample);
    assert(
        lsSizes.get('assets/icon.png') === 1024 && !lsSizes.has('submod'),
        'parseLsTreeSizes parses blob byte sizes and skips submodule entries'
    );

    const lfsPointer = [
        'version https://git-lfs.github.com/spec/v1',
        'oid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393',
        'size 12582912',
        ''
    ].join('\n');
    assert(
        helper.parseLfsPointerSize(lfsPointer) === 12582912 &&
        helper.parseLfsPointerSize('plain text file\nsize 100\n') === null,
        'parseLfsPointerSize extracts real byte size from LFS pointers and ignores regular text'
    );
} finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
}

// 7. Settings.html tab ordering and DOM elements
const settingsHtml = fs.readFileSync(path.join(repoRoot, 'settings.html'), 'utf8');
const idxSoftware = settingsHtml.indexOf('id="SoftwareTab"');
const idxClone = settingsHtml.indexOf('id="cloneTab"');
const idxAdd = settingsHtml.indexOf('id="addTab"');
const idxRemote = settingsHtml.indexOf('id="gitHubTab"');
const idxIgnore = settingsHtml.indexOf('id="gitignoreTab"');
const idxLfs = settingsHtml.indexOf('id="gitattributesTab"');

assert(
    idxSoftware > -1 && idxSoftware < idxClone && idxClone < idxAdd && idxAdd < idxRemote && idxRemote < idxIgnore && idxIgnore < idxLfs,
    'settings.html tool tabs ordered: Software -> Clone -> Add Repo -> Remote -> Ignore -> Attributes (LFS)'
);
assert(
    settingsHtml.includes('id="gitattributesTab"') &&
    settingsHtml.includes('>Attributes (LFS)</button>') &&
    settingsHtml.includes('id="gitAttributesDiv"') &&
    settingsHtml.includes('id="gitattributesText"') &&
    settingsHtml.includes('openGitattributesEditor()'),
    'settings.html contains Lfs tab, gitattributes preview, and editor button'
);

// 8. edit_attributes.html structure
const editAttrHtml = fs.readFileSync(path.join(repoRoot, 'edit_attributes.html'), 'utf8');
assert(
    editAttrHtml.includes('<title>Git-attributes Editor</title>') &&
    editAttrHtml.includes('id="attributesFile"') &&
    editAttrHtml.includes('id="attributesPreview"') &&
    editAttrHtml.includes('renormalizeGitIndex()') &&
    editAttrHtml.includes('resetGitAttributes()') &&
    editAttrHtml.includes('addQuickRule()'),
    'edit_attributes.html contains editor, quick-add, renormalize, reset, and preview'
);

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
})();
