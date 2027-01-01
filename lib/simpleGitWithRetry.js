const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const sgImport = require('simple-git');
const simpleGitOriginal = (sgImport && typeof sgImport.simpleGit === 'function')
    ? sgImport.simpleGit
    : (typeof sgImport === 'function' ? sgImport : sgImport.default);
const { getSshConnectionPool } = require(path.resolve(__dirname, '../ssh_folder/ssh-connection-pool.js'));
const FALLBACK_BASE_DIR = path.resolve(__dirname, '..');

// Environment variables commonly set or modified when spawning git in Pragma-git and tests
const DEFAULT_ALLOWED_ENV = [
    'GIT_AUTHOR_NAME',
    'GIT_AUTHOR_EMAIL',
    'GIT_AUTHOR_DATE',
    'GIT_COMMITTER_NAME',
    'GIT_COMMITTER_EMAIL',
    'GIT_COMMITTER_DATE',
    'GIT_TERMINAL_PROMPT',
    'GIT_ASKPASS',
    'GIT_SSH_COMMAND',
    'GIT_SSH',
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_TRACE',
    'GIT_TRACE_REFS',
    'GIT_CURL_VERBOSE',
    'GIT_EDITOR',
    'GIT_PAGER',
    'GIT_EXEC_PATH',
    'GIT_TEMPLATE_DIR',
    'PATH',
    'PAGER',
    'EDITOR',
    'VISUAL',
    'SSH_ASKPASS',
    'PRAGMA_SSH_KEY'
];

let _cachedBundledGitToolchain;

/**
 * Resolves bundled standalone git and git-lfs binaries for Mac App Store (MAS)
 * builds. Checks `process.resourcesPath` first (packaged app), and also supports
 * `PRAGMA_USE_BUNDLED_GIT=1` during local dev testing. Returns null when no
 * bundled toolchain is present so normal builds keep using system git.
 */
function resolveBundledGitToolchain() {
    if (_cachedBundledGitToolchain !== undefined) {
        return _cachedBundledGitToolchain;
    }

    const candidates = [];
    if (process.resourcesPath) {
        candidates.push({
            gitRoot: path.join(process.resourcesPath, 'git'),
            lfsDir: path.join(process.resourcesPath, 'git-lfs')
        });
    }
    if (process.env.PRAGMA_USE_BUNDLED_GIT === '1') {
        const archDir = process.arch === 'arm64' ? 'arm64' : 'x64';
        const stagedRoot = path.join(
            FALLBACK_BASE_DIR,
            'make_binaries',
            'assets-mac',
            'appstore-build',
            'included_software_to_bundle'
        );
        candidates.push({
            gitRoot: path.join(stagedRoot, 'git', archDir),
            lfsDir: path.join(stagedRoot, 'git-lfs', archDir)
        });
    }

    for (const candidate of candidates) {
        const gitBinary = path.join(candidate.gitRoot, 'bin', 'git');
        if (fs.existsSync(gitBinary)) {
            const execPath = path.join(candidate.gitRoot, 'libexec', 'git-core');
            const templateDir = path.join(candidate.gitRoot, 'share', 'git-core', 'templates');
            const lfsBinary = path.join(candidate.lfsDir, 'git-lfs');
            _cachedBundledGitToolchain = {
                gitBinary,
                gitBinDir: path.join(candidate.gitRoot, 'bin'),
                execPath: fs.existsSync(execPath) ? execPath : null,
                templateDir: fs.existsSync(templateDir) ? templateDir : null,
                lfsBinary: fs.existsSync(lfsBinary) ? lfsBinary : null,
                lfsDir: fs.existsSync(lfsBinary) ? candidate.lfsDir : null
            };
            return _cachedBundledGitToolchain;
        }
    }

    _cachedBundledGitToolchain = null;
    return null;
}

/**
 * Normalizes options for simple-git v4, ensuring compatibility with its safety guards
 * (e.g. allowUnsafeInclude, allowUnsafeCredentialHelper, and allowEnvironment) while
 * preserving any caller-provided options.
 */
