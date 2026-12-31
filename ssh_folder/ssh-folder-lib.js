//
// Functions for working on folder over ssh (I call this ssh-folder)
//
// Backed by ssh_folder/ssh-connection-pool.js (in-process Node.js ssh2 connection multiplexing
// across macOS, Linux, and Windows without requiring WSL).
//
// Import into html-file <script src="ssh_folder/ssh-folder-lib.js"></script> to get functions available
// 

// SSH folder (work on a server over ssh)
let SSH_TEMP_FILE_LOCATION = '/tmp/pragma-git-ssh-folders';
CWD_INIT = (typeof global !== 'undefined' && global.CWD_INIT) ? global.CWD_INIT : '';

// Adjust to Windows SSH_TEMP_FILE_LOCATION
if (process.platform === 'win32') {
    SSH_TEMP_FILE_LOCATION = getAndCreateWinTempFolder() + '\\pragma-git-ssh-folders';
}
if (typeof global !== 'undefined') {
    global.SSH_TEMP_FILE_LOCATION = SSH_TEMP_FILE_LOCATION;
}

function _getPragmaSshPool() {
    if (typeof global !== 'undefined' && global.__pragmaSshPool) {
        return global.__pragmaSshPool;
    }
    const pathMod = require('path');
    const fsMod = require('fs');
    const candidates = [];
    if (typeof __dirname !== 'undefined') {
        candidates.push(pathMod.join(__dirname, 'ssh-connection-pool.js'));
        candidates.push(pathMod.join(__dirname, 'ssh_folder', 'ssh-connection-pool.js'));
    }
    if (typeof global !== 'undefined' && global.CWD_INIT) {
        candidates.push(pathMod.join(global.CWD_INIT, 'ssh_folder', 'ssh-connection-pool.js'));
    }
    candidates.push(pathMod.resolve('ssh_folder', 'ssh-connection-pool.js'));
    for (const cand of candidates) {
        if (fsMod.existsSync(cand)) {
            return require(cand).getSshConnectionPool();
        }
    }
    throw new Error('Could not locate ssh_folder/ssh-connection-pool.js');
}

// =============================================
// FUNCTIONS
// =============================================

// Both SSH and LOCAL
async function fs_existsSync( folder_or_sshUrl, sshKey = '') {               // Replaces fs.existsSync(fileOrDir) -- works both for local file and file over SSH
  if ( folder_or_sshUrl && folder_or_sshUrl.startsWith('ssh:') ){  
    try {
        const exists = await _getPragmaSshPool().exists(folder_or_sshUrl, sshKey);
        fs_existsSync.lastError = null;
        fs_existsSync.lastReason = exists ? '' : 'not a folder';
        return exists;
    } catch (err) {
        fs_existsSync.lastError = err;
        let msg = (err && err.message) ? err.message : String(err);
        let lower = msg.toLowerCase();
        if (lower.includes('too many authentication failures') || lower.includes('too many auth')) {
            fs_existsSync.lastReason = 'too many tries';
        } else if (err?.level === 'client-authentication' || err?.code === 'KEY_MISSING' || lower.includes('all configured authentication methods failed') || lower.includes('permission denied') || lower.includes('key rejected') || lower.includes('key file not found')) {
            fs_existsSync.lastReason = 'key not accepted';
        } else if (err?.code === 'ETIMEDOUT' || err?.code === 'ECONNREFUSED' || err?.code === 'ENOTFOUND' || err?.code === 'EAI_AGAIN' || lower.includes('timed out') || lower.includes('timeout') || lower.includes('could not resolve') || lower.includes('getaddrinfo') || lower.includes('connection refused') || lower.includes('no route to host') || lower.includes('network is unreachable')) {
            fs_existsSync.lastReason = 'no network';
        } else {
            fs_existsSync.lastReason = 'not a folder';
        }
        return false;
    }
  } else {    
    // local folder
    try {
        const fsMod = require('fs');
        return fsMod.existsSync( folder_or_sshUrl );
    } catch (err) {
        console.warn('Error in fs_existsSync : ', err);
        return false;
    }
  }
}

// Both SSH and LOCAL: returns true if folder is a Git repository (standard .git/HEAD dir OR worktree .git file)
async function fs_isGitRepo(folder_or_sshUrl, sshKey = '') {
    if (!folder_or_sshUrl) return false;
    const base = String(folder_or_sshUrl).replace(/\/+$/, '');

    // Fast path: standard repository (.git/HEAD inside a directory)
    if (await fs_existsSync(`${base}/.git/HEAD`, sshKey)) {
        return true;
    }

    if (base.startsWith('ssh:')) {
        // Do not perform a secondary SSH probe if connection/auth already failed
        const reason = fs_existsSync.lastReason || '';
        if (reason === 'no network' || reason === 'key rejected' || reason === 'key not accepted' || reason === 'too many tries') {
            return false;
        }
        try {
            const pool = _getPragmaSshPool();
            const parsed = parseSshUrl(base);
            if (!parsed || !parsed.folder) return false;
            const repoPath = parsed.folder.replace(/\/+$/, '');
            const qRepo = `'${repoPath.replace(/'/g, "'\\''")}'`;
            const cmd = `gitfile=${qRepo}'/.git'; if [ -f "$gitfile" ]; then gdir=$(sed -n 's/^gitdir:[[:space:]]*//p' "$gitfile" | head -n 1 | tr -d '\\r' | tr '\\\\' '/'); case "$gdir" in /*|[A-Za-z]:/*) ;; '') exit 1 ;; *) gdir=${qRepo}"/$gdir" ;; esac; [ -e "$gdir/HEAD" ]; else exit 1; fi`;
            const res = await pool.execCommand(base, cmd, { sshKey, timeoutMs: 8000 });
            if (res && res.exitCode === 0) {
                fs_existsSync.lastError = null;
                fs_existsSync.lastReason = '';
                return true;
            }
        } catch (err) {
            console.warn('Error in fs_isGitRepo (SSH):', err);
        }
        return false;
    }

    // Local worktree fallback: .git is a file containing "gitdir: <path>"
    try {
        const fsMod = require('fs');
        const pathMod = require('path');
        const gitEntry = pathMod.join(base, '.git');
        if (fsMod.existsSync(gitEntry) && fsMod.statSync(gitEntry).isFile()) {
            const content = fsMod.readFileSync(gitEntry, 'utf8');
            const match = content.match(/^gitdir:\s*(.+)$/m);
            if (match && match[1]) {
                const gitDir = pathMod.resolve(base, match[1].trim());
                return fsMod.existsSync(pathMod.join(gitDir, 'HEAD'));
            }
        }
    } catch (err) {
        console.warn('Error in fs_isGitRepo:', err);
    }
    return false;
}

async function fs_mkdir( folder_or_sshUrl, sshKey = '') {                    // mkdir -p -- works on both local and over ssh
    try {    
        if ( folder_or_sshUrl && folder_or_sshUrl.startsWith('ssh:') ){  
            await _getPragmaSshPool().mkdirP(folder_or_sshUrl, sshKey);
        } else {    
            const fsMod = require('fs');
            fsMod.mkdirSync( folder_or_sshUrl, { recursive: true });
        }
    } catch (err) {
        if (typeof global !== 'undefined' && global.warn) {
            global.warn(`Error in fs_mkdir( "${folder_or_sshUrl}") `);
            global.warn(err);
        } else {
            console.warn(`Error in fs_mkdir("${folder_or_sshUrl}"):`, err);
        }
        throw err;
    }
}

