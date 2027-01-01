//
// sshTerminal.js - Built-in macOS-styled SSH terminal powered by xterm.js + ssh2
//

const { Terminal } = require('@xterm/xterm');
const { FitAddon } = require('@xterm/addon-fit');
const { getSshConnectionPool, parseSshUrlRaw } = require('./ssh_folder/ssh-connection-pool.js');

const MAC_TERMINAL_LIGHT = {
    background: '#ffffff',
    foreground: '#000000',
    cursor: '#000000',
    cursorAccent: '#ffffff',
    selectionBackground: '#b5d5ff',
    selectionForeground: '#000000',
    black: '#000000',
    red: '#990000',
    green: '#00a600',
    yellow: '#999900',
    blue: '#0000b2',
    magenta: '#b200b2',
    cyan: '#00a6b2',
    white: '#bfbfbf',
    brightBlack: '#666666',
    brightRed: '#e50000',
    brightGreen: '#00d900',
    brightYellow: '#e5e500',
    brightBlue: '#0000ff',
    brightMagenta: '#e500e5',
    brightCyan: '#00e5e5',
    brightWhite: '#e5e5e5'
};

const MAC_TERMINAL_DARK = {
    background: '#1e1e1e',
    foreground: '#f2f2f2',
    cursor: '#f2f2f2',
    cursorAccent: '#1e1e1e',
    selectionBackground: '#3f638b',
    selectionForeground: '#ffffff',
    black: '#000000',
    red: '#c23621',
    green: '#25bc24',
    yellow: '#adad27',
    blue: '#492ee1',
    magenta: '#d338d3',
    cyan: '#33bbc8',
    white: '#cbcccd',
    brightBlack: '#818383',
    brightRed: '#fc391f',
    brightGreen: '#31e722',
    brightYellow: '#eaec23',
    brightBlue: '#5833ff',
    brightMagenta: '#f935f8',
    brightCyan: '#14f0f0',
    brightWhite: '#e9ebeb'
};

let term = null;
let fitAddon = null;
let activeShell = null;
let sshUrl = '';
let sshKey = '';
let remoteFolder = '';
let isClosing = false;

function shellQuoteSingle(str) {
    return `'${String(str).replace(/'/g, "'\\''")}'`;
}