function normalizeGitOptions(baseDir, gitOptions) {
    let opts = {};
    if (baseDir && typeof baseDir === 'object') {
        opts = Object.assign({}, baseDir);
    } else {
        // Only set opts.baseDir if baseDir is a valid local directory path (do NOT set if it is an ssh:// URL)
        if (baseDir && typeof baseDir === 'string' && !baseDir.startsWith('ssh:')) {
            opts.baseDir = baseDir;
        }
        if (gitOptions && typeof gitOptions === 'object') {
            Object.assign(opts, gitOptions);
        }
    }

    // If baseDir is not specified (e.g. for SSH repositories), ensure process.cwd() exists;
    // otherwise provide a persistent fallback directory so simple-git does not throw on deleted temp working directories
    if (!opts.baseDir) {
        try {
            const cwd = process.cwd();
            if (!fs.existsSync(cwd)) {
                opts.baseDir = FALLBACK_BASE_DIR;
            }
        } catch (e) {
            opts.baseDir = FALLBACK_BASE_DIR;
        }
    }

    // Ensure unsafe options permit Pragma-git operations (include configs, askpass overrides, credential helpers, editor, custom binaries, etc.)
    opts.unsafe = Object.assign({
        allowUnsafeAlias: true,
        allowUnsafeAskPass: true,
        allowUnsafeCommandBinaries: true,
        allowUnsafeConfigEnvCount: true,
        allowUnsafeConfigPaths: true,
        allowUnsafeCredentialHelper: true,
        allowUnsafeCustomBinary: true,
        allowUnsafeDiffExternal: true,
        allowUnsafeDiffTextConv: true,
        allowUnsafeEditor: true,
        allowUnsafeExec: true,
        allowUnsafeFilter: true,
        allowUnsafeFsMonitor: true,
        allowUnsafeGitProxy: true,
        allowUnsafeGpgProgram: true,
        allowUnsafeHooksPath: true,
        allowUnsafeInclude: true,
        allowUnsafeMergeDriver: true,
        allowUnsafePack: true,
        allowUnsafePager: true,
        allowUnsafeProtocolOverride: true,
        allowUnsafeSshCommand: true,
        allowUnsafeSubmodule: true,
        allowUnsafeTemplateDir: true,
        allowUnsafeUrlRewrite: true
    }, opts.unsafe || {});

    // Ensure allowEnvironment allows all standard git / Pragma-git environment variables,
    // plus any GIT_ or SSH_ variables currently present in the process environment (e.g. GIT_SSL_CAINFO on Linux/macOS)
    const existingAllow = Array.isArray(opts.allowEnvironment) ? opts.allowEnvironment : [];
    const envGitKeys = Object.keys(process.env).filter(k => k.startsWith('GIT_') || k.startsWith('SSH_') || k === 'PRAGMA_SSH_KEY');
    const mergedEnv = new Set([...existingAllow, ...DEFAULT_ALLOWED_ENV, ...envGitKeys]);
    opts.allowEnvironment = Array.from(mergedEnv);

    // Use bundled standalone git + git-lfs when packaged in a Mac App Store build
    const bundled = resolveBundledGitToolchain();
    if (bundled) {
        if (!opts.binary) {
            opts.binary = bundled.gitBinary;
        }
        const pathParts = [bundled.gitBinDir];
        if (bundled.lfsDir) {
            pathParts.push(bundled.lfsDir);
        }
        const currentEnv = (opts.spawnOptions && opts.spawnOptions.env) ? opts.spawnOptions.env : process.env;
        const existingPath = currentEnv.PATH || process.env.PATH || '/usr/bin:/bin';
        const bundledEnv = {
            PATH: pathParts.join(path.delimiter) + path.delimiter + existingPath
        };
        if (bundled.execPath && !currentEnv.GIT_EXEC_PATH) {
            bundledEnv.GIT_EXEC_PATH = bundled.execPath;
        }
        if (bundled.templateDir && !currentEnv.GIT_TEMPLATE_DIR) {
            bundledEnv.GIT_TEMPLATE_DIR = bundled.templateDir;
        }
        opts.spawnOptions = Object.assign({}, opts.spawnOptions, {
            env: Object.assign({}, currentEnv, bundledEnv)
        });
    }

    return opts;
}

/**
 * Detects whether a simple-git call targets an ssh:// repository URL (via baseDir, opts.sshUrl, or config SSHURL=...).
 */
function extractSshUrl(baseDir, opts) {
    if (typeof baseDir === 'string' && baseDir.startsWith('ssh:')) {
        return baseDir;
    }
    if (opts && typeof opts.sshUrl === 'string' && opts.sshUrl.startsWith('ssh:')) {
        return opts.sshUrl;
    }
    if (opts && Array.isArray(opts.config)) {
        for (const item of opts.config) {
            if (typeof item === 'string' && item.startsWith('SSHURL=')) {
                return item.slice('SSHURL='.length);
            }
        }
    }
    return '';
}