// Both SSH and LOCAL: returns Map<relativePath, sizeInBytes> for regular files
async function fs_getFileSizes(repoFolder, relativePaths, sshKey = '') {
    const sizes = new Map();
    const paths = Array.isArray(relativePaths) ? relativePaths.filter(Boolean) : [];
    if (!repoFolder || paths.length === 0) return sizes;

    if (repoFolder.startsWith('ssh:')) {
        try {
            return await _getPragmaSshPool().getFileSizes(repoFolder, paths, sshKey);
        } catch (err) {
            console.warn('Error in fs_getFileSizes (SSH):', err);
            return sizes;
        }
    }

    const fsMod = require('fs');
    const pathMod = require('path');
    await Promise.all(paths.map(async (relPath) => {
        try {
            const st = await fsMod.promises.stat(pathMod.join(repoFolder, relPath));
            if (st.isFile()) {
                sizes.set(relPath, st.size);
            }
        } catch (_) {}
    }));
    return sizes;
}

// SSH file read/write 
async function sshGet( sshUrl, fileRelativeRepoBase) {          //  Copy file from ssh to tempFolder
    return await _getPragmaSshPool().downloadRepoFile(sshUrl, fileRelativeRepoBase);
}

async function sshPut( sshUrl, fileRelativeRepoBase) {          //  Copy file from ssh tempFolder to ssh 
    await _getPragmaSshPool().uploadRepoFile(sshUrl, fileRelativeRepoBase);
}

async function sshLs( sshUrl, relativeSubPath = '' ) {          //  List files and directories on ssh server
    return await _getPragmaSshPool().listDirectory(sshUrl, relativeSubPath);
}

async function sshPutSimple( absoluteLocalFilePath, sshUrl) {   //  Copy file from absoluteLocalFilePath to ssh 
    try {
        await _getPragmaSshPool().uploadAbsoluteFile(absoluteLocalFilePath, sshUrl);
    } catch (err) {
        console.error('Error in sshPutSimple:', err);
        throw new Error('Error in sshPutSimple');
    }
}

async function sshExec( sshUrl, command, options = {} ) {       //  Execute a remote command over the pooled SSH connection
    const res = await _getPragmaSshPool().execCommand(sshUrl, command, options);
    return res.stdout;
}

async function sshClosePragmaMerge( sshUrl, sessionId = '' ) {  //  Close remote pragma-merge signaling on SSH server
    await _getPragmaSshPool().closeRemotePragmaMerge(sshUrl, sessionId);
}