function resolveIsDarkMode() {
    try {
        const ls = global.localState || (window.opener && window.opener.localState);
        if (ls && typeof ls.dark === 'boolean') return ls.dark;
        const st = global.state || (window.opener && window.opener.state);
        if (st && st.darkmode === 'darkmode') return true;
        if (st && st.darkmode === 'lightmode') return false;
    } catch (e) {}
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function applyTerminalTheme() {
    const isDark = resolveIsDarkMode();
    const themeClass = isDark ? 'dark' : 'light';
    const removeClass = isDark ? 'light' : 'dark';
    document.documentElement.classList.remove(removeClass);
    document.documentElement.classList.add(themeClass);
    if (document.body) {
        document.body.classList.remove(removeClass);
        document.body.classList.add(themeClass);
    }
    const theme = isDark ? MAC_TERMINAL_DARK : MAC_TERMINAL_LIGHT;
    const container = document.getElementById('terminalContainer');
    if (container) {
        container.style.backgroundColor = theme.background;
    }
    if (term) {
        term.options.theme = theme;
    }
}

function setStatus(state, label) {
    const dot = document.getElementById('statusDot');
    const text = document.getElementById('statusLabel');
    const btn = document.getElementById('reconnectBtn');
    if (dot) dot.className = 'status-dot ' + state;
    if (text) text.innerText = label;
    if (btn) btn.style.display = state === 'disconnected' ? 'inline-block' : 'none';
}

function fitAndResize() {
    if (!term || !fitAddon) return;
    try {
        fitAddon.fit();
        if (activeShell) {
            activeShell.resize(term.rows, term.cols);
        }
    } catch (e) {}
}

function closeActiveShell() {
    if (activeShell) {
        const shell = activeShell;
        activeShell = null;
        try {
            shell.close();
        } catch (e) {}
    }
}

async function connectShell() {
    closeActiveShell();
    setStatus('connecting', 'Connecting...');

    if (!sshUrl) {
        setStatus('disconnected', 'No SSH URL');
        term.writeln('\x1b[31mError: No SSH repository URL provided.\x1b[0m');
        return;
    }

    try {
        const pool = getSshConnectionPool();
        fitAndResize();
        const shell = await pool.openShell(sshUrl, {
            sshKey,
            cols: term.cols,
            rows: term.rows,
            term: 'xterm-256color'
        });
        activeShell = shell;
        setStatus('connected', 'Connected');
        term.focus();

        shell.stream.on('data', (chunk) => {
            if (!term) return;
            term.write(Buffer.isBuffer(chunk) ? new Uint8Array(chunk) : String(chunk));
        });

        shell.stream.stderr.on('data', (chunk) => {
            if (!term) return;
            term.write(Buffer.isBuffer(chunk) ? new Uint8Array(chunk) : String(chunk));
        });

        shell.stream.on('close', () => {
            if (activeShell === shell) {
                activeShell = null;
            }
            if (!isClosing) {
                setStatus('disconnected', 'Disconnected');
                term.writeln('\r\n\x1b[33m[Connection closed]\x1b[0m');
            }
        });

        if (remoteFolder && remoteFolder !== '/') {
            shell.write(`cd ${shellQuoteSingle(remoteFolder)}\n`);
        }
    } catch (err) {
        setStatus('disconnected', 'Connection failed');
        const msg = (err && err.message) ? err.message : String(err);
        term.writeln(`\r\n\x1b[31mSSH connection failed: ${msg}\x1b[0m`);
    }
}

function getRepoSshKey(repoUrl) {
    try {
        const st = global.state || (window.opener && window.opener.state);
        if (st && Array.isArray(st.repos)) {
            const match = st.repos.find((r) => r && r.localFolder === repoUrl);
            if (match && match.sshKey) return match.sshKey;
        }
    } catch (e) {}
    return '';
}

function initTerminal() {
    const params = new URLSearchParams(window.location.search);
    sshUrl = params.get('repo') || '';
    sshKey = getRepoSshKey(sshUrl);

    const parsed = parseSshUrlRaw(sshUrl);
    remoteFolder = parsed.folder ? decodeURIComponent(parsed.folder) : '';
    const hostLabel = `${parsed.username ? parsed.username + '@' : ''}${parsed.host}${parsed.port ? ':' + parsed.port : ''}`;
    const targetText = remoteFolder ? `${hostLabel} — ${remoteFolder}` : hostLabel;

    document.title = `SSH Terminal - ${hostLabel || sshUrl}`;
    const targetEl = document.getElementById('terminalTarget');
    if (targetEl) targetEl.innerText = targetText || sshUrl;

    const isDark = resolveIsDarkMode();
    term = new Terminal({
        fontFamily: '"SF Mono", Menlo, Monaco, "Courier New", monospace',
        fontSize: 12,
        lineHeight: 1.15,
        cursorBlink: true,
        cursorStyle: 'block',
        scrollback: 5000,
        theme: isDark ? MAC_TERMINAL_DARK : MAC_TERMINAL_LIGHT
    });
    fitAddon = new FitAddon();
    term.loadAddon(fitAddon);

    const container = document.getElementById('terminalContainer');
    term.open(container);
    applyTerminalTheme();
    fitAndResize();

    term.onData((data) => {
        if (activeShell) {
            activeShell.write(data);
        }
    });

    const reconnectBtn = document.getElementById('reconnectBtn');
    if (reconnectBtn) {
        reconnectBtn.addEventListener('click', () => {
            term.writeln('');
            connectShell();
        });
    }

    if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => fitAndResize());
        ro.observe(container);
    }
    window.addEventListener('resize', fitAndResize);

    // Follow OS light/dark changes live when mode is "system"
    if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onSchemeChange = () => applyTerminalTheme();
        if (typeof mq.addEventListener === 'function') {
            mq.addEventListener('change', onSchemeChange);
        } else if (typeof mq.addListener === 'function') {
            mq.addListener(onSchemeChange);
        }
    }

    // Periodically sync if user changes dark/light preference inside Settings
    let lastDarkState = resolveIsDarkMode();
    const themeTimer = setInterval(() => {
        const nowDark = resolveIsDarkMode();
        if (nowDark !== lastDarkState) {
            lastDarkState = nowDark;
            applyTerminalTheme();
        }
    }, 500);

    window.addEventListener('beforeunload', () => {
        isClosing = true;
        clearInterval(themeTimer);
        closeActiveShell();
        try {
            if (window.opener && typeof window.opener.onSshTerminalClosed === 'function') {
                window.opener.onSshTerminalClosed(sshUrl);
            }
        } catch (e) {}
    });

    connectShell();
}

window.addEventListener('DOMContentLoaded', initTerminal);