/**
 * Hooks simple-git's internal task executor so SSH repository commands execute directly in-process
 * over Pragma-git's persistent Node.js ssh2 connection pool without spawning external binaries.
 */
function attachSshExecutor(gitInstance, sshUrl, opts) {
    if (!gitInstance || !gitInstance._executor || typeof gitInstance._executor.chain !== 'function') {
        return;
    }
    const origChain = gitInstance._executor.chain.bind(gitInstance._executor);
    const initialEnv = (opts && opts.spawnOptions && opts.spawnOptions.env) ? opts.spawnOptions.env : {};
    const explicitSshKey = (opts && opts.sshKey) ? opts.sshKey : '';

    gitInstance._executor.chain = function () {
        const chainObj = origChain();
        chainObj.gitResponse = async function (task, binary, args, outputHandler) {
            const pool = getSshConnectionPool();
            const mergedEnv = Object.assign({}, process.env, initialEnv, this.env || {});
            let outStream = null;
            let errStream = null;

            if (typeof outputHandler === 'function') {
                outStream = new PassThrough();
                errStream = new PassThrough();
                outputHandler('git', outStream, errStream, [...args]);
            }

            try {
                return await pool.execGit(sshUrl, args, {
                    input: task ? task.input : undefined,
                    env: mergedEnv,
                    sshKey: explicitSshKey,
                    onStdout: outStream ? (buf) => outStream.write(buf) : undefined,
                    onStderr: errStream ? (buf) => errStream.write(buf) : undefined
                });
            } finally {
                if (outStream) outStream.end();
                if (errStream) errStream.end();
            }
        };
        return chainObj;
    };
}

/**
 * Simple wrapper for simple-git that automatically retries failed operations
 * This is especially useful for index.lock errors that happen when git is busy
 * 
 * Usage: 
 *     const simpleGit = require('./simpleGitWithRetry');
 *     const git = simpleGit('./my-repo', gitOptions, { maxRetries: 3 });  // Example with default retryOptions, but modifying one of them
 *     await git.add('.'); // Will retry automatically on index.lock errors  
 * 
 * Note: 
 *     At this point, app.js do not set retryOptions
 */
    function simpleGitWithRetry( baseDir, gitOptions = {}, retryOptions = {}) {
        
            // Default settings - you can change these defaults if you want
            const config = {
                    // How many times to retry before giving up
                    maxRetries: retryOptions.maxRetries || 3,
                    
                    // Base delay between retries (in milliseconds)
                    // Each retry waits longer: 100ms, 200ms, 300ms, etc.
                    delay: retryOptions.delay || 100,
                    
                    // Which error messages should trigger a retry
                    // 'index.lock' and 'config.lock' are the main ones we care about
                    retryPatterns: retryOptions.retryPatterns || [
                        'index.lock',
                        'config.lock',
                        "unable to access '.git/config'",
                        'another git process seems to be running'
                    ]
            };

            // Prepare normalized options for simple-git v4
            const finalOptions = normalizeGitOptions(baseDir, gitOptions);
            const detectedSshUrl = extractSshUrl(baseDir, finalOptions);

            // Create the original simple-git instance, forwarding gitOptions
            const gitInstance = simpleGitOriginal(finalOptions);

            // Route SSH repositories through the in-process Node.js ssh2 connection pool
            if (detectedSshUrl) {
                attachSshExecutor(gitInstance, detectedSshUrl, finalOptions);
            }
            
            // Wrap it with our retry logic
            return wrapWithRetryLogic(gitInstance, config);
    }