// SSH login test
function parseSshUrl(sshUrl) {
    let username = '';
    let host = '';
    let port = '';
    let folder = '';
    if (!sshUrl || typeof sshUrl !== 'string') return { username, host, port, folder };
    try {
        let parsed = new URL(sshUrl);
        username = parsed.username || '';
        host = parsed.hostname || '';
        port = parsed.port || '';
        folder = parsed.pathname || '';
    } catch (e) {
        let clean = sshUrl.replace(/^ssh:\/\//, '');
        let slashIdx = clean.indexOf('/');
        let hostPart = slashIdx >= 0 ? clean.substring(0, slashIdx) : clean;
        folder = slashIdx >= 0 ? clean.substring(slashIdx) : '';
        if (hostPart.includes('@')) {
            username = hostPart.split('@')[0];
            hostPart = hostPart.split('@').slice(1).join('@');
        }
        if (hostPart.includes(':')) {
            host = hostPart.split(':')[0];
            port = hostPart.split(':')[1];
        } else {
            host = hostPart;
        }
    }
    return { username, host, port, folder };
}

function getDefaultSshKey() {
    let os = require('os');
    let path = require('path');
    let fs = require('fs');

    // 1. Explicitly configured default key in Pragma-git settings
    if (global.state?.tools?.defaultSshKey && global.state.tools.defaultSshKey.trim().length > 0) {
        return global.state.tools.defaultSshKey.trim();
    }

    let sshDir = path.join(os.homedir(), '.ssh');
    if (!fs.existsSync(sshDir)) {
        return path.join(sshDir, 'id_ed25519');
    }

    // 2. OpenSSH standard key types in cryptographic priority order
    const standardKeyTypes = ['id_ed25519', 'id_ecdsa', 'id_rsa'];
    for (const keyName of standardKeyTypes) {
        let keyPath = path.join(sshDir, keyName);
        if (fs.existsSync(keyPath)) {
            return keyPath;
        }
    }

    // 3. Dynamic scan: find any private key in ~/.ssh that has a matching .pub file
    try {
        let files = fs.readdirSync(sshDir);
        for (let f of files) {
            if (!f.endsWith('.pub') && !f.startsWith('.') && !['known_hosts', 'authorized_keys', 'config'].includes(f)) {
                if (files.includes(f + '.pub')) {
                    return path.join(sshDir, f);
                }
            }
        }
    } catch (e) {
        // Ignore directory read errors
    }

    // 4. Default target filename if no keys exist on system yet (OpenSSH modern standard)
    return path.join(sshDir, 'id_ed25519');
}

function getSelectedSshKey( mode ) {
    let inputEl = document.getElementById(mode === 'clone' ? 'sshKeyInput_clone' : 'sshKeyInput_add');
    if (inputEl && inputEl.dataset && inputEl.dataset.keyPath && inputEl.dataset.keyPath.trim().length > 0) {
        return inputEl.dataset.keyPath.trim();
    }
    if (inputEl && inputEl.value && inputEl.value.trim().length > 0) {
        return inputEl.value.trim();
    }
    return getDefaultSshKey();
}

function selectSshKey( mode ) {
    let fileInput = document.getElementById(mode === 'clone' ? 'sshKeyFileInput_clone' : 'sshKeyFileInput_add');
    if (fileInput) {
        try {
            const os = require('os');
            const path = require('path');
            fileInput.setAttribute('nwworkingdir', path.join(os.homedir(), '.ssh'));
        } catch (e) {}
        fileInput.value = '';
        try {
            let os = require('os');
            let path = require('path');
            let sshDir = path.join(os.homedir(), '.ssh');
            fileInput.setAttribute('nwworkingdir', sshDir);
        } catch (e) {}
        fileInput.click();
    }
}

function onSshKeyFileSelected( mode, inputEl ) {
    if (!inputEl || !inputEl.files || !inputEl.files[0]) return;
    let fs = require('fs');
    let path = require('path');
    let selectedPath = inputEl.files[0].path || inputEl.value || '';
    selectedPath = selectedPath.trim();
    if (!selectedPath) return;

    let displayInput = document.getElementById(mode === 'clone' ? 'sshKeyInput_clone' : 'sshKeyInput_add');
    let noticeEl = document.getElementById(mode === 'clone' ? 'sshKeyNotice_clone' : 'sshKeyNotice_add');
    let resetBtn = document.getElementById(mode === 'clone' ? 'resetSshKeyButton_clone' : 'resetSshKeyButton_add');
    let deployBtn = document.getElementById(mode === 'clone' ? 'deploySshKeyButton_clone' : 'deploySshKeyButton_add');

    let privPath = selectedPath;
    let pubPath = '';
    let isPubSelected = selectedPath.endsWith('.pub');

    if (isPubSelected) {
        pubPath = selectedPath;
        privPath = selectedPath.slice(0, -4);
    } else {
        pubPath = selectedPath + '.pub';
    }

    if (displayInput) {
        displayInput.value = privPath;
        displayInput.dataset.keyPath = privPath;
    }

    if (noticeEl) {
        noticeEl.style.display = 'block';
        if (isPubSelected) {
            if (fs.existsSync(privPath)) {
                noticeEl.style.color = 'var(--green-text, green)';
                noticeEl.textContent = `✓ Public key chosen: ${path.basename(pubPath)}. Matching private key found locally. Only public key will be deployed to server; private key stays local.`;
            } else {
                noticeEl.style.color = 'var(--warn-color, orange)';
                noticeEl.textContent = `⚠ Public key chosen: ${path.basename(pubPath)}, but private key (${path.basename(privPath)}) was not found locally. SSH login requires the matching private key.`;
            }
        } else {
            if (fs.existsSync(pubPath)) {
                noticeEl.style.color = 'var(--green-text, green)';
                noticeEl.textContent = `✓ Key pair confirmed. Public key (${path.basename(pubPath)}) will be deployed to server; private key stays local.`;
            } else {
                noticeEl.style.color = 'var(--dim-text, #888)';
                noticeEl.textContent = `ℹ Private key chosen. Public key will be derived locally via ssh-keygen before deploying. Only the public key will be deployed to server.`;
            }
        }
    }

    if (resetBtn) resetBtn.style.display = 'inline-block';
    if (deployBtn) deployBtn.textContent = 'Deploy public key';

    onServerInputsChanged(mode);
}

function resetSshKeyToDefault( mode ) {
    let fs = require('fs');
    let path = require('path');
    let displayInput = document.getElementById(mode === 'clone' ? 'sshKeyInput_clone' : 'sshKeyInput_add');
    let noticeEl = document.getElementById(mode === 'clone' ? 'sshKeyNotice_clone' : 'sshKeyNotice_add');
    let resetBtn = document.getElementById(mode === 'clone' ? 'resetSshKeyButton_clone' : 'resetSshKeyButton_add');
    let deployBtn = document.getElementById(mode === 'clone' ? 'deploySshKeyButton_clone' : 'deploySshKeyButton_add');
    let fileInput = document.getElementById(mode === 'clone' ? 'sshKeyFileInput_clone' : 'sshKeyFileInput_add');

    if (displayInput) {
        displayInput.value = '';
        delete displayInput.dataset.keyPath;
    }
    if (fileInput) fileInput.value = '';
    if (noticeEl) {
        noticeEl.textContent = '';
        noticeEl.style.display = 'none';
    }
    if (resetBtn) resetBtn.style.display = 'none';

    initSshKeyInputs();

    let defaultKey = getDefaultSshKey();
    if (deployBtn) {
        deployBtn.textContent = fs.existsSync(defaultKey) ? 'Deploy public key' : 'Create key pair';
    }

    onServerInputsChanged(mode);
}

function initSshKeyInputs() {
    let path = require('path');
    let defaultKey = getDefaultSshKey();
    let base = path.basename(defaultKey);
    let cloneInp = document.getElementById('sshKeyInput_clone');
    let addInp = document.getElementById('sshKeyInput_add');
    if (cloneInp && !cloneInp.value) {
        cloneInp.placeholder = `Default (~/.ssh/${base})`;
    }
    if (addInp && !addInp.value) {
        addInp.placeholder = `Default (~/.ssh/${base})`;
    }
}

async function sshTestLogin( sshUrl, keyPath ) {                 // Test if passwordless SSH login works
    return await _getPragmaSshPool().testLogin(sshUrl, keyPath || '');
}

async function testSshKeyLogin( mode ) {                        // UI handler for Settings (Clone and Add Repo tabs)
    // Tests SSH key login for 'clone' or 'add' settings tabs and updates UI
    let usernameInput = document.querySelector(mode === 'clone' ? 'input[name="username_clone"]' : 'input[name="username"]');
    let serverInput = document.querySelector(mode === 'clone' ? 'input[name="server_clone"]' : 'input[name="server"]');
    let statusEl = document.getElementById(mode === 'clone' ? 'testSshStatus_clone' : 'testSshStatus_add');
    let testBtn = document.getElementById(mode === 'clone' ? 'testSshLoginButton_clone' : 'testSshLoginButton_add');
    let deployBtn = document.getElementById(mode === 'clone' ? 'deploySshKeyButton_clone' : 'deploySshKeyButton_add');
    let submitBtn = document.getElementById(mode === 'clone' ? 'cloneServerRepoButton' : 'addServerRepoButton');

    if (!statusEl) return;

    let username = (usernameInput?.value || '').trim();
    let server = (serverInput?.value || '').trim();

    if (server.includes('@') && !username) {
        username = server.split('@')[0];
        server = server.split('@').slice(1).join('@');
    }

    if (!username || !server) {
        statusEl.style.color = 'var(--warn-color, orange)';
        statusEl.textContent = 'Please enter username and server first';
        if (deployBtn) deployBtn.style.display = 'none';
        if (submitBtn) submitBtn.disabled = true;
        return;
    }

    let selectedKey = getSelectedSshKey(mode);

    if (testBtn) testBtn.disabled = true;
    if (deployBtn) deployBtn.disabled = true;
    statusEl.style.color = 'var(--dim-text, #888)';
    statusEl.textContent = 'Testing connection...';

    try {
        let fakeFolder = `ssh://${username}@${server}/`;
        let result = await sshTestLogin(fakeFolder, selectedKey);
        console.log('testSshKeyLogin output:', result);

        if (result && result.includes('STATUS:OK')) {
            statusEl.style.color = 'var(--green-text, green)';
            statusEl.textContent = '✓ Login works (key already set up)';
            if (deployBtn) deployBtn.style.display = 'none';
            if (submitBtn) submitBtn.disabled = false;
        } else if (result && result.includes('STATUS:KEY_NEEDED')) {
            statusEl.style.color = 'var(--warn-color, orange)';
            statusEl.innerHTML = `ℹ Key needed &nbsp;<a href="javascript:void(0)" class="linkLike" style="font-size: 11px;" onclick="openSshConfigDialog({ mode: '${mode}' })">[Setup SSH]</a>`;
            if (deployBtn) {
                let fs = require('fs');
                let keyExists = fs.existsSync(selectedKey) || fs.existsSync(selectedKey + '.pub');
                deployBtn.textContent = keyExists ? 'Deploy public key' : 'Create key pair';
                deployBtn.style.display = 'inline-block';
                deployBtn.disabled = false;
            }
            if (submitBtn) submitBtn.disabled = true;
        } else if (result && result.includes('STATUS:TIMEOUT')) {
            statusEl.style.color = 'var(--red-text, red)';
            statusEl.textContent = '✗ Connection timed out';
            if (deployBtn) deployBtn.style.display = 'none';
            if (submitBtn) submitBtn.disabled = true;
        } else if (result && result.includes('STATUS:ERROR:')) {
            let errorMsg = result.split('STATUS:ERROR:')[1]?.trim() || 'Unknown error';
            statusEl.style.color = 'var(--red-text, red)';
            statusEl.textContent = '✗ ' + errorMsg;
            if (deployBtn) deployBtn.style.display = 'none';
            if (submitBtn) submitBtn.disabled = true;
        } else {
            statusEl.style.color = 'var(--red-text, red)';
            let cleanRes = (result || 'No response').toString().trim().replace(/[\r\n]+/g, ' ').substring(0, 80);
            statusEl.textContent = '✗ ' + cleanRes;
            if (deployBtn) deployBtn.style.display = 'none';
            if (submitBtn) submitBtn.disabled = true;
        }
    } catch (err) {
        console.error('testSshKeyLogin error:', err);
        statusEl.style.color = 'var(--red-text, red)';
        let msg = (err?.message || err?.toString() || 'Execution failed').replace(/[\r\n]+/g, ' ').substring(0, 80);
        statusEl.textContent = '✗ ' + msg;
        if (deployBtn) deployBtn.style.display = 'none';
        if (submitBtn) submitBtn.disabled = true;
    } finally {
        if (testBtn) testBtn.disabled = false;
    }
}

async function deploySshKey( mode ) {                           // Deploys key pair to remote server and verifies
    let usernameInput = document.querySelector(mode === 'clone' ? 'input[name="username_clone"]' : 'input[name="username"]');
    let serverInput = document.querySelector(mode === 'clone' ? 'input[name="server_clone"]' : 'input[name="server"]');
    let statusEl = document.getElementById(mode === 'clone' ? 'testSshStatus_clone' : 'testSshStatus_add');
    let testBtn = document.getElementById(mode === 'clone' ? 'testSshLoginButton_clone' : 'testSshLoginButton_add');
    let deployBtn = document.getElementById(mode === 'clone' ? 'deploySshKeyButton_clone' : 'deploySshKeyButton_add');
    let submitBtn = document.getElementById(mode === 'clone' ? 'cloneServerRepoButton' : 'addServerRepoButton');

    let username = (usernameInput?.value || '').trim();
    let server = (serverInput?.value || '').trim();

    if (server.includes('@') && !username) {
        username = server.split('@')[0];
        server = server.split('@').slice(1).join('@');
    }

    if (!username || !server) {
        if (statusEl) {
            statusEl.style.color = 'var(--warn-color, orange)';
            statusEl.textContent = 'Please enter username and server first';
        }
        return;
    }

    let selectedKey = getSelectedSshKey(mode);

    if (testBtn) testBtn.disabled = true;
    if (deployBtn) deployBtn.disabled = true;
    if (submitBtn) submitBtn.disabled = true;

    if (statusEl) {
        statusEl.style.color = 'var(--dim-text, #888)';
        statusEl.textContent = 'Deploying public key to remote server...';
    }

    let MAIN = (global.windows && global.windows['main_win']) || (typeof opener !== 'undefined' ? opener : window);

    try {
        await _getPragmaSshPool().deployPublicKey({ username, server, keyPath: selectedKey });
    } catch (err) {
        console.error('Error when setting up password-less login:', err);
        if (MAIN && MAIN.displayLongAlert && !err?.canceled) {
            MAIN.displayLongAlert('Error when setting up password-less login', err, 'error');
        }
        if (MAIN && MAIN.closeWindowsByTitle) {
            MAIN.closeWindowsByTitle('Credentials');
        }
        try {
            const os = require('os');
            const pathsep = require('path').sep;
            const SIGNALDIR = os.homedir() + pathsep + '.Pragma-git' + pathsep + '.tmp';
            const ASKPASSSIGNALFILE = SIGNALDIR + pathsep + 'pragma-askpass-running';
            if (MAIN && MAIN.rmLocalFile) MAIN.rmLocalFile(ASKPASSSIGNALFILE);
        } catch (e) {}

        if (statusEl) {
            statusEl.style.color = 'var(--red-text, red)';
            let msg = (err?.message || err?.toString() || 'Key deployment failed').replace(/[\r\n]+/g, ' ').substring(0, 80);
            statusEl.textContent = '✗ ' + msg;
        }
        if (testBtn) testBtn.disabled = false;
        if (deployBtn) deployBtn.disabled = false;
        return;
    } finally {
        if (testBtn) testBtn.disabled = false;
        if (deployBtn) deployBtn.disabled = false;
    }

    // Automatically re-test login after deployment
    await testSshKeyLogin(mode);
}

function onServerInputsChanged( mode ) {                        // Resets validation state when server fields change
    let statusEl = document.getElementById(mode === 'clone' ? 'testSshStatus_clone' : 'testSshStatus_add');
    let deployBtn = document.getElementById(mode === 'clone' ? 'deploySshKeyButton_clone' : 'deploySshKeyButton_add');
    let submitBtn = document.getElementById(mode === 'clone' ? 'cloneServerRepoButton' : 'addServerRepoButton');

    if (statusEl) statusEl.textContent = '';
    if (deployBtn) deployBtn.style.display = 'none';
    if (submitBtn) submitBtn.disabled = true;
}

// =============================================
// UNIFIED SSH CONFIGURATION DIALOG (#sshConfigDialog)
// =============================================

function generateLocalSshKey( keyPath ) {
    return _getPragmaSshPool().generateLocalKeyPair(keyPath);
}

function getSuggestedNewKeyPath( targetServer ) {
    let fs = require('fs');
    let path = require('path');
    let os = require('os');
    let sshDir = path.join(os.homedir(), '.ssh');
    let standardKey = path.join(sshDir, 'id_ed25519');

    if (!fs.existsSync(standardKey)) {
        return standardKey;
    }

    let suffix = 'pragma';
    if (targetServer && typeof targetServer === 'string' && targetServer.trim().length > 0) {
        let cleanServer = targetServer.replace(/^.*@/, '').replace(/:.*$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
        if (cleanServer.length > 0) {
            suffix = cleanServer;
        }
    }

    let candidate = path.join(sshDir, `id_ed25519_${suffix}`);
    if (!fs.existsSync(candidate)) {
        return candidate;
    }

    let counter = 2;
    while (fs.existsSync(path.join(sshDir, `id_ed25519_${suffix}_${counter}`))) {
        counter++;
    }
    return path.join(sshDir, `id_ed25519_${suffix}_${counter}`);
}

let currentSshConfigState = {
    repoIndex: -1,
    mode: '',
    username: '',
    server: '',
    selectedKey: '',
    attemptsCount: 0
};

function _updateSshAttemptsDisplay() {
    let attemptsEl = document.getElementById('sshConfigAttemptsText');
    if (!attemptsEl) return;
    if (currentSshConfigState.attemptsCount > 0) {
        attemptsEl.style.display = 'block';
        let count = currentSshConfigState.attemptsCount;
        let color = count >= 3 ? 'var(--red-text, #e74c3c)' : (count >= 2 ? 'var(--warn-color, #e67e22)' : 'var(--dim-text, #888)');
        attemptsEl.innerHTML = `<span style="color: ${color};">Connection attempts this session: <b>${count}</b></span>` +
            (count >= 2 ? ` <span style="font-size: 10px; color: var(--warn-color, orange);">(caution: servers with fail2ban often block after 3 failed attempts)</span>` : '');
    } else {
        attemptsEl.style.display = 'none';
        attemptsEl.innerHTML = '';
    }
}

async function openSshConfigDialog( options = {} ) {
    let dialog = document.getElementById('sshConfigDialog');
    if (!dialog) return;

    let targetDisplay = document.getElementById('sshConfigTargetDisplay');
    let targetInputs = document.getElementById('sshConfigTargetInputs');
    let titleEl = document.getElementById('sshConfigTitle');
    let saveBtn = document.getElementById('sshConfigSaveBtn');
    let statusEl = document.getElementById('sshConfigStatusText');
    let deployBtn = document.getElementById('sshConfigDeployBtn');
    let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');
    let testBtn = document.getElementById('sshConfigTestBtn');

    if (statusEl) statusEl.textContent = '';
    currentSshConfigState.attemptsCount = 0;
    _updateSshAttemptsDisplay();
    if (deployBtn) deployBtn.style.display = 'none';
    if (genPromptBtn) genPromptBtn.style.display = 'none';
    if (testBtn) testBtn.disabled = false;
    sshConfigToggleGeneratePanel(false);

    if (options.repoIndex !== undefined && options.repoIndex >= 0) {
        currentSshConfigState.repoIndex = options.repoIndex;
        currentSshConfigState.mode = '';
        let repo = (state && state.repos && state.repos[options.repoIndex]) ? state.repos[options.repoIndex] : {};
        let parsed = parseSshUrl(repo.localFolder || '');
        currentSshConfigState.username = parsed.username;
        currentSshConfigState.server = parsed.host + (parsed.port ? ':' + parsed.port : '');
        currentSshConfigState.selectedKey = repo.sshKey || '';

        if (titleEl) titleEl.textContent = 'Configure SSH Connection';
        if (saveBtn) saveBtn.textContent = 'Save & Fix';

        if (targetDisplay && targetInputs) {
            targetDisplay.textContent = (parsed.username ? parsed.username + '@' : '') + currentSshConfigState.server;
            targetDisplay.style.display = 'block';
            targetInputs.style.display = 'none';
        }
    } else if (options.mode) {
        currentSshConfigState.repoIndex = -1;
        currentSshConfigState.mode = options.mode;

        let uInp = document.querySelector(options.mode === 'clone' ? 'input[name="username_clone"]' : 'input[name="username"]');
        let sInp = document.querySelector(options.mode === 'clone' ? 'input[name="server_clone"]' : 'input[name="server"]');
        currentSshConfigState.username = (uInp?.value || '').trim();
        currentSshConfigState.server = (sInp?.value || '').trim();
        currentSshConfigState.selectedKey = getSelectedSshKey(options.mode);

        if (titleEl) titleEl.textContent = 'SSH Connection Setup';
        if (saveBtn) saveBtn.textContent = 'Save & Close';

        if (targetDisplay && targetInputs) {
            if (currentSshConfigState.username && currentSshConfigState.server) {
                targetDisplay.textContent = currentSshConfigState.username + '@' + currentSshConfigState.server;
                targetDisplay.style.display = 'block';
                targetInputs.style.display = 'none';
            } else {
                let uBox = document.getElementById('sshConfigUsername');
                let hBox = document.getElementById('sshConfigHost');
                if (uBox) uBox.value = currentSshConfigState.username;
                if (hBox) hBox.value = currentSshConfigState.server;
                targetDisplay.style.display = 'none';
                targetInputs.style.display = 'flex';
            }
        }
    }

    updateSshConfigKeyDisplay(currentSshConfigState.selectedKey);
    dialog.showModal();
}

function sshConfigToggleGeneratePanel( show ) {
    let panel = document.getElementById('sshConfigGeneratePanel');
    if (!panel) return;

    if (show === undefined) {
        show = (panel.style.display === 'none');
    }

    panel.style.display = show ? 'block' : 'none';
    let statusEl = document.getElementById('sshConfigGenerateStatus');
    if (statusEl) {
        statusEl.textContent = '';
        statusEl.style.display = 'none';
    }

    if (show) {
        let inputEl = document.getElementById('sshConfigNewKeyPath');
        if (inputEl) {
            let suggested = getSuggestedNewKeyPath(currentSshConfigState.server);
            inputEl.value = suggested;
            inputEl.focus();
        }
    }
}

function sshConfigDoGenerateKey() {
    let inputEl = document.getElementById('sshConfigNewKeyPath');
    let statusEl = document.getElementById('sshConfigGenerateStatus');
    let deployBtn = document.getElementById('sshConfigDeployBtn');
    let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');

    let keyPath = (inputEl?.value || '').trim();
    if (!keyPath) {
        if (statusEl) {
            statusEl.style.color = 'var(--red-text, red)';
            statusEl.textContent = 'Please specify a file path for the new key.';
            statusEl.style.display = 'block';
        }
        return;
    }

    try {
        let createdPath = generateLocalSshKey(keyPath);
        currentSshConfigState.selectedKey = createdPath;
        updateSshConfigKeyDisplay(createdPath);
        sshConfigToggleGeneratePanel(false);

        let noticeEl = document.getElementById('sshConfigKeyNotice');
        if (noticeEl) {
            let pathMod = require('path');
            noticeEl.style.display = 'block';
            noticeEl.style.color = 'var(--green-text, green)';
            noticeEl.textContent = `✓ Generated new ED25519 key pair: ${pathMod.basename(createdPath)}. Public key is ready to be deployed to the server; private key stays local.`;
        }

        if (deployBtn) {
            deployBtn.textContent = 'Deploy public key';
            deployBtn.style.display = 'inline-block';
            deployBtn.disabled = false;
        }
        if (genPromptBtn) {
            genPromptBtn.style.display = 'none';
        }

        let mainStatus = document.getElementById('sshConfigStatusText');
        if (mainStatus) {
            mainStatus.style.color = 'var(--dim-text, #888)';
            mainStatus.textContent = 'New key ready. Click "Deploy public key" to install on server.';
        }
    } catch (err) {
        console.error('sshConfigDoGenerateKey error:', err);
        if (statusEl) {
            statusEl.style.color = 'var(--red-text, red)';
            statusEl.textContent = '✗ ' + (err?.message || err?.toString() || 'Generation failed');
            statusEl.style.display = 'block';
        }
    }
}

function updateSshConfigKeyDisplay( keyPath ) {
    let fs = require('fs');
    let path = require('path');
    let keyInput = document.getElementById('sshConfigKeyInput');
    let resetBtn = document.getElementById('sshConfigResetKeyButton');
    let noticeEl = document.getElementById('sshConfigKeyNotice');
    let deployBtn = document.getElementById('sshConfigDeployBtn');

    if (keyPath) {
        currentSshConfigState.selectedKey = keyPath.trim();
    }

    let defaultKey = getDefaultSshKey();
    let hasExplicitKey = (keyPath && typeof keyPath === 'string' && keyPath.trim().length > 0);

    if (keyInput) {
        if (hasExplicitKey) {
            keyInput.value = keyPath.trim();
        } else {
            keyInput.value = '';
            keyInput.placeholder = `Default (~/.ssh/${path.basename(defaultKey)})`;
        }
    }

    if (resetBtn) {
        resetBtn.style.display = hasExplicitKey ? 'inline-block' : 'none';
    }

    if (noticeEl) {
        noticeEl.style.display = 'block';
        if (hasExplicitKey) {
            let privPath = keyPath.trim();
            let pubPath = '';
            let isPubSelected = privPath.endsWith('.pub');
            if (isPubSelected) {
                pubPath = privPath;
                privPath = privPath.slice(0, -4);
            } else {
                pubPath = privPath + '.pub';
            }

            if (isPubSelected) {
                if (fs.existsSync(privPath)) {
                    noticeEl.style.color = 'var(--green-text, green)';
                    noticeEl.textContent = `✓ Public key chosen: ${path.basename(pubPath)}. Matching private key found locally. Only public key will be deployed to server; private key stays local.`;
                } else {
                    noticeEl.style.color = 'var(--warn-color, orange)';
                    noticeEl.textContent = `⚠ Public key chosen: ${path.basename(pubPath)}, but private key (${path.basename(privPath)}) was not found locally. SSH login requires the matching private key.`;
                }
            } else {
                if (fs.existsSync(pubPath)) {
                    noticeEl.style.color = 'var(--green-text, green)';
                    noticeEl.textContent = `✓ Key pair confirmed. Public key (${path.basename(pubPath)}) will be deployed to server; private key stays local.`;
                } else {
                    noticeEl.style.color = 'var(--dim-text, #888)';
                    noticeEl.textContent = `ℹ Private key chosen. Public key will be derived locally before deploying. Only the public key will be deployed to server.`;
                }
            }
        } else {
            if (fs.existsSync(defaultKey)) {
                noticeEl.style.color = 'var(--dim-text, #888)';
                noticeEl.textContent = `ℹ Using default local key (${path.basename(defaultKey)}). Private key stays local.`;
            } else {
                noticeEl.style.color = 'var(--dim-text, #888)';
                noticeEl.textContent = `ℹ No standard key found at ~/.ssh/id_ed25519. You can select an existing key or create a new key pair.`;
            }
        }
    }

    let activeKey = hasExplicitKey ? keyPath.trim() : defaultKey;
    if (deployBtn) {
        let keyExists = fs.existsSync(activeKey) || fs.existsSync(activeKey + '.pub');
        deployBtn.textContent = keyExists ? 'Deploy public key' : 'Create key pair';
        deployBtn.style.display = keyExists ? 'inline-block' : 'none';
        deployBtn.disabled = false;
    }
}

function sshConfigSelectKey() {
    let fileInput = document.getElementById('sshConfigKeyFileInput');
    if (fileInput) {
        try {
            const os = require('os');
            const path = require('path');
            fileInput.setAttribute('nwworkingdir', path.join(os.homedir(), '.ssh'));
        } catch (e) {}
        fileInput.value = '';
        fileInput.click();
    }
}

function onSshConfigFilePicked( inputEl ) {
    if (!inputEl || !inputEl.files || !inputEl.files[0]) return;
    let selectedPath = inputEl.files[0].path || inputEl.value || '';
    selectedPath = selectedPath.trim();
    if (!selectedPath) return;

    let privPath = selectedPath;
    if (selectedPath.endsWith('.pub')) {
        privPath = selectedPath.slice(0, -4);
    }
    currentSshConfigState.selectedKey = privPath;
    updateSshConfigKeyDisplay(privPath);

    let statusEl = document.getElementById('sshConfigStatusText');
    if (statusEl) statusEl.textContent = '';
}

function sshConfigResetKey() {
    currentSshConfigState.selectedKey = '';
    updateSshConfigKeyDisplay('');
    let fileInput = document.getElementById('sshConfigKeyFileInput');
    if (fileInput) fileInput.value = '';

    let statusEl = document.getElementById('sshConfigStatusText');
    if (statusEl) statusEl.textContent = '';
}

async function sshConfigTestLogin() {
    let statusEl = document.getElementById('sshConfigStatusText');
    let testBtn = document.getElementById('sshConfigTestBtn');
    let deployBtn = document.getElementById('sshConfigDeployBtn');
    let targetInputs = document.getElementById('sshConfigTargetInputs');

    if (targetInputs && targetInputs.style.display !== 'none') {
        currentSshConfigState.username = (document.getElementById('sshConfigUsername')?.value || '').trim();
        currentSshConfigState.server = (document.getElementById('sshConfigHost')?.value || '').trim();
    } else if (!currentSshConfigState.username || !currentSshConfigState.server) {
        let uInp = document.querySelector('input[name="username_clone"]') || document.querySelector('input[name="username"]');
        let sInp = document.querySelector('input[name="server_clone"]') || document.querySelector('input[name="server"]');
        if (uInp && uInp.value) currentSshConfigState.username = uInp.value.trim();
        if (sInp && sInp.value) currentSshConfigState.server = sInp.value.trim();
    }

    let username = currentSshConfigState.username;
    let server = currentSshConfigState.server;

    if (!username || !server) {
        if (statusEl) {
            statusEl.style.color = 'var(--warn-color, orange)';
            statusEl.textContent = 'Please enter username and server first';
        }
        return;
    }

    let rawKeyInput = (document.getElementById('sshConfigKeyInput')?.value || '').trim();
    let keyToTest = rawKeyInput || currentSshConfigState.selectedKey || getDefaultSshKey();

    currentSshConfigState.attemptsCount++;
    _updateSshAttemptsDisplay();

    if (testBtn) testBtn.disabled = true;
    if (deployBtn) deployBtn.disabled = true;
    if (statusEl) {
        statusEl.style.color = 'var(--dim-text, #888)';
        statusEl.textContent = 'Testing connection...';
    }

    try {
        let fakeFolder = `ssh://${username}@${server}/`;
        let result = await sshTestLogin(fakeFolder, keyToTest);
        console.log('sshConfigTestLogin result:', result);

        if (result && result.includes('STATUS:OK')) {
            statusEl.style.color = 'var(--green-text, green)';
            statusEl.textContent = '✓ Login works (key already set up)';
            if (deployBtn) deployBtn.style.display = 'none';
            let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');
            if (genPromptBtn) genPromptBtn.style.display = 'none';
        } else if (result && result.includes('STATUS:KEY_NEEDED')) {
            statusEl.style.color = 'var(--warn-color, orange)';
            statusEl.textContent = 'ℹ Key needed (login not permitted)';
            if (deployBtn) {
                deployBtn.textContent = 'Deploy public key';
                deployBtn.style.display = 'inline-block';
                deployBtn.disabled = false;
            }
            let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');
            if (genPromptBtn) {
                genPromptBtn.style.display = 'inline-block';
            }
        } else if (result && result.includes('STATUS:TIMEOUT')) {
            statusEl.style.color = 'var(--red-text, red)';
            statusEl.textContent = '✗ Connection timed out';
            if (deployBtn) deployBtn.style.display = 'none';
            let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');
            if (genPromptBtn) genPromptBtn.style.display = 'none';
        } else if (result && result.includes('STATUS:ERROR:')) {
            let errorMsg = result.split('STATUS:ERROR:')[1]?.trim() || 'Unknown error';
            statusEl.style.color = 'var(--red-text, red)';
            statusEl.textContent = '✗ ' + errorMsg;
            if (deployBtn) deployBtn.style.display = 'none';
            let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');
            if (genPromptBtn) genPromptBtn.style.display = 'none';
        } else {
            statusEl.style.color = 'var(--red-text, red)';
            let cleanRes = (result || 'No response').toString().trim().replace(/[\r\n]+/g, ' ').substring(0, 80);
            statusEl.textContent = '✗ ' + cleanRes;
            if (deployBtn) deployBtn.style.display = 'none';
            let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');
            if (genPromptBtn) genPromptBtn.style.display = 'none';
        }
    } catch (err) {
        console.error('sshConfigTestLogin error:', err);
        if (statusEl) {
            statusEl.style.color = 'var(--red-text, red)';
            let msg = (err?.message || err?.toString() || 'Execution failed').replace(/[\r\n]+/g, ' ').substring(0, 80);
            statusEl.textContent = '✗ ' + msg;
        }
        if (deployBtn) deployBtn.style.display = 'none';
        let genPromptBtn = document.getElementById('sshConfigGenPromptBtn');
        if (genPromptBtn) genPromptBtn.style.display = 'none';
    } finally {
        if (testBtn) testBtn.disabled = false;
    }
}

async function sshConfigDeployKey() {
    let statusEl = document.getElementById('sshConfigStatusText');
    let testBtn = document.getElementById('sshConfigTestBtn');
    let deployBtn = document.getElementById('sshConfigDeployBtn');
    let targetInputs = document.getElementById('sshConfigTargetInputs');

    if (targetInputs && targetInputs.style.display !== 'none') {
        currentSshConfigState.username = (document.getElementById('sshConfigUsername')?.value || '').trim();
        currentSshConfigState.server = (document.getElementById('sshConfigHost')?.value || '').trim();
    } else if (!currentSshConfigState.username || !currentSshConfigState.server) {
        let uInp = document.querySelector('input[name="username_clone"]') || document.querySelector('input[name="username"]');
        let sInp = document.querySelector('input[name="server_clone"]') || document.querySelector('input[name="server"]');
        if (uInp && uInp.value) currentSshConfigState.username = uInp.value.trim();
        if (sInp && sInp.value) currentSshConfigState.server = sInp.value.trim();
    }

    let username = currentSshConfigState.username;
    let server = currentSshConfigState.server;
    let rawKeyInput = (document.getElementById('sshConfigKeyInput')?.value || '').trim();
    let keyToDeploy = rawKeyInput || currentSshConfigState.selectedKey || getDefaultSshKey();

    if (!username || !server) return;

    if (testBtn) testBtn.disabled = true;
    if (deployBtn) deployBtn.disabled = true;

    if (statusEl) {
        statusEl.style.color = 'var(--dim-text, #888)';
        statusEl.textContent = 'Deploying public key to remote server...';
    }

    let MAIN = (global.windows && global.windows['main_win']) || (typeof opener !== 'undefined' ? opener : window);

    currentSshConfigState.attemptsCount++;
    _updateSshAttemptsDisplay();

    try {
        await _getPragmaSshPool().deployPublicKey({ username, server, keyPath: keyToDeploy });
    } catch (err) {
        console.error('sshConfigDeployKey error:', err);
        if (MAIN && MAIN.displayLongAlert && !err?.canceled) {
            MAIN.displayLongAlert('Error when setting up password-less login', err, 'error');
        }
        if (MAIN && MAIN.closeWindowsByTitle) {
            MAIN.closeWindowsByTitle('Credentials');
        }
        try {
            const os = require('os');
            const pathsep = require('path').sep;
            const SIGNALDIR = os.homedir() + pathsep + '.Pragma-git' + pathsep + '.tmp';
            const ASKPASSSIGNALFILE = SIGNALDIR + pathsep + 'pragma-askpass-running';
            if (MAIN && MAIN.rmLocalFile) MAIN.rmLocalFile(ASKPASSSIGNALFILE);
        } catch (e) {}

        if (statusEl) {
            statusEl.style.color = 'var(--red-text, red)';
            let msg = (err?.message || err?.toString() || 'Key deployment failed').replace(/[\r\n]+/g, ' ').substring(0, 80);
            statusEl.textContent = '✗ ' + msg;
        }
        if (testBtn) testBtn.disabled = false;
        if (deployBtn) deployBtn.disabled = false;
        return;
    } finally {
        if (testBtn) testBtn.disabled = false;
        if (deployBtn) deployBtn.disabled = false;
    }

    // Automatically re-test login after deployment
    await sshConfigTestLogin();
}

async function closeSshConfigDialog( save = false ) {
    let dialog = document.getElementById('sshConfigDialog');
    if (!dialog) return;

    if (!save) {
        dialog.close();
        return;
    }

    let targetInputs = document.getElementById('sshConfigTargetInputs');
    if (targetInputs && targetInputs.style.display !== 'none') {
        currentSshConfigState.username = (document.getElementById('sshConfigUsername')?.value || '').trim();
        currentSshConfigState.server = (document.getElementById('sshConfigHost')?.value || '').trim();
    }

    let chosenKey = currentSshConfigState.selectedKey || '';

    if (currentSshConfigState.repoIndex >= 0) {
        let idx = currentSshConfigState.repoIndex;
        if (typeof state !== 'undefined' && state.repos && state.repos[idx]) {
            state.repos[idx].sshKey = chosenKey;

            // Find all other repos pointing to the same server host/username and update their keys as well
            let currentParsed = parseSshUrl(state.repos[idx].localFolder || '');
            let currentTargetKey = `${currentParsed.username}@${currentParsed.host}`.toLowerCase();
            let sameServerIndices = [idx];

            for (let i = 0; i < state.repos.length; i++) {
                if (i === idx) continue;
                let folder = state.repos[i].localFolder || '';
                if (folder.startsWith('ssh:')) {
                    let parsed = parseSshUrl(folder);
                    let targetKey = `${parsed.username}@${parsed.host}`.toLowerCase();
                    if (targetKey === currentTargetKey) {
                        sameServerIndices.push(i);
                        // If other repo had no explicit key, or had the same key before, update it to the new chosen key
                        if (!state.repos[i].sshKey || state.repos[i].sshKey === state.repos[idx].sshKey) {
                            state.repos[i].sshKey = chosenKey;
                        }
                    }
                }
            }

            if (typeof opener !== 'undefined' && opener.saveSettings) {
                opener.saveSettings();
            }

            // Recheck status for all repositories on this server without redrawing the table on each one
            if (typeof recheckRepoStatus === 'function') {
                for (let i = 0; i < sameServerIndices.length; i++) {
                    await recheckRepoStatus(sameServerIndices[i], true);
                }
                // Redraw table once after all repos on this server are rechecked
                let tbody = document.getElementById("settingsTableBody");
                if (tbody && typeof createHtmlTable === 'function') {
                    tbody.innerHTML = "";
                    await createHtmlTable(document);
                }
            }

            if (state.repoNumber === idx && typeof updateProjectFolderInfo === 'function') {
                updateProjectFolderInfo();
            }
        }
    } else if (currentSshConfigState.mode) {
        let mode = currentSshConfigState.mode;
        let keyInput = document.getElementById(mode === 'clone' ? 'sshKeyInput_clone' : 'sshKeyInput_add');
        if (keyInput) {
            keyInput.value = chosenKey;
            keyInput.dataset.keyPath = chosenKey;
        }

        if (currentSshConfigState.username) {
            let uInp = document.querySelector(mode === 'clone' ? 'input[name="username_clone"]' : 'input[name="username"]');
            if (uInp) uInp.value = currentSshConfigState.username;
        }
        if (currentSshConfigState.server) {
            let sInp = document.querySelector(mode === 'clone' ? 'input[name="server_clone"]' : 'input[name="server"]');
            if (sInp) sInp.value = currentSshConfigState.server;
        }

        let dlgStatus = document.getElementById('sshConfigStatusText')?.textContent || '';
        let tabStatus = document.getElementById(mode === 'clone' ? 'testSshStatus_clone' : 'testSshStatus_add');
        let submitBtn = document.getElementById(mode === 'clone' ? 'cloneServerRepoButton' : 'addServerRepoButton');
        if (dlgStatus.includes('Login works')) {
            if (tabStatus) {
                tabStatus.style.color = 'var(--green-text, green)';
                tabStatus.textContent = '✓ Login works';
            }
            if (submitBtn) submitBtn.disabled = false;
        }
    }

    dialog.close();
}

// Detailed error classifier for SSH connection & project folder issues
function formatSshErrorDetails(rawError, sshUrl) {
    let server = '';
    let port = '22';
    try {
        if (sshUrl && sshUrl.startsWith('ssh:')) {
            let parsed = parseSshUrl(sshUrl);
            server = parsed.host || '';
            port = parsed.port || '22';
        }
    } catch (e) {}

    let errStr = (rawError && (rawError.message || String(rawError))) || '';
    let lower = errStr.toLowerCase();

    let title = 'SSH Project Folder Error';
    let summary = 'Failed to connect to SSH host';
    let suggestion = '';

    if (lower.includes('missing host') || !server || server.trim().length === 0) {
        summary = 'Invalid SSH URL: Host/server name is missing.';
        suggestion = 'Check the repository URL in Settings (e.g. ssh://user@server/path).';
    } else if (lower.includes('too many authentication failures') || lower.includes('too many auth')) {
        summary = `SSH server "${server}" closed connection: Too many authentication failures.`;
        suggestion = `Click "Fix" to select the specific SSH key for this repository and prevent trying multiple unaccepted keys.`;
    } else if (lower.includes('could not resolve') || lower.includes('getaddrinfo') || lower.includes('name or service not known') || lower.includes('nodename nor servname provided')) {
        summary = `Could not resolve hostname "${server}".`;
        suggestion = `Verify that server name "${server}" is spelled correctly and DNS or ~/.ssh/config is configured.`;
    } else if (lower.includes('connection refused')) {
        summary = `Connection refused by "${server}" on port ${port}.`;
        suggestion = `Verify that the SSH server daemon (sshd) is running on port ${port} and not blocked by a firewall.`;
    } else if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('no route to host') || lower.includes('network is unreachable')) {
        summary = `Connection to "${server}" timed out.`;
        suggestion = `Check your network connection, Wi-Fi, or VPN. Ensure "${server}" is online and reachable.`;
    } else if (lower.includes('all configured authentication methods failed') || lower.includes('permission denied') || lower.includes('key rejected') || lower.includes('key not accepted') || lower.includes('key file not found')) {
        summary = `SSH key rejected by "${server}" (not in authorized_keys).`;
        suggestion = `This key cannot log in until uploaded. Click "Fix" or "Setup SSH" to deploy your public key to the server.`;
    } else if (lower.includes('file missing') || lower.includes('not a folder') || lower.includes('no such file')) {
        summary = `Target directory does not exist on "${server}".`;
        suggestion = `Verify the path on the server in Settings.`;
    } else {
        summary = errStr.length > 0 ? errStr : `Unknown error communicating with "${server}".`;
        suggestion = `Test connecting via terminal: ssh ${server}`;
    }

    return {
        title: title,
        summary: summary,
        suggestion: suggestion,
        server: server,
        fullMessage: `${summary}\n\nPath: ${sshUrl}\n\n${suggestion}`
    };
}

// Computes the environment variable object for SSH operations (resolves PRAGMA_SSH_KEY).
function sshKeyEnv(sshUrl, keyOverride = '') {
    let key = '';
    if (keyOverride && typeof keyOverride === 'string' && keyOverride.trim().length > 0) {
        key = keyOverride.trim();
    } else if (sshUrl) {
        let st = (typeof state !== 'undefined' && state) || (typeof global !== 'undefined' && global.state) || (typeof opener !== 'undefined' && opener.state);
        if (st && Array.isArray(st.repos)) {
            let longestMatch = null;
            let longestLen = -1;
            for (let r of st.repos) {
                if (!r || !r.localFolder) continue;
                if (sshUrl === r.localFolder || sshUrl.startsWith(r.localFolder + '/') || sshUrl.startsWith(r.localFolder + '\\')) {
                    if (r.localFolder.length > longestLen) {
                        longestLen = r.localFolder.length;
                        longestMatch = r;
                    }
                }
            }
            if (longestMatch && longestMatch.sshKey) {
                key = longestMatch.sshKey.trim();
            }
        }
    }

    if (!key) {
        return {};
    }

    if (key.endsWith('.pub')) {
        key = key.slice(0, -4);
    }
    return {
        PRAGMA_SSH_KEY: key
    };
}

// Locates Git Bash (bash.exe) on Windows while ignoring legacy System32\bash.exe (WSL launcher)
let _cachedGitBashExe = null;
function getGitBashExecutable() {
    if (process.platform !== 'win32') return '/bin/bash';
    if (_cachedGitBashExe) return _cachedGitBashExe;

    const fs = require('fs');
    const path = require('path');
    const { execSync } = require('child_process');

    const candidates = [
        'C:\\Program Files\\Git\\bin\\bash.exe',
        'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
        'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
        'C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe'
    ];
    if (process.env.LOCALAPPDATA) {
        candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'));
        candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'usr', 'bin', 'bash.exe'));
    }

    for (const cand of candidates) {
        if (fs.existsSync(cand)) {
            _cachedGitBashExe = cand;
            return cand;
        }
    }

    // Derive from git.exe in PATH if installed in a custom directory
    try {
        const gitPaths = execSync('where git.exe', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
            .split(/\r?\n/)
            .map(l => l.trim())
            .filter(Boolean);
        for (const gp of gitPaths) {
            const gitRoot = path.resolve(path.dirname(gp), '..');
            for (const sub of ['bin\\bash.exe', 'usr\\bin\\bash.exe']) {
                const candidate = path.join(gitRoot, sub);
                if (fs.existsSync(candidate)) {
                    _cachedGitBashExe = candidate;
                    return candidate;
                }
            }
        }
    } catch (e) {}

    return 'C:\\Program Files\\Git\\bin\\bash.exe';
}

