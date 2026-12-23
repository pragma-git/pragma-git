'use strict';

const PRESET_ATTRIBUTES = {
    'lfs': 'filter=lfs diff=lfs merge=lfs -text',
    'binary': 'binary',
    'text-auto': 'text=auto',
    'text-lf': 'text eol=lf',
    'text-crlf': 'text eol=crlf',
    'export-ignore': 'export-ignore'
};

/**
 * Escapes HTML special characters for safe rendering in preview panels.
 */
function escapeHtml(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Escapes whitespace in a .gitattributes pattern using Git's [[:space:]] syntax.
 */
function escapeGitattributesPattern(pattern) {
    return String(pattern || '').trim().replace(/\s+/g, '[[:space:]]');
}

/**
 * Builds a single .gitattributes rule line from a pattern and preset key.
 * Returns null if the pattern is empty (except for 'text-auto', which defaults to '*').
 */
function formatGitattributesRule(pattern, preset) {
    let trimmed = String(pattern || '').trim();
    if (!trimmed) {
        if (preset === 'text-auto') {
            trimmed = '*';
        } else {
            return null;
        }
    }
    const attrs = PRESET_ATTRIBUTES[preset] || PRESET_ATTRIBUTES.lfs;
    return `${escapeGitattributesPattern(trimmed)} ${attrs}`;
}

/**
 * Appends a rule line to .gitattributes content unless an identical line already exists.
 * Returns { content, added, ruleLine }.
 */
function appendGitattributesRule(existingContent, ruleLine) {
    const content = String(existingContent || '');
    const normalizedRule = String(ruleLine || '').trim();
    if (!normalizedRule) {
        return { content, added: false, ruleLine: '' };
    }

    const lines = content.split(/\r?\n/).map(l => l.trim());
    if (lines.includes(normalizedRule)) {
        return { content, added: false, ruleLine: normalizedRule };
    }

    const separator = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
    return {
        content: content + separator + normalizedRule + '\n',
        added: true,
        ruleLine: normalizedRule
    };
}

/**
 * Returns true if any non-comment line in .gitattributes enables filter=lfs.
 */
function hasLfsRule(content) {
    const lines = String(content || '').split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        if (/\bfilter=lfs\b/.test(trimmed)) return true;
    }
    return false;
}

/**
 * Splits a list of file paths into chunks safe for command-line invocation
 * (preventing Windows 8191-char command line overflow).
 */
function chunkFilePaths(files, maxFilesPerChunk = 150, maxCharsPerChunk = 3500) {
    const chunks = [];
    let current = [];
    let currentChars = 0;

    for (const file of (files || [])) {
        const f = String(file);
        if (!f) continue;
        const len = f.length + 3;
        if (current.length > 0 && (current.length >= maxFilesPerChunk || currentChars + len > maxCharsPerChunk)) {
            chunks.push(current);
            current = [];
            currentChars = 0;
        }
        current.push(f);
        currentChars += len;
    }
    if (current.length > 0) {
        chunks.push(current);
    }
    return chunks;
}

/**
 * Parses `git check-attr -a -- <files>` output into a Map<filePath, Array<{ attr, value }>>.
 */
function parseCheckAttrOutput(output) {
    const result = new Map();
    const lines = String(output || '').split(/\r?\n/);

    for (const rawLine of lines) {
        if (!rawLine) continue;
        // Format: <path>: <attribute>: <info>
        const lastColon = rawLine.lastIndexOf(': ');
        if (lastColon === -1) continue;
        const value = rawLine.slice(lastColon + 2).trim();
        if (!value || value === 'unspecified') continue;

        const left = rawLine.slice(0, lastColon);
        const attrColon = left.lastIndexOf(': ');
        if (attrColon === -1) continue;

        const filePath = left.slice(0, attrColon);
        const attr = left.slice(attrColon + 2).trim();
        if (!filePath || !attr) continue;

        if (!result.has(filePath)) {
            result.set(filePath, []);
        }
        result.get(filePath).push({ attr, value });
    }
    return result;
}

/**
 * Classifies parsed check-attr entries into LFS-matched files and files with other attributes.
 */
function classifyCheckedAttributes(attrMap) {
    const lfsFiles = [];
    const otherAttrFiles = [];

    for (const [filePath, attrs] of attrMap.entries()) {
        const isLfs = attrs.some(a => a.attr === 'filter' && a.value === 'lfs');
        if (isLfs) {
            lfsFiles.push(filePath);
        }

        const otherAttrs = attrs.filter(a => {
            if (!isLfs) return true;
            if ((a.attr === 'filter' || a.attr === 'diff' || a.attr === 'merge') && a.value === 'lfs') {
                return false;
            }
            if (a.attr === 'text' && a.value === 'unset') {
                return false;
            }
            return true;
        });

        if (otherAttrs.length > 0) {
            otherAttrFiles.push({ filePath, attrs: otherAttrs });
        }
    }

    return { lfsFiles, otherAttrFiles };
}

/**
 * Parses `git -c core.quotepath=false ls-tree -l <commit> -- <files>` output
 * into a Map<filePath, { sha, size }>.
 */
function parseLsTreeEntries(output) {
    const entries = new Map();
    const lines = String(output || '').split(/\r?\n/);
    for (const line of lines) {
        if (!line) continue;
        const tabIdx = line.indexOf('\t');
        if (tabIdx === -1) continue;
        const left = line.slice(0, tabIdx).trim();
        const filePath = line.slice(tabIdx + 1);
        const parts = left.split(/\s+/);
        if (parts.length < 4) continue;
        const sha = parts[2];
        const sizeStr = parts[parts.length - 1];
        if (!filePath || !sizeStr || sizeStr === '-') continue;
        const size = Number(sizeStr);
        if (Number.isFinite(size)) {
            entries.set(filePath, { sha, size });
        }
    }
    return entries;
}

/**
 * Parses `git -c core.quotepath=false ls-tree -l <commit> -- <files>` output
 * into a Map<filePath, sizeInBytes>.
 */
function parseLsTreeSizes(output) {
    const sizes = new Map();
    for (const [filePath, entry] of parseLsTreeEntries(output).entries()) {
        sizes.set(filePath, entry.size);
    }
    return sizes;
}

/**
 * Extracts the real object byte size from a Git LFS pointer text,
 * or returns null if the text is not a valid Git LFS pointer.
 */
function parseLfsPointerSize(pointerText) {
    const text = String(pointerText || '');
    if (!/^version https:\/\/git-lfs\.github\.com\/spec\/v1\b/m.test(text)) {
        return null;
    }
    const match = text.match(/^size (\d+)\s*$/m);
    if (!match) return null;
    const size = Number(match[1]);
    return Number.isFinite(size) ? size : null;
}

/**
 * Formats byte count into human-readable size string (MB / KB / B).
 */
function formatFileSize(bytes) {
    if (bytes >= 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (bytes >= 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${bytes} B`;
}

module.exports = {
    PRESET_ATTRIBUTES,
    escapeHtml,
    escapeGitattributesPattern,
    formatGitattributesRule,
    appendGitattributesRule,
    hasLfsRule,
    chunkFilePaths,
    parseCheckAttrOutput,
    classifyCheckedAttributes,
    parseLsTreeEntries,
    parseLsTreeSizes,
    parseLfsPointerSize,
    formatFileSize
};