/**
 * Wraps a simple-git instance in a Proxy so that:
 *    - Commands that talk to git are automatically retried on errors
 *    - Synchronous builder methods (env, outputHandler, customBinary, etc.) keep working
 */
    function wrapWithRetryLogic(gitInstance, config) {
    
        /**
         * These simple-git builder methods do NOT run git commands.
         * They simply update internal settings and return `this`
         * so that you can do:
         *
         *     git.env(...).raw(...)
         *
         * These must stay synchronous, or chaining breaks.
         * Note: addConfig and cwd are async task methods in simple-git
         * and must go through the async retry wrapper so `await` waits
         * for the underlying git process to finish.
         */
        const CHAINABLE_METHODS = new Set([
            'env',
            'outputHandler',
            'customBinary',
            'silent',
            'clearQueue'
        ]);
    
        // We need a reference to the proxy itself for chaining
        let proxy = null;
    
        /**
         * Create a JavaScript Proxy.
         *
         * A Proxy lets us intercept property access:
         *     git.someMethod
         *
         * Before the real method runs, we get a chance to wrap it,
         * modify arguments, add retry logic, etc.
         */
        proxy = new Proxy(gitInstance, {
            /**
             * The `get` trap runs EVERY TIME someone does:
             *
             *        git.methodName
             *
             * We can return the original method, OR wrap it,
             * OR replace it entirely.
             */
            get(obj, methodName) {
                const original = obj[methodName];
    
                // If it's not a function (e.g., a property), return it as-is
                if (typeof original !== "function") {
                    return original;
                }
    
                /**
                 * PART 1: Handle synchronous chainable methods
                 *
                 * These methods (like env()) return `this` normally.
                 * If we turned them into async functions, they’d return Promises
                 * and your chain would break.
                 *
                 * So here we keep them 100% synchronous.
                 */
                if (CHAINABLE_METHODS.has(methodName)) {
                    return function (...args) {
                        // Call the real simple-git method
                        original.apply(obj, args);
    
                        // Return the Proxy instead of the raw git instance
                        // so chaining continues through *our* wrapper
                        return proxy;
                    };
                }
    
                /**
                 * PART 2: Wrap async git commands with retry logic
                 *
                 * Most methods that run git return Promises,
                 * so this wrapper must be async.
                 */
                return async function (...args) {
                    let lastError = null;
    
                    for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
                        try {
                            // Try running the real git method
                            const result = await original.apply(obj, args);

                            // If this succeeded on retry attempt
                            if (attempt > 1) {
                                global.log?.(`✓ Git ${methodName} succeeded on attempt ${attempt}`);
                            }
    
                            /**
                             * some simple-git methods return the instance for chaining,
                             * we must preserve that behavior
                             */
                            if (result === obj) {
                                return proxy;
                            }
    
                            return result; // success!
                        } catch (error) {
                            lastError = error;
    
                            const shouldRetry = shouldRetryOperation(error, config.retryPatterns);
    
                            // Retry if:
                            //    - the error is retryable
                            //    - we have remaining attempts
                            if (shouldRetry && attempt < config.maxRetries) {

                                const delay = config.delay * attempt;

                                global.log?.(`↻ Git ${methodName} failed (attempt ${attempt}/${config.maxRetries}): ${getShortError(error)}`);
                                global.log?.(`   Waiting ${delay}ms before retry...`);

                                await wait(delay);
                                continue;
                            }
    
                            break; // no more retries
                        }
                    }

                    // Final failure after all attempts
                    global.err?.(`✗ Git ${methodName} failed after ${config.maxRetries} attempts: ${lastError?.message || 'Unknown error'}`);
    
                    // Throw the last error after all attempts
                    throw lastError;
                };
            }
        });
    
        // Return the Proxy as the wrapped git instance
        return proxy;
    }
    
/**
 * Checks if an error message matches any of our retry patterns
 */
    function shouldRetryOperation(error, retryPatterns) {
        if (!error) return false;
        
        const errorMessage = error.message || error.toString();
        
        // Check if the error contains any of our retry patterns
        for (const pattern of retryPatterns) {
            if (errorMessage.toLowerCase().includes(pattern.toLowerCase())) {
                return true;
            }
        }
        
        return false;
    }

/**
 * Gets a short version of the error message for logging
 */
        function getShortError(error) {
            if (!error) return 'Unknown error';
            
            const fullMessage = error.message || error.toString();
            
            // Take first line or first 80 characters
            const firstLine = fullMessage.split('\n')[0];
            if (firstLine.length <= 80) return firstLine;
            
            return firstLine.substring(0, 80) + '...';
        }
    
    /**
     * Waits for specified milliseconds
     */
    function wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
    
    // Export the function
    module.exports = simpleGitWithRetry;

    // Expose bundled toolchain resolver for diagnostics/tests
    module.exports.resolveBundledGitToolchain = resolveBundledGitToolchain;

    // For ES6 import compatibility
    module.exports.default = simpleGitWithRetry;