// Locates Git Bash interactive terminal launcher (git-bash.exe) on Windows if available
function getGitBashTerminalExecutable() {
    if (process.platform !== 'win32') return '/bin/bash';
    const fs = require('fs');
    const path = require('path');
    const bashExe = getGitBashExecutable();
    // bashExe is e.g. <GitRoot>\bin\bash.exe or <GitRoot>\usr\bin\bash.exe
    const parent1 = path.resolve(path.dirname(bashExe), '..');
    const parent2 = path.resolve(parent1, '..');
    for (const root of [parent1, parent2, 'C:\\Program Files\\Git', 'C:\\Program Files (x86)\\Git']) {
        const gitBashWin = path.join(root, 'git-bash.exe');
        if (fs.existsSync(gitBashWin)) {
            return gitBashWin;
        }
    }
    return bashExe;
}

function windowsToGitBashPath(windowsPath) {
    if (!windowsPath || typeof windowsPath !== 'string') return windowsPath;
    if (process.platform === 'win32') {
        return windowsPath.replaceAll('\\', '/').replace(/^([a-zA-Z]):\//, (m, d) => `/${d.toLowerCase()}/`);
    }
    return windowsPath;
}

function gitBashToWindowsPath(posixPath) {
    if (!posixPath || typeof posixPath !== 'string') return posixPath;
    if (process.platform === 'win32') {
        return posixPath
            .replace(/^\/mnt\/([a-zA-Z])\//, (m, d) => `${d.toUpperCase()}:\\`)
            .replace(/^\/([a-zA-Z])\//, (m, d) => `${d.toUpperCase()}:\\`)
            .replaceAll('/', '\\');
    }
    return posixPath;
}

function getAndCreateWinTempFolder() {                          // Returns windows Appdata/Local/Temp (creates if necessary)
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    const home = (process.env.HOME && process.env.HOME.trim()) || (process.env.USERPROFILE && process.env.USERPROFILE.trim()) || os.homedir();
    const tempPath = path.join(home, 'AppData', 'Local', 'Temp');

    if (!fs.existsSync(tempPath)) {
        fs.mkdirSync(tempPath, { recursive: true });
    }
    return tempPath;
}

// Export for Node.js environments / automated tests
if (typeof module !== 'undefined' && module.exports) {
    module.exports.fs_existsSync = fs_existsSync;
    module.exports.fs_isGitRepo = fs_isGitRepo;
    module.exports.fs_mkdir = fs_mkdir;
    module.exports.fs_getFileSizes = fs_getFileSizes;
    module.exports.sshGet = sshGet;
    module.exports.sshPut = sshPut;
    module.exports.sshPutSimple = sshPutSimple;
    module.exports.sshLs = sshLs;
    module.exports.sshExec = sshExec;
    module.exports.sshClosePragmaMerge = sshClosePragmaMerge;
    module.exports.sshTestLogin = sshTestLogin;
    module.exports.parseSshUrl = parseSshUrl;
    module.exports.getDefaultSshKey = getDefaultSshKey;
    module.exports.getSelectedSshKey = getSelectedSshKey;
    module.exports.resetSshKeyToDefault = resetSshKeyToDefault;
    module.exports.generateLocalSshKey = generateLocalSshKey;
    module.exports.getSuggestedNewKeyPath = getSuggestedNewKeyPath;
    module.exports.openSshConfigDialog = openSshConfigDialog;
    module.exports.updateSshConfigKeyDisplay = updateSshConfigKeyDisplay;
    module.exports.closeSshConfigDialog = closeSshConfigDialog;
    module.exports.getGitBashExecutable = getGitBashExecutable;
    module.exports.getGitBashTerminalExecutable = getGitBashTerminalExecutable;
    module.exports.windowsToGitBashPath = windowsToGitBashPath;
    module.exports.gitBashToWindowsPath = gitBashToWindowsPath;
    module.exports.getAndCreateWinTempFolder = getAndCreateWinTempFolder;
    module.exports.formatSshErrorDetails = formatSshErrorDetails;
    module.exports.sshKeyEnv = sshKeyEnv;
}
