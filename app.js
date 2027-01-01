/* START :
 * ------
 * 
 *   /Applications/nwjs.app/Contents/MacOS/nwjs  --remote-debugging-port=9222  .
 *
 * Debug with chrome:
 *   http://127.0.0.1:9222/
 *
 *   Stop timer in console :  isPaused = true
 *
 * Secret : if onClick doesn't work on html-element, add this to CSS :  -webkit-app-region: no-drag;
 *
 * Package : https://github.com/nwjs/nw.js/wiki/How-to-package-and-distribute-your-apps
 */

/* Notes - window
 * 
 * From main window console : gui.Window.open('notes.html')
 * 
 * Add drop-down selection at bottom. From console of notes-window : 
d=document.createElement("select");

o = document.createElement("option")
o.innerText = 'repo';
d.appendChild( o );

o = document.createElement("option")
o.innerText = 'branch';
d.appendChild( o );

document.getElementsByClassName('te-mode-switch-section')[0].appendChild(d);
 * 
 * 
 * */ 


/* TESTS
 * 
 * 1) Succesful merges
 * 
 * setup : make_three_filled_branches.command 
 * Pragma-git : Stand in "master". Merge-button "second"
 *  
 * Expected : /tmp/threeBranches  "second" successfully merged into "master"
 *   
 * 
 * 2) Merge conflict
 * 
 * setup : create_merge_conflict.command
 * Pragma-git : Stand in "master". Merge-button "second"
 * 
 * Expected : /tmp/threeBranches is in conflict with A-folder/A2 being changed, and B deleted in "second". 
 * 
 * 
 * 3) Pull 
 * 
 * setup : create_pull_conflict.command
 * Pragma-git : Stand in "master". Pull button should be visible; press it.
 * 
 * Expected : /tmp/threeBranches is in conflict with remote master.  
 * 
 */
/* TECHNICAL OVERVIEW
 * ------------------
 * 
 * The program is run by the following functions : 
 * _loopTimer runs and calls _update 
 * _update() updates the display and handle which mode is used internally. 
 * _setMode( modeString) sets the mode up. for instance : _setMode('DEFAULT')
 * _callback handles user clicks, and will change mode according to the functionality of the user callback. 
 *           Some callbacks call _update() directly for immediate update
 * 
 * The app has multiple modes, which display and handle things differently.
 * For instance, textarea can have text, placeholder and read-only text, depending on mode. 
 * 
 * 
 * Mode Strings : 
 * --------------
 * 
 * UNKNOWN                    lets _setMode determine correct mode
 * 
 * DEFAULT                    no git repositories
 *                            - Store-button = disabled
 *                            - placeholder = "Drop folder on window to get started"
 *         
 * NO_FILES_TO_COMMIT        standing on a repository and branch, but no files to update
 *                            - Store-button = disabled
 *                            - placeholder = "No changed files to store"
 * 
 * CHANGED_FILES             No text has been input yet
 *                           - Store-button = disabled
 *                           - placeholder = "Add description ..."
 * 
 * CHANGED_FILES_TEXT_ENTERED     At least one character written
 *                           - Store-button = enabled
 *                           - placeholder = disabled (automatically)
 * HISTORY 
 *                           - Store-button = disabled
 *                           - placeholder = shows history             
 * SETTINGS             
 *                           - Store-button = disabled
 *                           - placeholder = shows hints   
 * 
 * CONFLICT                  
 *                           - Store-button = disabled
 *                           - placeholder = shows hints   
 * 
 * State
 * -----
 * There are two variables that are global to all windows
 * - state                   - contains data that are also saved in settings file ($HOME/.Pragma-git/settings.json)
 * - localState              - contains state data (historyNumber, branchNumber, mode) which is not saved to file
 * - global.CWD_INIT         - base-path to pragma-git files.  Use to call scripts etc in paths relative to base-path
 * - global.windows          - Store references to scopes for different windows. Example: MAIN = global.windows['main_win']; MAIN.gitPull() to call gitPull defined in MAIN
 * 
 * 
 * Setting dialog
 * --------------
 * Communicates the following to the main window using global variables : 
 * - state.repos and state.repoNumber
 * - localState.mode
 * where the _update() makes sure to handle this information
 * 
 * 
 * 
 */

// Url to read latest release
const RELEASE_URL = 'https://api.github.com/repos/pragma-git/pragma-git/releases';
 
// Store default path 
var defaultPath = process.env.PATH;

// Define DEBUG features
var devTools = false;
var isPaused = false; // Stop timer. In console, type :  isPaused = true



// -----
// INIT
// -----

    // Import Modules
        const gui = require("nw.gui");    
        const os = require('os');
        const fs = require('fs');
        const path = require('path');
        const downloadsFolder = require('downloads-folder'); 
        const chokidar = require('chokidar');     // Listen to file update (used for starting and stopping Pragma-merge)
        const { exec } = require("child_process");
        const util = require('./util_module.js'); // Pragma-git common functions
        
        //const simpleGitDefault = require('simple-git');  // npm install simple-git -- standard simple-git
        const simpleGitDefault = require('lib/simpleGitWithRetry');  // Modified with retries


    // Constants 
        const WAIT_TIME = 3000; // Time to wait for brief messages being shown (for instance in message field)
        const pathsep = require('path').sep;  // Os-dependent path separator
        const tmpdir = os.tmpdir();
        var CWD_INIT = fs.existsSync(path.join(process.cwd(), 'gitconfigs'))
            ? process.cwd()
            : ((typeof nw !== 'undefined' && nw.__dirname && fs.existsSync(path.join(nw.__dirname, 'gitconfigs')))
                ? nw.__dirname
                : path.dirname(require.resolve('./package.json')));  // Store Pragma-git application root folder
        global.CWD_INIT = CWD_INIT;    // Can be found from all open windows

    // Modify simpleGit function

        // Modify so that simpleGit:
        //   1) stores last pwd
        //   2) includes pragam-git's special include for .gitconfig 
        //   3) handles local folder
        //   4) handles when local is a folder on a remote ssh server

        function simpleGit(pwd){
            
            // get pragma-git .gitconfig-include
            configFile = configFilePath( pwd);  // Gets config file path.  If developing -- config file is created in .Pragma-git
            
            
            localState.lastSimpleGitFolder = pwd;
            
            // Handle pwd == undefined  ( when simpleGit() is called without arguments)
            if (pwd === undefined){
                return simpleGitDefault({ config: ['include.path='  + configFile ] })
            }
            
            
            // Standard if local folder
            if ( !pwd.startsWith('ssh:')){
                //console.log(`LOCAL FOLDER -- ${pwd}`);
                return simpleGitDefault(pwd, { config: ['include.path='  + configFile ] });  
            }
  
            //
            // Special if local is a folder on server over ssh
            // Handled in-process via lib/simpleGitWithRetry.js -> ssh_folder/ssh-connection-pool.js
            //
            let sshUrl = pwd;
           
            // Forward SSH key for this repo via process environment (PRAGMA_SSH_KEY)
            let gitSpawnEnv = Object.assign({}, process.env);
            if (typeof sshKeyEnv === 'function') {
                let keyEnvs = sshKeyEnv(sshUrl);
                if (keyEnvs && Object.keys(keyEnvs).length > 0) {
                    Object.assign(gitSpawnEnv, keyEnvs);
                }
            }

            // NOTE: The "configFile" file is copied from GIT_CONFIG_FOLDER to server with setupSshServer()
            // when switching repositories. SSHURL is passed via config and intercepted by simpleGitWithRetry.js.
            let gitInst = simpleGitDefault( 
                {   
                    baseDir: STARTDIR,
                    sshUrl: sshUrl,
                    spawnOptions: { env: gitSpawnEnv },
                    config: [   
                                `include.path=${configFile}`, 
                                `SSHURL=${sshUrl}` 
                            ]
                }
            ); 
            if (gitInst && typeof gitInst.env === 'function' && gitSpawnEnv && Object.keys(gitSpawnEnv).length > 0) {
                gitInst.env(gitSpawnEnv);
            }
            return gitInst;
        }
        // Expose bundled MAS git/git-lfs resolver to child windows (e.g. settings.js)
        simpleGit.resolveBundledGitToolchain = simpleGitDefault.resolveBundledGitToolchain;
 
 
    // Create global log functions (so I can log to main dev console using global.log('test-message')       
        global.log = console.log;  
        global.error = console.error;  
        global.warn = console.warn;

        
    // Handles to windows
    
        // Global windows I want to reference from other windows
        global.windows = {}
    
        // Windows opened from main
        var main_win;
        var settings_win;
        var notes_win;
        var notesOpenWindows = new Map(); // Map filePath -> nw.Window for Notes instances
        var changed_win;
        var resolve_win;
        var graph_win;
        var about_win;
        var merge_win;
        var ssh_file_browser_win;
        var sshFileBrowserWindows = {};
        var ssh_terminal_win;
        var sshTerminalWindows = {};
        
        // Windows opened from Settings
        var gitignore_win;
        var gitattributes_win;
        var createRemote_win;
        var showJsonInPopup_win
        
        // General help window
        var help_win;
        
        // List of first word of window titles, used to map to handle-variable --  This is used in makeWindowMenu() 
        // Reason to use start of titles, is that merge_win has a dynamic title = 'File = xxx' (where xxx is the file name merged)
        var windowNamesStartsWith = { 
           'Main': 'main_win',       
           'Settings': 'settings_win',   
           'Notes': 'notes_win',      
           'Changed': 'changed_win',    
           'Resolve': 'resolve_win',    
           'Commit': 'graph_win',      
           'About': 'about_win',      
           'File': 'merge_win',
           'Pragma-merge': 'merge_win',
           'SSH': 'ssh_file_browser_win',
           'Git-ignore': 'gitignore_win' ,
           'Git-attributes': 'gitattributes_win' ,
           'Create': 'createRemote_win' ,
           'Help': 'help_win',
           'JSON': 'showJsonInPopup_win'        
        }

      
    // Files & folders
        const STARTDIR = CWD_INIT; // Pragma-git application root folder
        const GIT_CONFIG_FOLDER = STARTDIR + pathsep + 'gitconfigs';  // Internally stored include scripts including mergetool definition.  See gitDefineBuiltInTools()
    
        let settingsDir = process.env.PRAGMA_SETTINGS_DIR || (os.homedir() + pathsep + '.Pragma-git'); 
        if (!fs.existsSync(settingsDir)) fs.mkdirSync(settingsDir, { recursive: true });
        
        var settingsFile = settingsDir + pathsep + 'settings.json';    
        var ciCacheFile = settingsDir + pathsep + 'ci_cache.json';    
         
        let notesDir = settingsDir + pathsep + 'Notes'; 
        if (!fs.existsSync(notesDir)) fs.mkdirSync(notesDir, { recursive: true });
    
        
        // Pragma-git : Signaling files and folders 
        const SIGNALDIR = process.env.PRAGMA_SIGNAL_DIR || (settingsDir + pathsep + '.tmp');
        if (!fs.existsSync(SIGNALDIR)) fs.mkdirSync(SIGNALDIR, { recursive: true }); 
        
        const MAINSIGNALFILE = SIGNALDIR + pathsep + 'pragma-git-running';  
        const MAINLOGFILE = SIGNALDIR + pathsep + 'pragma-git-log.txt'; 
        fs.writeFileSync(MAINLOGFILE,'', 'utf8'); // Clear log file
        try { fs.writeFileSync(SIGNALDIR + pathsep + 'mergelog.txt', '', 'utf8'); } catch (e) {} // Clear merge log at startup
        var mainLogFileStream;  // Global logfile stream
        
        pragmaLog('Initiating app.js');
        
        // Pragma-merge : Signaling files and folders 
        const MERGESIGNALFILE = SIGNALDIR + pathsep + 'pragma-merge-running';  
        const EXITMERGESIGNALFILE = SIGNALDIR + pathsep + 'exit-pragma-merge';
        const MERGESESSIONSDIR = SIGNALDIR + pathsep + 'sessions';
        if (!fs.existsSync(MERGESESSIONSDIR)) {
            try { fs.mkdirSync(MERGESESSIONSDIR, { recursive: true }); } catch (e) {}
        }
        
        // Pragma-askpass : Signaling files and folders 
        const ASKPASSIGNALFILE = SIGNALDIR + pathsep + 'pragma-askpass-running'; 
        const EXITASKPASSIGNALFILE = SIGNALDIR + pathsep + 'exit-pragma-askpass';
        fs.writeFileSync( // Clear log file (see pragma-askpass bash-file)
            SIGNALDIR + pathsep + 'askpass.txt', 
            `# PRAGMA-ASKPASS LOG (cleared after each start of pragma-git) \n\n`, 
            'utf8'
        ); 
        
        // SSH folder (work on a server over ssh)
        // const SSH_TEMP_FILE_LOCATION='/tmp/pragma-git-ssh-folders';             // Called TEMP_FILE_LOCATION.  NOTE decalared in ssh_folder/ssh-functions bash script
        const SSH_CONFIG_FILE_LOCATION_TEMPLATE='$HOME/.Pragma-git/pragma-git-config-ssh'   // git config file location for when running against a ssh folder. See setupSshServer()
    
    // State variables
    
        var lastKnown = {};
        lastKnown.repo;
        lastKnown.branch;
    
        var localState = [];
        localState.lastSimpleGitFolder = '';  // Set last known folder path used calling simpleGit;
        localState.historyNumber = -1;
        localState.historyLength = 0;  // Number available in history or search 
        localState.branchNumber = 0;   // Used only when changing to next branch -- otherwise branch as in current repository TODO : Update value when changing Repo
        localState.mode = 'UNKNOWN'; // _setMode finds the correct mode for you
        localState.unstaged = [];    // List of files explicitly put to not staged (default is that all changed files will be staged)
        localState.activeGroupView = undefined; // Active group view in repo menu ('ALL', groupName, or '' for ungrouped)
        
        // Windows opened from Main
        localState.settings = false;        // True when settings window is open
        localState.conflictsWindow = false; // True when conflicts window is open
        localState.fileListWindow = false; // True when conflicts window is open
        localState.aboutWindow = false; // True when conflicts window is open
        localState.notesWindow = {};
        localState.notesWindow.open = false; // True when notes window is open
        localState.graphWindow = false; // True when graph window is open
        localState.helpWindow = false; // True when help window is open
        
        // Windows opened from Settings
        localState.gitignoreWindow = false; // True when Gitignore window is open
        localState.gitattributesWindow = false; // True when Gitattributes window is open
        localState.gitCreateRemoteRepoWindow = {};
        localState.gitCreateRemoteRepoWindow.open = false; // True when Create Remote Repo window is open
        localState.gitCreateRemoteRepoWindow.data = {}; // True when Create Remote Repo window is open
        
        
        localState.pinnedCommit = '';  // Empty signals no commit is pinned (pinned commits used to compare current history to the pinned)
        localState.ciStatus = { repoUrl: '', commitSha: '', status: 'none', url: null, lastChecked: 0 };
        
    // Display text
        var textOutput = {
            value: '',        // First row is title, rows after are message
            placeholder: '', 
            readOnly : false
        };
        
    // Expose these to all windows 
        global.state = loadSettings(settingsFile); // json settings
        global.localState = localState; 

    // Collect settings
        var repoSettings = {}; 
   
        
    // Initiate asynchronous loops
        const seconds = 1000; // milliseconds per second
        var timer = _loopTimer('update-loop', 1 * seconds);     // GUI update loop
        var fetchtimer = _loopTimer('fetch-loop', 60 * seconds); // git-fetch loop
        var  cacheFolderStatusTimer = _loopTimer('cache-folder-status-loop', 120 * seconds); // loop to cache folder, ssh-folder, remoteURL status
        var logMaintenanceTimer = _loopTimer('log-maintenance-loop', 300 * seconds); // loop to check and truncate oversized log files
        
        try {
            gitEnsureUpstream();
            gitFetch();
        }catch (err){
            
        }
        
        // Flags blocking simultaneous runs of slow functions
        var updateIsRunning = false;
        var updateIsQueued = false;
        var cacheFolderStatusIsRunning = false;


    // Inititate listening to Pragma-merge start signal
       
       rmLocalFile(MERGESIGNALFILE);
       // Clean up any stale sessions on startup
       if (fs.existsSync(MERGESESSIONSDIR)) {
           try {
               let staleDirs = fs.readdirSync(MERGESESSIONSDIR);
               for (let s of staleDirs) {
                   let fullPath = path.join(MERGESESSIONSDIR, s);
                   try { fs.rmSync(fullPath, { recursive: true, force: true }); } catch (e) {}
               }
           } catch (e) {}
       }
       const merge_watcher = chokidar.watch([MERGESIGNALFILE, MERGESESSIONSDIR], {
            usePolling: true,
            interval: 100, // Covers signal file changes and session directory creations
            persistent: true,
            depth: 2
       });

       const activeMergeSessions = new Set();
       
       merge_watcher.on('add', 
           filePath => { 
               let base = path.basename(filePath);
               if (base === 'pragma-merge-running') {
                   let sessionDir = path.dirname(filePath);
                   let sessionId = path.basename(sessionDir);
                   if (sessionId && sessionId !== '.tmp' && !activeMergeSessions.has(sessionId)) {
                       activeMergeSessions.add(sessionId);
                       pragmaLog(`Pragma-git : Session detected (${sessionId}) at ${filePath}`);
                       startPragmaMerge(sessionId, sessionDir);
                   } else if (filePath === MERGESIGNALFILE) {
                       // Only fallback to legacy handler if no session directories are found
                       let hasSessions = fs.existsSync(MERGESESSIONSDIR) && fs.readdirSync(MERGESESSIONSDIR).length > 0;
                       if (!hasSessions && activeMergeSessions.size === 0) {
                           pragmaLog(`Pragma-git : Legacy signal file ${filePath} added`); 
                           pragmaLog(`Pragma-git : startPragmaMerge()`); 
                           startPragmaMerge();
                       }
                   }
               }
           } 
       );


    // Inititate listening to askpass start signal
    
       rmLocalFile(ASKPASSIGNALFILE);
       const askpass_watcher = chokidar.watch(ASKPASSIGNALFILE, {
            usePolling: true,
            interval: 100, // Detta täcker alla ändringar på signalfilen
            persistent: true
       });
       
       askpass_watcher.on('add', 
           path => { 
               pragmaLog(`Pragma-git : File ${path} has been added`); 
               pragmaLog(`Pragma-git : startPragmaAskPass()`); 
               startPragmaAskPass();
           } 
       )
              
    // Initiate pragma-git as default diff and merge tool
        gitDefineBuiltInTools();

    
    // Mac-menu
        var mb; // Mac menubar
        var macWindowsMenu; // Mac windows menu
        
    // Tray-menu
        var tray;
    
        
    // Workaround for Windows10 garbage collection (fix crash on branch contextual submenu)
        var cachedBranchMenu;  // Keep reference to popup menu, to avoid premature Windows10 garbage collection
        var workaround_store_submenus; // Workaround : Keep references to all submenu-item, to avoid premature Windows10 garbage collection
        
        var cachedRepoMenu;  // // Keep reference to popup menu, to avoid premature garbage collection (caused clicked on repo to fail fairly often)
        var cachedTagMenu;

    // Cached Repo objects (updated in windows.onload )
        var cachedRemoteOrigins = {};  // .isActiveRemote true if remoteURL works, .remoteURL mirrors that of state.repos[].remoteURL
        var cachedLocalStatus = {};    // .exists  -- true if local or ssh folder exists.  .isRepo  -- true if is git repo.  .reason -- error reason string ('not a folder', 'key rejected', 'not a repo', 'no network')
        
    // Cached Branch list
        var cachedBranchList;  // Keep a cached list of branches to speed up things.  Updated when calling cacheBranchList
  
    // Counter git-call numbering for Log
        var gitCounter = 0;  // For SimpleGitLog

    
// ---------
// FUNCTIONS 
// ---------


// Main functions
var _debounceState = _debounceState || {};  // State variable for _callback debounce
// Cache resolved provider icon paths by theme + remote URL across repo menu opens
const repoProviderIconCache = new Map();

async function _callback( name, event){ 
    
    // Debounce code (prevent double-click)
    const delay = 500;   // Customize your debounce delay here
    
    const debounceableCallbacks = ['clicked-graph', 'clicked-settings'];  // Add trouble some callbacks here!
    const key = name; // Use first argument as debounce key
    
    // Only consider the list in "debounceableCallbacks"
    if (debounceableCallbacks.includes(key)) {
        if (!_debounceState) _debounceState = {};
        const now = Date.now();
        const lastCall = _debounceState[key]?.lastCall || 0;  // "_debounceState[key]?lastCall" avoids fail (returns undefined), if key not in array.  If so, fall back to value 0
        
        // Bail out if called too close to previous call
        if (now - lastCall < delay) {
            return;
        }
        
        // Update last call timestamp
        _debounceState[key] = { lastCall: now }; 
    }

    
 
    // Log event
    console.log('_callback = ' + name);
    console.log(event);

    { // Log callbacks
        let eventString = '';
        
        // Prepare logging callback to file
        if ( ( event == undefined ) || ( typeof event !== 'string' ) || ( event.trim() == '' )  ){
            eventString = '';
        } else{
            eventString = '   event  = ' + event;  // Can only be a string at this point
        }
        
        // Log to file
        if ( name.includes('key_up') || name.includes('-arrow') ){
            // Skip because annoyingly frequent when typing
        }else{
            pragmaLog('***');
            pragmaLog('*** callback = ' + name + eventString + stackInfo(1) + '  ***');
        }
    }
        
    
    switch(name) {
        
      

      // Top title-bar
      case 'clicked-about': {
        showAbout();
        break;
      }
      case 'clicked-repo': {
        saveCurrentRepoDraftMessage(true);
        repoClicked(event);  // Menu or click to switch -- if Menu, then mode is kept until menu-select
        clearFindFields();
        
        // Remove pinned commit (Future: store in state.repos[i].pinnedCommit ?)
        localState.pinnedCommit = ''; 
        updateImageUrl('top-titlebar-pinned-icon', 'images/pinned_disabled.png');


        // HISTORY kept if menu -- don't update until menu-item selected
        if (getMode() !== 'HISTORY'){
            await _setMode('UNKNOWN');
            await _update2();
        }
        
        break;
      }
      case 'clickedRepoContextualMenu': {
        console.log('Selected repo = ' + event.selectedRepo);
        console.log('Selected repo = ' + event.selectedRepoNumber);
        pragmaLog('   reponame = ' + event.selectedRepo);
        
        if (event.groupContext !== undefined) {
            localState.activeGroupView = event.groupContext;
        }
        
        let origRepoNumber = state.repoNumber ;
        saveCurrentRepoDraftMessage(true, origRepoNumber);
        state.repoNumber = event.selectedRepoNumber;
        if (state.repos[state.repoNumber]) {
            state.repos[state.repoNumber].lastOpened = new Date().toISOString();
            saveSettings();
        }
        pragmaLog('   repopath = ' + state.repos[state.repoNumber].localFolder );
        pragmaLog('   repo url = ' + state.repos[state.repoNumber].remoteURL ) ;
        pragmaLog(' ');
        
        let noDialog = true;
        
        var isRepo;
        let currentFolder = state.repos[state.repoNumber].localFolder;
        if ( currentFolder.startsWith('ssh:') ){  
            try{
                // Single SSH check on .git/HEAD verifies both folder existence and valid git repo at once (with worktree .git file fallback)
                let repoKey = state.repos[state.repoNumber].sshKey || '';
                isRepo = await fs_isGitRepo( currentFolder, repoKey );
                if (!isRepo) {
                    // Silently revert to previous repository without blocking modal dialog;
                    // the greyed-out repo menu and footer indicator provide non-intrusive feedback
                    state.repoNumber = origRepoNumber;
                    return;
                }
                // Update cached status so the 1s _update2() loop does not need to re-probe over SSH
                if (cachedLocalStatus && cachedLocalStatus.exists) {
                    cachedLocalStatus.exists[state.repoNumber] = true;
                    cachedLocalStatus.isRepo[state.repoNumber] = true;
                    cachedLocalStatus.ping[state.repoNumber] = true;
                    cachedLocalStatus.localFolder[state.repoNumber] = currentFolder;
                    if (cachedLocalStatus.reason) cachedLocalStatus.reason[state.repoNumber] = '';
                }
                await setupSshServer();
            }catch (err){
                state.repoNumber = origRepoNumber;
                return;
            }
        } else {
            // Local folder check (await required because fs_existsSync is async)
            if ( await fs_existsSync(currentFolder) ) {
                try{
                    isRepo = await fs_isGitRepo( currentFolder );
                    if (!isRepo) {
                        displayLongAlert('Repository Error', 'Repository missing', 'error'); 
                        noDialog = false;
                    }
                }catch (err){
                    isRepo = false;
                    displayLongAlert('Repository Error', 'Missing repository : \n' + currentFolder, 'error'); 
                    noDialog = false;
                    state.repoNumber = origRepoNumber;  
                }
            } else {
                // localFolder missing -- dialog, and reset repo
                displayLongAlert('Folder Error', 'Missing repository folder : \n' + currentFolder, 'error'); 
                noDialog = false;
                state.repoNumber = origRepoNumber;  
            }
        }
    
        
        gitSetLocalBranchNumber();  // Update localState.branchNumber here, after repo is changed
        gitEnsureUpstream();     // Set upstream if not existing
        
        
        // Update remote info immediately
        gitFetch();  
        
        clearFindFields();
        localState.pinnedCommit = ''; // Remove pinned commit (Future: store in state.repos[i].pinnedCommit ?)
        //_setMode('UNKNOWN');

        await cacheBranchList();
        
        await gitStashMap(state.repos[state.repoNumber].localFolder);

        
        // Restore draft note for the newly selected repository
        restoreRepoDraftMessage();

        //if (getMode() !== 'HISTORY'){
            await _setMode('UNKNOWN');
            await _update2();
        //}
        
        restoreRepoDraftMessage();
        
        
        await updateGraphWindow();
        await updateSettingsWindow();
        await updateChangedListWindow();
        
        if (noDialog){
            win.focus();
        }
        
                    
            
        // Write local config credential.username (this runs every time, a bit of a time waster)
        storeUsernameInLocalGitConfig( state.repos[ origRepoNumber].remoteURL );
        storeUsernameInLocalGitConfig( state.repos[ state.repoNumber].remoteURL );
         
                
       
        break;
      }
      case 'clicked-branch': {
            
        // Update remote info in the background so the branch menu opens immediately
        gitFetch();  

        await branchClicked(true, event); // 'menu' or 'cycle'
        await updateChangedListWindow();
        
        break;
      }
      case 'clicked-upstream-badge': {
        // Find first upstream branch that is ahead and prompt to merge directly
        let targetBranch = null;
        let count = 0;
        let current = (typeof status_data !== 'undefined' && status_data && status_data.current) ? status_data.current : 'main';
        if (cachedBranchList && cachedBranchList.branches) {
            for (let b in cachedBranchList.branches) {
                if (cachedBranchList.branches[b] && cachedBranchList.branches[b].upstreamAhead) {
                    targetBranch = b;
                    count = cachedBranchList.branches[b].behindCount || 1;
                    break;
                }
            }
        }
        if (targetBranch) {
            showConfirmMergeUpstreamDialog(targetBranch, current, count);
        } else {
            await branchClicked(true, 'menu');
        }
        break;
      }
      case 'confirmMergeUpstreamOK': {
        if (pendingUpstreamMerge) {
            let mergeInfo = pendingUpstreamMerge;
            pendingUpstreamMerge = null;
            await _callback('clickedMergeContextualMenu', {
                selectedBranch: mergeInfo.selectedBranch,
                currentBranch: mergeInfo.currentBranch
            });
        }
        break;
      }
      case 'clickedBranchContextualMenu': { 
        console.log('Selected branch = ' + event.selectedBranch);
        let branchName = event.selectedBranch;
        pragmaLog('   branchname = ' + branchName);
        
        saveCurrentRepoDraftMessage(true);

        // If user selected an upstream branch from branch menu, offer to merge it into current branch
        if (branchName.startsWith('remotes/upstream') || branchName.startsWith('upstream/')) {
            let current = (typeof status_data !== 'undefined' && status_data && status_data.current) ? status_data.current : 'main';
            let count = (cachedBranchList && cachedBranchList.branches && cachedBranchList.branches[branchName]) 
                ? (cachedBranchList.branches[branchName].behindCount || 1) 
                : 1;
            showConfirmMergeUpstreamDialog(branchName, current, count);
            break;
        }

        // Checkout local branch
        try{
            await simpleGitLog(state.repos[state.repoNumber].localFolder).checkout( branchName, onCheckout);
            function onCheckout(err, result){console.log(result); } 

        }catch(err){        
            console.log('Error checking out local branch, in branchClicked(). Trying to checkout of branch = ' + branchName);
            console.log(err);
        }  
        
        localState.branchNumber = event.branchNumber;  
        _setMode('UNKNOWN');
                        
        // Update remote info immediately
        gitFetch();  

        // Reset some variables
        localState.historyNumber = -1;
        
        cacheBranchList();
        
        await gitSwitchBranch(branchName);
        restoreRepoDraftMessage();
        

        await updateChangedListWindow();
        
        break;
      }
      case 'clicked-notes':{
        let repoText = (document.getElementById('top-titlebar-repo-text') && document.getElementById('top-titlebar-repo-text').innerText.trim())
                       || path.basename(state.repos[state.repoNumber].localFolder);
        let fileName = path.basename( state.repos[state.repoNumber].localFolder );
        let filePath = notesDir + pathsep + fileName + '.md';

        // If Notes window is already open for this repository, focus it
        if (notesOpenWindows.has(filePath)) {
            let existingWin = notesOpenWindows.get(filePath);
            try {
                existingWin.focus();
                return;
            } catch(err) {
                notesOpenWindows.delete(filePath);
            }
        }

        global.arguments = [ filePath ];  // send through global.arguments
        let title = `Notes (${repoText})`;
        let notesSize = getSensibleWindowSize(1100, 1200);

        let windowOptions = {
            show: false,
            width: notesSize.width,
            height: notesSize.height,
            title: title
        };

        // Offset subsequent notes windows so they cascade nicely
        let openCount = notesOpenWindows.size;
        if (openCount > 0) {
            let offset = (openCount * 25) % 200;
            let screenW = (window.screen && window.screen.availWidth) ? window.screen.availWidth : 1400;
            let screenH = (window.screen && window.screen.availHeight) ? window.screen.availHeight : 900;
            windowOptions.x = Math.min(100 + offset, screenW - notesSize.width - 20);
            windowOptions.y = Math.min(100 + offset, screenH - notesSize.height - 20);
        } else {
            windowOptions.position = 'center';
        }

        gui.Window.open('notes.html',
            windowOptions,  
            win=>win.on('loaded', async () => {
          
                notesOpenWindows.set(filePath, win);
                notes_win = win;
                localState.notesWindow.open = true;
                updateWindowMenu(title, 'notes_win');
                showWindow(win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)

                win.on('close', function() {
                    notesOpenWindows.delete(filePath);
                    if (notes_win === win) {
                        let remaining = Array.from(notesOpenWindows.values());
                        notes_win = remaining.length > 0 ? remaining[remaining.length - 1] : undefined;
                    }
                    localState.notesWindow.open = (notesOpenWindows.size > 0);
                    fixNwjsBug7973(win);
                    updateWindowMenu();
                });
            })
        );
        break;
      }
      case 'clicked-ci-badge': {
        let ciUrl = localState.ciStatus && localState.ciStatus.url;
        if (ciUrl) {
            try {
                gui.Shell.openExternal(ciUrl);
            } catch (err) {
                console.error('Failed to open CI URL:', err);
            }
        }
        break;
      }
      case 'clicked-ci-rerun': {
        const commitSha = (localState.ciStatus && localState.ciStatus.commitSha) || localState.historyHash;
        const remoteUrl = (localState.ciStatus && localState.ciStatus.repoUrl) || (state.repos && state.repos[state.repoNumber] && state.repos[state.repoNumber].remoteUrl);
        if (commitSha && remoteUrl) {
            const prevCiStatus = localState.ciStatus;
            // Immediately show the dotted-square pending CI icon on click
            localState.ciStatus = {
                repoUrl: remoteUrl,
                commitSha: commitSha,
                status: 'pending',
                url: (prevCiStatus && prevCiStatus.url) || null,
                unacquiredCount: 0,
                lastChecked: Date.now()
            };
            updateCiBadge(localState.ciStatus);
            try {
                const ciProvider = await gitProvider(remoteUrl, true);
                if (ciProvider && typeof ciProvider.rerunCI === 'function') {
                    const res = await ciProvider.rerunCI(commitSha);
                    if (res && res.ok) {
                        // Give GitHub a moment to transition the run to queued/in_progress before re-querying
                        setTimeout(() => queryCommitCiStatus(true, commitSha), 4000);
                    } else {
                        console.warn('rerunCI failed:', res);
                        if (prevCiStatus) {
                            localState.ciStatus = prevCiStatus;
                            updateCiBadge(prevCiStatus);
                        }
                    }
                }
            } catch (err) {
                console.warn('rerunCI error:', err);
                if (prevCiStatus) {
                    localState.ciStatus = prevCiStatus;
                    updateCiBadge(prevCiStatus);
                }
            }
        }
        break;
      }
      case 'clicked-push-button': {
        if (isPushInProgress) {
            return;
        }
        setPushButtonBusy(true);
        try {
            let forcePush = false;
            
            // Here I can add more logic to detect force push, or normal push
            if ( await isAmendCommit() ){
                forcePush = true;
            }
            
            
            // Update remote info immediately
            await gitFetch();  
            
            // If remote has additional commits beyond the single amended commit, fall back to normal push
            // so non-fast-forward opens #forcePushOrPullPushDialog instead of silently overwriting remote work.
            if ( forcePush ) {
                try {
                    let postFetchStatus = await simpleGitLog( state.repos[state.repoNumber].localFolder ).status();
                    if ( postFetchStatus.behind > 1 ) {
                        forcePush = false;
                    }
                } catch (err) {
                    console.log(err);
                }
            }
            
            await runGitPush( forcePush);
        } finally {
            setPushButtonBusy(false);
        }
        break;
      }
      case 'clicked-pull-button': {
        await gitPull();

        await updateGraphWindow();
        await updateChangedListWindow();
        win.focus();
        
        break;
      }
      case 'clicked-merge-button': {
        mergeClicked();
        break; 
      }     
      case 'clickedMergeContextualMenu' : {
        let selectedBranch = event;
        console.log('clickedMergeContextualMenu, selected = ' + event.selectedBranch);
        console.log('clickedMergeContextualMenu, current  = ' + event.currentBranch);
        pragmaLog('   Merge ');
        pragmaLog('   from selected branch = ' + event.selectedBranch );
        pragmaLog('   into current  branch = ' + event.currentBranch );


        await gitFetch( event.selectedBranch); 
        await gitMerge( event.currentBranch, event.selectedBranch); 
        
        break; 
      }
      case 'tagSelected': { // Called from tagList.js
        switch (event.buttonText ){
            case 'Checkout' :
                pragmaLog('   Checkout tag = ' + event.selected );
                checkoutTag(event.selected);
                break;
            case 'Delete' :
                pragmaLog('   Delete tag = ' + event.selected );
                deleteTag(event.selected);
                break;
        }
        break;
      }
      case 'clicked-close-button': {
        await closeWindow();
        break;
      }
      case 'clicked-minimize-button': {
        win.minimize();
        break;
      }

      // Middle field
      case 'message_focus': {
        if (typeof onMessageFocus === 'function') {
            onMessageFocus();
        }
        break;
      }
      case 'message_key_up': {
        messageKeyUpEvent();
        break;
      }
      case 'message_blur': {
        saveCurrentRepoDraftMessage(true);
        if (typeof onMessageBlur === 'function') {
            onMessageBlur();
        }
        break;
      }
      case 'message_dblclick': {

            // If we already have a cursor in the textarea (already editing):
            if (window._messageHadFocus && readMessage().trim().length > 0) {
                break; // normal dblclick (select word)
            }

            // If we've already consumed the first dblclick:
            if (!window._msgAllowAction) {
                break; // normal dblclick (select word)
            }

            // FIRST double-click after blur → run your action
            window._msgAllowAction = false;  // block future dblclicks
            window._messageHadFocus = true;

            if (getMode() === 'NO_FILES_TO_COMMIT') {
                let latestCommit = await simpleGit(
                    state.repos[state.repoNumber].localFolder
                ).log({ '-1': null, 'multiLine': null });

                let commitMessage =
                    latestCommit.latest.message +
                    "\n\n" +
                    latestCommit.latest.body;

                writeTextOutput({ value: commitMessage });
                document.getElementById('edit_commit_text_div').style.visibility = 'hidden';
                document.getElementById('store-button').disabled = false;
                
                messageKeyUpEvent();  // Will act as if I have typed -- shows some messages
            }

            // Focus the textarea
            document.getElementById('message').focus();

            break;
      }
      case 'file-dropped': {
        dropFile( event); 
        break;
      }
      case 'clicked-store-button': {
        await storeButtonClicked();
          
        // Update graph
        await _update();
        if (localState.graphWindow){
            _callback( 'clicked-graph');
        }
        await updateChangedListWindow();
        break;
      }
        
      // History
      case 'clicked-up-arrow': {
        await upArrowClicked();
        await updateChangedListWindow();
        break;
      }
      case 'clicked-down-arrow': {
        await downArrowClicked();
        await updateChangedListWindow();
        break;
      }
      case 'clicked-find': {
        let delta = Math.round( 40 * state.zoomMain); 
        let fix = 0; // One pixel move settles visibility somehow
        
        if (document.getElementById('output_row').style.visibility == 'collapse' ){
            // Show find
            document.getElementById('output_row').style.visibility = 'visible';
            document.getElementById('output_row').style.display = 'block';
            document.getElementById('find_button_div').style.visibility = 'visible';
            document.getElementById('grid-container').style.gridTemplateRows = "31px auto max-content 31px";
            win.resizeTo(win.width, win.height + fix);
            win.resizeTo(win.width, win.height + delta);
            
            if (localState.graphWindow ){
                graph_win.window.injectIntoJs(graph_win.window.document); // Draws graph, selected, and pinned 
            }
        }else{
            // Hide find
            document.getElementById('output_row').style.display = 'none';
            document.getElementById('output_row').style.visibility = 'collapse';
            document.getElementById('find_button_div').style.visibility = 'collapse';
            document.getElementById('grid-container').style.gridTemplateRows = "31px auto 0px 31px";
            win.resizeTo(win.width, win.height - delta);
            win.resizeTo(win.width, win.height - fix);
            
            resetHistoryPointer();  // Go to first in history
            upArrowClicked();// Get out of history
            
            if (localState.graphWindow ){
                graph_win.window.injectIntoJs(graph_win.window.document); // Draws graph, selected, and pinned 
            }
            
        }

        break;
      }
      case 'clicked-find-button' :{
        //resetHistoryPointer();   
        
        var history = await gitHistory();
        console.log(history);
        localState.historyNumber = 0;
        localState.historyLength =  history.length;
        localState.historyHash =  history[localState.historyNumber].hash;   
        localState.historyString =  historyMessage(history, localState.historyNumber);
    
        await _setMode('HISTORY');
         
         
        // Update history in graph
        if (localState.graphWindow ){
            await graph_win.window.injectIntoJs(graph_win.window.document); // Draws graph, selected, and pinned 
        }
        
        //selectInGraph(localState.historyHash); 
         
        textOutput.value = localState.historyString;
        writeTextOutput( textOutput);
        
        status_data = await gitShowHistorical();
        console.log(status_data);
        await setStatusBar( fileStatusString( status_data));
        await _update();
        queryCommitCiStatus(false, localState.historyHash);
        
                  
        break;
      }
      case 'help-on-find' :{
        gui.Window.open('about_search.html#/new_page', 
            {   id: 'aboutSearchWindowId',
                position: 'center',
                show: false,
                width: 600,
                height: 600
            },  
            win=>win.on('loaded', () => {
                
                showWindow(win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                
            }) );   
        break;
      }

      // Bottom title-bar
      case 'clicked-folder': {
        folderClicked();
        break;
      }
      case 'clicked-terminal': {

        let folder = state.repos[ state.repoNumber].localFolder;
        
        if ( folder.startsWith('ssh:') ){
            const useBuiltinSshTerminal = Boolean(process.mas) || !state.tools || state.tools.sshTerminalMode !== 'system';
            if (useBuiltinSshTerminal) {
                showSshTerminal(folder);
                break;
            }
        }
        
        //
        // Override terminal command from settings
        //       
            
            // Works only to open a terminal in folder (can not be used for ssh, since I don't know how a custom terminal takes commands)
            if (!process.mas && ( state.tools.terminal.trim() !== '' ) && !folder.startsWith('ssh:') ) {
                try{
                    multiPlatformStartApp( folder, state.tools.terminal, append=false)
                    break;  // End if success, otherwise continue with default
                }catch (err){
                    console.warn(err);
                }
            }	
            
         
        //
        // Mac specific solution
        //
                
            // Mac Ventura and later (terminal-tab does not work)
            if ( (process.platform === 'darwin') && ( ! folder.startsWith('ssh:') ) ){  
                
                // Run this way to go directly to folder (instead of runInTerminalWindow_Mac which would require to cd with a bash command)
                const { spawn } = require('child_process');
                const child = spawn('open', [folder, '-a', 'Terminal.app']);
                child.on('error', (err) => {
                    console.warn('Failed to open Terminal.app:', err && err.message ? err.message : err);
                    if (process.mas) {
                        displayAlert('Terminal unavailable', 'Opening Terminal.app is restricted by the Mac App Store sandbox.', 'warning');
                    }
                });
                
                break; // Get out of switch statement
            }
            
            // ssh folder
            if ( (process.platform === 'darwin') && ( folder.startsWith('ssh:') ) ){ 
                const { exec } = require('child_process');
                
                
                const url = new URL(folder);
                const sshUser = url.username;
                const sshHost = url.hostname;
                const remotePath = url.pathname;
                let portCommand = ` -p ${url.port}`;
                if (url.port == ''){
                    portCommand = '';
                }
                const decodedPath = decodeURIComponent(remotePath); // Fix %20 from url

                // Öppna terminal, looga in med SSH, och byt directory
                const sshCommand = `ssh -t ${sshUser}@${sshHost} ${portCommand} 'cd ${JSON.stringify(decodedPath)} && bash'`;  // JSON.stringify(decodedPath) lägger till " " runt sökvägen och fixar dolda tecken. SPECIAL för applescript
                runInTerminal(sshCommand);


                break;  // Get out of switch statement
            }

        
        //
        // Linux  solution
        //

        
            // Linux 
            if ( ( process.platform === 'linux') ) {
                
                let command;
                
                
                // Linux local folder
                if ( ! folder.startsWith('ssh:') ) {
                    command = `cd "${folder}" && bash ` ; // Dummy command
                }
                
                
                // Linux ssh folder
                if ( folder.startsWith('ssh:') ) {
                    
                    const { exec } = require('child_process');
                    const url = new URL(folder);
                    const sshUser = url.username;
                    const sshHost = url.hostname;
                    const remotePath = url.pathname.replace(/\//g, '/'); // Normalize path
                    let portCommand = url.port ? ` -p ${url.port}` : '';
                
                    // Construct the SSH command 
                    const decodedPath = decodeURIComponent(remotePath); // Fix %20 from url
                    const  sshCommand = `ssh -t ${portCommand} ${sshUser}@${sshHost} \"cd "${decodedPath}" && bash \"`;  // Quote myself instead of JSON.stringify
                    command = sshCommand;
                }
                
                //runInTerminalWindow_Linux( command);
                runInTerminal(command);
			    break; // Exit switch
			}

        
        //
        // Windows solution
        //   
      
            // Windows ssh folder (open interactive SSH session in Command Prompt)
            if ((process.platform === 'win32') && folder.startsWith('ssh:')) {
                const { exec } = require('child_process');
                const url = new URL(folder);
                const sshUser = url.username;
                const sshHost = url.hostname;
                const remotePath = url.pathname.replace(/\\/g, '/');
                const portCommand = url.port ? ` -p ${url.port}` : '';
                const decodedPath = decodeURIComponent(remotePath);
                const escapedRemotePath = decodedPath.replace(/'/g, "'\\''");
                const sshTarget = sshUser ? `${sshUser}@${sshHost}` : sshHost;

                let keyArg = '';
                const repoKey = (state.repos && state.repos[state.repoNumber] && state.repos[state.repoNumber].sshKey)
                    ? state.repos[state.repoNumber].sshKey.trim()
                    : '';
                if (repoKey) {
                    const normKey = path.normalize(repoKey).replace(/"/g, '""');
                    keyArg = ` -i "${normKey}"`;
                }

                // If user configured a custom terminal in Settings -> Software -> Terminal, respect it if present
                const customTerm = (state.tools && state.tools.terminal && state.tools.terminal.trim())
                    ? state.tools.terminal.trim()
                    : '';

                const sshCommand = `ssh -t${portCommand}${keyArg} ${sshTarget} "cd '${escapedRemotePath}' && exec bash -l"`;
                const windowTitle = `Pragma-git: ${sshTarget} - ${decodedPath}`;

                let terminalCommand;
                if (customTerm) {
                    terminalCommand = `start "${windowTitle}" "${customTerm}" ${sshCommand}`;
                } else {
                    terminalCommand = `start "${windowTitle}" cmd.exe /k ${sshCommand}`;
                }

                exec(terminalCommand, (error, stdout, stderr) => {
                    if (error) {
                        console.error(`Error launching SSH terminal in CMD: ${error.message}`);
                        return;
                    }
                    console.log('SSH session started in CMD window');
                });

                break; // Exit switch
            }
		

				
            // Windows local folder
            if (process.platform === 'win32') {  
                folder = path.normalize(folder);
                command = 'cd /d "' + folder + '" && ' + 'cls';
                
                var isUncPath = require('is-unc-path');
                if ( isUncPath(folder) ){
                    command = 'pushd "' + folder + '" & ' + 'cls & echo NOTE : OPEN UNC PATH = ' + folder + ' (TEMPORARY MOUNT POINT)';
                }
                terminalCommand = `start cmd.exe /K ${command}`;
                exec(terminalCommand, (error, stdout, stderr) => {
                    if (error) {
                        console.error(`Error launching terminal: ${error.message}`);
                        return;
                    }
                    console.log('Terminal launched in target directory');
                });                
                
                
            }

        break;
      }     
      case 'clicked-status-text' : {
        let status_data = await gitStatus();
        
        if (status_data.conflicted.length > 0){
            resolveConflicts(state.repos[state.repoNumber].localFolder);
        }else{
            listChanged();
            localState.fileListWindow = true;
            if (typeof changed_win !== 'undefined' && changed_win) {
                try {
                    changed_win.focus();
                } catch(err) {
                }
            }
        }
        
        break;
      }
      case 'clicked-graph':{

        // If window open, redraw and bail out
        if ( localState.graphWindow == true ){
            graph_win.window.injectIntoJs(graph_win.window.document);
            // graph_win.focus();  // NOTE: Do not foucs if already open
            return
        }
        
        let title = "Graph";

        // Open new window (will open above old)
        let graphSize = getSensibleWindowSize(1400, 1100);
        gui.Window.open('graph.html',
            {
                id: 'graphWindowId',
                position: 'center',
                show: false,
                width: graphSize.width,
                height: graphSize.height,
                title: title
            }
            ,
            win=>win.on('loaded', () => {
                
                graph_win = win;
          		updateWindowMenu( title, 'graph_win');
                showWindow(win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                
                win.on('close', function() { fixNwjsBug7973( win)} );
            } )
        )  
            
        localState.graphWindow = true;
        
        break;
      }  
      case 'clicked-pinned-icon': {
        let isPinned = event;

        if (localState.graphWindow){
            // Draw in graph window, and in main window 
            if (graph_win && graph_win.window && typeof graph_win.window.togglePinForHash === 'function') {
                graph_win.window.togglePinForHash(localState.historyHash);
            } else {
                let div = graph_win.window.document.getElementById( localState.historyHash );
                if (div && div.firstElementChild && div.firstElementChild.firstElementChild) {
                    div.firstElementChild.firstElementChild.click(); // pin-icon in graph window (which calls drawPinImage)
                }
            }
        }else{
            // draw only in main window (since graph window not open)
            drawPinImage(isPinned); 
        }
        break;
      }     
      case 'clicked-pinned-hash': {
        
        // Strategy : 
        // If needed, change branch and apply filter => sure that pinned commit is found in history

        // If not pinned branch, change to pinned branch

            if (localState.pinnedBranch !== document.getElementById('top-titlebar-branch-text').innerText){
                let event = {};
                event.selectedBranch = localState.pinnedBranch;
                event.branchNumber = localState.pinnedBranchNumber;
                _callback('clickedBranchContextualMenu', event);
            }   

        
        // If pinned filter settings is different from when pinned, return to search terms when pinned
        
            if (    ( document.getElementById('findTextInput').value + document.getElementById('findFileInput').value
                     + document.getElementById('findDateInputAfter').value + document.getElementById('findDateInputBefore').value ) 
                    !==
                    ( localState.pinned_findTextInput + localState.pinned_findFileInput 
                     + localState.pinned_findDateInputAfter + localState.pinned_findDateInputBefore )    
                )
                {
                    document.getElementById('findTextInput').value = localState.pinned_findTextInput;
                    document.getElementById('findFileInput').value = localState.pinned_findFileInput;
                    document.getElementById('findDateInputAfter').value = localState.pinned_findDateInputAfter;
                    document.getElementById('findDateInputBefore').value =  localState.pinned_findDateInputBefore;    
                    document.getElementById("message_code_switch").checked = localState.pinned_findCode;            
                }

        // Jump to correct place in history (checking that pinned is indeed available)
        
            let history = await gitHistory();

            if ( !isNaN( util.findObjectIndex(history,'hash', localState.pinnedCommit) ) ){
                // Set localState
                localState.historyNumber = util.findObjectIndex(history,'hash', localState.pinnedCommit); 
                localState.historyHash = localState.pinnedCommit;
                localState.historyString = historyMessage(history, localState.historyNumber);
                
                
                pragmaLog('   hash of pinned commit = ' + localState.pinnedCommit );
                
                selectInGraph(localState.historyHash);


            } else {
                console.log('ERROR -- could not find pinned commit');
                console.log('ERROR -- lookup found historical commit = ' + history[ localState.pinnedHistoryNumber].hash );
                console.log('ERROR -- not the same as  pinned commit = ' + localState.pinnedCommit );

            }           
            
                 
        // Display
            await _setMode('HISTORY');
            status_data = await gitShowHistorical();
            setStatusBar( fileStatusString( status_data)); 
            await _update();
            queryCommitCiStatus(false, localState.historyHash);

        // Call again if not in history of branch
        
            if ( isNaN( util.findObjectIndex(history,'hash', localState.pinnedCommit) ) ){
                document.getElementById('down-arrow').click();
                localState.historyNumber = localState.pinnedHistoryNumber;
                document.getElementById('bottom-titlebar-pinned-text').click()
                await _setMode('HISTORY');
                status_data = await gitShowHistorical();
                await setStatusBar( fileStatusString( status_data)); 
                queryCommitCiStatus(false, localState.historyHash);
            }
             
        
        break;
      } 
      case 'clicked-revert-button': {
        // Git revert
        // Only shown for historical non-merge commits
        // I don't want the user to get into trouble with reverting merge commits.
        try{
            let hash = localState.historyHash;
            console.log('Hash to revert = ' + hash);
            
            
            // git reset if clean commit with nothing changed
            if ( getMode() === 'NO_FILES_TO_COMMIT'){
                
                //// Bail out if merge commit (exists in more than two local branches)
                //let branches = await simpleGitLog( state.repos[state.repoNumber].localFolder).branch( ['--contains', 'HEAD'] );
                //let N = branches.all.length;
                //if ( N > 1){
                    //break;
                //}
                
                // Bail out if merge commit.  Use same mechanism as in _update2
                let isMergeCommit = await gitIsMergeCommit( localState.historyHash );
                if ( isMergeCommit){
                    break;
                }               
                // Reset, leave files
                await simpleGitLog( state.repos[state.repoNumber].localFolder).raw(['reset', '--soft', 'HEAD~1']);
                
                // Sync with remote
                gitPush( forcePush = true);  // Make remote also have the same git history (thus the removed commit will be lost.  Uncommitted local files are still left 
                    
                break;
            }
            
            // From here -- a historical commit, thus git revert
            
            // Get history
            var history = await gitHistory();

            await simpleGitLog( state.repos[state.repoNumber].localFolder)
                .raw(['revert', '--no-commit', hash], onRevert);
                
            function onRevert(err, result ){ console.log(result); }


            //
            // Jump to HEAD, and suggest commit message
            //

            let oldMessage = history[ localState.historyNumber ].message; // Get old message before jumping to HEAD
            
            // Jump to HEAD
            if ( getMode() === 'HISTORY'){
                resetHistoryPointer(); 
                await upArrowClicked(); // Get out of history
            }
            
            // Write suggested message
            await _setMode('CHANGED_FILES_TEXT_ENTERED');  
            let newMessage = 'Revert ' + oldMessage;
            writeTextOutput( { value: newMessage } );  
            
        }catch(err){  
            console.log(err);
        }
        break;
      }
      case 'clicked-cherry-pick-button': {
          
          
        cachedBranchMenu = new gui.Menu(); 
        
        let currentBranch = cachedBranchList.current;
        
        let dummy = await makeBranchMenu( cachedBranchMenu, currentBranch, cachedBranchList, 'clickedCherryPickContextualMenu'); 

        // Add context menu title-row
        cachedBranchMenu.insert(new gui.MenuItem({ type: 'separator' }), 0);
        cachedBranchMenu.insert(new gui.MenuItem({ label: 'Copy this commit to branch : ', enabled : false }), 0);
        
        // Popup as context menu
        let pos = document.getElementById('bottom-titlebar-cherry-pick-icon').getBoundingClientRect();
        cachedBranchMenu.popup( Math.trunc(pos.left * state.zoomMain ) - 10, Math.trunc(pos.top * state.zoomMain  + 24) );
          
        break;
      }
      case 'clickedCherryPickContextualMenu': {
        console.log('clicked branch = ' + event.selectedBranch);
                
        // TODO : 
        // 1) switch to selected branch (catch and make error dialog if not commited)
        // 2) git cherry-pick --no-commit HASH
        // 3) Jump to HEAD, and suggest commit message
          
        //
        // 1) switch to selected branch (catch and make error dialog if not commited)
        //
                  
            // Determine status of local repository
            let status_data;  
            try{
              status_data = await gitStatus();
            }catch(err){
              console.log('Error in unComittedFiles,  calling  _mainLoop()');
              console.log(err);
            }
            
            // Alert and bail out if uncommited files
            let uncommitedFiles = status_data.changedFiles; // Determine if no files to commit
            if ( uncommitedFiles && state.forceCommitBeforeBranchChange ){
              // Tell user to commit first (if that setting is enabled)
              displayAlert('Uncommitted files', 'Add description and Store, before changing branch', 'warning')
              break;
            }
            
            // Remember current state
            history = await gitHistory();
            let oldMessage = history[ localState.historyNumber ].message; // Get old message before jumping to HEAD
            let oldBranch = cachedBranchList.current;
            
            
            // Switch branch
            gitSwitchBranch( event.selectedBranch);
          
        //
        // 2) git cherry-pick --no-commit HASH
        //
            let hash = localState.historyHash;
            console.log('Hash to revert = ' + hash);
            
            pragmaLog('   cherry pick current commit = ' + oldMessage + ' (hash = ' + hash + ')' );
            pragmaLog('   into selected branch       = ' + event.selectedBranch );
            
            // Get history
            var history = await gitHistory();
            
            await simpleGitLog( state.repos[state.repoNumber].localFolder)
                .raw(['cherry-pick', '--no-commit', hash], onCherryPick);
                
            function onCherryPick(err, result ){ 
                console.log(result);
                 pragmaLog('   result                     = ' + result );
                 pragmaLog('   err                        = ' + err );
            }                
          
        //
        // 3) Jump to HEAD, and suggest commit message
        //               
 
            // Jump to HEAD
            if ( getMode() === 'HISTORY'){
                resetHistoryPointer(); 
                await upArrowClicked(); // Get out of history
            }
            
            // Write suggested message
            await _setMode('CHANGED_FILES_TEXT_ENTERED');  
            let newMessage = 'Cherry-pick "' + oldMessage + '" (from branch "' + oldBranch + '")';
            pragmaLog('   suggest message            = ' + newMessage );
            writeTextOutput( { value: newMessage } );   
          
        break;
      }
      case 'clicked-stash-button': {

        try{
            let stash_status;
            await simpleGit( state.repos[state.repoNumber].localFolder)
                .stash(['list'], onStash);
            function onStash(err, result ){  stash_status = result;  }
            
            gitStash();
            
        }catch(err){  
            console.log(err);
        }
        break;
      }           
      case 'clicked-stash_pop-button': {
        gitStashPop();
        break; 
      }      
      case 'clicked-lfs-badge': {
        if (localState.lfsMissing) {
            showGitLfsMissingAlert();
        } else {
            await _callback('clicked-settings');
            try {
                if (settings_win && settings_win.window && typeof settings_win.window.openSettingsTab === 'function') {
                    settings_win.window.openSettingsTab('gitattributesTab');
                } else if (settings_win && settings_win.window && settings_win.window.document) {
                    const attrTab = settings_win.window.document.getElementById('gitattributesTab');
                    if (attrTab) attrTab.click();
                }
            } catch (e) {}
        }
        break;
      }
      case 'clicked-settings': {
        showSettings();
        break;
      }

      // Dialogs
      case 'newBranchNameKeyUp': {
        let string = document.getElementById("branchNameTextarea").value ;
        document.getElementById("branchNameTextarea").value = util.branchCharFilter( string) ;

        break;
      }
      case 'newTagNameKeyUp': {
        let string = document.getElementById("tagNameTextarea").value ;
        document.getElementById("tagNameTextarea").value = util.branchCharFilter( string) ;

        break;
      }
      case 'addBranchButtonPressed': {

        console.log('addBranchButtonPressed');
        console.log(event);

        let newBranchName = document.getElementById('branchNameTextarea').value;
        let gitflowPrefix = document.getElementById('gitflow').value + '/' ;
        
        if ( gitflowPrefix === 'none/'){
            gitflowPrefix = '';
        }
        
        if ( gitflowPrefix.length > 1){
            newBranchName = gitflowPrefix + newBranchName;
        }
        
        
        pragmaLog('   create new branch name = ' + newBranchName );
        

        
        // Create and checkout new branch
        try{
            let folder = state.repos[ state.repoNumber].localFolder;
            let commit = 'HEAD';  // First guess
            
            // If history, change commmit
            if (localState.historyNumber > -1){
                commit = localState.historyHash;
            }
            
            // Create new branch
            let commands = [ 'checkout', '-b', newBranchName, commit];
            await simpleGitLog( folder).raw(  commands, onCreateBranch);
            function onCreateBranch(err, result ){console.log(result);  };
            
            setStatusBar( 'Creating branch "' + newBranchName);
            await waitTime( 1000);  
                      
            setStatusBar( 'Moved into "' + newBranchName);
            waitTime( WAIT_TIME);  

            
        }catch(err){       
            displayLongAlert('Failed creating branch', err, 'error'); 
            console.log('Failed creating branch ');
            console.log(err);
        } 
        
        
        cacheBranchList();

        await _setMode('UNKNOWN');
        

        break;
      }
      case 'clicked-tag-button': {
        // Make dropdown menu with options 1) Create tag, 2) Checkout tag
        tagClicked();
        break;
      }
      case 'addTagButtonPressed' : {
        let newTagName = document.getElementById('tagNameTextarea').value;
        
        pragmaLog('   create new tag = ' + newTagName );
      
        // Create new Tag
        try{
            let folder = state.repos[ state.repoNumber].localFolder;            
            let commit = 'HEAD';  // First guess
            
            // If history, change commmit
            if (localState.historyNumber > -1){
                commit = localState.historyHash;
            }
  
            // Create new Tag
            await simpleGitLog( folder).tag(  [newTagName, commit], onCreateTag);
            function onCreateTag(err, result ){console.log(result);console.log(err);  };
            setStatusBar( 'Creating Tag "' + newTagName);
            waitTime( WAIT_TIME);  
        
            await updateGraphWindow();
            win.focus();
        
           // Push tag to remote
            if ( state.repos[state.repoNumber].autoPushToRemote && state.repos[state.repoNumber].allowPushToRemote ){ 
                try{
                    await simpleGitLog( state.repos[state.repoNumber].localFolder ).push( 'origin', {'--tags' : null}, onPush);
                    function onPush(err, result) {console.log(result);   };
                }catch (err){
                    console.log('Failed pushing tag -- probably no remote repository' );
                }
            }else{
                pragmaLog('   not allowed to push new tag, because (at least one of these are disabled) : ');
                pragmaLog('   setting autoPushToRemote  = ' + state.repos[state.repoNumber].autoPushToRemote);
                pragmaLog('   setting allowPushToRemote = ' + state.repos[state.repoNumber].allowPushToRemote);
            }
            
            setStatusBar( 'Creating Tag "' + newTagName);
            waitTime( WAIT_TIME);  
            

            
        }catch(err){       
            displayLongAlert('Failed creating tag', err, 'error'); 
            console.log('Failed creating tag ');
            console.log(err);
        } 
        break;

      }    
      case 'initializeRepoOK' : {
          
        setStatusBar( 'Initializing git');
        
        // Read cached folder (cached in dropFile, when asking if initializing git )
        folder = localState.droppedRepoFolder;
        localState.droppedRepoFolder='';  // Clear
        
        try{
            await simpleGitLog(folder).init( onInit );
            function onInit(err, result) {}
        }catch(err){
            displayLongAlert('Failed initializing repo', err, 'error'); 
            console.log(error);
        }
        
        await simpleGit(folder).raw([ 'rev-parse', '--show-toplevel'], onShowToplevel);
        function onShowToplevel(err, showToplevelResult){ console.log(showToplevelResult); topFolder = showToplevelResult;  }
        
        await waitTime( 1000);
        
        //await gitAddCommitAndPush( 'First commit');

        topFolder = topFolder.replace(os.EOL, ''); // Remove ending EOL

         
        // Initial commit ( I think this looks good for beginners, so lets do that)
        setStatusBar( 'Initial commit');
        let outputData;
        await simpleGitLog( folder ).raw( [  'commit', '--all' , '--allow-empty', '-m', 'Created Repository'] , onCommit);
        function onCommit(err, result) {};
        
        await waitTime( 1000);
        console.log(outputData);
        
               
        // Add develop branch, if that option selected
        if ( event.firstBranch == 'develop'){
            // Create a "main" branch
            //await simpleGitLog( folder).raw( "branch", "main");
            
            // Create and move to develop branch
            let commands = [ 'checkout', '-b', 'develop'];
            await simpleGitLog( folder).raw(  commands, onCreateBranch);
            function onCreateBranch(err, result ){};
            
        }else{
            // Do not create develop 
        }
               
        
        // add repo to program
        try {
            await addExistingRepo( folder); 
        }catch(error){
            console.log(error);
        }

        // Update immediately
        await _setMode('UNKNOWN');
        await _update();
          
        break;  
      }
      case 'downloadRelease' : {
          
        // Download
        if (event == 'Download'){
            
            
            
            // Prepare for direct download
                let url;
                let fileName;
                switch (process.platform ){
                    
                    case 'darwin' :
                        // Asume Intel version
                        url = `https://github.com/pragma-git/pragma-git/releases/download/${localState.LATEST_RELEASE}/Pragma-git-${localState.LATEST_RELEASE}-mac-x64.dmg`;
                        fileName = `Pragma-git-${localState.LATEST_RELEASE}-mac-x64.dmg`;  
                        
                        // Apple silicon (arm64)
                        let platform = os.machine();
                        pragmaLog('platform = ' + platform);
                        if (platform == 'arm64'){
                            pragmaLog('Download arm64');
                            fileName = `Pragma-git-${localState.LATEST_RELEASE}-mac-arm64.dmg`;
                            url = `https://github.com/pragma-git/pragma-git/releases/download/${localState.LATEST_RELEASE}/Pragma-git-${localState.LATEST_RELEASE}-mac-arm64.dmg`;
                        }
                        
                        downloadUsingAnchorElement(url, fileName);
                        gui.Shell.openItem( path.resolve( getDownloadsDir() ));
                        document.getElementById('newVersionDetectedInputDialog').close();  // Close first dialog
                                          
                        // Open progress info dialog
                        displayAlert(`Download has started (<a onclick="gui.Shell.openItem( path.resolve( getDownloadsDir() ));" style="cursor: pointer;"> download folder </a>)` , 
                        `You may get a system dialog asking to accept file name.  When download is finished : <br>
                         1) Close Pragma-git, <br>
                         2) Double-click downloaded file.
                        `);
                    break;
                    
                    case 'win32' :
                        url = `https://github.com/pragma-git/pragma-git/releases/download/${localState.LATEST_RELEASE}/Pragma-git-${localState.LATEST_RELEASE}-win-x64.exe`;
                        fileName = `Pragma-git-${localState.LATEST_RELEASE}-win-x64.exe`;
                        
                        downloadUsingAnchorElement(url, fileName);
                        document.getElementById('newVersionDetectedInputDialog').close();  // Close first dialog
                        gui.Shell.openItem( path.resolve( getDownloadsDir() )); // path.resolve is to allow unc paths for Windows.  No harm for other os

                        // Open progress info dialog
                        displayAlert(`Download has started (<a onclick="gui.Shell.openItem( path.resolve( getDownloadsDir() ));" style="cursor: pointer;"> download folder </a>)` , 
                        `You may get a system dialog asking to accept file name.  When download is finished : <br>
                         1) Close Pragma-git, <br>
                         2) Double-click downloaded file.
                        `);
                    break;
                    
                    case 'linux' :
                        // Open home page instead of direct download (allows to choose DEB or RPM)
                        require('nw.gui').Shell.openExternal( 'https://github.com/pragma-git/pragma-git/releases/latest' );
                        gui.Shell.openItem( path.resolve( getDownloadsDir() ));
                        document.getElementById('newVersionDetectedInputDialog').close();  // Close first dialog
                        
                        // Open progress info dialog
                        displayAlert(`You should have been directed to the download page`, 
                        
                        `1) Download .deb or .rpm package<br>
                         2) Follow instructions on : <br>
                            &nbsp;&nbsp;&nbsp; <a href="https://pragma-git.github.io#installation" onclick="require('nw.gui').Shell.openExternal( this.href );return false;"  style="cursor: pointer;">
                            https://pragma-git.github.io#installation
                        </a>
                         
                        `)
                    break;
                    
                    // Internal function ( https://itnext.io/how-to-download-files-with-javascript-d5a69b749896 )
                    
                    function downloadUsingAnchorElement(url, fileName) {
                        const anchor = document.createElement("a");
                        anchor.href = url;
                        anchor.download = fileName;
                        
                        document.body.appendChild(anchor);
                        anchor.click();
                        document.body.removeChild(anchor);
                    }
            
                }
                
 
            break;
        } // End Download pressed
        
        // Skip this Release
        if (event == 'Wait' ){
            if ( document.getElementById('ignoreThisVersion').checked ){
                global.state.ignoredVersion = localState.LATEST_RELEASE;
            }
        }
        
        document.getElementById('newVersionDetectedInputDialog').close();
        break;  
      }

      case 'detachedHeadDialog': {
        console.log('detachedHeadDialog -- returned ' + event);
        pragmaLog('   clicked = ' + event );
        
        switch (event) {
            case  'Delete' : {
                // Move back from "detached Head" (losing track of it -- can be found with git reflog)
                gitSwitchBranch('-');  // Back to latest
                break;
            }    
            case  'Temp Branch' : {
                document.getElementById('detachedHeadDialog').close();
                document.getElementById('branchNameInputDialog').showModal();
                break;
            }           
            case  'Cancel' : {
                break;
            }        
            case  'Merge' : { 
                {// Merge functionality
                    
                    // TODO : Make this work with Merge
                            
                    // TODO : 
                    // 1) switch to selected branch (catch and make error dialog if not commited)
                    // 2) git merge --no-commit HASH
                    // 3) Jump to HEAD, and suggest commit message
                    
                    
                    // 0) Collect information
                                        
                        // Get hash of detached branch
                        let hash;
                        let oldMessage = 'unknown';
                        await simpleGitLog( state.repos[state.repoNumber].localFolder).raw([ 'reflog', '--no-abbrev'], onReflog);
                        function onReflog(err, result){
                            console.log(result); 
                            let firstRow = result.split('\n')[0];   // 0fdb48f HEAD@{0}: commit: created file new4
                            hash = firstRow.split(' ')[0];          // hash = 0fdb48f
                            oldMessage = firstRow.split(':')[2];    // oldMessage = 'created file new4
                        }  
                        console.log('Hash to revert = ' + hash);
                    
                      
                    //
                    // 1) switch to selected branch (catch and make error dialog if not commited)
                    //
                    
                        let selectedBranch = document.getElementById('detachedBranchDialogMergeWith').innerText;
                              
                        // Determine status of local repository
                        let status_data;  
                        try{
                          status_data = await gitStatus();
                        }catch(err){
                          console.log('Error in unComittedFiles,  calling  _mainLoop()');
                          console.log(err);
                        }
                        
                        // Alert and bail out if uncommited files
                        let uncommitedFiles = status_data.changedFiles; // Determine if no files to commit
                        if ( uncommitedFiles && state.forceCommitBeforeBranchChange ){
                          // Tell user to commit first (if that setting is enabled)
                          displayAlert('Uncommitted files', 'Add description and Store, before changing branch', 'warning')
                          break;
                        }
      
                        // Switch branch
                        await gitSwitchBranch( selectedBranch);
                      
                    //
                    // 2) git merge --no-commit HASH
                    //

                        
                        pragmaLog('   merge detached head = ' + ' (hash = ' + hash + ')' );
                        pragmaLog('   into selected branch       = ' + selectedBranch );
                        
                        // Merge
                        await simpleGitLog( state.repos[state.repoNumber].localFolder)
                            .raw(['merge', '--no-commit', hash], onMerge);
                            
                        function onMerge(err, result ){ 
                            console.log(result);
                             pragmaLog('   result                     = ' + result );
                             pragmaLog('   err                        = ' + err );
                        }                
                      
                    //
                    // 3) Jump to HEAD, and suggest commit message
                    //               
             
                        // Jump to HEAD
                        if ( getMode() === 'HISTORY'){
                            resetHistoryPointer(); 
                            await upArrowClicked(); // Get out of history
                        }
                        
                        // Write suggested message
                        await _setMode('CHANGED_FILES_TEXT_ENTERED');  
                        //let newMessage = 'Merge "' + oldMessage + '" (from branch detached branch with hash = "' + hash + '")';
                        let newMessage = 'Merge "' + oldMessage + '" (from detached branch with hash = "' + hash + '")';
                        pragmaLog('   suggest message            = ' + newMessage );
                        writeTextOutput( { value: newMessage } );   
                        document.getElementById('store-button').disabled = false; // Force enable Store button
                      
                
                }

                break;
            }             
            
        }
        
        document.getElementById('detachedBranchDialogMergeWith').innerText = 'select branch';  // Set default text again (overwrite selected branch name in GUI)
        break; 
      } // end case 'detachedHeadDialog'       
      case 'clicked-detachedMergeSelectBranch-button': {
          
          
        cachedBranchMenu = await new gui.Menu(); 
        
        let currentBranch = cachedBranchList.current;
        
        let dummy = await makeBranchMenu( cachedBranchMenu, currentBranch, cachedBranchList, 'clickedDetachedMergeSelectBranchContextualMenu'); 

        // Add context menu title-row
        cachedBranchMenu.insert(new gui.MenuItem({ type: 'separator' }), 0);
        cachedBranchMenu.insert(new gui.MenuItem({ label: 'Select branch to merge into : ', enabled : false }), 0);
        
        // Popup as context menu
        let pos = document.getElementById('mergeWithDetachedBranchLink').getBoundingClientRect();
        cachedBranchMenu.popup( Math.trunc(pos.left * state.zoomMain ) - 10, Math.trunc( pos.top * state.zoomMain  + 24) );
          
        break;
      }
      case 'clickedDetachedMergeSelectBranchContextualMenu': {
        document.getElementById('mergeWithBranch').checked = true; // Select radio-button
        document.getElementById('detachedBranchDialogMergeWith').innerText = event.selectedBranch;
        _callback('updateDetachedBranchDialog');  // Update state of OK button
        break;
      }
      case 'updateDetachedBranchDialog': {
        // Disable if 'Merge Branch' is not selected
        if ( ( document.querySelector('input[name=\'detachedBranchRadiobuttonGroup\']:checked').value == 'Merge') && (document.getElementById('detachedBranchDialogMergeWith').innerText == 'select branch') ) {
            document.getElementById('detachedBranchDialogOK').disabled = true;
        }else{
            document.getElementById('detachedBranchDialogOK').disabled = false;
        }

        break;
      } 
      case 'clicked-forcePushOrPullPushDialog': {
          
        console.log('clicked-forcePushOrPullPushDialog');
          
        if (event == 'Pull'){
            try{
                await gitPull();
            }catch(err){
                if ( err.toString().includes('Conflict in pull error') ){
                    // Ignore, because I have a conflict and do not want to create any further push error
                }else{
                    await gitPush( forcePush = false);
                }
                
            }

            await updateGraphWindow();
            await updateChangedListWindow();
    		win.focus();
        }
        
        if (event == 'ForcePush'){
            await gitPush( forcePush = true); 
            await _update2();
        }

        if (event == 'Cancel'){
            await _update2();
        }
        
        break;
      }

      // Help      
      case 'help': {
           
        console.log('Help pressed');
        
        let fileName = STARTDIR + pathsep + 'HELP' + pathsep + event.name + '.html';
        let text = fs.readFileSync(fileName, 'utf8');
        let title = 'Help on ' + event.name;
                        
        // Update text            
        if ( localState.helpWindow == true ){
            

            
            // Overwrite content for help window
            updateText( event.name, title, text);
            
            // Update menu
            updateWindowMenu( title, 'help_win');
            return
        }
        
        
        // Local function - update text in html
        function updateText( name, title, text){
            if (help_win && typeof help_win.setHelpContent === 'function') {
                help_win.setHelpContent(name, title, text);
            } else {
                help_win.document.getElementById("inner-content").innerHTML= text; // Set text in window
                help_win.document.getElementById("title").innerText= title; // Set window title
                help_win.document.getElementById("name").innerText= name; // Set document first header
            }
            help_win.focus();         
        };
                

        // Open new window -- and create closed-callback
        if ( localState.helpWindow == false ){
            let helpSize = getSensibleWindowSize(1100, 1200);
            gui.Window.open(
                'HELP' + pathsep + 'TEMPLATE_help.html',
                {   id: 'helpId',
                    show: false,
                    position: 'center',
                    width: helpSize.width,
                    height: helpSize.height   
                },
                function(cWindows){ 
                    cWindows.on('closed', 
                        function(){
                            localState.helpWindow = false;
                            cWindows = null;  // dereference
                        }
                    );
                    
                    cWindows.on('loaded', 
                        function(){
                            help_win = cWindows.window;
                            updateText( event.name, title, text);
                            
                            showWindow(cWindows); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                            
                            localState.helpWindow = true;
                            updateWindowMenu( title, 'help_win');
                            
                            cWindows.on('close', function() { 
                                fixNwjsBug7973( cWindows);
                            } );
                            
                        }
                    )
                }
            );
        }

        // Show that window is open
        localState.helpWindow = true;


        break;
      }
     
      
      // TEST
      default: {
        // code block
      }  
    } // End switch(name)

    // ---------------
    // LOCAL FUNCTIONS
    // ---------------

    // Utility to ensure all repos have a lastOpened timestamp initialized
    function ensureLastOpenedInitialized() {
        if (!state.repos || state.repos.length === 0) return;
        let now = Date.now();
        let modified = false;

        // Ensure active repo has newest timestamp
        if (state.repoNumber >= 0 && state.repos[state.repoNumber]) {
            if (!state.repos[state.repoNumber].lastOpened) {
                state.repos[state.repoNumber].lastOpened = new Date(now).toISOString();
                modified = true;
            }
        }

        // Initialize any other repos without lastOpened with descending timestamps
        for (let i = 0; i < state.repos.length; i++) {
            if (state.repos[i] && !state.repos[i].lastOpened) {
                state.repos[i].lastOpened = new Date(now - (i + 1) * 60000).toISOString();
                modified = true;
            }
        }

        if (modified) {
            saveSettings();
        }
    }

    // Utility to get indices of recently opened repos, sorted newest first, without duplicates
    function getRecentRepoIndices(maxCount = (state.maxRecentRepos !== undefined ? Number(state.maxRecentRepos) : 5)) {
        ensureLastOpenedInitialized();
        let recent = [];
        for (let i = 0; i < state.repos.length; i++) {
            if (i === state.repoNumber) continue;
            let r = state.repos[i];
            if (r && r.lastOpened) {
                recent.push({ index: i, lastOpened: r.lastOpened });
            }
        }
        recent.sort((a, b) => (b.lastOpened > a.lastOpened ? 1 : (b.lastOpened < a.lastOpened ? -1 : 0)));
        return recent.slice(0, maxCount).map(item => item.index);
    }

    // title-bar
    async function repoClicked( type){
        
        
        //
        // Show menu
        //
        if (type == 'menu'){
            try {
                cachedRepoMenu = new gui.Menu();
                
                let currentRepo = (state.repoNumber >= 0 && state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber].localFolder : '';
                let currentRepoObj = (state.repoNumber >= 0 && state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber] : null;
                let currentGroup = (currentRepoObj && currentRepoObj.group) ? currentRepoObj.group.trim() : '';

                // Group repos by group name
                let groupMap = {};
                let hasAnyGroup = false;

                if (state.repos && state.repos.length > 0) {
                    for (var i = 0; i < state.repos.length; ++i) {
                        if (!state.repos[i]) continue;
                        let g = (state.repos[i].group || '').trim();
                        if (g.length > 0) hasAnyGroup = true;
                        if (!groupMap[g]) groupMap[g] = [];
                        groupMap[g].push(i);
                    }
                }

                let currentGroupView = hasAnyGroup ? localState.activeGroupView : undefined;
                if (!hasAnyGroup) {
                    localState.activeGroupView = undefined;
                }

                // Cache per-repo metadata for this menu open so fs.existsSync, provider icons,
                // and label formatting run at most once per repo even when listed in multiple submenus.
                const repoMetaCache = new Map();

                async function getRepoMenuMeta(i) {
                    if (repoMetaCache.has(i)) return repoMetaCache.get(i);

                    if (!state.repos || !state.repos[i] || !state.repos[i].localFolder) {
                        repoMetaCache.set(i, null);
                        return null;
                    }

                    let localFolder = state.repos[i].localFolder;
                    if (typeof localFolder !== 'string' || localFolder.trim().length === 0) {
                        repoMetaCache.set(i, null);
                        return null;
                    }

                    let isSsh = localFolder.startsWith('ssh:');
                    let localExists = isSsh ? true : fs.existsSync(localFolder);

                    // Handle 1) existing local folder , or 2) existing ssh
                    if ( !( localExists || isSsh ) ) {
                        repoMetaCache.set(i, null);
                        return null;
                    }

                    let selectedRepo = getRepoDisplayName(state.repos[i]);
                    if ( isSsh ) {
                        selectedRepo = `[ssh] - ${selectedRepo}`;
                    }

                    // Get provider-icons (cached by remote URL)
                    let defaultIconPath = CWD_INIT + '/apis_github_and_others/git-provider-icons/Blank.png';
                    let iconPath = defaultIconPath;
                    try {
                        let remoteUrl = state.repos[i].remoteURL;
                        if (remoteUrl && typeof remoteUrl === 'string' && remoteUrl.includes('://')) {
                            const iconTheme = (typeof localState !== 'undefined' && localState && localState.dark) ? 'darkmode' : 'lightmode';
                            const cacheKey = `${iconTheme}:${remoteUrl}`;
                            if (repoProviderIconCache.has(cacheKey)) {
                                iconPath = repoProviderIconCache.get(cacheKey);
                            } else {
                                let provider = await gitProvider( remoteUrl, false); // Run static (second argument = false) to get icon quicker
                                iconPath = CWD_INIT + pathsep + await provider.getValue('icon', iconTheme);
                                repoProviderIconCache.set(cacheKey, iconPath);
                            }
                        }
                    } catch(err) {
                        console.warn(err);
                    }

                    let isFolderExisting = isSsh
                        ? ((cachedLocalStatus && cachedLocalStatus.exists && cachedLocalStatus.exists[i] !== undefined) ? cachedLocalStatus.exists[i] : true)
                        : localExists;

                    let isRepoStatus = (cachedLocalStatus && cachedLocalStatus.isRepo && cachedLocalStatus.isRepo[i] !== undefined)
                        ? cachedLocalStatus.isRepo[i]
                        : true;

                    let isRepoValid = isFolderExisting && isRepoStatus;
                    let localReason = (cachedLocalStatus && cachedLocalStatus.reason && cachedLocalStatus.reason[i]) ? cachedLocalStatus.reason[i] : '';

                    if (!isFolderExisting && !localReason) {
                        localReason = 'not a folder';
                    } else if (!isRepoStatus && !localReason) {
                        localReason = 'not a repo';
                    }

                    // Check remote origin status
                    let remoteHasError = false;
                    let remoteReason = '';
                    if (isRepoValid && state.repos[i].remoteURL && cachedRemoteOrigins && cachedRemoteOrigins.isActiveRemote && cachedRemoteOrigins.isActiveRemote[i] === false) {
                        remoteHasError = true;
                        remoteReason = (cachedRemoteOrigins.reason && cachedRemoteOrigins.reason[i]) ? cachedRemoteOrigins.reason[i] : 'remote error';
                    }

                    let isCurrentRepo = (state.repoNumber == i);
                    let warningSign = (!isRepoValid || remoteHasError) ? '! ' : '';
                    let reason = !isRepoValid ? localReason : remoteReason;
                    if (isSsh && !isRepoValid) {
                        if (reason === 'no network') {
                            reason = 'SSH offline';
                        } else if (reason === 'key rejected') {
                            reason = 'SSH key rejected';
                        }
                    }
                    let reasonSuffix = reason ? ` (${reason})` : '';

                    let meta = {
                        selectedRepo,
                        label: warningSign + selectedRepo + reasonSuffix,
                        checked: isCurrentRepo,
                        enabled: isRepoValid,
                        iconPath
                    };
                    repoMetaCache.set(i, meta);
                    return meta;
                }

                // Helper to build a fresh MenuItem instance from cached per-repo metadata
                async function buildRepoMenuItem(i, groupContext, isRecent = false) {
                    let meta = await getRepoMenuMeta(i);
                    if (!meta) return null;

                    let myEvent = [];
                    myEvent.selectedRepo = meta.selectedRepo;
                    myEvent.selectedRepoNumber = i;
                    myEvent.currentRepo = currentRepo;
                    myEvent.groupContext = groupContext;

                    let menuItemConfig = { 
                        label: meta.label, 
                        type: isRecent ? 'normal' : 'checkbox',
                        enabled: meta.enabled,
                        click: () => { _callback('clickedRepoContextualMenu', myEvent); } 
                    };
                    if (!isRecent) {
                        menuItemConfig.checked = meta.checked;
                    }

                    menuItemConfig.iconIsTemplate = false; // MacOS (true treats as black and white icons)  
                    menuItemConfig.icon = meta.iconPath;

                    return new gui.MenuItem(menuItemConfig);
                }

                if (!state.repos || state.repos.length === 0) {
                    cachedRepoMenu.append(new gui.MenuItem({ label: 'No repositories added', enabled: false }));
                } else if (!hasAnyGroup) {
                    // Flat menu if no groups defined anywhere
                    cachedRepoMenu.append(new gui.MenuItem({ label: 'Switch to repo : ', enabled : false }));

                    let addedCount = 0;
                    for (var i = 0; i < state.repos.length; ++i) {
                        let item = await buildRepoMenuItem(i);
                        if (item) {
                            cachedRepoMenu.append(item);
                            addedCount++;
                        }
                    }
                    if (addedCount === 0) {
                        cachedRepoMenu.append(new gui.MenuItem({ label: 'No accessible repositories found', enabled: false }));
                    }
                } else {
                    // Concept A:
                    // 1. Top Section: Recent Repos (always directly in root menu)
                    let recentIndices = getRecentRepoIndices();
                    cachedRepoMenu.append(new gui.MenuItem({ label: 'Recent repos : ', enabled: false }));

                    let addedRecentCount = 0;
                    for (let idx of recentIndices) {
                        let item = await buildRepoMenuItem(idx, undefined, true);
                        if (item) {
                            cachedRepoMenu.append(item);
                            addedRecentCount++;
                        }
                    }

                    if (addedRecentCount === 0) {
                        cachedRepoMenu.append(new gui.MenuItem({ label: '(No recent repos)', enabled: false }));
                    }

                    cachedRepoMenu.append(new gui.MenuItem({ type: 'separator' }));

                    // 2. Middle Section: Groups in clean submenus
                    cachedRepoMenu.append(new gui.MenuItem({ label: 'Repo groups : ', enabled: false }));

                    let namedGroups = Object.keys(groupMap).filter(g => g.length > 0).sort();
                    for (let g of namedGroups) {
                        let subMenu = new gui.Menu();
                        let countInSub = 0;
                        for (let idx of groupMap[g]) {
                            let item = await buildRepoMenuItem(idx);
                            if (item) {
                                subMenu.append(item);
                                countInSub++;
                            }
                        }
                        if (countInSub > 0) {
                            cachedRepoMenu.append(new gui.MenuItem({
                                label: g,
                                submenu: subMenu
                            }));
                        }
                    }

                    // Ungrouped repos submenu if any exist
                    if (groupMap[''] && groupMap[''].length > 0) {
                        let subMenu = new gui.Menu();
                        let countInSub = 0;
                        for (let idx of groupMap['']) {
                            let item = await buildRepoMenuItem(idx);
                            if (item) {
                                subMenu.append(item);
                                countInSub++;
                            }
                        }
                        if (countInSub > 0) {
                            cachedRepoMenu.append(new gui.MenuItem({
                                label: 'Ungrouped',
                                submenu: subMenu
                            }));
                        }
                    }

                    cachedRepoMenu.append(new gui.MenuItem({ type: 'separator' }));

                    // 3. Bottom Section: All Repos (Alphabetical) in submenu
                    let allSubMenu = new gui.Menu();
                    let allIndicesSorted = Array.from({ length: state.repos.length }, (_, k) => k);
                    allIndicesSorted.sort((a, b) => {
                        let nameA = getRepoDisplayName(state.repos[a]).toLowerCase();
                        let nameB = getRepoDisplayName(state.repos[b]).toLowerCase();
                        return nameA.localeCompare(nameB);
                    });

                    let countInAll = 0;
                    for (let idx of allIndicesSorted) {
                        let item = await buildRepoMenuItem(idx);
                        if (item) {
                            allSubMenu.append(item);
                            countInAll++;
                        }
                    }

                    if (countInAll > 0) {
                        cachedRepoMenu.append(new gui.MenuItem({
                            label: 'All Repos (Alphabetical)',
                            submenu: allSubMenu
                        }));
                    }
                }

                // Popup as context cachedRepoMenu
                let arrowEl = document.getElementById("top-titlebar-repo-arrow");
                let posX = arrowEl ? Math.trunc(arrowEl.getBoundingClientRect().left * (state.zoomMain || 1)) - 10 : 10;
                await cachedRepoMenu.popup(posX, 24);

            } catch (menuErr) {
                console.error('Error generating repo menu:', menuErr);
                pragmaLog('Error generating repo menu: ' + menuErr);

                // Fallback: Always show a working basic flat menu so user is never stuck
                try {
                    let fallbackMenu = new gui.Menu();
                    fallbackMenu.append(new gui.MenuItem({ label: 'Switch to repo : ', enabled: false }));
                    if (state.repos && state.repos.length > 0) {
                        let addedFallbackCount = 0;
                        for (let i = 0; i < state.repos.length; i++) {
                            if (!state.repos[i] || !state.repos[i].localFolder) continue;
                            let name = getRepoDisplayName(state.repos[i]);
                            let isCurrent = (state.repoNumber === i);
                            fallbackMenu.append(new gui.MenuItem({
                                label: name,
                                type: 'checkbox',
                                checked: isCurrent,
                                enabled: true,
                                click: () => {
                                    _callback('clickedRepoContextualMenu', {
                                        selectedRepo: name,
                                        selectedRepoNumber: i,
                                        currentRepo: state.repos[state.repoNumber]?.localFolder || ''
                                    });
                                }
                            }));
                            addedFallbackCount++;
                        }
                        if (addedFallbackCount === 0) {
                            fallbackMenu.append(new gui.MenuItem({ label: 'No accessible repositories found', enabled: false }));
                        }
                    } else {
                        fallbackMenu.append(new gui.MenuItem({ label: 'No repositories added', enabled: false }));
                    }
                    let arrowEl = document.getElementById("top-titlebar-repo-arrow");
                    let posX = arrowEl ? Math.trunc(arrowEl.getBoundingClientRect().left * (state.zoomMain || 1)) - 10 : 10;
                    fallbackMenu.popup(posX, 24);
                } catch (fallbackErr) {
                    console.error('Fatal fallback menu error:', fallbackErr);
                }
            }

            return; // BAIL OUT --  
            // Note :  _callback('clickedRepoContextualMenu',myEvent)  will be called when menu selection. localState.branchNumber is updated there
        }
        
        
        // Update repo in settings_win (here, because not used when opening menu)
        try{
            await settings_win.window._callback('repoRadiobuttonChanged', {id: state.repoNumber });
        }catch(err){ 
        }
        
        // Update remote info immediately
        gitFetch();  
        
        _setMode('UNKNOWN');
    }
    async function branchClicked( detectDetachedBranch, type){
        
        // Input detectDetachedBranch : true if I want to detect. False if I want to override detection

        let branchList = cachedBranchList;

        
        // If HISTORY, reset history counter without changing branch
        if ( getMode() === 'HISTORY'){
            resetHistoryPointer(); 
            await upArrowClicked(); // Get out of history
            return;
        }
        
        
        // Determine status of local repository
        var status_data;  
        try{
            status_data = await gitStatus();
        }catch(err){
            console.log('Error in unComittedFiles,  calling  _mainLoop()');
            console.log(err);
        }
    
        //
        // If Detached Head (dialog and bail out if changes have been made to detached Head)
        //
        if (detectDetachedBranch && status_data.current == 'HEAD' ){ 
            
            // Is detached Head (lets see if any new commits)
            try{              
                let branchSummary;
                await simpleGitLog(state.repos[state.repoNumber].localFolder).branch( onLog);
                function onLog(err, result){console.log(result);console.log(err);branchSummary=result; }  // result.current is the detachment point.  result.detached = true if detached
                
                //branchSummary :
                //all: (5) ["7741225", "master", "second", "temp-branch-1", "third"]
                //current: "7741225"
                //branches:
                //7741225: {current: true, name: "7741225", commit: "7741225", label: "F"}                            <--- currentBranchObject below
                //master: {current: false, name: "master", commit: "660d091", label: "Merge branch 'temp-branch-1'"}
                //...
                
                let currentBranchName = branchSummary.current;
                
                // Test if commit-hash is the same as branch-name (meaning no commits have been done after detaching HEAD)
                let currentBranchObject = branchSummary.branches[currentBranchName];
                if ( currentBranchObject.name == currentBranchObject.commit){  // Works for checked-out commit. TODO : but not for checked-out tag!

                    try{

                        
                        // Get branchname ( solution : https://stackoverflow.com/a/73720770 )
                        
                        
                        // Internal function
                        async function getBranchName(){
                            // Prepare to cd into correct folder
                            let localFolder = state.repos[state.repoNumber].localFolder;
                            let cmd = 'cd "' + localFolder + '"; '
                            
                            const { execSync } = require('child_process');
                            let branch = execSync( cmd + 'git rev-parse --abbrev-ref HEAD').toString().trim();
                            if (branch === 'HEAD') {
                                branch = execSync( cmd +  `git branch -a --contains HEAD | sed -n 2p | awk '{ printf $1 }'`).toString().trim();
                            }
                            return branch;
                        }
                        branchName = await getBranchName();
                        await gitSwitchBranch(branchName);
        restoreRepoDraftMessage();

                        
                    }catch(err){        
                        
                        console.log(err);
                        gitCycleToNextBranch();
                    } 
  
                }else{
                    // Committed change in detached HEAD -- throw dialog
                    console.log('Commits on detached HEAD.  Show dialog');
                    cacheBranchList();
                    
                    // Prepare for opening dialog and set branch that was detached from as default
                    try{
                        document.getElementById('detachedBranchDialogMergeWith').innerText = state.repos[state.repoNumber].detachedBranch.detachedBranchName;
                    }catch (err){
                    }                    
                    
                    // Show dialog
                    pragmaLog('show modal dialog = detachedHeadDialog' );
                    document.getElementById('detachedHeadDialog').showModal(); // Show modal dialog : [Temp Branch] [Delete] [Cancel]
                }
                
                // End checking out branch
                await _setMode('UNKNOWN');

                return

   
            }catch(err){        
                console.log(err);
                return
            }

        }
        
        // Reached here if  :
        // - branch named HEAD without changes
        // - other branch with given name  (not called HEAD)
     

        //
        // Checkout branch, or tell user to commit 
        //
    
        var uncommitedFiles = status_data.changedFiles; // Determine if no files to commit

        if ( uncommitedFiles && state.forceCommitBeforeBranchChange ){
            // Tell user to commit first (if that setting is enabled)

            displayAlert('Uncommitted files', 'Add description and Store, before changing branch', 'warning')
            
            
        }else{
            // Checkout will be performed
            // - next branch 
            // - same as currentBranch if detached HEAD



            //
            // Show branch menu
            //
            if (type == 'menu'){

                cachedBranchMenu = new gui.Menu();
                
                let currentBranch = status_data.current;
                
                let dummy = await makeBranchMenu( cachedBranchMenu, currentBranch, branchList, 'clickedBranchContextualMenu'); 
        
                // Add context menu title-row
                cachedBranchMenu.insert(new gui.MenuItem({ type: 'separator' }), 0);
                cachedBranchMenu.insert(new gui.MenuItem({ label: 'Switch to branch : ', enabled : false }), 0);
                
                // Popup as context menu
                let pos = document.getElementById("top-titlebar-branch-arrow").getBoundingClientRect();
                cachedBranchMenu.popup( Math.trunc(pos.left * state.zoomMain ) - 10,24);
 
                return // BAIL OUT -- branch will be set from menu callback
            }

          
            await cacheBranchList();
            
        } // End checking out branch
    
        console.log(branchList);
     
        await _setMode('UNKNOWN');
        
        // Reset some variables
        localState.historyNumber = -1;
    }
    function showAbout(){    
        console.log('About button pressed');
        
        let title = 'About';
                
        if ( localState.aboutWindow == true ){
            about_win.focus();
            return
        }

        
        // Open new window -- and create closed-callback
        let aboutSize = getSensibleWindowSize(1100, 1400);
        gui.Window.open('about.html#/new_page', 
            {   id: 'aboutWindowId',
                position: 'center',
                show: false,
                width: aboutSize.width,
                height: aboutSize.height,
                title: title   
            },
            function(cWindows){ 
                cWindows.on('closed', 
                    function(){
                        localState.aboutWindow = false;
                        cWindows = null;  // dereference
                    }
                );
                
                cWindows.on('loaded', 
                    function(){
                        //about_win = nw.Window.get(cWindows.window);
                        about_win = cWindows;
                        updateWindowMenu( title, 'about_win');
                        showWindow(cWindows); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                        
                        cWindows.on('close', function() { fixNwjsBug7973( cWindows)} );
                        
                    }
                );

            }
        );

        // Show that window is open
        localState.aboutWindow = true;
        
    }  
    async function mergeClicked(){

        let branchList = cachedBranchList;

        // Create an empty context menu
        cachedBranchMenu = new gui.Menu();
        
        let currentBranch = " ";
        
        try{
            let status_data = await gitStatus();
            currentBranch = status_data.current;
            console.log(currentBranch);
        }catch(err){
            console.log('Failed reading current branch');
        }

        // Add context menu title-row
        cachedBranchMenu.append(new gui.MenuItem({ label: 'Merge branch (select one) ... ', enabled : false }));
        cachedBranchMenu.append(new gui.MenuItem({ type: 'separator' }));
                
        // Add names of all branches
        let dummy = await makeBranchMenu( cachedBranchMenu, currentBranch, branchList, 'clickedMergeContextualMenu'); 

        // Add helping text
        cachedBranchMenu.append(new gui.MenuItem({ type: 'separator' }));
        cachedBranchMenu.append(new gui.MenuItem({ label: '... into branch "' + currentBranch +'"', enabled : false })); 

        // Popup as context menu
        let pos = document.getElementById("top-titlebar-merge-icon").getBoundingClientRect();
        await cachedBranchMenu.popup( Math.trunc(pos.left * state.zoomMain),24);
                

    }
    async function tagClicked(){
              
        // Create an empty context cachedTagMenu
        cachedTagMenu = new gui.Menu();

        
        // Add context cachedTagMenu to title-row

        cachedTagMenu.append(
            new gui.MenuItem(
                { 
                    label: 'New tag', 
                    click: () => { 
                        pragmaLog('show modal dialog = New Tag' );
                        document.getElementById('tagNameInputDialog').showModal();} 
                } 
            )        
        )
        
        cachedTagMenu.append(
            new gui.MenuItem( 
                { 
                    label: 'Checkout tag ', 
                    click: () => { localState.tagListButton = 'Checkout'; tag_list_dialog();} 
                } 
            )        
        )

       
        cachedTagMenu.append(new gui.MenuItem({ type: 'separator' })); 
        
        cachedTagMenu.append(
            new gui.MenuItem(
                { 
                    label: 'Delete tag ', 
                    click: () => { localState.tagListButton = 'Delete'; tag_list_dialog();} 
                } 
            )        
        )

    

        // Popup as context cachedTagMenu
        let pos = document.getElementById("top-titlebar-merge-icon").getBoundingClientRect();
        await cachedTagMenu.popup( Math.trunc(pos.left * state.zoomMain),24);
                

    }
    async function checkoutTag(tagName){
        
        // I want to checkout with commit-hash -- and not tag name.
        //
        // (Reason is that I can then compare the detached branch which has the hash as a name, with the hash at current commit.
        //  If they are equal I am still at checkout point. If they are not equal, there have been new commits on the detached head.  
        //
        // If I would checkout with tag name, the name would be the tag name instead of the hash.  This would spoil identifying if at startpoint or not, as done in _callback/branchClicked )
        try{
            let folder = state.repos[state.repoNumber].localFolder;
            
            // get hash of tagName
            let hash;
            await simpleGit(folder).raw([ 'rev-parse', tagName], onShowToplevel);
            function onShowToplevel(err, result){ console.log(result); hash = result }
            hash = hash.replace(/(\r\n|\n|\r)/gm, ""); // Remove  EOL characters
            
            // checkout tag using hash
            await simpleGitLog(folder).checkout( hash, onCheckout);
            function onCheckout(err, result){console.log(result); } 
            
            localState.historyHash = hash;
            
            rememberDetachedBranch();
            
        }catch(err){
            console.log('Failed checking out tag = ' + tagName);
            console.log(err);
            
        }
        
        await _setMode('UNKNOWN');
        
    }
    async function deleteTag(tagName){
        
        // Delete remote
        if ( ( state.repos[state.repoNumber].autoPushToRemote && state.repos[state.repoNumber].allowPushToRemote )  ){ 
            try{
                let folder = state.repos[state.repoNumber].localFolder;
    
                setStatusBar( 'Deleting tag');
    
                await simpleGitLog( folder ).raw( [  'push', '--delete' , 'origin', tagName] , onPush);
                function onPush(err, result) {console.log(result); console.log(err);  };
                
                await waitTime( 1000);  
                
            }catch(err){
                console.log('Failed deleting remote tag = ' + tagName);
                console.log(err);
                
            }
        }else{
            pragmaLog('   not allowed to delete remote tag, because (at least one of these are disabled) : ');
            pragmaLog('   setting autoPushToRemote  = ' + state.repos[state.repoNumber].autoPushToRemote);
            pragmaLog('   setting allowPushToRemote = ' + state.repos[state.repoNumber].allowPushToRemote);
        }
        
        // Delete local
        try{
            let folder = state.repos[state.repoNumber].localFolder;

            setStatusBar( 'Deleting tag');

            await simpleGitLog( folder ).raw( [  'tag', '-d' , tagName] , onDelete);
            function onDelete(err, result) {console.log(result); console.log(err);  };
            
            await waitTime( 1000);  
            
        }catch(err){
            console.log('Failed deleting local tag = ' + tagName);
            console.log(err);
            
        }
        
        await _setMode('UNKNOWN');
        
    } 


    // main window
    async function storeButtonClicked() { 
        
        // Could be called for Store, or History Checkout 
        pragmaLog('   Mode = ' + getMode() );

        
        if ( getMode() == 'HISTORY' ){
            // History storeButton = 'CheckOut'
            
                    
            // Determine status of local repository
            var status_data;  
            try{
                status_data = await gitStatus();
            }catch(err){
                console.log('Error in unComittedFiles,  calling  _mainLoop()');
                console.log(err);
            }
            
            // Warn if uncommited files, when trying to Checkout
            var uncommitedFiles = await status_data.changedFiles; // Determine if no files to commit
            if ( uncommitedFiles && state.forceCommitBeforeBranchChange ){
                // Tell user to commit first (if that setting is enabled)
                
                displayAlert('Uncommitted files', 'Press &#x25B2;, add description and Store, before Checkout', 'warning')
                return
            }
            
          
            
            try{
                rememberDetachedBranch();
                
                // Checkout this commit (into a detached HEAD)             
                console.log('storeButtonClicked -- checking out historical commit = ' + localState.historyHash); 
                await simpleGitLog(state.repos[state.repoNumber].localFolder).checkout( localState.historyHash ,onDetachedHead);
                function onDetachedHead(err, result){console.log(result);console.log(err); history = result.all; } 
                
                // Set historyNumber to top
                localState.historyNumber = -1;
                
                // Leave history mode
                await _setMode('UNKNOWN');
                    
            }catch(err){        
                console.log(err);
                
                displayLongAlert('Failed Checkout', err, 'error'); 
            }
            
        }else{
            // Store
            // Immediately hide draft badge and cancel inactivity timer
            let editDiv = document.getElementById('edit_commit_text_div');
            if (editDiv) {
                editDiv.style.visibility = 'hidden';
            }
            if (typeof _draftInactivityTimer !== 'undefined' && _draftInactivityTimer) {
                clearTimeout(_draftInactivityTimer);
                _draftInactivityTimer = null;
            }
            _draftInactivityExpired = false;

            gitAddCommitAndPush( readMessage());
        }
        
}  
    async function downArrowClicked(){
        
        console.log('down arrow clicked');
        
        // Save draft note if currently at HEAD before moving to history
        if (localState.historyNumber < 0 && getMode() !== 'HISTORY') {
            saveCurrentRepoDraftMessage(true);
        }
        
        localState.historyNumber = localState.historyNumber + 1;
        
        // Get log
        var history = await gitHistory();
        
        localState.historyLength = history.length;
        
        // Test : get branches for current commit  (TODO : If useful -- maybe incorporate.  Now a bit cluttered display)
        var historyBranchesAtPoint = ""; // Do not comment out this row !
        //try{              
            //await simpleGit(state.repos[state.repoNumber].localFolder).branch(['--contains', history[localState.historyNumber + 1].hash], onHistoryBranches );
            //function onHistoryBranches(err, result){console.log(result);console.log(err); historyBranchesAtPoint = result.all;} 
            //historyBranchesAtPoint = ' [ ' + historyBranchesAtPoint + ' ]'; 
                
        //}catch(err){        
            //console.log(err);
            //console.log(historyBranchesAtPoint )       
        //}
               


        try{
            // Cycle through history
            console.log('downArrowClicked - Cycle through history');
            var numberOfHistorySteps = history.length;
            console.log('downArrowClicked - numberOfHistorySteps, localState');
            console.log(numberOfHistorySteps);
            console.log(localState);
            
            var numberOfBranches = state.repos.length;
            console.log('downArrowClicked - numberOfBranches');
            console.log(numberOfBranches);
            if (localState.historyNumber == numberOfHistorySteps){
                console.log('downArrowClicked - setting localState.historyNumber = last');
                localState.historyNumber = numberOfHistorySteps -1; // Set to last
            }
            
            
            if (localState.historyNumber > numberOfHistorySteps){
                console.log('downArrowClicked - setting localState.historyNumber = 0');
                localState.historyNumber = 0; // Set to first
            }
            
            
            localState.historyHash = history[localState.historyNumber].hash; // Store hash
            
            //// Reformated date ( 2020-07-01T09:15:21+02:00  )  =>  09:15 (2020-07-01)
            //localState.historyString = ( history[localState.historyNumber].date).substring( 11,11+5) 
            //+ ' (' + ( history[localState.historyNumber].date).substring( 0,10) + ')';
            
            //// Branches on this commit
            //localState.historyString += historyBranchesAtPoint;

            //// Message
            //localState.historyString += os.EOL 
            //+ os.EOL 
            //+ history[localState.historyNumber].message
            //+ os.EOL 
            //+ os.EOL 
            //+ history[localState.historyNumber].body;
            
            localState.historyString = historyMessage(history, localState.historyNumber);
            
            // Display
            //localState.mode = 'HISTORY';
            await _setMode('HISTORY');
            _update();
            //writeMessage( localState.historyString, false);
            textOutput.value = localState.historyString;
            writeTextOutput( textOutput);
            
            status_data = await gitShowHistorical();
            await setStatusBar( fileStatusString( status_data));
            
            try{
                selectInGraph(localState.historyHash);
            }catch (err){
                
            }
            queryCommitCiStatus(false, localState.historyHash);
            
            

        }catch(err){       
            // Lands here if no repositories defined  or other errors 
            await _setMode('UNKNOWN');
            localState.historyNumber = -1;
            console.log(err);
        }    
    }
    async function upArrowClicked(){
        console.log('up arrow clicked');
        
        // Get log
        var history = await gitHistory();
        
        localState.historyLength = history.length;
    
        // Cycle through history
        var numberOfHistorySteps = history.length;
        localState.historyNumber = localState.historyNumber - 1;
        
        var numberOfBranches = state.repos.length;
        if (localState.historyNumber < 0){
            
            //selectInGraph(localState.historyHash);
            
            // Leave history browsing
            localState.historyNumber = -1;
            localState.historyString = "";
            localState.historyHash = "";
            
            selectInGraph(localState.historyHash);
            
            restoreRepoDraftMessage();
            await _setMode('UNKNOWN');
            await _update();
            restoreRepoDraftMessage();
            queryCommitCiStatus(false);
            
        }else{
            // Show history
            localState.historyHash = history[localState.historyNumber].hash;
            localState.historyString = historyMessage(history, localState.historyNumber);
            
            // Display            
            await _setMode('HISTORY');
            //writeMessage( localState.historyString, false);
            textOutput.value = localState.historyString;
            writeTextOutput( textOutput);
            
            status_data = await gitShowHistorical();
            setStatusBar( fileStatusString( status_data));    
            
            selectInGraph(localState.historyHash);
            await _update();
            queryCommitCiStatus(false, localState.historyHash);
        }
    }
    function messageKeyUpEvent() { 
 
        // Bail out if read-only
        if ( textOutput.readOnly == true ){
            return;
        }
        
        resetDraftInactivityTimer();
        textOutput.value = readMessage();
        saveCurrentRepoDraftMessage(false);

        if (getMode() === 'NO_FILES_TO_COMMIT') {
            let hasDraft = (readMessage().trim().length > 0);
            if (!hasDraft) {
                window._msgAllowAction = true;
                document.getElementById('store-button').disabled = true;
            }
            updateEditCommitTextDiv();
            return;
        }
        
        // It should be safe to assume that CHANGED_FILES of some sort -- otherwise
        if (textOutput.value.length > 0){
            _setMode( 'CHANGED_FILES_TEXT_ENTERED');
        }else{
            _setMode( 'CHANGED_FILES');
        }
        updateEditCommitTextDiv();
        
    }
    async function dropFile(e) {
        e.preventDefault();
        
        // Reset css 
        document.getElementById('message').classList.remove('hover');
        
        const item = e.dataTransfer.items[0];
        const entry = item.webkitGetAsEntry();
        
        var file = item.getAsFile().path;
        file = file.replace(/(\r\n|\n|\r)/gm, ""); // Remove windows EOL characters
        var folder = file; // Guess that a folder was dropped 
    
        if (entry.isFile) {
            folder = path.dirname(file); // Correct, because file was dropped
            console.log( 'Folder = ' + folder );
            pragmaLog('   Folder = ' + folder );
        } 
    
        // Dialog if repo does not exist
        try{
            var isRepo;
            isRepo = await fs_isGitRepo( folder );
            
            console.log('dropFolder CHECK IF REPO = ' + isRepo);
            
            // If not a repo
            if (!isRepo){
                // Ask permisson to init repo
                localState.droppedRepoFolder = folder;
                pragmaLog('show modal dialog = doYouWantToInitializeRepoDialog' );
                document.getElementById('doYouWantToInitializeRepoDialog').showModal();  // handle in _callback('initializeRepoOK')
                return
            } else {
                await addExistingRepo( folder); 
                
                // Update settings repo table
                await updateSettingsRepoTable();
            }
        }catch(error){
            displayLongAlert('Failed adding repo', error, 'error'); 
            console.log(error);
        }

        // Update immediately
        await _setMode('UNKNOWN');
        await _update();
        

    };
    function resetHistoryPointer(){
        localState.historyNumber = -1; // Reset to current
        downArrowClicked(); 
        upArrowClicked(); 
        
    }
    function clearFindFields(){
        document.getElementById('findTextInput').value = "";
        document.getElementById('findFileInput').value = "";
        document.getElementById('findDateInputAfter').value = "";
        document.getElementById('findDateInputBefore').value = "";
    }    

    // status-bar
    function folderClicked(){
        console.log('Folder clicked');
        
        let folder = state.repos[state.repoNumber].localFolder;
        
        // Remote SSH repository -> open SSH File Browser
        if (folder && folder.startsWith('ssh:')) {
            showSshFileBrowser(folder);
            return;
        }
         
        // Override file browser command from settings (disabled in Mac App Store sandbox)
        if (!process.mas && state.tools.fileBrowser.trim() !== '' ){
            try{
                multiPlatformStartApp( folder, state.tools.fileBrowser, append=true)
                
                "${folder}"
                return;
            }catch (err){
                console.warn(err);
            }
        }
        
        
        
        //gui.Shell.openItem(state.repos[state.repoNumber].localFolder);
        gui.Shell.openItem( path.resolve(state.repos[state.repoNumber].localFolder) ); // Required for unc paths to work in Windows
    }
    function showSettings() {    
        
        console.log('Settings button pressed');
        
        if ( ( getMode() == 'SETTINGS' ) || ( localState.settings == true) ){
            try{ settings_win.focus(); }catch(err){ }
            return
        }
        
        _setMode('SETTINGS');
        
        let title = "Settings";
        let settingsSize = getSensibleWindowSize(1400, 1100);
        settings_win = gui.Window.open('settings.html' ,
            {
                id: 'settingsWindowId',
                position: 'center',
                show: false,
                width: settingsSize.width,
                height: settingsSize.height,
                title: title
            },
            win=>win.on('loaded', () => {
                
                settings_win =win;updateWindowMenu(title, 'settings_win');
                //showWindow(settings_win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                
                localState.settings = true;  // Signals that Settings window is open -- set to false when window closes
                
                win.on('close', async function() { 
                    fixNwjsBug7973( win)

                    // Cache local folder status 
                    cacheFolderStatus()

                } );
                
            } ) // win.on('loaded')
        ); 
        console.log(settings_win);
        
     return   
    };

    function resolveConflicts( folder){
        
        let title = "Resolve Conflicts";
               
        if ( localState.conflictsWindow == true ){
            return
        }
        
        let resolveSize = getSensibleWindowSize(1200, 1050);
        gui.Window.open('resolveConflicts.html#/new_page' ,
            {
                id: 'resolveConflictsWindowId',
                position: 'center',
                show: false,
                width: resolveSize.width,
                height: resolveSize.height,
                title: title
            },
                win=>win.on('loaded', () => {
                    
                    resolve_win =win;
          			updateWindowMenu(title, 'resolve_win');
                    showWindow(win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                    
                    win.on('close', function() { fixNwjsBug7973( win)} );
                } )
            ); 
        console.log(resolve_win);
        localState.conflictsWindow = true;  // Signals that Conflicts window is open -- set to false when window closes
    }; 
    function listChanged(){
        
        let title = "Changed Files";
        
        try{ 
            // Update in open window
            changed_win.window.injectIntoJs(changed_win.window.document); 
            
        }catch(err){        
            // Make new window
            let changedSize = getSensibleWindowSize(900, 500);
            gui.Window.open('listChanged.html#/new_page' ,
                {
                    id: 'listChangedId',
                    position: 'center',
                    show: false,
                    width: changedSize.width,
                    height: changedSize.height,
                    title: title
                },
                    win=>win.on('loaded', 
                        () => {
                        
                        changed_win =win;
                        updateWindowMenu( title, 'changed_win');
                        showWindow(win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                        
                        win.on('close', function() { fixNwjsBug7973( win); changed_win = undefined; } );
                    })
            ); 
        }

    }
   // ================= END CALLBACK ================= 
} 

async function _loopTimer( timerName, delayInMs){
    
    // Define timer  
    switch( timerName ) {        
        case 'update-loop':    
            return window.setInterval( _update, delayInMs );
            break;
    
        case 'fetch-loop':    
            return window.setInterval( gitFetch, delayInMs );
            break;
    
        case 'cache-folder-status-loop':    
            return window.setInterval( cacheFolderStatus, delayInMs );
            break;

        case 'log-maintenance-loop':
            return window.setInterval( checkAndTruncateLogs, delayInMs );
            break;

    }
}
async function cacheFolderStatus(){
    
    // Bail out if isPaused = true
    if(isPaused) {
        console.log('skipped cacheFolderStatus -- because isPaused = true ' );  
        return;
    }    
    
    // Bail out if running already
    if (cacheFolderStatusIsRunning){        
        console.log('skipped cacheFolderStatus -- because was already running' );  
        return
    }
    
    // Start run
    console.log('cacheFolderStatus started');
    cacheFolderStatusIsRunning = true;
    
    try{
        await cacheLocalFolderExistStatus();
        await cacheRemoteOriginStatus();
    }catch(err){
        
    }

    // End run    
    cacheFolderStatusIsRunning = false;
    console.log('cacheFolderStatus stopped');
}

async function _update(){ 
    if (updateIsRunning){
        updateIsQueued = true;
        console.log('queued _update -- because was already running' );
        return;
    }
    updateIsRunning = true;
    try{
        await _update2();
    }catch(err){
        
    }
    updateIsRunning = false;
    if (updateIsQueued) {
        updateIsQueued = false;
        setTimeout(_update, 50);
    }
}
    
async function _update2(){ 
     
    
    // Turn on and off local logging
    function log( text){
        console.log(text);
    }
    
    // Bail out if isPaused = true
    if(isPaused) {
        return;
    }    
    
    // Variables
    let currentBranch = "";
    let modeName = getMode();
    let  status_data = [];
    let  folder = "";
    let fullFolderPath = "";
    let isRepo;
    let stash_status;
    
    // Used to queue up hidden/visible state for buttons.  Use _ instead of - in names
    let queueVisibility = {};  
    queueVisibility.bottom_titlebar_revert_icon = 'hidden';
        
    // Initiate   
    if (state.repos.length >0){
        fullFolderPath = state.repos[ state.repoNumber].localFolder; 
    }
    
    let folderExists = false;
    let isSshRepo = (typeof fullFolderPath === 'string' && fullFolderPath.startsWith('ssh:'));
    
    if (isSshRepo) {
        // Use cached status in 1s loop to avoid two sequential SSH round-trips before gitStatus
        if (cachedLocalStatus && cachedLocalStatus.localFolder && cachedLocalStatus.localFolder[state.repoNumber] === fullFolderPath) {
            folderExists = Boolean(cachedLocalStatus.exists[state.repoNumber]);
            isRepo = Boolean(cachedLocalStatus.isRepo[state.repoNumber]);
        } else {
            folderExists = true;
            isRepo = true;
        }
    } else {
        try{
            folderExists = await fs_existsSync( fullFolderPath );
            isRepo = folderExists ? await fs_isGitRepo( fullFolderPath ) : false;
        }catch (err){
            console.error(err);
        }
    }
  
    var startTime = performance.now();      
    
    
    //
    // Parallelize all git calls
    //
    
    let promises = [];

    // Promise 2
    let statusCheck = gitStatus().then(  function(value) { status_data = value; }  );
    promises.push( statusCheck );
    
    // Promise 3 (allowed to check if folder exists)
    //if ( folderExists ) {
        //let folderCheck = gitLocalFolder().then(  function(value) { folder = value.folderName; }  );
        //promises.push( folderCheck );
    //}
    if ( folderExists ) {
        folder = path .basename(state.repos[state.repoNumber].localFolder)
    } else {
        folder = '';
    }
    
    // Promise 4
    promises.push( simpleGit( state.repos[state.repoNumber].localFolder).stash(['list'], onStash) );
    function onStash(err, result ){ stash_status = result; }
    

    // Run 
    await Promise.allSettled( promises )

    if (isSshRepo) {
        if (status_data && status_data.current !== undefined) {
            folderExists = true;
            isRepo = true;
            folder = path.basename(state.repos[state.repoNumber].localFolder);
        } else if (!folderExists) {
            folder = '';
        }
    }
    
    
    //isRepo = await fs_existsSync( fullFolderPath );
    

    //
    // Process
    //
       
    // If not DEFAULT  --  since DEFAULT is special case (when nothing is defined)
    if ( modeName != 'DEFAULT'){  // git commands won't work if no repo
        
        try{
            currentBranch = status_data.current; 
            gitSetLocalBranchNumber();  // Update localState.branchNumber here
        }catch(err){
            console.log(err);

        }

    }
    
    // If updated repo or branch
    if ( ( lastKnown.repo !== folder )||( lastKnown.branch !== currentBranch ) ){
        lastKnown.repo = folder;
        lastKnown.branch = currentBranch;
        _setMode('UNKNOWN');
    }
    
    // If mode says CHANGED_FILES, but no changed files anymore
    if ( ( modeName == 'CHANGED_FILES') && ( status_data.changedFiles == false ) ){ 
        _setMode('UNKNOWN');
    }
    

    // Validate repo and folder : Check if localFolder exists 
    if ( folderExists ) {
        if (!isRepo) {
            folder = "(not a repo) " + folder;
            currentBranch = "";
        }
                
        // If localFolder over ssh, correct above
        if ( fullFolderPath.startsWith('ssh:') ){
            folder = "<span class='ssh-button'>< ssh ></span> &nbsp;" + folder;
        }
    }else{    
        let nameOfFolder = fullFolderPath.replace(/^.*[\\\/]/, ''); // This is a substitute -- prefer to get it from git, but here it is unknown from git
        folder = "(not a folder) " + nameOfFolder;

    }   

 
    //
    // SET ICON VISIBILITY 
    //   
    
    let FALSE_IN_HISTORY_MODE  = !(modeName == 'HISTORY'); // Used in if statement to make it false when in history mode
       
    // If left conflicts window
        if ( localState.conflictsWindow && (modeName != 'CONFLICT') ){  
            localState.conflictsWindow = false;
        }
            
    // Push button (show if ahead of remote)
        try{
            let pushAllowed = state.repos[ state.repoNumber].allowPushToRemote;  
            if ( (status_data.ahead > 0) && pushAllowed ){
                document.getElementById('top-titlebar-push-icon').style.visibility = 'visible'
            }else{
                document.getElementById('top-titlebar-push-icon').style.visibility = 'hidden'
            }
        }catch(err){  
            console.log(err);
        }
    
    // Pull button (show if behind remote, but hide when 1 ahead / 1 behind is just a local amend)
        try{
            let hidePullForAmend = (status_data.ahead === 1 && status_data.behind === 1 && await isAmendCommit());
            if (status_data.behind > 0 && !hidePullForAmend){
                document.getElementById('top-titlebar-pull-icon').style.visibility = 'visible'
            }else{
                document.getElementById('top-titlebar-pull-icon').style.visibility = 'hidden'
            }
        }catch(err){  
            console.log(err);
        }
        
    // Merge button (hide if uncomitted files)
        try{
            let mergeIconWrapper = document.getElementById('top-titlebar-merge-icon-wrapper');
            if (status_data.changedFiles){
                if (mergeIconWrapper) {
                    mergeIconWrapper.style.visibility = 'hidden';
                } else {
                    document.getElementById('top-titlebar-merge-icon').style.visibility = 'hidden';
                }
            }else{
                if (mergeIconWrapper) {
                    mergeIconWrapper.style.visibility = 'visible';
                } else {
                    document.getElementById('top-titlebar-merge-icon').style.visibility = 'visible';
                }
            }
        }catch(err){  
            console.log(err);
        }
        
    //// Branch button (hide if uncomitted files)
        //try{
            //if (status_data.changedFiles){
                //document.getElementById('top-titlebar-branch-icon').style.visibility = 'hidden'
            //}else{
                //document.getElementById('top-titlebar-branch-icon').style.visibility = 'visible'
            //}
        //}catch(err){  
            //console.log(err);
        //}
         
    // Tag button (hide if uncomitted files)
        try{
            if (status_data.changedFiles){
                document.getElementById('top-titlebar-tag-icon').style.visibility = 'hidden'
            }else{
                document.getElementById('top-titlebar-tag-icon').style.visibility = 'visible'
            }
        }catch(err){  
            console.log(err);
        }
        
               
    // Show if in history mode / Hide otherwise
    
    
        function replaceAttribute( id, attributeName, newText){ 
            // Replace an attribute in element with known id
            // Start with node : <img id="idA" src="images/dropdown-arrow.png">
            // replaceAttribute( 'idA' , 'src', 'images/abc.png')
            // gives
            // <img id="idA" src="images/abc.png">
            
            let node = document.getElementById( id);  
            node.setAttribute( attributeName, newText);
        }
        
        function replacePartOfAttribute( id, attributeName, subString, newSubString){ 
            // Replace substring of an attribute, in element with known id
            // Start with node : <img id="idA" onclick="updateImageUrl('top-titlebar-branch-arrow', 'images/dropdown-arrow_hover.png');>
            // replaceAttribute( 'idA' , 'src', 'dropdown-arrow_hover', 'dropdown-arrow_hover-big')
            // gives
            // <img id="idA" onclick="updateImageUrl('top-titlebar-branch-arrow', 'images/dropdown-arrow_hover-big.png');>
            
            let node = document.getElementById( id);  
            let oldString = node.getAttribute( attributeName);
            let newString = oldString.replaceAll( subString, newSubString);
            
            node.setAttribute( attributeName, newString);
        }        
    
        try{
            let remoteTextEl = document.getElementById('bottom-titlebar-remote-text');
            if ( (modeName == 'HISTORY') || ( currentBranch == 'HEAD' ) ){
                document.getElementById('top-titlebar-pinned-icon').style.visibility = 'visible'
                document.getElementById('bottom-titlebar-pinned-text').style.visibility = 'visible'
                if (remoteTextEl) {
                    remoteTextEl.style.display = 'none';
                }

                // Replace icon with image = ▲ 
                //document.getElementById('top-titlebar-branch-arrow').innerHTML= '&#x25B2;';  // ▲
                id = 'top-titlebar-branch-arrow'
                replacePartOfAttribute( id, 'src', 'dropdown-arrow', 'top-of-branch-arrow');
                replacePartOfAttribute( id, 'onclick', 'dropdown-arrow', 'top-of-branch-arrow');
                replacePartOfAttribute( id, 'onmouseover', 'dropdown-arrow', 'top-of-branch-arrow');
                replacePartOfAttribute( id, 'onmouseout', 'dropdown-arrow', 'top-of-branch-arrow');
           
                
                let isMergeCommit = await gitIsMergeCommit( localState.historyHash );
                
                // Only visible if non-merge commit
                if ( isMergeCommit ){  // 
                    //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'hidden' 
                    queueVisibility.bottom_titlebar_revert_icon = 'hidden';
                    document.getElementById('bottom-titlebar-cherry-pick-icon').style.visibility = 'hidden' 
                }else{
                    if (currentBranch == 'HEAD'){
                        //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'hidden' 
                        queueVisibility.bottom_titlebar_revert_icon = 'hidden';
                        document.getElementById('bottom-titlebar-cherry-pick-icon').style.visibility = 'hidden' 
                    }else{
                        //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'visible' 
                        queueVisibility.bottom_titlebar_revert_icon = 'visible';
                        document.getElementById('bottom-titlebar-cherry-pick-icon').style.visibility = 'visible' 
                    }
                }
             
            }else{
                document.getElementById('top-titlebar-pinned-icon').style.visibility = 'hidden'
                document.getElementById('bottom-titlebar-pinned-text').style.visibility = 'hidden'
                //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'hidden'
                queueVisibility.bottom_titlebar_revert_icon = 'hidden';
                document.getElementById('bottom-titlebar-cherry-pick-icon').style.visibility = 'hidden' 
                
                // Show error indicator in footer: prioritize local SSH folder status over remote push URL
                if (remoteTextEl) {
                    let curFolder = (state.repos[state.repoNumber] && state.repos[state.repoNumber].localFolder) || '';
                    let isSsh = curFolder.startsWith('ssh:');
                    let rUrl = (state.repos[state.repoNumber] && state.repos[state.repoNumber].remoteURL) || '';
                    let isLocalDown = isSsh && (cachedLocalStatus && cachedLocalStatus.exists && cachedLocalStatus.exists[state.repoNumber] === false);
                    let localReason = (cachedLocalStatus && cachedLocalStatus.reason && cachedLocalStatus.reason[state.repoNumber]) ? cachedLocalStatus.reason[state.repoNumber] : '';

                    if (isLocalDown) {
                        let sshLabel = 'folder offline';
                        if (localReason === 'key rejected' || localReason === 'key not accepted') {
                            sshLabel = 'key not accepted';
                        } else if (localReason === 'too many tries' || localReason === 'login blocked') {
                            sshLabel = 'too many tries';
                        } else if (localReason === 'no network') {
                            sshLabel = 'host offline';
                        } else if (localReason === 'not a folder') {
                            sshLabel = 'folder missing';
                        } else if (localReason === 'not a repo') {
                            sshLabel = 'not a repo';
                        }
                        let displayText = `SSH: ${sshLabel}`;
                        if (remoteTextEl.innerText !== displayText) {
                            remoteTextEl.innerText = displayText;
                        }
                        remoteTextEl.style.display = 'inline-block';
                    } else {
                        let isActive = (cachedRemoteOrigins.isActiveRemote && cachedRemoteOrigins.isActiveRemote[state.repoNumber]);
                        if (rUrl && rUrl.trim().length > 0 && isActive === false) {
                            let reason = (cachedRemoteOrigins.reason && cachedRemoteOrigins.reason[state.repoNumber]) ? cachedRemoteOrigins.reason[state.repoNumber] : 'remote error';
                            let displayText = `Remote : ${reason}`;
                            if (remoteTextEl.innerText !== displayText) {
                                remoteTextEl.innerText = displayText;
                            }
                            remoteTextEl.style.display = 'inline-block';
                        } else {
                            remoteTextEl.style.display = 'none';
                        }
                    }
                }
                
                // Replace icon with original image = ▾
                id = 'top-titlebar-branch-arrow';
                replacePartOfAttribute( id, 'src', 'top-of-branch-arrow', 'dropdown-arrow');
                replacePartOfAttribute( id, 'onclick', 'top-of-branch-arrow', 'dropdown-arrow');
                replacePartOfAttribute( id, 'onmouseover', 'top-of-branch-arrow', 'dropdown-arrow');
                replacePartOfAttribute( id, 'onmouseout', 'top-of-branch-arrow', 'dropdown-arrow');
                
                
            }
        }catch(err){  
            console.log(err);
        }        
               
               
    // Stash button (show if uncomitted files)
        try{
            if (status_data.changedFiles && FALSE_IN_HISTORY_MODE ){
                document.getElementById('bottom-titlebar-stash-icon').style.visibility = 'visible'
            }else{
                document.getElementById('bottom-titlebar-stash-icon').style.visibility = 'hidden'
            }
        }catch(err){  
            console.log(err);
        }
            
    // Stash-pop button (show if no changed files)
        //let stash_status;
        if (state.repos.length > 0){
            try{
                if ( (stash_status.length > 0) && (!status_data.changedFiles) && FALSE_IN_HISTORY_MODE )
                {
                    document.getElementById('bottom-titlebar-stash_pop-icon').style.visibility = 'visible'
                }else{
                    document.getElementById('bottom-titlebar-stash_pop-icon').style.visibility = 'hidden'
                }
            }catch(err){  
                console.log(err);
            }
            
        }
        
    // All buttons if DEFAULT mode
        if (modeName == 'DEFAULT' || !folderExists || !isRepo){                        
            // Hide icons
            document.getElementById('top-titlebar-push-icon').style.visibility = 'hidden';
            document.getElementById('top-titlebar-pull-icon').style.visibility = 'hidden';
            let mergeIconWrapper = document.getElementById('top-titlebar-merge-icon-wrapper');
            if (mergeIconWrapper) {
                mergeIconWrapper.style.visibility = 'hidden';
            } else {
                document.getElementById('top-titlebar-merge-icon').style.visibility = 'hidden';
            }
            document.getElementById('top-titlebar-branch-icon').style.visibility = 'hidden';
            document.getElementById('top-titlebar-tag-icon').style.visibility = 'hidden';        
            document.getElementById('bottom-titlebar-stash-icon').style.visibility = 'hidden';   
            document.getElementById('bottom-titlebar-stash_pop-icon').style.visibility = 'hidden'; 
            //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'hidden'; 
            queueVisibility.bottom_titlebar_revert_icon = 'hidden';
            document.getElementById('bottom-titlebar-cherry-pick-icon').style.visibility = 'hidden' 
            
            // Notes and folder icon hidden if no repo
            document.getElementById('top-titlebar-notes-icon').style.visibility = 'hidden';  
            document.getElementById('bottom-titlebar-folder-icon').style.visibility = 'hidden';  
            updateCiBadge({ status: 'none', url: null });
            if (typeof updateUpstreamBadge === 'function') updateUpstreamBadge();
            if (typeof updateMergeTooltip === 'function') updateMergeTooltip();
        }else{
            // Notes and folder icon shown if repo
            document.getElementById('top-titlebar-notes-icon').style.visibility = 'visible'; // Notes icon
            document.getElementById('bottom-titlebar-folder-icon').style.visibility = 'visible'; // Folder icon
            queryCommitCiStatus(false);
            if (typeof updateUpstreamBadge === 'function') updateUpstreamBadge();
            if (typeof updateMergeTooltip === 'function') updateMergeTooltip();
        }
               
                        
    //
    // WRITE TITLE-BAR, STATUS-BAR, MESSAGE (history only)
    //    
           
    // mode - dependent :
        switch( modeName ) {        
            case 'UNKNOWN': {  
                _setMode('UNKNOWN'); // _setMode finds the correct Mode if called by "UNKNOWN"
                break;
            }
                
            case 'DEFAULT': {  
                setTitleBar( 'top-titlebar-repo-text', ' ' );
                setTitleBar( 'top-titlebar-branch-text', ' ' );
                setStatusBar(' ');

                break;
            }
                
            case 'NO_FILES_TO_COMMIT': {  
                setTitleBar( 'top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]) );
                setTitleBar( 'top-titlebar-branch-text', '<u>' + currentBranch + '</u>' );
                setStatusBar( fileStatusString( status_data));
                
                // Don't show if merge commit (exists in more than two local branches)
                let HEADisMergeCommit = await gitIsMergeCommit('HEAD');
                if (HEADisMergeCommit) {
                    // Here if contained in 1 branch ( <2 branches)
                    //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'hidden' 
                    queueVisibility.bottom_titlebar_revert_icon = 'hidden';
                }else{
                    //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'visible' 
                    queueVisibility.bottom_titlebar_revert_icon = 'visible';
                }
                
                
                // If not correct mode, fix :
                if (status_data.changedFiles){
                    await _setMode('UNKNOWN');
                }
                break;
            }
                
            case 'CHANGED_FILES': {  
             
                try{
                    setTitleBar( 'top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]) );
                    setTitleBar( 'top-titlebar-branch-text', '<u>' + currentBranch + '</u>' );
                    setStatusBar( fileStatusString( status_data));            
                }catch(err){
                    console.log('update --  case "CHANGED_FILES" caught error');
                    _setMode('UNKNOWN');
                }
                //log(`_update took ${ performance.now() - startTime} ms (at CHANGED_FILES)`); 
                return   

                break;
            }
                
            case 'CHANGED_FILES_TEXT_ENTERED': {  
                setTitleBar( 'top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]) );
                setTitleBar( 'top-titlebar-branch-text', '<u>' + currentBranch + '</u>' );
                setStatusBar( fileStatusString( status_data));
                // If not correct mode, fix :
                if (!status_data.changedFiles){
                    _setMode('UNKNOWN');
                }
                break;
            }
                
            case 'HISTORY': {  

                let status;
            
                try{
                    status_data = await gitShowHistorical();
                }catch(err){
                    console.log('fileStatus -- caught error');
                    console.log(err);
                }
                console.log(status);
            
            
                //writeMessage( localState.historyString, false);
                textOutput.value = localState.historyString;
                writeTextOutput( textOutput);
            
                setTitleBar( 'top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]) );
                setTitleBar( 'top-titlebar-branch-text', '<u>' + currentBranch + '</u>' );
                setStatusBar( fileStatusString( status_data));
                
                break;
            }
                
            case 'SETTINGS': {  
                setTitleBar( 'top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]) );
                setTitleBar( 'top-titlebar-branch-text', '<u>' + currentBranch + '</u>' );
                try{
                    setStatusBar( fileStatusString( status_data));
                 }catch(err){
                    await _setMode('UNKNOWN');
                    setStatusBar(' ');
                    setTitleBar( 'top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]) );
                    setStatusBar( fileStatusString( status_data));
                }
                
                break;
            }
            
                            
            case 'CONFLICT': {  
                setTitleBar( 'top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]) );
                setTitleBar( 'top-titlebar-branch-text', '<u>' + currentBranch + '</u>' ); 
                setStatusBar( fileStatusString( status_data)); 

                //console.log('_update -- CONFLICT mode');
                //console.log(status);

                break;
            }
            
            default: {
                console.log('run_timer - WARNING : NO MATCHING MODE WAS FOUND TO INPUT = ' + modeName);
            }
        }    
    // return
    
        // Fix visibility for queued buttons (TODO: add more buttons using this concept)
        document.getElementById('bottom-titlebar-revert-icon').style.visibility = queueVisibility.bottom_titlebar_revert_icon;
    
        //log(`_update took ${ performance.now() - startTime} ms (at END)`); 
        return true


};
const warnedMissingGitLfsRepos = new Set();

function getGitLfsInstallInstructions() {
    if (process.platform === 'darwin') {
        return 'Install Git LFS with Homebrew:<br>&nbsp;&nbsp;<code>brew install git-lfs</code><br><br>Or download the installer from https://git-lfs.com<br><br>Then run:<br>&nbsp;&nbsp;<code>git lfs install</code><br>&nbsp;&nbsp;<code>git lfs pull</code>';
    } else if (process.platform === 'win32') {
        return 'Git for Windows bundles Git LFS by default.<br>Reinstall or update Git for Windows with the "Git LFS" option checked, then run:<br>&nbsp;&nbsp;<code>git lfs pull</code>';
    }
    return 'Install Git LFS with your package manager (e.g.):<br>&nbsp;&nbsp;<code>sudo apt install git-lfs</code><br><br>Then run:<br>&nbsp;&nbsp;<code>git lfs install</code><br>&nbsp;&nbsp;<code>git lfs pull</code>';
}

function showGitLfsMissingAlert() {
    displayLongAlert('Git LFS Not Installed', 'This repository uses Git LFS, but <code>git-lfs</code> is not installed on your system.<br><br>' + getGitLfsInstallInstructions(), 'warning');
}

let lastRenderedLfsKey = '';
const lfsPullInProgressRepos = new Set();

/**
 * Automatically pulls Git LFS objects once when git-lfs transitions from
 * missing to installed for a repository (e.g. repo was cloned/opened before
 * git-lfs was installed, leaving ~130-byte pointer files in the working tree).
 */
async function autoPullLfsIfNewlyInstalled(repo) {
    if (!repo || !repo.localFolder || !repo.lfsPullNeeded) return;
    const localFolder = repo.localFolder;
    if (lfsPullInProgressRepos.has(localFolder)) return;

    // Clear flag immediately and guard with in-memory Set so concurrent mode
    // refreshes or a failed pull cannot trigger an infinite retry loop.
    lfsPullInProgressRepos.add(localFolder);
    repo.lfsPullNeeded = false;
    saveSettings();

    try {
        try {
            // Ensure LFS smudge/clean filters are configured in this repo
            await simpleGit(localFolder).raw(['lfs', 'install', '--local']);
        } catch (installErr) {
            console.warn('git lfs install --local warning:', installErr);
        }
        await simpleGit(localFolder).raw(['lfs', 'pull']);
        console.log('Auto-pulled Git LFS files for', localFolder);
        if (typeof updateChangedListWindow === 'function') {
            await updateChangedListWindow();
        }
    } catch (err) {
        console.warn('Auto git lfs pull failed:', err);
        displayLongAlert(
            'Git LFS Pull Failed',
            'Git LFS is now installed, but automatic <code>git lfs pull</code> failed:<br><br><code>' +
            String(err && err.message ? err.message : err) + '</code>',
            'warning'
        );
    } finally {
        lfsPullInProgressRepos.delete(localFolder);
    }
}

async function updateLfsBadge() {
    const badgeEl = document.getElementById('top-titlebar-lfs-badge');
    if (!badgeEl) return;

    if (!state || !state.repos || state.repoNumber < 0 || !state.repos[state.repoNumber]) {
        badgeEl.style.display = 'none';
        lastRenderedLfsKey = 'none';
        localState.lfsMissing = false;
        return;
    }

    const repo = state.repos[state.repoNumber];
    const localFolder = repo.localFolder;
    const sshKey = repo.sshKey || '';
    if (!localFolder) {
        badgeEl.style.display = 'none';
        lastRenderedLfsKey = 'none';
        localState.lfsMissing = false;
        return;
    }

    let hasLfs = false;
    try {
        const { hasLfsRule } = require('./lib/gitattributesHelper.js');
        if (localFolder.startsWith('ssh:')) {
            if (await fs_existsSync(localFolder + '/.gitattributes', sshKey)) {
                const tempAttr = await sshGet(localFolder, '.gitattributes');
                hasLfs = hasLfsRule(fs.readFileSync(tempAttr, 'utf8'));
            }
        } else {
            const gitattributesPath = path.join(localFolder, '.gitattributes');
            if (fs.existsSync(gitattributesPath)) {
                hasLfs = hasLfsRule(fs.readFileSync(gitattributesPath, 'utf8'));
            }
        }
    } catch (e) {
        hasLfs = false;
    }

    if (!hasLfs) {
        badgeEl.style.display = 'none';
        lastRenderedLfsKey = localFolder + ':off';
        localState.lfsMissing = false;
        return;
    }

    let lfsInstalled = false;
    try {
        const ver = await simpleGit(localFolder).raw(['lfs', 'version']);
        lfsInstalled = Boolean(ver && String(ver).trim());
    } catch (e) {
        lfsInstalled = false;
    }

    localState.lfsMissing = !lfsInstalled;
    // Persist when git-lfs is missing so we only auto-run `git lfs pull` after
    // observing a missing -> installed transition (never on routine pulls).
    if (!lfsInstalled) {
        if (!repo.lfsPullNeeded) {
            repo.lfsPullNeeded = true;
            saveSettings();
        }
    } else if (repo.lfsPullNeeded) {
        autoPullLfsIfNewlyInstalled(repo);
    }
    const renderKey = `${localFolder}:${lfsInstalled ? 'ok' : 'missing'}`;
    if (lastRenderedLfsKey === renderKey && badgeEl.style.display === 'inline-block') {
        return;
    }
    lastRenderedLfsKey = renderKey;

    badgeEl.classList.toggle('top-titlebar-lfs-warning', !lfsInstalled);
    badgeEl.setAttribute('data-tooltip', lfsInstalled
        ? 'Git LFS is enabled for this repository'
        : 'Git LFS is enabled, but git-lfs is not installed');
    badgeEl.innerHTML = '<svg width="26" height="15" viewBox="0 0 26 15" xmlns="http://www.w3.org/2000/svg"><rect x="0.5" y="0.5" width="25" height="14" rx="3"/><text x="13" y="10.5" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="600" letter-spacing="0.3">LFS</text></svg>';
    badgeEl.style.display = 'inline-block';
}

async function checkMissingGitLfsForCurrentRepo() {
    if (!state || !state.repos || state.repoNumber < 0 || !state.repos[state.repoNumber]) return;
    const localFolder = state.repos[state.repoNumber].localFolder;
    if (!localFolder || localFolder.startsWith('ssh:') || warnedMissingGitLfsRepos.has(localFolder)) return;

    try {
        const { hasLfsRule } = require('./lib/gitattributesHelper.js');
        const gitattributesPath = path.join(localFolder, '.gitattributes');
        if (!fs.existsSync(gitattributesPath)) return;
        const content = fs.readFileSync(gitattributesPath, 'utf8');
        if (!hasLfsRule(content)) return;

        let lfsInstalled = false;
        try {
            const ver = await simpleGit(localFolder).raw(['lfs', 'version']);
            lfsInstalled = Boolean(ver && String(ver).trim());
        } catch (e) {
            lfsInstalled = false;
        }
        if (lfsInstalled) return;

        warnedMissingGitLfsRepos.add(localFolder);
        showGitLfsMissingAlert();
    } catch (e) {
        // Ignore filesystem errors
    }
}

async function _setMode( inputModeName){
 /* Called from the following :
 * 
 * 'UNKNOWN':                       (let _setMode determine mode by itself)
 * 'DEFAULT':                       _mainLoop, repoClicked, branchClicked, downArrowClicked, upArrowClicked  (used for empty repo list)
 * 'NO_FILES_TO_COMMIT' :           _mainLoop
 * 'CHANGED_FILES':                 _mainLoop, messageKeyUpEvent
 * 'CHANGED_FILES_TEXT_ENTERED' :   messageKeyUpEvent
 * 'HISTORY':                       downArrowClicked, upArrowClicked
 * 'SETTINGS':
 * 'CONFLICT'
 * 
 */
    var newModeName;
    
    let currentMode = await getMode();
    console.log('setMode = ' + inputModeName + ' ( from current mode = ' + currentMode + ')');
    
    // Overrid Mode if Settings Window open
    if (localState.setting){
        inputModeName = 'SETTINGS';
    } else {
        updateLfsBadge();
        checkMissingGitLfsForCurrentRepo();
    }
    
    var HEAD_title;    
    var HEAD_refs;
           
    // Get current message
    var history;
    try{              
        await simpleGit(state.repos[state.repoNumber].localFolder).log( {'-1': null, 'multiLine': null}, onCurrentMessage);
        function onCurrentMessage(err, result){
            // result.latest has following fields :  hash, date, message, body, refs, author_email, author_name
            let subject = result.latest.message || '';
            let body = (result.latest.body || '').trim();
            HEAD_title = body ? (subject + '\n\n' + body) : subject;
            HEAD_short_title = subject.substr(0,60);
            if (subject.length > 60){
                HEAD_short_title = HEAD_short_title + '...';
            }
            HEAD_refs = result.latest.refs;
            } 
            
    }catch(err){        
        console.log(err);
    }
    
    // Hide amend checkobx (below they will be visibible for certain cases)
    document.getElementById('amend_commit_div').style.visibility='hidden';   
    
    // Hide modify message text  (below they will be visibible for certain cases)
    document.getElementById('edit_commit_text_div').style.visibility = 'hidden'; 
           
   // Amend mode
    document.getElementById('amend_commit_checkbox').checked = false    

    
    switch(inputModeName) {  
              
        //
        // UNKNOWN - DETERMINE MODE
        //      
        case 'UNKNOWN': {
                // Fallback guess
                newModeName = 'DEFAULT';  // Best guess so far -- need something else than UNKNOWN to stop infinit recursion
                
                // Reset some localState variables (and let the found mode correct)
                let copyOfLocalState = localState;  // Backup localState
                localState.historyNumber = -1;      // Guess that not in history browsing mode
                
                // Clean values that destroy working-out mode
                if (currentMode == 'HISTORY'){
                    let draft = getRepoDraftMessage();
                    textOutput.value = draft;
                    if (HEAD_title !== undefined && HEAD_title.trim().length > 0) {
                        textOutput.placeholder = HEAD_title;
                    } else {
                        textOutput.placeholder = "No previous commits";
                    }
                    textOutput.readOnly = false;
                    writeTextOutput(textOutput);
                    localState.historyString = "";
                    localState.historyHash = "";
                }

                // Sources used to determinine mode
                let messageLength = readMessage().length;
                let numberOfRepos = state.repos.length;
                let historyNumberPointer = localState.historyNumber;
                let status_data = []; 
                status_data.changedFiles = false;
                
                // Populate  status_data
                try{
                    status_data = await gitStatus();
                    //console.log(' status_data, localState.historyNumber, messageLength, numberOfRepos, historyNumberPointer ');
                }catch(err){
                    status_data.changedFiles = false;  // No changed files, if status fails (probably because no repos)
                }
       
                // DEFAULT
                if ( numberOfRepos == 0 ){ 
                    newModeName = 'DEFAULT';  
                    _setMode( newModeName);
                    break;
                }    
                   
                // CONFLICT
                if (status_data.conflicted.length > 0){ 
                    newModeName = 'CONFLICT';  
                    _setMode( newModeName);
                    break;
                }     
 
                // NO_FILES_TO_COMMIT
                try{
                    if ( ( numberOfRepos > 0 ) && ( status_data.changedFiles  == false) ){  
                        newModeName = 'NO_FILES_TO_COMMIT'; 
                        await _setMode( newModeName);
                        break;
                    }
                }catch(err){
                    console.log('_setMode --  case "CHANGED_FILES" caught error');
                }          
                 
                     
                // CHANGED_FILES 
                // CHANGED_FILES_TEXT_ENTERED
                if ( status_data.changedFiles== true){   
                    if ( messageLength  > 0 ) { newModeName = 'CHANGED_FILES_TEXT_ENTERED' }
                    if ( messageLength == 0 ) { newModeName = 'CHANGED_FILES' } 
                    await _setMode( newModeName);
                }   
                
                break;
            }
                
        //
        // KNOWN MODE - UPDATE display state
        //            
        // - Store button -- enabled/disabled  Store/Checkout
        // - Message      -- placeholder/writeable/
        // 
        // all following
        case 'DEFAULT': {
            //if (currentMode ==  'DEFAULT') { return};
            newModeName = 'DEFAULT';
            setButtonText();// Set button
            document.getElementById('store-button').disabled = true;
            textOutput.value = "";
            textOutput.placeholder = "Get started by " + os.EOL 
               + "- dropping a folder onto this window, or " + os.EOL 
               + "- cloning a repository (settings, lower right corner)";    
            textOutput.readOnly = true;
            writeTextOutput(textOutput);
            
            setTitleBar( 'top-titlebar-repo-text', ''  );
            setTitleBar( 'top-titlebar-branch-text', '' );
            break;
        }
            
        case 'NO_FILES_TO_COMMIT': {
            // set by _mainLoop
            
            newModeName = 'NO_FILES_TO_COMMIT';
            if (HEAD_title !== undefined && HEAD_title.trim().length > 0) {
                textOutput.placeholder = HEAD_title;
            } else {
                textOutput.placeholder = "No previous commits";
                document.getElementById('amend_commit_div').style.visibility = 'hidden';
            }
            textOutput.readOnly = false;

            if (window._msgAllowAction) {
                let draft = getRepoDraftMessage();
                textOutput.value = draft;
                writeTextOutput(textOutput);
            }

            // Store button should be disabled if no modified files to commit (unless amending)
            let isAmending = (document.getElementById('amend_commit_checkbox') && document.getElementById('amend_commit_checkbox').checked) || !window._msgAllowAction;
            if (!isAmending) {
                document.getElementById('store-button').disabled = true;
            } else {
                document.getElementById('store-button').disabled = false;
            }
            
            // Detached HEAD
            if (HEAD_refs ==  'HEAD' ){

                textOutput.value = "";
                textOutput.placeholder = 
                    'Checked out : "' + HEAD_short_title + '"' + os.EOL + os.EOL + 
                    "- You are in 'detached HEAD' state. You can look around and make experimental changes" + os.EOL + 
                    "- Storing modified files here is not recommended." + os.EOL + 
                    "  If you do, Pragma-git will guide you on how to discard / save changes";   
                     
                textOutput.readOnly = false;
                writeTextOutput(textOutput);
                    
                //return
            };
                
            if (newModeName ==  'NO_FILES_TO_COMMIT') { 
                // Hide amend  checkbox
                document.getElementById('amend_commit_div').style.visibility='hidden';    
                setButtonText();
                
                // Modify edit message text
                updateEditCommitTextDiv();
                return;
            };
            
            
            setButtonText();// Set button
            document.getElementById('store-button').disabled = true;
            textOutput.value = "";           
            textOutput.readOnly = false;
            writeTextOutput(textOutput);
            break;
        }
            
        case 'CHANGED_FILES': { 
            // set by _mainLoop
            newModeName = 'CHANGED_FILES';

            if (HEAD_title !== undefined && HEAD_title.trim().length > 0) {
                textOutput.placeholder = HEAD_title;
            } else {
                textOutput.placeholder = "No previous commits";
            }  
                
            // Detached HEAD
            if (HEAD_refs ==  'HEAD' ){
                 textOutput.placeholder = 
                    'Detached HEAD : "' + HEAD_short_title + '"' + os.EOL + os.EOL + 
                    "- is MODIFIED!  You have two options : " + os.EOL + 
                    "- 1) click modified-files counters, and 'Restore All' (avoid problems)" + os.EOL + 
                    "- 2) type description here, and press Store (solve problems later)";                 
            }else{
                // Show git amend checkbox in message-area
                adjustMessageOverlayOffset();
                document.getElementById('amend_commit_div').style.visibility='visible';    
                
                // Enable Store button if clicked to amend
                if ( document.getElementById('amend_commit_checkbox').checked == true){
                    document.getElementById('store-button').disabled = false;  
                }
            }
                

            // Alternative message if no previous commit
            if (HEAD_title == undefined){
                textOutput.placeholder = "No previous commits";
            }
            setButtonText();// Set button
            document.getElementById('store-button').disabled = true;
            let currentMsg = readMessage();
            if (currentMsg && currentMsg.trim().length > 0) {
                textOutput.value = currentMsg;
                textOutput.readOnly = false;
                writeTextOutput(textOutput);
                await _setMode('CHANGED_FILES_TEXT_ENTERED');
                return;
            }
            let draft = getRepoDraftMessage();
            if (draft && draft.length > 0) {
                textOutput.value = draft;
                textOutput.readOnly = false;
                writeTextOutput(textOutput);
                await _setMode('CHANGED_FILES_TEXT_ENTERED');
                return;
            }
            textOutput.value = "";          
            textOutput.readOnly = false;
            writeTextOutput(textOutput);
            break;
        }
            
        case 'CHANGED_FILES_TEXT_ENTERED': {
            // set by messageKeyUpEvent
            console.log( readMessage() );
            newModeName = 'CHANGED_FILES_TEXT_ENTERED';
            if (currentMode ==  'CHANGED_FILES_TEXT_ENTERED') { 
                updateEditCommitTextDiv();
                return;
            };
            setButtonText();// Set button
            document.getElementById('store-button').disabled = false;  
            textOutput.value = readMessage();    
            textOutput.readOnly = false;
            // NOTE: Do not call writeTextOutput(textOutput); Reason : Characters may be lost -- better let browser window handle display self.
            updateEditCommitTextDiv();
            break;
        }
            
        case 'HISTORY': {
            // set by downArrowClicked and upArrowClicked
            newModeName = 'HISTORY';
            if (currentMode ==  'HISTORY') { return};
            document.getElementById("store-button").innerHTML="Checkout";// Set button
            document.getElementById('store-button').disabled = false;
            // Text not fixed
            textOutput.value = "";
            textOutput.placeholder = "";    
            textOutput.readOnly = true;
            writeTextOutput(textOutput);
            break;
        }
            
        case 'SETTINGS': {
            newModeName = 'SETTINGS';
            if (currentMode ==  'SETTINGS') { return};
            setButtonText();// Set button
            document.getElementById('store-button').disabled = true;
            textOutput.value = "";
            textOutput.placeholder = 
                "You are in settings mode." + os.EOL + 
                "- Close settings window to work";    
            textOutput.readOnly = true;
            writeTextOutput(textOutput);
            break;
        }
            
        case 'CONFLICT': {
            newModeName = 'CONFLICT';
            if (currentMode ==  'CONFLICT') {
                document.getElementById('store-button').disabled = true;
                return
            };
            setButtonText();// Set button
            //document.getElementById('store-button').disabled = true;
            //textOutput.value = "";
            //textOutput.placeholder = 
                //"There is a file conflict to resolve" + os.EOL + 
                //"- Click the message 'Conflicts ... ' (in status-bar below) " + os.EOL + 
                //"- Write a message, and press Store when done";    
            //textOutput.readOnly = true;
            //writeTextOutput(textOutput);
            break;
        }
        
        default: {
            console.log('setMode - WARNING : NO MATCHING MODE WAS FOUND TO INPUT = ' + inputModeName);
        }    
    }
        
    console.log('setMode result : setMode = ' + newModeName + ' ( from current mode )= ' + currentMode + ')');
      
    // Remember mode
    localState.mode = newModeName;
    
    //writeTextOutput(textOutput); 
    
    // Show
    await _update()
    
    // Depending on mode: during _update(), text may have been entered (textOutput.value is changed).
    let newMessage = readMessage() ;
    if ( textOutput.value !== newMessage){
        textOutput.value = newMessage;
    }
    writeTextOutput(textOutput);  
    
    // Log when changed
    if (newModeName !== currentMode){
        pragmaLog('_setMode = ' + await getMode() + ' ( from current mode = ' + currentMode + ')' );
    }
    
    updateEditCommitTextDiv();

    return newModeName;  // In case I want to use it with return variable
}

var pragmaMergeOpenWindows = new Map(); // Map filePath -> nw.Window for direct editor instances
var pragmaMergeOpenMeta = new Map();    // Map filePath -> { filePath, root, mode }
var pragmaMergeCloseCallbacks = new Map(); // Map filePath -> Set<Function>

function registerPragmaMergeCloseCallback(filePath, callback) {
    if (!filePath || typeof callback !== 'function') return;
    if (!pragmaMergeCloseCallbacks.has(filePath)) {
        pragmaMergeCloseCallbacks.set(filePath, new Set());
    }
    pragmaMergeCloseCallbacks.get(filePath).add(callback);
}

function getOpenPragmaMergeFilesForRepo(repoRoot) {
    let cleanTarget = (repoRoot || '').replace(/\/+$/, '');
    let results = [];
    for (let [filePath, meta] of pragmaMergeOpenMeta.entries()) {
        let w = pragmaMergeOpenWindows.get(filePath);
        if (!w) {
            pragmaMergeOpenMeta.delete(filePath);
            continue;
        }
        try {
            if (w.window && w.window.closed) {
                pragmaMergeOpenWindows.delete(filePath);
                pragmaMergeOpenMeta.delete(filePath);
                continue;
            }
        } catch (e) {
            pragmaMergeOpenWindows.delete(filePath);
            pragmaMergeOpenMeta.delete(filePath);
            continue;
        }
        let cleanMetaRoot = (meta && meta.root ? meta.root : '').replace(/\/+$/, '');
        if (cleanTarget && cleanMetaRoot === cleanTarget) {
            results.push({ ...meta });
        }
    }
    return results;
}
global.registerPragmaMergeCloseCallback = registerPragmaMergeCloseCallback;
global.getOpenPragmaMergeFilesForRepo = getOpenPragmaMergeFilesForRepo;

function getSensibleMergeWindowSize(defaultWidth, defaultHeight, panes = 2) {
    let idealWidth = defaultWidth;
    let idealHeight = defaultHeight;
    let winSettings = null;
    if (state.pragmaMerge) {
        if (panes === 1 && state.pragmaMerge.windowSinglePane) {
            winSettings = state.pragmaMerge.windowSinglePane;
        } else if (panes > 1 && state.pragmaMerge.windowMultiPane) {
            winSettings = state.pragmaMerge.windowMultiPane;
        } else if (state.pragmaMerge.window) {
            winSettings = state.pragmaMerge.window;
        }
    }
    if (winSettings) {
        if (typeof winSettings.width === 'number' && winSettings.width > 200) {
            idealWidth = winSettings.width;
        }
        if (typeof winSettings.height === 'number' && winSettings.height > 200) {
            idealHeight = winSettings.height;
        }
    }
    return getSensibleWindowSize(idealWidth, idealHeight);
}

function updatePragmaMergeWindowSize(win, panes = 2) {
    if (!win) return;
    try {
        let w = typeof win.width === 'number' ? win.width : (win.window && win.window.outerWidth);
        let h = typeof win.height === 'number' ? win.height : (win.window && win.window.outerHeight);
        if (typeof w === 'number' && typeof h === 'number' && w > 200 && h > 200) {
            if (!state.pragmaMerge) {
                state.pragmaMerge = {};
            }
            if (panes === 1) {
                if (!state.pragmaMerge.windowSinglePane) {
                    state.pragmaMerge.windowSinglePane = {};
                }
                state.pragmaMerge.windowSinglePane.width = w;
                state.pragmaMerge.windowSinglePane.height = h;
            } else {
                if (!state.pragmaMerge.windowMultiPane) {
                    state.pragmaMerge.windowMultiPane = {};
                }
                state.pragmaMerge.windowMultiPane.width = w;
                state.pragmaMerge.windowMultiPane.height = h;
                // Keep backward-compatible state.pragmaMerge.window updated
                if (!state.pragmaMerge.window) {
                    state.pragmaMerge.window = {};
                }
                state.pragmaMerge.window.width = w;
                state.pragmaMerge.window.height = h;
            }
            saveSettings();
        }
    } catch (e) {
        console.warn('Failed to update pragmaMerge window size', e);
    }
}
global.updatePragmaMergeWindowSize = updatePragmaMergeWindowSize;

function openPragmaMergeDirect(filePath, mode = '--rw', options = {}) {
    if (options && typeof options.onClosed === 'function') {
        registerPragmaMergeCloseCallback(filePath, options.onClosed);
    }

    // Check if window already open for this exact filePath
    if (pragmaMergeOpenWindows.has(filePath)) {
        let existingWin = pragmaMergeOpenWindows.get(filePath);
        try {
            if (!existingWin.window || !existingWin.window.closed) {
                existingWin.focus();
                return existingWin;
            }
            pragmaMergeOpenWindows.delete(filePath);
            pragmaMergeOpenMeta.delete(filePath);
        } catch (e) {
            pragmaMergeOpenWindows.delete(filePath);
            pragmaMergeOpenMeta.delete(filePath);
        }
    }

    let fileName = path.basename(filePath);
    let title = `File = ${fileName}`;
    let mergeSize = getSensibleMergeWindowSize(1200, 850, 1);
    let rootFolder = options.root || (state.repos && state.repos[state.repoNumber] ? state.repos[state.repoNumber].localFolder : '');

    let query = `?first=${encodeURIComponent(filePath)}&second=--edit&third=${encodeURIComponent(mode)}&root=${encodeURIComponent(rootFolder)}`;
    let url = `merge/pragma-merge.html${query}`;

    // Cascade offset if multiple merge/editor windows are open
    let openCount = pragmaMergeOpenWindows.size;
    let windowOptions = {
        show: false,
        width: mergeSize.width,
        height: mergeSize.height,
        title: title
    };

    if (openCount > 0) {
        let offset = (openCount * 25) % 200;
        let screenW = (window.screen && window.screen.availWidth) ? window.screen.availWidth : 1400;
        let screenH = (window.screen && window.screen.availHeight) ? window.screen.availHeight : 900;
        windowOptions.x = Math.min(100 + offset, screenW - mergeSize.width - 20);
        windowOptions.y = Math.min(100 + offset, screenH - mergeSize.height - 20);
    } else {
        windowOptions.position = 'center';
    }

    gui.Window.open(url, windowOptions, (win) => {
        pragmaMergeOpenWindows.set(filePath, win);
        pragmaMergeOpenMeta.set(filePath, { filePath, root: rootFolder, mode });

        win.on('loaded', () => {
            pragmaMergeOpenWindows.set(filePath, win);
            pragmaMergeOpenMeta.set(filePath, { filePath, root: rootFolder, mode });
            if (!merge_win) {
                merge_win = win;
            }
            updateWindowMenu();
            showWindow(win);

            win.on('resize', function() {
                updatePragmaMergeWindowSize(win, 1);
            });

            win.on('close', function() {
                updatePragmaMergeWindowSize(win, 1);
                pragmaMergeOpenWindows.delete(filePath);
                pragmaMergeOpenMeta.delete(filePath);
                let closeSet = pragmaMergeCloseCallbacks.get(filePath);
                pragmaMergeCloseCallbacks.delete(filePath);
                if (closeSet) {
                    for (let cb of closeSet) {
                        try { cb(filePath); } catch (e) {}
                    }
                }
                if (merge_win === win) {
                    let remaining = Array.from(pragmaMergeOpenWindows.values());
                    merge_win = remaining.length > 0 ? remaining[remaining.length - 1] : undefined;
                }
                fixNwjsBug7973(win);
                updateWindowMenu();
            });
        });
    });
}
global.openPragmaMergeDirect = openPragmaMergeDirect;

function startPragmaMerge(sessionId, sessionDir){
    
    let title = "Pragma-merge";
    let panes = 2;
    if (sessionDir && fs.existsSync(sessionDir)) {
        try {
            let secondParam = fs.readFileSync(path.join(sessionDir, 'second'), 'utf8').trim();
            if (secondParam === '--edit') {
                panes = 1;
            }
        } catch (e) {}
    }
    let defaultWidth = panes === 1 ? 1200 : 2000;
    let defaultHeight = panes === 1 ? 850 : 1150;
    let mergeSize = getSensibleMergeWindowSize(defaultWidth, defaultHeight, panes);
    let url = 'merge/pragma-merge.html';
    if (sessionId && sessionDir) {
        url += `?sessionId=${encodeURIComponent(sessionId)}&sessionDir=${encodeURIComponent(sessionDir)}`;
    }
    
    let windowOptions = {
        position: 'center',
        show: false,
        width: mergeSize.width,
        height: mergeSize.height,
        title: title
    };

    // If a session ID is provided, allow distinct window cascading and tracking
    if (sessionId) {
        windowOptions.id = `mergeWindow_${sessionId}`;
        let count = pragmaMergeOpenWindows.size;
        let offset = (count * 25) % 200;
        let screenW = (window.screen && window.screen.availWidth) || 1440;
        let screenH = (window.screen && window.screen.availHeight) || 900;
        windowOptions.x = Math.min(80 + offset, screenW - mergeSize.width - 20);
        windowOptions.y = Math.min(80 + offset, screenH - mergeSize.height - 20);
    } else {
        windowOptions.id = 'mergeWindowId';
    }

    gui.Window.open(url, windowOptions,
            win=>win.on('loaded', () => {
                
                if (sessionId) {
                    pragmaMergeOpenWindows.set(sessionId, win);
                }
                if (!merge_win) {
                    merge_win = win;
                }
      			updateWindowMenu(title, 'merge_win');
                showWindow(win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                
                win.on('resize', function() {
                    let activePanes = panes;
                    try {
                        let iframeEl = win.window && win.window.document && win.window.document.getElementById('iframe');
                        let iframeWin = iframeEl && iframeEl.contentWindow;
                        if (iframeWin && typeof iframeWin.getMode === 'function') {
                            activePanes = iframeWin.getMode() === 'EDITOR' ? 1 : 2;
                        }
                    } catch (e) {}
                    updatePragmaMergeWindowSize(win, activePanes);
                });

                win.on('close', async function() { 
                    let activePanes = panes;
                    try {
                        let iframeEl = win.window && win.window.document && win.window.document.getElementById('iframe');
                        let iframeWin = iframeEl && iframeEl.contentWindow;
                        if (iframeWin && typeof iframeWin.getMode === 'function') {
                            activePanes = iframeWin.getMode() === 'EDITOR' ? 1 : 2;
                        }
                    } catch (e) {}
                    updatePragmaMergeWindowSize(win, activePanes);
                    try {
                        let iframeEl = win.window && win.window.document && win.window.document.getElementById('iframe');
                        let iframeWin = iframeEl && iframeEl.contentWindow;
                        if (iframeWin && !iframeWin.CLOSED && typeof iframeWin.closeWindowNicely === 'function') {
                            await iframeWin.closeWindowNicely(iframeWin.SAVED ? 0 : 1);
                        }
                    } catch (e) {}
                    if (sessionDir) {
                        rmLocalFile(path.join(sessionDir, 'pragma-merge-running'));
                    }
                    if (sessionId) {
                        pragmaMergeOpenWindows.delete(sessionId);
                        activeMergeSessions.delete(sessionId);
                    }
                    if (merge_win === win) {
                        let remaining = Array.from(pragmaMergeOpenWindows.values());
                        merge_win = remaining.length > 0 ? remaining[remaining.length - 1] : undefined;
                    }
                    fixNwjsBug7973( win);
                    updateWindowMenu();
                    
                    let folder = global.state.repos[global.state.repoNumber].localFolder;
                    if ( folder.startsWith('ssh:') ){
                        await sshClosePragmaMerge(folder, sessionId || '');
                    }
                    
                } );
            } )
    ); 
    

}
function startPragmaAskPass(){
     console.log('askpass');
         
    let title = "Password";
    gui.Window.open('askpass/askpass.html#/new_page', { 
            id: 'askpassWindowId',
            position: 'center',
            show: false,
            width: 300,
            height: 400,
            title: title,
            show: false
        },
            win=>win.on('loaded', () => {       
                // If Settings window is open, center askpass window directly over it
                try {
                    if (localState.settings && settings_win) {
                        let winW = (win.width && win.width > 0) ? win.width : 300;
                        let winH = (win.height && win.height > 0) ? win.height : 400;
                        let posX = Math.round(settings_win.x + (settings_win.width - winW) / 2);
                        let posY = Math.round(settings_win.y + (settings_win.height - winH) / 2);
                        if (!isNaN(posX) && !isNaN(posY)) {
                            win.moveTo(Math.max(0, posX), Math.max(0, posY));
                        }
                    }
                } catch (e) {
                    console.log('Failed positioning askpass window over Settings window:', e);
                }

                showWindow(win); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                
                win.on('close', function() { 
                    fixNwjsBug7973( win);
                    } 
                );
            })
    ); 
  
}


// Git commands

function simpleGitLog(pwd) {  // Use as with simpleGit, but this one auto-logs through pragmaLog
    
    
    gitCounter = gitCounter + 1;
    
    pragmaLog( ' ');
    //pragmaLog('   REPOSITORY : ' + pwd + ''); 
    //pragmaLog( 'line = ' + global.__line); 
    //pragmaLog( '   CODE       : ' + stackInfoSimpleGitLogger() ); 
    pragmaLog( `   CODE[${gitCounter}]    : ' ${stackInfoSimpleGitLogger()}' `); 
     
    
    if (state.debug){
        GIT_TRACE = 1
        GIT_TRACE_REFS = 1 
        GIT_CURL_VERBOSE = 1 
        return simpleGit(pwd)
            .env({ ...process.env, GIT_TRACE, GIT_TRACE_REFS, GIT_CURL_VERBOSE })
            .outputHandler( sendGitOutputToFile(gitCounter) );  
    }else{
        return simpleGit(pwd)
            .outputHandler( sendGitOutputToFile( gitCounter) );
    }
    
                
    // Log line number of calling function
    function stackInfoSimpleGitLogger(){
        //let stack = global.__stack;
        
        var orig = Error.prepareStackTrace;
        Error.prepareStackTrace = function(_, stack){ return stack; };
        var err = new Error;
        Error.captureStackTrace(err, arguments.callee);
        var stack = err.stack;
        
        
        
        let i = 0;
        while ( ! stack[i].getFunctionName().includes('simpleGitLog')  && ( i < stack.length - 1)) {
            i++;
        }
        
        if ( i > ( stack.length - 2 ) ){
                return 'error in line number from stack trace';
        }else{
            let stackItem = stack[ i + 1 ]; // Stack level that called simpleGitLog 
            
            let file = stackItem.getFileName().split('/');
            let fileName = file[file.length-1];
            
            let line = stackItem.getLineNumber();
            let funcName = stackItem.getFunctionName();
            
            return funcName + '/' + fileName + '  line ' + line;
        }
        
    }


} 

async function gitIsInstalled(){
    var isInstalled = false;
    
    try{
		await simpleGitDefault().raw([ 'version'], test );  // Force to run locally (not on ssh-server)
	}catch(err){
		state.git = isInstalled;
		showGitNotInstalledDialog( err) 
		return isInstalled;
	}
    
    function test(err, result){ 
        console.log(result); 
        resultMessage = result;
        
        if (err == undefined){
            isInstalled = true;
            localState.gitVersion = result
        }
        
    };
    
    function showGitNotInstalledDialog( err){
        
        // XCode license (Get here if Xcode, implying git is installed but license not agreed on yet)
        if ( err.toString().includes('Xcode') ){
            pragmaLog('show external dialog for Xcode error ' );
            displayLongAlert('Failed testing git', err, 'error'); 
            state.git = isInstalled;
            return isInstalled
        }
        
        // General error
		pragmaLog('show modal dialog = gitNotInstalledAlert' );
        document.getElementById('gitNotInstalledAlert').showModal();		
	} 

    state.git = isInstalled;

    // Alert dialog if not installed
    if ( !isInstalled){
        showGitNotInstalledDialog()
        return isInstalled
    }
    
    return isInstalled;

}
async function gitDefineBuiltInTools(){
    // Command git config --global --replace-all  include.path ~/.Pragma-git/pragma-git-config .*pragma-git.*
    // where the include files are named "pragma-git-config_XXX" (XXX=mac,win, linux)
    // The paths are relative installed Pragma-git
    //
    // Installs pragma-merge, and askpass
    //
    // Note that the internal diff tool is called pragma-git from a user's perspective
    // but the name is really pragma-merge (but the user doesn't know about this, since pragma-merge is a built-in part of Pragma-git)
    //
    // 
    
    
    // Set up signalling folder  +  remove files that may interfere if left after a crash
    mkdir(SIGNALDIR); // In case it does not exist yet
    try{
        
    }catch(err){
        
    }
    rmLocalFile(MERGESIGNALFILE);       // rm 'pragma-merge-running'
    rmLocalFile(EXITMERGESIGNALFILE);   // rm 'exit-pragma-merge'
    
    rmLocalFile(ASKPASSIGNALFILE);     // rm 'pragma-askpass-running'
    rmLocalFile(EXITASKPASSIGNALFILE); // rm 'exit-pragma-askpass'
}
function configFilePath( folder = ''){    
    //
    // Get mac / win / linux config file
    // 
    // If development (DEV), create config file that overrides pragma-git merge and askpass paths to their correct locations
    // and keeps rest of config
    
    // Find config file
    let configfile = "";
    let isDev = false;
    
    
    // Find index in state.repos, for folder
    const repoNumber = util.findObjectIndex(state.repos, 'localFolder', folder)
    
    //
    // SSH
    //
    
    if ( folder.startsWith('ssh:') ){  // Function definition sets empty folder to '' -- this avoids crash from "undefined.startsWith" 
        // ssh-connection-pool.js expands leading $HOME/ on the remote shell, working uniformly across
        // Linux (/home/<user>), macOS (/Users/<user>), custom home paths, and ~/.ssh/config host aliases.
        return '$HOME/.Pragma-git/pragma-git-config-ssh';
    }
    
    
    //
    // NORMAL (NOT SSH)
    //   
    switch (process.platform) {
		
      case 'darwin': {
        configfile = GIT_CONFIG_FOLDER + pathsep + 'pragma-git-config_mac';
        
        // Special DEV
        if ( STARTDIR.startsWith('/Users') ){
            isDev = true;
        }
        
        break;
      }
      
      case 'linux': {
        configfile = GIT_CONFIG_FOLDER + pathsep + 'pragma-git-config_linux';
           
        // Special DEV
        if ( STARTDIR.startsWith('/home') ){
            isDev = true;
        }
        break;
      }
      
      case 'win32': {
        // Note : called win32 also for 64-bit  
        configfile = GIT_CONFIG_FOLDER + pathsep + 'pragma-git-config_win';
                   
        // Special DEV (detect launching via nw.exe or running from a user directory outside installed AppData\Local\Programs\Pragma-git)
        const execBase = path.basename(process.execPath || '').toLowerCase();
        const isNwLauncher = execBase === 'nw.exe' || execBase === 'nw';
        if ( isNwLauncher || (/^[a-zA-Z]:\\Users/i.test(STARTDIR) && !STARTDIR.toLowerCase().includes('appdata\\local\\programs\\pragma-git')) ){
            isDev = true;
        }
        break;
      }

    }    
    
    
    // If DEV, create extra file
    if (isDev) {
        // Create new DEV config file 
        const EOL = '\n';
        let devConfigFilePath = settingsDir + pathsep + 'pragma-git-config-dev';  // Config when running in DEV mode
        
        // New DEV config -- includeordinary config for this platform
        let configText = '';
        configText += '# DO NOT CHANGE -- Automatically generated file, changes will be overwritten!' + EOL;
        configText += '#' + EOL;
        configText += '# This file is created when you run "pragma-git" in development mode' + EOL;
        configText += '# The purpose is to get correct paths to helper programs (merge and askpass)' + EOL;
        configText += '#' + EOL;
        configText += '# NOTE: This file should not exist when a downloaded and installed pragma-git!' + EOL;
        configText += '' + EOL;
        
        // Override with DEV settings
        let configFileNormalized = configfile.replaceAll('\\','/');
        configText += '[include]' + EOL;
        configText += `    path = "${configFileNormalized}"` + EOL;  // Ordinary config for this platform (switch case above)
        configText += '' + EOL;
        
        configText += '[core]' + EOL;
        let askPassPathNormalized = `${STARTDIR}/pragma-askpass`.replaceAll('\\','/');
        configText += `    askpass = "${askPassPathNormalized}"` + EOL;
        configText += '' + EOL;
        
        configText += '[mergetool]' + EOL;
        configText += '    keepBackup = false' + EOL;
        configText += '' + EOL;
        
        configText += '[credential]' + EOL;
        configText += '    useHttpPath = true' + EOL;
        configText += '' + EOL;
        
        configText += '[mergetool "pragma-git"]' + EOL;
        let mergePathNormalized = `${STARTDIR}/pragma-merge`.replaceAll('\\','/');
        configText += `    cmd = "${mergePathNormalized}" $BASE $LOCAL $REMOTE $MERGED` + EOL;
        configText += '' + EOL;
        
        configText += '[difftool]' + EOL;
        configText += '    prompt = false' + EOL;
        configText += '' + EOL;
        
        configText += '[difftool "pragma-git"]' + EOL;
        configText += `    cmd = "${mergePathNormalized}" "$BASE" "$LOCAL" "$REMOTE" "$MERGED"` + EOL;
        
        fs.writeFileSync( devConfigFilePath, configText);
        
        configfile = devConfigFilePath;
    }
 
    // console.log('Config file = ' + configfile);
    // pragmaLog('Config file = ' + configfile);
      
    // Normalize backslashes to forward slashes for Git include.path compatibility on Windows
    return configfile.replaceAll('\\', '/');
}
async function gitStatus(){
    // Determine if changed files (from git status)
    let status_data = '' ;  
    let status_data2 = '';
    status_data.changedFiles = false;
    status_data.current = "";
    
    // Make safe for empty repos
    if (state.repos.length == 0){ return status_data}
    if (state.repoNumber > (state.repos.length -1) ){ return status_data}
    
    
    // Handle normal status of uncommited
    try{
        //console.log('gitStatus start promises');
        
        // Get untracked files
        const promise1 =  simpleGit( state.repos[state.repoNumber].localFolder).raw(  [ 'ls-files', '--others', '--exclude-standard' ], onLsFiles);
        function onLsFiles(err, result ){ 
            status_data2 = result; 
            //console.log('gitStatus promise1 done');
        }
            
        // Get tracked files
        const promise2 =simpleGit( state.repos[state.repoNumber].localFolder).status( [ '--untracked-files=no' ], onStatus);
        function onStatus(err, result ){  
            status_data = result; 
            //console.log('gitStatus promise2 done'); 
        }
        
        await Promise.allSettled( [ promise1, promise2]);
         
        
        if (status_data2.length == 0){
            status_data.not_added = [];
        }else{
            status_data.not_added = status_data2.split('\n');    // Make array of output from ls-files
            status_data.not_added.pop();                         // Remove last line which is empty
        }     
          
        // Reconcile: If a file is staged deleted in index, but physically exists on disk,
        // unstage the deletion (git reset HEAD -- file) so index and worktree are in sync
        if (status_data && status_data.deleted && status_data.deleted.length > 0) {
            let localFolder = state.repos[state.repoNumber].localFolder;
            if (localFolder && !localFolder.startsWith('ssh:')) {
                let reconciledAny = false;
                for (let delFile of status_data.deleted) {
                    try {
                        if (fs.existsSync(localFolder + pathsep + delFile)) {
                            await simpleGit(localFolder).raw(['reset', 'HEAD', '--', delFile]);
                            reconciledAny = true;
                        }
                    } catch (e) {}
                }
                if (reconciledAny) {
                    status_data = await simpleGit(localFolder).status(['--untracked-files=no']);
                    let refreshedUntracked = await simpleGit(localFolder).raw(['ls-files', '--others', '--exclude-standard']);
                    status_data2 = refreshedUntracked || '';
                    if (status_data2.length == 0) {
                        status_data.not_added = [];
                    } else {
                        status_data.not_added = status_data2.split('\n');
                        status_data.not_added.pop();
                    }
                }
            }
        }     
          
        // New files can be not_added (user created them) or created (git merge created them)
        status_data.changedFiles = ( 
            (status_data.modified.length 
            + status_data.not_added.length 
            + status_data.created.length
            + status_data.renamed.length 
            + status_data.deleted.length) > 0);
            
        status_data.current;  // Name of current branch

        

    }catch(err){
        console.log('Error in gitStatus()');
        console.log(err);
        
        // Substitute values, if status_data is unknown (because gitStatus fails with garbish out if not a repo)
        status_data = createEmptyGitStatus();
    }
 
    // return fields : 
    //      changedFiles (boolean) 
    //      modified, not_added, deleted (integers)
    //      conflicted; Array of files being in conflict (there is a conflict if length>0)
    
    //console.log('gitStatus done');
    return status_data;

    //
    // Internal functions
    //
        async function getUnTracked( ){
            let out;
            await simpleGit( state.repos[state.repoNumber].localFolder).raw(  [ 'ls-files', '--others', '--exclude-standard' ], onLsFiles);
            function onLsFiles(err, result ){ out = result; }

            return out;
        };
        function createEmptyGitStatus(){
            status_data = {};
            status_data.conflicted = [];
            status_data.modified = []; // zero length
            status_data.renamed = []; // zero length
            status_data.not_added = [];
            status_data.created = [];
            status_data.deleted = [];
            status_data.changedFiles = false;
            status_data.ahead = 0;
            status_data.behind = 0;
            return status_data;
        };

}
async function gitReadConfig(){
            
        let out = [];
        await simpleGit( state.repos[state.repoNumber].localFolder ).listConfig( onConfig)
        function onConfig(err, result ){  out = result; console.log(out);console.log(err)}
        
        return out;
}
async function gitShowHistorical(){

    
    let showStatus;
    let outputStatus = []; // Will build a struct on this
    
    // TODO : questionable if needed (3 lines)
    outputStatus.added = [];
    outputStatus.deleted = [];
    outputStatus.modified = [];
    
    outputStatus.files = [];
    
    // Set two commit hashes
    let hash2 = localState.historyHash;
    let hash = hash2 + '^1' + '..' + hash2; // Guess historical: compare first parent with current commit
    
    // If pinned commit.   Difference between pinned and current history point, shows change going forward in time
    if (localState.pinnedCommit !== ''){
           
        if ( await gitIsFirstCommitOldest( localState.pinnedCommit, localState.historyHash) ){
            hash = localState.pinnedCommit + '..' + localState.historyHash; // compare pinned with current commit 
            outputStatus.reversedOrder = false;
        }else {
            hash = localState.historyHash + '..' + localState.pinnedCommit; // Reverse order
            outputStatus.reversedOrder = true;
        }
        console.log('git diff --name-status --oneline ' + hash);
    }   

    // Generate file status data
    try{

        // Read diff
        await simpleGit(state.repos[state.repoNumber].localFolder).diff( ['--name-status','--oneline', hash], onWhatChanged);
        function onWhatChanged(err, result){ console.log(result); showStatus = result } 
        console.log('fileStatus -- hash = ' + hash);
        
        let splitLines = showStatus.split(/\r?\n/); 
        
        for (let i = 0; i < splitLines.length; i++) { 
            let line = splitLines[i];  // Example "M       listChanged.html"
            
            if (line.length > 0)  // Last line may be empty from the git show command
            {   
                // Split into type and file name  
                let type = line.substring(0,1);  // "M"
                let fileName = line.substring(1).trim(); // "listChanged.html"
                
                switch (type){

                    case "A" :
                        outputStatus.added.push(fileName);
                        outputStatus.files.push( { path : fileName, index: type , working_dir : ' '} ); // Alternative storage mimicing the files-field in git status  (useful for listChanged.js)
                        break;
                    
                    case "D" :
                        outputStatus.deleted.push(fileName);
                        outputStatus.files.push( { path : fileName, index: type , working_dir : ' '} ); // Alternative storage mimicing the files-field in git status  (useful for listChanged.js)
                        break;
                    
                    case "M" :
                        outputStatus.modified.push(fileName);
                        outputStatus.files.push( { path : fileName, index: type , working_dir : ' '} ); // Alternative storage mimicing the files-field in git status  (useful for listChanged.js)
                        break;
                    
                    case "R" : // Count renamed as Modified
                        outputStatus.modified.push(fileName);
                        outputStatus.files.push( { path : fileName, index: type , working_dir : ' '} ); // Alternative storage mimicing the files-field in git status  (useful for listChanged.js)
                        break;
                                                
                    default :
                        break; // catches if hashes are listed (as in a merge)
                }
                //outputStatus.files.push( { path : fileName, index: type , working_dir : ' '} ); // Alternative storage mimicing the files-field in git status  (useful for listChanged.js)
                
                console.log('split = ' + line);
            }
        }


    }catch(err){
        console.log('fileStatus -- caught error');
        console.log(err);
    }
    
    return outputStatus;
    
}

async function gitSwitchToRepo(repoNumber){ // TODO : Does not seem to be used
    

    let myEvent = [];
    console.log(state.repos[state.repoNumber].localFolder);
    myEvent.selectedRepo = path.basename( state.repos[state.repoNumber].localFolder );
    myEvent.selectedRepoNumber = state.repoNumber;
    myEvent.currentRepo =  state.repos[state.repoNumber].localFolder;
    
    state.repoNumber = repoNumber;  
    
    _callback('clickedRepoContextualMenu',myEvent);

    
    await updateGraphWindow();
    await updateChangedListWindow();
    win.focus();
}

async function gitSwitchBranch(branchName){
        
    if (branchName == undefined){
        gitCycleToNextBranch();
        return;
    }
    
    try{
        await simpleGitLog(state.repos[state.repoNumber].localFolder).checkout( branchName, onCheckout);
        function onCheckout(err, result){console.log(result); }                                  
    }catch (err){
        displayLongAlert('Switch branch error', err, 'error');
    }
    // Update info
    await gitEnsureUpstream();     // Set upstream if not existing
    gitFetch();  
    cacheBranchList();
    await updateGraphWindow();
    await updateChangedListWindow();
    win.focus();
    
}
async function gitSwitchBranchNumber(branchNumber){
    
    if (localState.branchNumber == undefined){
        localState.branchNumber = 0;
    }
        
    // Get branchname after cycling
    branchName = cachedBranchList.local[localState.branchNumber];
    
    await gitSwitchBranch(branchName)
}
async function gitCycleToNextBranch(){
    
    if (localState.branchNumber == undefined){
        localState.branchNumber = 0;
    }
    
    // Cycle branch number
    localState.branchNumber = localState.branchNumber + 1;
    if (localState.branchNumber >= cachedBranchList.local.length){
        localState.branchNumber = 0;
    }
                
    await gitSwitchBranchNumber(localState.branchNumber); 
}

async function gitSetLocalBranchNumber(){
    
        
    let branchSummary;
    try{
        await simpleGit(state.repos[state.repoNumber].localFolder).branch( onLog);
        function onLog(err, result){branchSummary=result;}  
        // branchSummary.current :  the checked-out branch name 
        // branchSummary.all     :  an array of all branch names
        localState.branchNumber = branchSummary.all.findIndex( (s) => { return (s === branchSummary.current) } ); // Search using javascript String.findIndex function (compare with current branchName) 
    }catch (err){
        console.log('Failed determining branchNumber');
    }

}
async function gitBranchList(){
    
// This returns a struct being extended from the type branchSummaryResult from simpleGit
// with all branch names in struct.all, and a few additional fields (see below) 
    
/*   BACKGROUND :
     ------------
     
     Branch,example branch "dev", exists in many places:
     a) dev is local
     b) remotes/origin/dev is tracking remote repository. That is:  b) is local cache of c)
     c) dev is branch on remote repository (referred to as origin/dev in local git)
    
     If a) is changed and commited, git knows that b) and therefore c) is not synced with a) 
     Push updates c) and b) to be in sync with a)
     Fetch syncs b) with c)
    
    
     Tracking :
    
     If remote branch c) is not defined by an URL, c) cannot be updated, and b) will not be  updated  => Push arrow will be shown
     Solution: turn off b) tracking c) [ git branch --unset-upstream dev ]. In this case I don't want to delete b), but hide it.
    
     When b) is tracking c) : Branch menu should
     - show local branch a) 
     - hide tracking branch b) if a) exists
    
     When b) is NOT tracking c) : Branch menu should
     - show local branch a) 
     - hide local branch b) if a) exists 
    
     That is: the same requirement, need to hide b) if a) exist.
    
    
     THIS FUNCTION :
     ---------------
     This function returns extendedBranchSummaryResult, an extended version of SimpleGits BranchSummaryResult
     (a simple duplicate of BranchSummaryResult with additional fields)
    
     which is extended with field SHOW :
     *  extendedBranchSummaryResult.branches[ branchName].show  which is :
        -- false if b) branch and has a local counterpart a) 
        -- true  if b) branch and no local counterpart a) 
        -- true if a) branch 
        
     and extended with a special list of local a) branches in field LOCAL :
     *  extendedBranchSummaryResult.local  -- containing a list of only the local branches a) 
     

*/


    let extendedBranchSummaryResult;
    
    // Create extended branch summary
    try{
        await simpleGit(state.repos[state.repoNumber].localFolder).branch(['--all', '-vv'], onBranchList);
        console.log(extendedBranchSummaryResult);  
    }catch(err){        
        console.log('Error determining local branches, in branchClicked()');
        console.log(err);
    }

    return extendedBranchSummaryResult;
    
    
    //
    // Define local functions
    //
    function onBranchList(err, result ){
        
        
        // Extend branchSummaryResult from simpleGit
        extendedBranchSummaryResult = result;
        extendedBranchSummaryResult.local = []; // Local branches only
        
        // Set defauls for all branches
        for (let i = 0; i < extendedBranchSummaryResult.all.length; i++) {
            let branchName = extendedBranchSummaryResult.all[i];
            extendedBranchSummaryResult.branches[branchName].show = true;
        }

        // Loop branches and set new fields
        for (let i = 0; i < extendedBranchSummaryResult.all.length; i++) {
                            
            let branchName = extendedBranchSummaryResult.all[i];

            //
            // Set extendedBranchSummaryResult.show for remote, this remote has an existing local with matching name
            //               
            
                if ( branchName.startsWith('remotes/origin') ){
                    let remoteBranchName = branchName;
                    extendedBranchSummaryResult.branches[ remoteBranchName ].show = ! localVersionExists( extendedBranchSummaryResult.all, remoteBranchName);   
                } else{
                    extendedBranchSummaryResult.local.push( branchName );
                }

        }
    }  
 } 
    function localVersionExists( allBranchNames, remoteBranchToCheck){
        // Checks if remoteBranchToCheck (of format xxx/yyyy/THIS) exists as local version (=THIS) in allBranchNames
          
        // Build local equivalent to remote name
        let parts = remoteBranchToCheck.split('/').slice(2); // Everything from second slash ( remotes/origin/KEEPTHIS )
        let derivedLocalName='';
        for (let j=0; j < parts.length; j++){ 
            derivedLocalName += parts.slice(j,j+1) + '/' ; // build parts
        }
        derivedLocalName = derivedLocalName.substring(0,derivedLocalName.length-1); // Remove trailing '/'     
        
        // At this point: a remote branch gives a correct derivedLocalName, which would match if a matching local exists
        //                a local branch  gives a derivedLocalName equal to itself
        
        // Check if derivedLocalName (local version of branchName) exists
        let result = false;
        for (let j = 0; j < allBranchNames.length; j++) { // Loop all branches
            if  ( derivedLocalName === allBranchNames[j] ){
                result = true;
            }
        }
        
        return result;
    }

async function gitHistory() {
    let history;
    
    let searchMessage = document.getElementById('findTextInput').value;
    let searchFile = document.getElementById('findFileInput').value;
    let since = document.getElementById('findDateInputAfter').value;
    let until = document.getElementById('findDateInputBefore').value;
    
    let command = [];
    if (state.FirstParent){
        command.push('--first-parent'); 
    }
    
    // Add only if filter is visible
    if (document.getElementById('output_row').style.visibility == 'visible' ){
    
        // Build command depending on input  
        if ( !isNullOrWhitespace(searchMessage) ){
            // Two options, message or code search
            if ( document.getElementById("message_code_switch").checked ){
                // message text
                command.push('-S'); 
                command.push(searchMessage);
                command.push('--regexp-ignore-case'); 
            }else{
                // code
                command.push('--grep'); 
                command.push(searchMessage);
                command.push('--regexp-ignore-case'); 
            }
        }
         
        if ( !isNullOrWhitespace(since) ){
            command.push('--since'); 
            command.push(since);
        }
         
        if ( !isNullOrWhitespace(until) ){
            command.push('--until'); 
            command.push(until);
        }
        
        if ( !isNullOrWhitespace(searchFile) ){
            command.push('--'); 
            command.push('*' + searchFile + '*' ); // Allow subfolders before file name, and partial file name
        }
    }
 
    try{
        await simpleGit(state.repos[state.repoNumber].localFolder).log( command, onHistory);
        function onHistory(err, result){console.log(result); history = result.all; console.log(' ============ Found N = ' + history.length);} 
    }catch(err){        
        console.log(err);
    }   
    return history; 
    
    function isNullOrWhitespace( input ) {
        return !input || !input.trim();
    }
    
}

async function gitLocalFolder(){
    
    let gitFolders = [];

    try{
        let repoFolder = (state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber].localFolder : '';
        if (repoFolder && repoFolder.startsWith('ssh:')) {
            gitFolders.folderPath = repoFolder;
            gitFolders.folderName = repoFolder.replace(/[\\\/]+$/, '').replace(/^.*[\\\/]/, '');
        } else {
            gitFolders.folderPath = await simpleGit(repoFolder)._executor.cwd;    
            gitFolders.folderName = gitFolders.folderPath.replace(/^.*[\\\/]/, '');
        }
     }catch(err){
        gitFolders.folderName = ""; 
        gitFolders.folderPath = ""; 
        
        console.log('gitLocalFolder - Error getting name of local folder');
        console.log(err);
    } 
    // return fields : 
    //    foldername, folderPath
    return gitFolders;
    
}
async function gitAddCommitAndPush( message){    
    
    var status_data; 
    let forcePush = false;  // Default, if not git amend    
    
    //
    // PREPARE
    //

        // Read current branch
        try{
            status_data = await gitStatus();
        }catch(err){
            console.log('Error in gitAddCommitAndPush()');
            console.log(err);
        }
        var currentBranch = status_data.current;
        var remoteBranch = currentBranch; // Assume that always same branch name locally and remotely
    
        // If Changed Files window is open, sync unstaged files from it
        if (localState.fileListWindow && typeof changed_win !== 'undefined' && changed_win && !changed_win.window.closed) {
            try {
                if (typeof changed_win.window.makeListOfUnstagedFiles === 'function') {
                    localState.unstaged = changed_win.window.makeListOfUnstagedFiles();
                }
            } catch(e) {
                console.warn('Could not read unstaged files from changed_win:', e);
            }
        }
        
        if (!(await checkLargeFilesWithoutLfsInRepo(localState.unstaged))) {
            setStatusBar('');
            return;
        }

        // Add all files to index
        setStatusBar( 'Adding files');
        var path = '.'; // Add all
        try{
            await simpleGit( state.repos[state.repoNumber].localFolder )
                .add( path, onAdd );   
            function onAdd(err, result) {console.log(result) }
            }catch(err){
                displayLongAlert('Failed adding files', err, 'error'); 
        }
        
        
        // Remove localState.unstaged from index
        for (var file of localState.unstaged) {
             await simpleGit( state.repos[state.repoNumber].localFolder )
            .raw( [  'reset', '--', file ] , onReset); 
        }
        function onReset(err, result) {console.log(result) }
        
        await waitTime( 1000);
        
    //
    // COMMIT
    //
    
        setStatusBar( 'Commiting files  (to ' + currentBranch + ')');

        try{
            
            // Amend cases
            // - No remote -- allow amend
            // - Remote -- allow if dialog says yes

        
            // AMEND FILE-CHANGE        
            if (document.getElementById('amend_commit_checkbox').checked == true){
                if ( await warningChangeRemote() ){
                    let amendCmd = ['commit', '--amend'];
                    if (message && message.trim() !== '') {
                        amendCmd.push('-m', message);
                    } else {
                        amendCmd.push('--no-edit');
                    }
                    await simpleGitLog( state.repos[state.repoNumber].localFolder ).raw( amendCmd, onCommit); 
                    forcePush = true;
                    document.getElementById('amend_commit_checkbox').checked = false;
                }else{
                    return  // Do not commit if dialog Canceled
                }
            } else if  ( getMode() == 'NO_FILES_TO_COMMIT' ){
                // AMEND MESSAGE-CHANGE
                if ( await warningChangeRemote() ){
                    await simpleGitLog( state.repos[state.repoNumber].localFolder ).raw( ['commit', '--amend', '-m', message], onCommit);  
                    forcePush = true;
                }else{
                    return // Do not commit if dialog Canceled
                }
            }else{
                // NORMAL COMMIT
                await simpleGitLog( state.repos[state.repoNumber].localFolder ).commit( message, onCommit);
            }

        }catch(err){
            console.log('Error in gitAddCommitAndPush()');
            console.log(err);
            
            if ( err.toString().includes('empty ident name') ){
                showUserDialog();
                return
            }
        }       
      
       
    //
    // FINISH
    //
            
        // Add branch in git notes (git notes --ref=branchname add -m 'name of branch')
        await gitRememberBranch( 'HEAD', currentBranch);
        
        // Push 
        if ( state.repos[state.repoNumber].autoPushToRemote ){   
            await waitTime( 1000);
            gitPush( forcePush);  
        }
        
        // Finish up
        localState.unstaged = [];
        textOutput.value = '';
        writeTextOutput( textOutput);
        if (state.repoNumber >= 0 && state.repos && state.repos[state.repoNumber]) {
            state.repos[state.repoNumber].draftMessage = '';
            saveSettings();
        }
        if (_draftInactivityTimer) {
            clearTimeout(_draftInactivityTimer);
            _draftInactivityTimer = null;
        }
        _draftInactivityExpired = false;
        let editDiv = document.getElementById('edit_commit_text_div');
        if (editDiv) {
            editDiv.style.visibility = 'hidden';
        }
        if (typeof onMessageBlur === 'function') {
            onMessageBlur();
        }
        _setMode('UNKNOWN');  
        await _update()
        _setMode('UNKNOWN');  
        await _update()
        await updateChangedListWindow();
        
        return
    
    //    
    // Internal functions
    //
        function onCommit(err, result) {
            console.log(result);  
        };
                
        // Define function showing dialog warning about remote repo
        //
        // return true = allow commit and push
        //        false= do not allow commit and push (Cancel pressed)
        async function warningChangeRemote(){
            
            let remoteDefined = isRemoteDefined()
            
            // If local only -- always allow
            if ( !remoteDefined ){
                return true
            }
            
            // Show dialog if remote is defined
            if ( remoteDefined ){
                buttonPressed = await waitForModal('amendDialog');
                if ( buttonPressed == 'Cancel'){
                    _setMode('NO_FILES_TO_COMMIT'); 
                    await _update()   
                    _setMode('UNKNOWN'); 
                    await _update() 
                    messageKeyUpEvent()
                    
                    return false
                }else{
                    return true
                }
                
                
                // Internal function
                async function waitForModal(elementName){
                    let dialog = document.getElementById(elementName);
                    dialog.showModal(); 
                    while (dialog.open){
                        await waitTime( 1000);
                    }
                    return dialog.returnValue;		
                }
            }
            
        };
   
            
    
}
async function gitRememberBranch( hash, name){
    
    // The notes versions can be viewed from command line using :
    //  git notes --ref branchname show HASH
    // for instance
    //  git notes --ref branchname show HEAD
    
    // If name of current branch is HEAD, then it is a detached HEAD, and the name should be stored as unknown
    if (name == 'HEAD'){
        name = '';
    }
    
    try{   
        // Add branch in git notes (git notes --ref=branchname append -m 'name of branch') 
        await simpleGitLog( state.repos[state.repoNumber].localFolder )
            .raw( [  'notes', '--ref', 'branchname', 'append', '--allow-empty', '-m', name, hash] , onNotes);
        function onNotes(err, result) {console.log( `gitRememberBranch( ${hash}, ${name}) `);console.log(result);console.log(err);  };
    }catch(err){
        console.log('Error in gitRememberBranch() -- creating branch-note');   
        console.log(err);
    }  
}

let _draftInactivityTimer = null;
let _draftInactivityExpired = false;

function resetDraftInactivityTimer() {
    if (_draftInactivityTimer) {
        clearTimeout(_draftInactivityTimer);
        _draftInactivityTimer = null;
    }
    _draftInactivityExpired = false;
    _draftInactivityTimer = setTimeout(() => {
        _draftInactivityTimer = null;
        _draftInactivityExpired = true;
        updateEditCommitTextDiv();
    }, 6000); // 6 seconds idle
}

function onMessageFocus() {
    resetDraftInactivityTimer();
    updateEditCommitTextDiv();
}

function onMessageBlur() {
    if (_draftInactivityTimer) {
        clearTimeout(_draftInactivityTimer);
        _draftInactivityTimer = null;
    }
    _draftInactivityExpired = false;
    updateEditCommitTextDiv();
}

function adjustMessageOverlayOffset() {
    let msgEl = document.getElementById('message');
    if (!msgEl) return;

    let scrollbarWidth = (msgEl.offsetWidth && msgEl.clientWidth) ? (msgEl.offsetWidth - msgEl.clientWidth) : 0;
    let hasVerticalScroll = (msgEl.scrollHeight && msgEl.clientHeight) ? (msgEl.scrollHeight > msgEl.clientHeight) : false;
    let offset = (hasVerticalScroll && scrollbarWidth > 0) ? (scrollbarWidth + 5) : (hasVerticalScroll ? 20 : 5);

    let editDiv = document.getElementById('edit_commit_text_div');
    if (editDiv) {
        editDiv.style.right = offset + 'px';
    }

    let amendDiv = document.getElementById('amend_commit_div');
    if (amendDiv) {
        amendDiv.style.right = offset + 'px';
    }
}

function updateEditCommitTextDiv() {
    let div = document.getElementById('edit_commit_text_div');
    if (!div) return;

    adjustMessageOverlayOffset();

    let mode = (typeof getMode === 'function') ? getMode() : '';
    let isHistory = (mode === 'HISTORY' || (typeof localState !== 'undefined' && localState.historyNumber >= 0));
    if (isHistory) {
        div.style.visibility = 'hidden';
        return;
    }

    let isAtHead = (mode === 'NO_FILES_TO_COMMIT' || mode === 'CHANGED_FILES' || mode === 'CHANGED_FILES_TEXT_ENTERED');
    if (!isAtHead) {
        div.style.visibility = 'hidden';
        return;
    }

    let msg = (typeof readMessage === 'function') ? readMessage().trim() : '';
    let msgEl = document.getElementById('message');
    let msgHasFocus = (msgEl && document.activeElement === msgEl) || (typeof window !== 'undefined' && window._messageHadFocus);
    if (typeof window !== 'undefined' && msgEl) {
        window._messageHadFocus = Boolean(document.activeElement === msgEl || window._messageHadFocus);
    }

    // If text is written at HEAD, check whether it is considered a draft
    if (msg.length > 0) {
        // Shown when unfocused (on blur / left textarea) or if 20 seconds have passed without typing
        let isDraftActive = (!msgHasFocus || _draftInactivityExpired);
        if (isDraftActive) {
            div.innerHTML = '(draft)';
            div.setAttribute('data-tooltip', 'Draft note for this repository (edit when ready to commit)');
            div.style.visibility = 'visible';
            return;
        } else {
            div.style.visibility = 'hidden';
            return;
        }
    }

    // No text entered:
    if (mode === 'NO_FILES_TO_COMMIT') {
        if (typeof window !== 'undefined' && !window._msgAllowAction) {
            div.innerHTML = '(esc-key to cancel)';
            div.removeAttribute('data-tooltip');
            div.style.visibility = 'visible';
        } else {
            div.innerHTML = '(double-click to change)';
            div.removeAttribute('data-tooltip');
            div.style.visibility = 'visible';
        }
        return;
    }

    // In CHANGED_FILES with empty text: nothing to show in this position
    div.style.visibility = 'hidden';
}

function updateStashTooltip() {
    let wrapper = document.getElementById("bottom-titlebar-stash-icon-wrapper");
    if (!wrapper) return;
    let mode = (typeof getMode === "function") ? getMode() : "";
    let isChanged = (mode === "CHANGED_FILES" || mode === "CHANGED_FILES_TEXT_ENTERED");
    if (!isChanged) {
        wrapper.setAttribute("data-tooltip", "Stash uncommitted");
        return;
    }
    let msg = (typeof readMessage === "function") ? readMessage().trim() : "";
    if (msg.length > 0) {
        let shortMsg = msg.replace(/\r?\n.*/s, ""); // take first line
        if (shortMsg.length > 30) shortMsg = shortMsg.substring(0, 30) + "...";
        wrapper.setAttribute("data-tooltip", `Stash with name: "${shortMsg}"`);
    } else {
        wrapper.setAttribute("data-tooltip", "Stash uncommitted files (type in above textarea to name stash)");
    }
}

function hasUpstreamRemote() {
    if (cachedBranchList && cachedBranchList.remoteRepos && cachedBranchList.remoteRepos.fetch && cachedBranchList.remoteRepos.fetch.names) {
        return cachedBranchList.remoteRepos.fetch.names.includes('upstream');
    }
    return false;
}

function getUpstreamDefaultBranch(folder, remoteName = 'upstream') {
    if (!folder || folder.startsWith('ssh:') || !hasUpstreamRemote()) return 'main';
    const { execSync } = require('child_process');
    try {
        let symRef = execSync(`git symbolic-ref --short refs/remotes/${remoteName}/HEAD`, { cwd: folder, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
        return symRef.replace(`${remoteName}/`, '');
    } catch (e) {}
    try {
        let branches = execSync(`git branch -r`, { cwd: folder, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
        if (branches.includes(`${remoteName}/main`)) return 'main';
        if (branches.includes(`${remoteName}/master`)) return 'master';
    } catch (e) {}
    return 'main';
}

function isRelevantUpstreamBranch(branchRef, currentBranch, upstreamDefault = 'main') {
    if (!branchRef || typeof branchRef !== 'string') return false;
    let clean = branchRef.replace(/^remotes\/[^\/]+\//, '').replace(/^[^\/]+\//, '');
    return (clean === upstreamDefault || clean === 'main' || clean === 'master' || (currentBranch && clean === currentBranch));
}

function updateMergeTooltip() {
    let wrapper = document.getElementById("top-titlebar-merge-icon-wrapper");
    if (!wrapper) return;
    if (!hasUpstreamRemote()) {
        wrapper.setAttribute("data-tooltip", "Merge");
        return;
    }
    let totalBehind = 0;
    let current = (typeof status_data !== 'undefined' && status_data && status_data.current) ? status_data.current : 'main';
    let localFolder = (state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber].localFolder : '';
    let upstreamDefault = getUpstreamDefaultBranch(localFolder, 'upstream');
    if (cachedBranchList && cachedBranchList.branches) {
        for (let b in cachedBranchList.branches) {
            if (cachedBranchList.branches[b] && cachedBranchList.branches[b].upstreamAhead) {
                if (isRelevantUpstreamBranch(b, current, upstreamDefault)) {
                    totalBehind += (cachedBranchList.branches[b].behindCount || 1);
                }
            }
        }
    }
    if (totalBehind > 0) {
        wrapper.setAttribute("data-tooltip", `Merge (${totalBehind} update${totalBehind > 1 ? 's' : ''} from upstream)`);
    } else {
        wrapper.setAttribute("data-tooltip", "Merge");
    }
}

function updateUpstreamBadge() {
    let badge = document.getElementById("top-titlebar-merge-badge");
    if (!badge) return;
    if (!hasUpstreamRemote()) {
        badge.style.display = "none";
        return;
    }
    let totalBehind = 0;
    let current = (typeof status_data !== 'undefined' && status_data && status_data.current) ? status_data.current : 'main';
    let localFolder = (state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber].localFolder : '';
    let upstreamDefault = getUpstreamDefaultBranch(localFolder, 'upstream');
    if (cachedBranchList && cachedBranchList.branches) {
        for (let b in cachedBranchList.branches) {
            if (cachedBranchList.branches[b] && cachedBranchList.branches[b].upstreamAhead) {
                if (isRelevantUpstreamBranch(b, current, upstreamDefault)) {
                    totalBehind += (cachedBranchList.branches[b].behindCount || 1);
                }
            }
        }
    }
    if (totalBehind > 0) {
        badge.style.display = "inline-block";
    } else {
        badge.style.display = "none";
    }
}

var pendingUpstreamMerge = null;

function showConfirmMergeUpstreamDialog(upstreamBranch, currentBranch, count = 1) {
    pendingUpstreamMerge = {
        selectedBranch: upstreamBranch,
        currentBranch: currentBranch
    };
    let dialog = document.getElementById("confirmMergeUpstreamDialog");
    let msgEl = document.getElementById("confirmMergeUpstreamMessage");
    if (msgEl) {
        msgEl.innerHTML = `Do you want to merge <b>${count} commit${count > 1 ? 's' : ''}</b> from <b>${upstreamBranch}</b> into your current branch <b>${currentBranch}</b>?`;
    }
    if (dialog && typeof dialog.showModal === "function") {
        dialog.showModal();
    }
}

async function gitStash(){
    // Stash
    try{
        let message = document.getElementById( 'message').value;
        
        // Make a WIP stash or a names stash
        if ( message === ''){
            await simpleGitLog( state.repos[state.repoNumber].localFolder ).stash( ['push', '--include-untracked'], onStash);
        }  
        else{
            await simpleGitLog( state.repos[state.repoNumber].localFolder ).stash( ['push', '--include-untracked', '-m', message], onStash);
            
            // Write latest commit to message area placeholder (because there is nothing uncommited now)
            let latestCommit = await simpleGit(state.repos[state.repoNumber].localFolder).log( {'-1': null, 'multiLine': null});
            commitMessage = latestCommit.latest.message + '\n\n' + latestCommit.latest.body;
            let fullMessage = (latestCommit && latestCommit.latest && latestCommit.latest.message)
                ? (latestCommit.latest.body && latestCommit.latest.body.trim()
                    ? latestCommit.latest.message + '\n\n' + latestCommit.latest.body.trim()
                    : latestCommit.latest.message)
                : '';
            let placeholderText = fullMessage ? fullMessage : "No previous commits";
            writeTextOutput( { 
                placeholder: placeholderText, 
                value: '' 
            } ); 
            if (state.repoNumber >= 0 && state.repos && state.repos[state.repoNumber]) {
                state.repos[state.repoNumber].draftMessage = '';
                saveSettings();
            }
            if (typeof onMessageBlur === 'function') {
                onMessageBlur();
            } 
        }
        
        
        function onStash(err, result) {console.log(result);console.log(err);  };
    
    }catch(err){
        console.log('Error in gitStash()');
        console.log(err);
    }
 
    setStatusBar( 'Stashing files');
    await waitTime( 1000);    
    
    await gitStashMap(state.repos[state.repoNumber].localFolder);
    await updateGraphWindow();
    await updateChangedListWindow();
    win.focus();
}
async function gitStashPop( stashRef){
    // If argument stashRef is empty, the lastest stash is applied using : ´stash pop´ or ´stash apply´ (depending on stage.StashPop, from settings dialog)
    // Else, a specific stash through commands : ´stash pop stashRef´ or ´stash apply stashRef´ 

    
    // pop / apply from settings
    let options = ['apply'];
    if (state.StashPop){    
        options = ['pop'];
    }
     
    // Use stashRef if available
    if( stashRef !== undefined) {
        options.push( stashRef);
    }
    
    // Stash 
    try{
        await simpleGitLog( state.repos[state.repoNumber].localFolder ).stash( options, onStashPop);
        function onStashPop(err, result) {console.log(result);console.log(err);  };
    }catch(err){
        // TODO : gitStashPop -- Possibility for this error : error: could not restore untracked files from stash
        // Solution https://gist.github.com/demagu/729c0a3605a4bd2e4c3d
        //
        console.error('Error in gitStashPop()');
        console.error(err);
    }
 
    setStatusBar( 'Retrieving stashed files');
    await waitTime( 1000);   
    
    await gitStashMap(state.repos[state.repoNumber].localFolder);
    await updateGraphWindow();
    await updateChangedListWindow();
    win.focus();
         
}
async function gitStashMap( folder ){
    
    const UNIQUE_EOL = 'X3.17X';  // Used as EOL in git log to split rows to make it improbable to mix up output with EOL
    
    var stashMap = new Map();  // Map  commit-hash -> { stash: "stash@{1}", message:  "WIP on develop: 52a9cf2 Copy hash, when clicking hash in main window" }.  52a9cf2 same as short commit-hash
    
    let rawOutput;
    try{
        let command = [ 'stash', 'list', '--format=H=%P REF=%gd S=%s' + UNIQUE_EOL + ''];
        
        await simpleGit(folder).raw( command,   (err, res) => { rawOutput = res; global.res = res} );
    }catch(err){
        console.error('ERROR in gitStashMap');
        console.error('      Repo = '  + folder);
        console.error(err);
        localState.stashMap = stashMap;
        return
    }
  

    let splitted = rawOutput.split( UNIQUE_EOL + '\n');

    
    for(var row = 0; row < splitted.length; row++) {
        
        text = splitted[row] ;
        
        let startOfMessage = text.lastIndexOf('S=');  // From git stash list --format="H=%H REF=%gd S=%s"
        let messageInThisRow = text.substring(startOfMessage + 2) ; // Skip S=  
        
        let startOfRef = text.lastIndexOf('REF=');  
        let refinThisRow = text.substring(startOfRef + 4, startOfMessage - 1); 
        
        // Multiple parent hashes, the first one is the commit that stash came from
        let startOfHash = text.lastIndexOf('H=');  
        let hashesInThisRow = text.substring(startOfHash + 2, startOfRef - 1); 
        
        // Split of the first hash
        let hashOfStashCommitParent = hashesInThisRow.split( ' ');
        let hashInThisRow = hashOfStashCommitParent[0];
        
        // For verification, read short hash and test if same as commit-hash
        let startOfHashPartOfMessage = messageInThisRow.indexOf(':');  // Find first ':'
        let hashPartOfMessage = messageInThisRow.substring(startOfHashPartOfMessage + 2, startOfHashPartOfMessage + 2 + 7) ; // Skip ': ' and keep next 7 characters 
        let warn = false;
        if ( !hashInThisRow.includes(hashPartOfMessage) ){
            warn = true;
            console.warn("WARNING - gitStashMap -- could not verify stash's parent commit from log message");
            // Test if reason is that hash is not in message
            if ( hashInThisRow.substring(0,7) !== hashPartOfMessage){
                console.warn("        - reason : hash was not included in message from git log");
            }
            console.warn('        - ' + text);
            console.warn(" ");
        }
        
        // Read stash number from REF
        
        let stashNumber = refinThisRow.substring( refinThisRow.lastIndexOf('{') + 1,  refinThisRow.lastIndexOf('}')  ) 
    
        
        
        let valueStruct = { stash : refinThisRow, message : messageInThisRow, stashNumber : stashNumber, warning : warn};
        
        // Add to array for this key, if same hash as previously
        if ( stashMap.has(hashInThisRow) ){
            let array = stashMap.get(hashInThisRow);
            array.push(valueStruct);
            stashMap.set( hashInThisRow, array);
        }else{
            let array = [ valueStruct ]
            stashMap.set( hashInThisRow, array);
        }

    }
    // Store globaly, so that graph window can use
    localState.stashMap = stashMap;

}     

// Detect why a local branch and remote tracking branch have diverged
async function detectDivergenceReason() {
    // Returns: 'AMENDED_COMMIT' | 'COLLEAGUE_COMMITS' | 'GENERAL_BEHIND'
    try {
        const localFolder = state.repos[state.repoNumber].localFolder;
        const status = await gitStatus();
        const currentBranch = status.current;

        if (!(status.ahead > 0 && status.behind > 0)) {
            return 'GENERAL_BEHIND';
        }

        // Case 1: Exactly 1 ahead and 1 behind — verify if local HEAD was created by an amend replacing origin
        if (status.ahead === 1 && status.behind === 1) {
            try {
                // Check git reflog for HEAD@{0}: if the latest action was a commit (amend)
                const latestReflogAction = (await simpleGit(localFolder).raw(['log', '-g', '-1', '--format=%gs', 'HEAD'])).trim();
                const remoteHash = (await simpleGit(localFolder).raw(['rev-parse', `origin/${currentBranch}`])).trim();
                const previousHeadHash = (await simpleGit(localFolder).raw(['rev-parse', 'HEAD@{1}'])).trim();

                // If HEAD was created by 'commit (amend)' and directly replaced the remote commit (or remote shares previous HEAD)
                if (latestReflogAction.startsWith('commit (amend)') && previousHeadHash === remoteHash) {
                    return 'AMENDED_COMMIT';
                }
            } catch (reflogErr) {
                console.warn('detectDivergenceReason reflog check failed:', reflogErr);
            }
        }

        return 'COLLEAGUE_COMMITS';
    } catch (err) {
        console.warn('detectDivergenceReason error:', err);
        return 'GENERAL_BEHIND';
    }
}

// Prepare and display forcePushOrPullPushDialog with context-aware labels.
// Reuses the single #forcePushOrPullPushDialog in app.html across all diverged scenarios:
//   - Case 1 (AMENDED_COMMIT): User modified a commit after pushing it; pre-selects & recommends 'Overwrite server'
//   - Case 2 (COLLEAGUE_COMMITS): Remote has newer commits from another machine/collaborator; pre-selects & recommends 'Download updates'
//   - Fallback (GENERAL_BEHIND): Default prompt when branch is behind remote
async function showForcePushOrPullPushDialog() {
    let reason = await detectDivergenceReason();
    let titleEl = document.getElementById('divergedDialogTitle');
    let descEl = document.getElementById('divergedDialogDescription');
    let pullTextEl = document.getElementById('behindPullText');
    let forcePushTextEl = document.getElementById('behindForcePushText');
    let pullRadio = document.getElementById('behindPull');
    let forcePushRadio = document.getElementById('behindForcePush');

    if (reason === 'AMENDED_COMMIT') {
        // Case 1: Local commit was amended after being pushed
        if (titleEl) titleEl.innerText = 'Local commit was amended';
        if (descEl) {
            descEl.innerText = 'You modified your latest commit after it was already sent to the server. The server still has your older version.';
            descEl.style.display = 'block';
        }
        if (forcePushTextEl) forcePushTextEl.innerText = 'Overwrite server with your updated commit (recommended)';
        if (pullTextEl) pullTextEl.innerText = 'Download older commit from server (will undo your amend)';
        if (forcePushRadio) forcePushRadio.checked = true;
    } else if (reason === 'COLLEAGUE_COMMITS') {
        // Case 2: Teammate or another machine pushed new commits to the server
        if (titleEl) titleEl.innerText = 'Server has newer commits';
        if (descEl) {
            descEl.innerText = 'A colleague (or another machine) pushed new work to the server while you were working locally.';
            descEl.style.display = 'block';
        }
        if (pullTextEl) pullTextEl.innerText = 'Download updates and combine with local changes (pull & rebase) (recommended)';
        if (forcePushTextEl) forcePushTextEl.innerText = 'Overwrite server -- discard remote updates (dangerous: deletes remote work)';
        if (pullRadio) pullRadio.checked = true;
    } else {
        // General behind / fallback
        if (titleEl) titleEl.innerText = 'WARNING -- local branch behind remote branch !';
        if (descEl) descEl.style.display = 'none';
        if (pullTextEl) pullTextEl.innerText = 'Download updates and combine with local changes (pull)';
        if (forcePushTextEl) forcePushTextEl.innerText = 'Overwrite server -- discard remote updates (dangerous)';
        if (pullRadio) pullRadio.checked = true;
    }

    let dialog = document.getElementById('forcePushOrPullPushDialog');
    if (dialog && typeof dialog.showModal === 'function') {
        dialog.showModal();
    }
}

let isPushInProgress = false;

/**
 * Toggle push re-entrancy guard and dim/disable the titlebar push icon while pushing.
 */
function setPushButtonBusy(busy) {
    isPushInProgress = busy;
    const pushIcon = document.getElementById('top-titlebar-push-icon');
    if (pushIcon) {
        pushIcon.style.pointerEvents = busy ? 'none' : '';
        pushIcon.style.opacity = busy ? '0.5' : '';
    }
}

async function gitPush( forcePush){
    if (isPushInProgress) {
        return;
    }
    setPushButtonBusy(true);
    try {
        await runGitPush(forcePush);
    } finally {
        setPushButtonBusy(false);
    }
}

async function runGitPush( forcePush){
    // forcePush = true, means a --force push is used
    
    if ( state.repos[state.repoNumber].allowPushToRemote  == false ){ 
        pragmaLog('   not allowed to push, because setting allowPushToRemote = false');
        return
    }    
    
    // Read current branch
    try{
        status_data = await gitStatus();
    }catch(err){
        console.log('Error in gitPush()');
        console.log(err);
    }
    var currentBranch = status_data.current;
    var remoteBranch = currentBranch; // Assume that always same branch name locally and remotely
    
    let configItems = await gitReadConfig();

    // Push
    setStatusBar( 'Pushing files  (to remote ' + remoteBranch + ')');
    
    let attempt = '';
    try{
        // Bail out if remote not configured 
        let c = configItems.all['remote.origin.url'];
        if (c === undefined ||  c.trimEnd().trimStart() === '') {
            console.log('URL empty or undefined'); // Nothing to push to 
            return
        }else{
            console.log('URL defined'); 
        }

        
        // Test if remote works
        await simpleGit(state.repos[state.repoNumber].localFolder).listRemote( ['--heads'], onListRemote); 
        function onListRemote(err, result) {console.log(result) };
        
        // remote.origin.mirror  -- two cases
        if ( configItems.all['remote.origin.mirror'] === 'true'){
            // 'mirror' incompatible with refspace ('origin') and '--tags'
            await simpleGitLog( state.repos[state.repoNumber].localFolder ).push( onPush);
        }else{
            
            // Sometimes github gives an error, with files being locked. This is an attempt to retry a second time
            try{
                await push();
                console.log('success push - first attempt');
            }catch(err){
                // Try again
                attempt = ' - on second attempt';
                console.warn('First push attempt failed, with error : ');
                console.warn(err);
                //console.warn('wait for push 2');
                //console.warn(' ');
                //setTimeout( await push, 3000);
                //console.log('success push - second attempt');
            }
            
            async function push(){
                // This internal function knows from calling function if 'Normal push', or 'forced push'
                
                let ERR = false;
                
                pragmaLog('   Push (forcePush = ' + forcePush + ')' );
                // Push commits and tags, and set upstream
                try{

                    if (forcePush){
                        // Force push because amend files to same commit, or because change message text
                        await simpleGitLog( state.repos[state.repoNumber].localFolder ).push( ['origin', '--force' ], onPush);  // Changed to array format (this was only placed with object format for options)
                    }else{
                        //Normal push
                        await simpleGitLog( state.repos[state.repoNumber].localFolder ).push( 'origin', currentBranch,[ '--tags' ], onPush);  // Rely on gitEnsureUpstream() to set -- thus allowing manual strange git-configurations to remain
                        //await simpleGitLog( state.repos[state.repoNumber].localFolder ).push( 'origin', currentBranch,['--set-upstream', '--tags' ], onPush);  // Changed to array format (this was only placed with object format for options)
                    }
                    
                }catch(err){
                    ERR = true;
                    
                    // Helpful dialog if possible:
                    if (  (err.toString()).includes('tip of your current branch is behind')   ||
                          (err.toString()).includes('not have locally')   ||
                          (err.toString()).includes('non-fast-forward')   ){
                        // Give context-aware options to 'pull' or 'push --force'
                        await showForcePushOrPullPushDialog();
                        return;
                    }else{
                        // General error dialog
                        displayLongAlert('Push Error' + attempt , err, 'error');
                        return;
                    }
                }
                
                // Push branchname notes (git push origin refs/notes/branchname)
                try {
                    await simpleGitLog( state.repos[state.repoNumber].localFolder ).push( '--force', 'origin', 'refs/notes/branchname', onPush);    
                } catch(notesErr) {
                    console.warn('Failed pushing branchname notes:', notesErr);
                }
                
                if (ERR){
                    throw 'Push Error';
                }           
            }

        }
        function onPush(err, result) {console.log(result);   };  
        

    }catch(err){
        displayLongAlert('Push Error' + attempt , err, 'error');
    }
    
    await waitTime( 1000);  
    localState.ciStatus = null;
    updateCiBadge({ status: 'pending', url: null });
    let pollCount = 0;
    let pollCi = async () => {
        pollCount++;
        await queryCommitCiStatus(true);
        if (localState.ciStatus && localState.ciStatus.status === 'pending' && pollCount < 40) {
            setTimeout(pollCi, 4000);
        } else if (localState.ciStatus && localState.ciStatus.status === 'none' && pollCount < 6) {
            setTimeout(pollCi, 3000);
        }
    };
    setTimeout(pollCi, 2000);

}
async function gitEnsureUpstream() { // Set upstream to origin/[same name as branch] -- if not set already
    // a remote tracking branch from a --set-upstream-to command must exist for 
    // -  git status -- to understand if there are remote changes for current branch (compared to remote tracking branch)
    // -  git pull   -- to know what branch to pull from
    // -  git push   -- to know what branch to push to
    //
    // git fetch does not require knowing this
    //
    // It is important to know that remote branch is set before acting on it.  
    // Pragma-git only acts on the current branch in the current repo.
    // That means -- when changing branch (also changing repo) , or starting pragma-git this function should be called
    try {

        const localFolder = state.repos[ state.repoNumber].localFolder        
        
        // Get current branch name
        const status = await simpleGitLog(localFolder).status();
        const currentBranch = status.current;

        // Get tracking info
        const branchSummary = await simpleGitLog(localFolder).branch(['-vv']);
        const branchInfo = branchSummary.branches[currentBranch];

        if (!branchInfo || !branchInfo.tracking) {
            // No upstream set — set it to origin/<branch>
            await simpleGitLog(localFolder).raw([
                'branch',
                '--set-upstream-to=origin/' + currentBranch,
                currentBranch,
            ]);
            console.log(`Upstream set to origin/${currentBranch}`);
        } else {
            console.log(`Upstream already set to ${branchInfo.tracking}`);
        }
        
    } catch (err) {
        console.error('Error checking or setting upstream:', err);
    }
}
async function gitFetch( longUpstreamBranch){ // Fetch 
    // Default without argument -- fetch from origin
    // With argument -- fetch from that upstream branch.  For instance git fetch upstream
    console.log('Starting gitFetch()');

    if(isPaused) {
        console.log('Bail out gitFetch() -- because isPaused = true');
        return;
    }    
    
    var error = "";


    //
    // Fetch
    //
     try{
        let fetchEnv = {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GIT_ASKPASS: 'true'
        };
        let fetchCommands = ['-c', 'core.askpass=', 'fetch'];

        if ( longUpstreamBranch == undefined){
            
            // Fetch from all configured remotes (--all) so origin, upstream, etc. are updated automatically
            await simpleGit( state.repos[state.repoNumber].localFolder ).env(fetchEnv).raw([...fetchCommands, '--all']);
            if (typeof updateBranchListWithUpstream === 'function') {
                await updateBranchListWithUpstream();
            }
            
        }else{
            
            // Fetch from longUpstreamBranch (e.g. 'remotes/upstream/main' or 'upstream/main')
            let clean = longUpstreamBranch.replace(/^remotes\//, '');
            let slashIdx = clean.indexOf('/');
            if (slashIdx !== -1) {
                let upstreamName = clean.substring(0, slashIdx);
                let upstreamBranch = clean.substring(slashIdx + 1);

                setStatusBar('fetching from remote ' + upstreamName);
                
                await simpleGit( state.repos[state.repoNumber].localFolder ).env(fetchEnv).raw([...fetchCommands, upstreamName, upstreamBranch]);
                if (typeof updateBranchListWithUpstream === 'function') {
                    await updateBranchListWithUpstream(); // Update ahead flags
                }
            } else {
                setStatusBar('fetching from remote ' + clean);
                await simpleGit( state.repos[state.repoNumber].localFolder ).env(fetchEnv).raw([...fetchCommands, clean]);
                if (typeof updateBranchListWithUpstream === 'function') {
                    await updateBranchListWithUpstream();
                }
            }           
            
        }




    }catch(err){
        console.log('Error in gitFetch()');
        console.log(err);
        error = err;
    }
    
    
            
    //
    // Get notes (git fetch origin refs/notes/*:refs/notes/*)  really want to get branchname notes, but why not get all
    //
    
    try{
        let fetchEnv = {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GIT_ASKPASS: 'true'
        };

        // Fetch
        await simpleGit( state.repos[state.repoNumber].localFolder ).env(fetchEnv).raw(['-c', 'core.askpass=', 'fetch', 'origin', 'refs/notes/*:refs/notes/*']);
        
    }catch(err){
        console.log('Error in gitFetch() -- failed getting notes');
        console.log(err);
        error = err;
    }    
    
  
}
async function gitPull(){
    
    var error = "";
    // Read current branch
    try{
        status_data = await gitStatus();
    }catch(err){
    }
    
    var currentBranch = status_data.current;
    var remoteBranch = currentBranch; // Assume that always same branch name locally and remotely

    // Protect against rebasing/pulling over uncommitted changes
    if (status_data && status_data.changedFiles) {
        pragmaLog('   gitPull blocked -- uncommitted changes present');
        let pullWarnDialog = document.getElementById('uncommittedBeforePullDialog');
        if (pullWarnDialog && typeof pullWarnDialog.showModal === 'function') {
            pullWarnDialog.showModal();
        } else {
            displayAlert('Uncommitted changes', 'Please Store or Stash modified files before downloading updates.', 'warning');
        }
        return;
    }

    // Intercept diverged pull if local commit was amended (Case 1) to avoid resurrecting old commit
    if (status_data && status_data.ahead > 0 && status_data.behind > 0) {
        let reason = await detectDivergenceReason();
        if (reason === 'AMENDED_COMMIT') {
            pragmaLog('   gitPull intercepted -- amended commit diverged state');
            await showForcePushOrPullPushDialog();
            return;
        }
    }

    // Pull
    if (status_data.behind > 0){
        setStatusBar( 'Pulling files  (from remote ' + remoteBranch + ')');

        try{
            await simpleGitLog( state.repos[state.repoNumber].localFolder ).raw( ['pull', 'origin', '--rebase'], onPull);
            
            function onPull(err, result) {
                console.warning(result) ; 
                
            };
            
            //await writeTimedMessage( 'Pulled files from remote' + os.EOL + error, true, WAIT_TIME);
            
            let tempOutput = {};
            tempOutput.placeholder = 'Pulled files from remote' + os.EOL + error;
            tempOutput.value = '';
            await writeTimedTextOutput(tempOutput, WAIT_TIME);
            
            
        }catch(err){
            
            if (err.toString().includes('CONFLICT')){
                // Ignore -- conflict will be marked in bottom bar
                throw 'Conflict in pull error'
            }else{            
                displayLongAlert('Failed pulling remote file', err, 'error'); 
                console.log('Error in gitPull()');
                console.log(err);
                error = err;
            }

            
        }
        _setMode('UNKNOWN');
    }else {
        displayAlert('No files can be pulled from remote', 'warning');
    }

}
async function gitMerge( currentBranchName, selectedBranchName){

    console.log('gitMerge, merge branch = ' + selectedBranchName);
    console.log('gitMerge, into current branch =  ' + currentBranchName);
    
    await waitTime( 1000);
    
    let mergeResult;  
    let mergeError;  // mergeError.conflicts
    
    // Set No-fast-forward option according to settings
    let options = ['--no-commit' ];
    if (state.repos[state.repoNumber].NoFF_merge){
        options = ['--no-ff', '--no-commit' ];
    }
    
    // Merge: use git.merge with array arguments ([selectedBranchName, ...options]) instead of mergeFromTo.
    // In simple-git v4, mergeFromTo internally generates `git merge <from> <to> <options>`, which fails or misparses
    // in git CLI because `git merge` only accepts commits/branches to merge INTO the current branch (not a target branch operand).
    try{
        setStatusBar( 'merge "' + selectedBranchName + '" -> "' + currentBranchName + '"');
        await simpleGitLog( state.repos[state.repoNumber].localFolder )
            .merge( [ selectedBranchName, ...options ], onMerge);
            
        function onMerge(err, result) {console.log(result); mergeResult = result; mergeError = err;  };
       
        await waitTime( 1000);  
    }catch(err){
        console.log('gitMerge failed');     
    }
  
      
    // Finish up
    textOutput.value = "Merge branch '" + selectedBranchName + "' into " + currentBranchName;
    textOutput.readOnly = false;
    writeTextOutput( textOutput);

    await _setMode('CHANGED_FILES_TEXT_ENTERED');
    await _update();

    // Re-assert merge message in case _update() or mode transition reset it
    textOutput.value = "Merge branch '" + selectedBranchName + "' into " + currentBranchName;
    textOutput.readOnly = false;
    writeTextOutput( textOutput);
}

async function gitConfigList( localFolder ){
    let configList;
    
    try{
        await simpleGit(localFolder).listConfig(onConfigList);
        function onConfigList(err, result ){console.log(result); configList = result.all};
        console.log(configList);
        
    }catch(err){        
        console.log('Error determining remote URL, in gitConfigList');
        console.log(err);
    }
    return configList
}
async function registerDefaultBranch(document){
    
    let folder = state.repos[state.repoNumber].localFolder;
    let defBranch = await simpleGit(folder).getConfig( 'init.defaultBranch'); 
    let defBranchName = defBranch.value;
    
    // null 
    if ( defBranchName == null){
        document.getElementById('defaultBranchName').innerHTML = 'master';  // Assume default
        return
    }
    
    // Display in document from in-parameter
    document.getElementById('defaultBranchName').innerText = defBranchName;
}

function rememberDetachedBranch(){
    state.repos[state.repoNumber].detachedBranch = {};
    state.repos[state.repoNumber].detachedBranch.hash = localState.historyHash;  // TODO :  Is this necessary ?
    state.repos[state.repoNumber].detachedBranch.detachedBranchName = cachedBranchList.local[ localState.branchNumber];

    saveSettings(); // Make sure detached branch is saved
}

async function commitSettingsDir(from){  // Settings dir local incremental backup is done in a git repository 

    // Message (format: 2021-09-29@09:24 )
    var currentdate = new Date();
    var message = currentdate.getFullYear() 
    + "-" + (currentdate.getMonth() + 1).toString().padStart(2, "0") 
    + "-" + currentdate.getDate().toString().padStart(2, "0") 
    + "@" + currentdate.getHours().toString().padStart(2, "0") 
    + ":" + currentdate.getMinutes().toString().padStart(2, "0")
    + " -- " + from;
 
 
    // Copy .gitignore to settings Dir
    const gitignore = settingsDir + pathsep + '.gitignore';
    const gitignoreTemplate = 'template-gitignore-settings-dir';
   // if (!fs_existsSync(gitignore)){
        fs.copyFile(gitignoreTemplate, gitignore, (err) => {
            if (err) throw err;
            console.log('gitignoreTemplate was copied SETTINGSDIR/.gitignore');
        });
    //}
 
    // Initialize (safe if it is already a repository)
    await simpleGitLog(settingsDir).init( onInit );
    function onInit(err, initResult) { }

 
    // Add all
    var path = '.'; 
    await simpleGitLog( settingsDir )
        .add( path, onAdd );   
    function onAdd(err, result) {console.log(result);  }

    
    // Commit 
    try{
        await simpleGitLog( settingsDir )
        .commit( message, onCommit);    
        function onCommit(err, result) {console.log(result);  };
    }catch(err){
        console.log('Error in gitAddCommitAndPush()');
        console.log(err);
        
        if ( err.toString().includes('empty ident name') ){
             showUserDialog();
        }
    }
}
      
               
async function addUpstream( forkParentUrl){
    
    try{
   
        let localFolderAfterClone = state.repos[state.repoNumber].localFolder;

        // Set remote repo
        let commands = [ 'remote', 'add', 'upstream' , forkParentUrl];
        await simpleGitLog( localFolderAfterClone).raw(  commands, onAddRemote);
        function onAddRemote(err, result ){
            if (err) console.warn(err);
            if (result) console.log(result);
        };
        
        // Block push by setting pushurl to NO-PUSH (so upstream can never be pushed to)
        commands = [ 'remote', 'set-url', '--push', 'upstream', 'NO-PUSH'  ];                
        await simpleGitLog( localFolderAfterClone).raw(  commands, onSetRemoteUrl);
        function onSetRemoteUrl(err, result ){
            if (err) console.warn(err);
            if (result) console.log(result);
        };
        
        // Document fork parent in settings
        state.repos[state.repoNumber].forkedFromURL = forkParentUrl;
        
        await cacheBranchList();
        if (typeof updateRemoteRepos === 'function') {
            await updateRemoteRepos();
        }
    }catch (err){
        console.warn(`Failed setting fork-parent URL (url=${forkParentUrl} ) :` );
        console.warn(err);
    }      
    
}
      
// Information
async function gitCurrentCommit(){
        currentHash = ( await simpleGit(state.repos[state.repoNumber].localFolder).raw( [ 'rev-parse', 'HEAD' ]) )
        .replaceAll('\n','')
        
        return currentHash
}
async function isAmendCommit(){             // true if current commit is an amend commit
    let folder = state.repos[state.repoNumber].localFolder;
    currentHash = await gitCurrentCommit();
  
    let command = ['reflog', '--walk-reflogs', '--all', '--parents', '--pretty', '--single-worktree', '--format=%H|%gs|%d', '--grep-reflog=(amend)'];    
    
    let all_amend_commits = ( await simpleGitLog( folder).raw( command ) ).split('\n');       
    
    firstOccuranceOfCurrentHash = all_amend_commits.find(element => element.includes( currentHash)) 
    let isAmendCommit = ( firstOccuranceOfCurrentHash !== undefined )  // True if I found currentHash in list of all amend commits
    
    return isAmendCommit
}
async function gitIsFirstCommitOldest( oldCommit, newCommit){ 
    // Checks if first parameter is older commit than second parameter
    // Caching of oldCommit, newCommit, cachedResult in persistent struct gitIsFirstCommitOldest
    
    // Cache functionality
    if( typeof gitIsFirstCommitOldest.oldCommit == 'undefined' ) {    
        await calculate(oldCommit, newCommit); // Sets all cached variables
        return gitIsFirstCommitOldest.cachedResult;  // Returns cached result
    }
    
    if ( ( oldCommit === gitIsFirstCommitOldest.oldCommit) && ( newCommit === gitIsFirstCommitOldest.newCommit) ){
        return gitIsFirstCommitOldest.cachedResult;  // Returns cached result
    }else{
        await calculate(oldCommit, newCommit);       // Sets cache variables
        return gitIsFirstCommitOldest.cachedResult;  // Returns new cached result
    }

    // Internal function - calculate true / false
    async function calculate(oldCommit, newCommit){
        
        function onLog(err, result){ console.log(result); return result } 
        let old = await simpleGit(state.repos[state.repoNumber].localFolder).log( [oldCommit], onLog);
        let newest = await simpleGit(state.repos[state.repoNumber].localFolder).log( [newCommit], onLog);
        
        console.log('gitIsFirstCommitOldest --  old =' + old.latest.date + '  new = ' + newest.latest.date  );
        console.log('gitIsFirstCommitOldest --  old < newest =' + (old.latest.date < newest.latest.date) );
        
        // Remember cached inputs    
        gitIsFirstCommitOldest.oldCommit = oldCommit;
        gitIsFirstCommitOldest.newCommit = newCommit;
        
        // Remember cached output
        gitIsFirstCommitOldest.cachedResult = ( old.latest.date < newest.latest.date );
        
        return;         
    }
}
async function gitIsMergeCommit(commit){    // true if merge commit
    
    if ( commit == undefined || commit == ''){ // HEAD with modified files 
        return false;
    }
    
    let returnValue = false;
    try{
        let folder =  state.repos[state.repoNumber].localFolder;
        let command = [ 'log', '--pretty=%P', '-n1', commit];
        if ( folder.startsWith('ssh:') ){
            command = [ 'log', '--pretty="%P"', '-n1', commit];
        }
        
        let parentHashes = await simpleGit(folder).raw( command );
        
        returnValue = ( parentHashes.split(' ').length > 1 );
    }catch(err){
        console.error( err);
    }
    
    return returnValue; // True if merge commit
}
function isRemoteDefined(){
    
    // No remote stored
    if (state.repos[state.repoNumber].remoteURL == undefined){
        return false
    }
    
    // Check if http(s) protocol
    let remoteDefined = state.repos[state.repoNumber].remoteURL.includes('http');
    return remoteDefined
}
  

// Branch-menu functions

async function cacheBranchList(){

    try{
        cachedBranchList = await gitBranchList();
        await updateBranchListWithUpstream();  
        
    }catch(err){        
        console.log('Error determining local branches, in branchClicked()');
        console.log(err);
    }                

}
    async function updateBranchListWithUpstream(){
        // This function does two things
        // 1) find remote repos
        // 2) searches for remote branches needing fetching, calling gitListUpstreams   
        
        let promises = [];
        let last = '';  // Used to avoid repeting promise for the same name
        
        cachedBranchList.remoteRepos = {};
        cachedBranchList.remoteRepos.fetch = {};  // Start over
        cachedBranchList.remoteRepos.fetch.names = []; 
        cachedBranchList.remoteRepos.fetch.URLs = []; 
        cachedBranchList.remoteRepos.push = {};  // Start over
        cachedBranchList.remoteRepos.push.names = []; 
        cachedBranchList.remoteRepos.push.URLs = []; 
        
        
        // Find remotes
        try{
            await simpleGitLog( state.repos[state.repoNumber].localFolder ).remote( ['-v'], onRemote);
            function onRemote(err, result) {
                
                let rows = result.split('\n');
                for (var j = 0; j < rows.length - 1; ++j){  // Last row is empty
                    
                    // Split 'test9	https://github.com/pragma-git/issue7715.git (push)'
                    let upstreamName = rows[j].split('\t')[0];
                    let upstreamURL = rows[j].split('\t')[1].split(' ')[0];
                    let upstreamFetchOrPull = rows[j].split('\t')[1].split(' ')[1];
                    
                    // Store splitted in cachedBranchList.remoteRepos
                    if ( upstreamFetchOrPull.includes('fetch') ){
                        cachedBranchList.remoteRepos.fetch.names.push( upstreamName );
                        cachedBranchList.remoteRepos.fetch.URLs.push( upstreamURL );
                    }
                    if ( upstreamFetchOrPull.includes('push') ){
                        cachedBranchList.remoteRepos.push.names.push( upstreamName );
                        cachedBranchList.remoteRepos.push.URLs.push( upstreamURL );
                    }
                    
                    
                    // Clean ahead flags
                    let newAllList = [];
                    for ( var i=0; i < cachedBranchList.all.length; i++){
                        let thisBranchName = cachedBranchList.all[i];
                        cachedBranchList.branches[ thisBranchName ].upstreamAhead = false;
                    }
                    
                    // Only add promise if a new non-origin upstream
                    if ( upstreamName !== last && upstreamName !== 'origin' ){
                        promises.push( gitListUpstreamsNeedingFetch( upstreamName ) );  // Add promise
                    }
                    last = upstreamName;
                }
            };
        
        }catch(err){
            console.log('Error in updateBranchListWithUpstream()');
            console.log(err);
        }

        // Check upstreams in parallel
        await Promise.allSettled( promises );
        
        // Also check any existing local tracking branches for upstream remotes (e.g. remotes/upstream/*)
        // against current branch using rev-list, so that branches already fetched are flagged as ahead
        try {
            const { execSync } = require('child_process');
            let current = (typeof status_data !== 'undefined' && status_data && status_data.current) ? status_data.current : 'HEAD';
            let localFolder = (state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber].localFolder : '';
            if (localFolder && !localFolder.startsWith('ssh:') && hasUpstreamRemote()) {
                let upstreamDefault = getUpstreamDefaultBranch(localFolder, 'upstream');
                for (let b of cachedBranchList.all) {
                    if (b.startsWith('remotes/') && !b.startsWith('remotes/origin/')) {
                        if (!isRelevantUpstreamBranch(b, current, upstreamDefault)) {
                            continue;
                        }
                        try {
                            let countStr = execSync(`git rev-list --count ${current}..${b}`, { cwd: localFolder, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
                            let count = parseInt(countStr, 10) || 0;
                            if (count > 0) {
                                if (!cachedBranchList.branches[b]) {
                                    cachedBranchList.branches[b] = {current: false, name: b, commit: undefined, label: undefined, show: true};
                                }
                                cachedBranchList.branches[b].upstreamAhead = true;
                                cachedBranchList.branches[b].behindCount = count;
                            }
                        } catch (e) {
                            // branch or ref may not exist
                        }
                    }
                }
            }
        } catch (err) {
            console.log('Error verifying fetched upstream refs:', err);
        }
        
        // Update UI badge & merge tooltip
        if (typeof updateUpstreamBadge === 'function') {
            updateUpstreamBadge();
        }
        if (typeof updateMergeTooltip === 'function') {
            updateMergeTooltip();
        }
        
    }
        async function gitListUpstreamsNeedingFetch(branchName){
            // Sets upstreamAhead flag and computes behind count
            let localFolder = (state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber].localFolder : '';
            if (!localFolder || localFolder.startsWith('ssh:')) {
                return;
            }
            
            return new Promise((resolve) => {
                let INCLUDE_PATH = typeof configFile !== 'undefined' ? `include.path = ${configFile}` : '';
                let configFlag = INCLUDE_PATH ? `-c "${INCLUDE_PATH}" ` : '';
                let RUN = `git ${configFlag}-c core.askpass= fetch --dry-run ${branchName}`;
            
                exec( RUN , { cwd: localFolder, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'true', GCM_INTERACTIVE: 'never' } },
                    async (error, stdout, stderr) => { 
            
                        // Typical response (or totally empty if fetch is not needed) :
                        //stderr = `From https://github.com/JanAxelssonTest/test_fork_this
                        //        276f6e7..1c89d32  main       -> upstream/main
                        //`
            
                        // Parse response and update  cachedBranchList.branches.upstreamAhead 
                        if (stderr) {
                            let rows = stderr.split('\n'); 
                            for (var i = 0; i < rows.length; ++i) {
                                if (!rows[i].includes('->')) continue;
                                let columns = rows[i].split('->'); 
                                let remoteBranchShortName = columns[columns.length - 1].trim();  // in last column, trim spaces
                                
                                if ( remoteBranchShortName.startsWith(branchName) ){
                                    let remoteBranchLongName = 'remotes/' + remoteBranchShortName; 
                                    
                                    // Parse commit difference if available (e.g. 276f6e7..1c89d32)
                                    let diffParts = columns[0].trim().split(/\s+/);
                                    let count = 1;
                                    if (diffParts.length > 0 && diffParts[0].includes('..')) {
                                        let range = diffParts[0];
                                        try {
                                            const { execSync } = require('child_process');
                                            let res = execSync(`git rev-list --count ${range}`, { cwd: localFolder, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
                                            count = parseInt(res, 10) || 1;
                                        } catch (e) {
                                            count = 1;
                                        }
                                    } else {
                                        // Brand new upstream branch or ref not locally present
                                        try {
                                            const { execSync } = require('child_process');
                                            let res = execSync(`git rev-list --count HEAD..${branchName}/${remoteBranchShortName.replace(branchName + '/', '')}`, { cwd: localFolder, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
                                            count = parseInt(res, 10) || 1;
                                        } catch (e) {
                                            count = 1;
                                        }
                                    }

                                    if (cachedBranchList.branches[remoteBranchLongName]) {
                                        cachedBranchList.branches[remoteBranchLongName].upstreamAhead = true;
                                        cachedBranchList.branches[remoteBranchLongName].behindCount = count;
                                    } else {
                                        cachedBranchList.branches[remoteBranchLongName] =
                                            {current: false, name: remoteBranchLongName, commit: undefined, label: undefined, show: true, upstreamAhead: true, behindCount: count};
                                    }
                                    
                                    if ( !cachedBranchList.all.includes(remoteBranchLongName) ){    
                                        cachedBranchList.all.push(remoteBranchLongName);
                                    }
                                }
                            }
                        }
                 
                        resolve();
                    }  // end callback handler
                );  // End exec
            });
            
        }

// Cache repo status ( local folder exists, remoteURL active )
async function cacheRemoteOriginStatus( start = 0 ){  
    // Fills in remote URLs for all repos (or keeps the one from settings.json)
    //
    // If first argument is set (other than 0), then  only update that repoNumber (actually updates all repos from that repoNumber to end)
    //
    // -- updates  state.repos[repoNumber].remoteURL 
    //
    // Stores if remoteURL is active, and the same  remoteURL as above
    // -- cachedRemoteOrigins.isActiveRemote
    // -- cachedRemoteOrigins.remoteURL         (really stored only to help debugging)
    // 
    
    console.log('=== cacheRemoteOriginStatus ===');
    
    let promises = [];
    let newCachedRemoteOrigins = {};
    
    if ( start == 0){  
        newCachedRemoteOrigins.remoteURL = new Array(state.repos.length).fill(null);        // original remoteURL (to make a trace)
        newCachedRemoteOrigins.isActiveRemote = new Array(state.repos.length).fill(null);   // true if remote works, false if not, null if checking/untested    
        newCachedRemoteOrigins.reason = new Array(state.repos.length).fill('');
    }else{
        newCachedRemoteOrigins = cachedRemoteOrigins;  // Copy if subset
    }
    
    //// Parallelize to : 1) get remoteURL from repo, 2) tests remoteURL 
    //for (var i = start; i < state.repos.length; ++i) {
        //promises.push( getRemoteOrigin( i, state.repos[ i ].localFolder) ); 
    //}
    //await Promise.allSettled( promises )
    
    // First time
    if (cachedRemoteOrigins.isActiveRemote == undefined){
        cachedRemoteOrigins = newCachedRemoteOrigins;
    }
    if (cachedRemoteOrigins.reason == undefined){
        cachedRemoteOrigins.reason = new Array(state.repos.length).fill('');
    }

    let promisesLocal = [];
    let promisesSSH = [];
    for (var i = start; i < state.repos.length; ++i) {
        if ( state.repos[ i ].localFolder.startsWith('ssh:') ){
            let localExists = (cachedLocalStatus && cachedLocalStatus.exists && cachedLocalStatus.exists[i] !== undefined)
                ? cachedLocalStatus.exists[i]
                : true;
            if (!localExists) {
                newCachedRemoteOrigins.isActiveRemote[i] = false;
                newCachedRemoteOrigins.reason[i] = 'SSH project folder offline';
                if (cachedRemoteOrigins.isActiveRemote) {
                    cachedRemoteOrigins.isActiveRemote[i] = false;
                }
                if (cachedRemoteOrigins.reason) {
                    cachedRemoteOrigins.reason[i] = 'SSH project folder offline';
                }
            } else {
                promisesSSH.push( getRemoteOrigin( i, state.repos[ i ].localFolder) ); 
            }
        }else{
            promisesLocal.push( getRemoteOrigin( i, state.repos[ i ].localFolder) ); 
        }
    }
    
    
    //promisesSSH.push( cachedRemoteOrigins = newCachedRemoteOrigins );
    
    console.log('START promisesLocal');
    await Promise.allSettled( promisesLocal )
    await console.log('STOP promisesLocal');
    
    console.log('START promisesSSH');
    await Promise.allSettled( promisesSSH )
    await console.log('STOP promisesSSH');
        
    // If settings window is currently open, dynamically update remote status without rebuilding the table or stealing focus
    if (localState.settings && settings_win && settings_win.window) {
        try {
            if (typeof settings_win.window.updateRemoteStatusColors === 'function') {
                settings_win.window.updateRemoteStatusColors();
            }
        } catch(e) {}
    }
        
    
    
    
    
    // Atomic copy 
    //cachedRemoteOrigins = newCachedRemoteOrigins;
    
    
    // Internal function -- process for each remoteURL :   1) get remoteURL from repo, 2) tests remoteURL  
    async function getRemoteOrigin( repoNumber, folder){
        // Gets and tests remoteURL
        //
        // 1) Sets remoteURL from Repo if 'origin' exists as remote
        // 2) Tests if remoteURL is active
        //
        // 2) does this:
        //    Sets newCachedRemoteOrigins.isActiveRemote[repoNumber] to
        //    true -- if remote is actvie
        //    false -- if remote does not answer
        //
        // The test is performed in function testRemoteOrigin (using ls-remote)
        
        // Copy original remoteURL (to make a trace)
        newCachedRemoteOrigins.remoteURL[repoNumber]  =  state.repos[repoNumber].remoteURL;
        
        // Get remote repo, and process (set state.repos[i].remoteURL , and test)
        let result;
        let remoteErr;
        try {
            result = await simpleGit( folder ).remote( [ '-v'] );
        } catch (err) {
            remoteErr = err;
        }
        await onRemote(remoteErr, result);
        
        // Processing function 
        async function onRemote(err, result) {
            
            // If err, bail out
            if (result == undefined){
                newCachedRemoteOrigins.isActiveRemote[repoNumber] = false;
                cachedRemoteOrigins.isActiveRemote[repoNumber] = false;
                if (localState.settings && settings_win && settings_win.window && typeof settings_win.window.updateRemoteStatusColors === 'function') {
                    try {
                        settings_win.window.updateRemoteStatusColors();
                    } catch(e) {}
                }
                if (repoNumber === state.repoNumber) {
                    _update();
                }
                // Do not update state.repos[repoNumber].remoteURL
                console.error( 'configFilePath = ' + configFilePath( folder ) );
                console.error( 'folder = ' + folder );
                
                console.error( `await simpleGit( ${folder} ).remote( [ '-v'] );`);
                console.error(err);
                return
            }
            
            // Here if not err
            let rows = result.split('\n');
            
            // Loop to identify 'origin' if multiple
            for (var j = 0; j < rows.length - 1; ++j){  // Last row is empty
                
                // Identify remoteURL from repo
                // Done by splitting 'test	https://github.com/pragma-git/issue7715.git (push)'
                let upstreamName = rows[j].split('\t')[0];
                let upstreamURL = rows[j].split('\t')[1].split(' ')[0];
                //let upstreamFetchOrPull = rows[j].split('\t')[1].split(' ')[1];  

                // CORE functionalisty -- update and test if remote origin
                if ( upstreamName == 'origin'){       
                    state.repos[repoNumber].remoteURL = upstreamURL;  // New URL from repo (otherwise untouched)
                    newCachedRemoteOrigins.remoteURL[repoNumber] = upstreamURL;
                    if (cachedRemoteOrigins.remoteURL) {
                        cachedRemoteOrigins.remoteURL[repoNumber] = upstreamURL;
                    }
                    
                    // Test if remote is active
                    newCachedRemoteOrigins.isActiveRemote[repoNumber]  =  await testRemoteOrigin( repoNumber);
                    
                                        
                    // Immediate update
                    cachedRemoteOrigins.isActiveRemote[repoNumber] = newCachedRemoteOrigins.isActiveRemote[repoNumber];
                    if (cachedRemoteOrigins.reason && newCachedRemoteOrigins.reason) {
                        cachedRemoteOrigins.reason[repoNumber] = newCachedRemoteOrigins.reason[repoNumber];
                    }
                    if (localState.settings && settings_win && settings_win.window && typeof settings_win.window.updateRemoteStatusColors === 'function') {
                        try {
                            settings_win.window.updateRemoteStatusColors();
                        } catch(e) {}
                    }
                    if (repoNumber === state.repoNumber) {
                        _update();
                    }
                    
                    console.log(`cacheRemoteOriginStatus.getRemoteOrigin( ${repoNumber}, ${folder} ).onRemote : `);
                    console.log(`  folder[${repoNumber}] =  ${folder}`);
                    console.log(`  upstreamURL[${repoNumber}] =  ${upstreamURL}`);
                    console.log(`  upstreamName[${repoNumber}] =  ${upstreamName}`);
                    console.log(`  isActiveRemote[${repoNumber}] =  ${newCachedRemoteOrigins.isActiveRemote[repoNumber]}`);
                    
                    return
                }
            }
            
           // Internal function inside onRemote     
               async function testRemoteOrigin( repoNumber){
                    let isActive = true;
                    
                    const commands = [ '-c', 'core.askpass=', 'ls-remote', state.repos[repoNumber].remoteURL ];
        
                    const GIT_ASKPASS='true';  // GIT_ASKPASS='true' inhibits askpass dialog window
                    const GIT_TERMINAL_PROMPT=0;  // Makes git ls-remote fail with error instead of showing terminal password question
                    try {
                        await simpleGit( state.repos[ repoNumber].localFolder) .env({ ...process.env, GIT_TERMINAL_PROMPT, GIT_ASKPASS }).raw(  commands, onListRemote); // Do not log -- very long output
                        if (newCachedRemoteOrigins && newCachedRemoteOrigins.reason) {
                            newCachedRemoteOrigins.reason[repoNumber] = '';
                        }
                    }catch (err){
                        console.error(err);
                        console.log(repoNumber);
                        isActive = false;
                        let errStr = (err && (err.message || String(err))) || '';
                        let isRevoked = false;
                        let rUrl = state.repos[repoNumber] && state.repos[repoNumber].remoteURL;
                        if (rUrl && typeof gitProvider === 'function') {
                            try {
                                let provider = await gitProvider(rUrl, false);
                                if (provider && typeof provider.isCredentialRevokedError === 'function') {
                                    isRevoked = provider.isCredentialRevokedError(errStr);
                                }
                            } catch (e) {}
                        }
                        if (newCachedRemoteOrigins && newCachedRemoteOrigins.reason) {
                            newCachedRemoteOrigins.reason[repoNumber] = isRevoked ? 'credential error' : 'remote error';
                        }
                    }
                    
                    function onListRemote(err, result ){
                        if (result == undefined){
                            isActive = false;
                        }
                        console.log( `testRemoteStatus -- ${isActive} -- ${state.repos[ repoNumber].localFolder} `);
                    };
                    
                    return isActive;
                }

        }; // END onRemote

    }


}
async function cacheLocalFolderExistStatus( start = 0 ){
    // Fills in status if local folder exists for all repos (or keeps the one from settings.json)
    //
    // If first argument is set (other than 0), then  only update that repoNumber (actually updates all repos from that repoNumber to end)
    //
    // Stores info about localFolder (or ssh-folder) :
    // -- cachedLocalStatus.exists           (folder exists)
    // -- cachedLocalStatus.isRepo           (is git repo)  true, false, or undefined (happens first time calling ssh-folder, because simpleGit does not know 
    // -- cachedLocalStatus.localFolder      (really stored only to help debugging)
    // -- cachedLocalStatus.platform         (Mac, Linux, undefined or Local.  Local if not ssh-folder, undefined if ssh-folder but could not be determined)
    // 
 
    console.log('=== cacheLocalFolderExistStatus ===');
    
    //let cachedLocalStatus = {};
    if ( start == 0){  
        // Start with empty
        //cachedLocalStatus.exists = new Array(state.repos.length).fill(false);
        //cachedLocalStatus.isRepo = new Array(state.repos.length).fill(false);
        //cachedLocalStatus.localFolder = new Array(state.repos.length).fill(null);
        //cachedLocalStatus.platform = new Array(state.repos.length).fill(null);
        //cachedLocalStatus.ping = new Array(state.repos.length).fill(null);  // For ssh-folder, this tests ssh-server online.  null if not ssh-server, false if ping fails, true if ping ok.
    }else{
        cachedLocalStatus = await cachedLocalStatus;  // Copy if subset
    }
    if ( !cachedLocalStatus.reason || cachedLocalStatus.reason.length !== state.repos.length ){
        cachedLocalStatus.reason = new Array(state.repos.length).fill('');
    }
    
    // Parallelize to tests if local folder (or ssh folder) exists 
    let promisesLocal = [];
    let promisesSSH = [];
    for (var i = start; i < state.repos.length; ++i) {
        if ( state.repos[ i ].localFolder.startsWith('ssh:') ){
            promisesSSH.push( testLocalStatus( i, state.repos[ i ].localFolder) ); 
        }else{
            promisesLocal.push( testLocalStatus( i, state.repos[ i ].localFolder) ); 
        }
    }
    
    //promisesSSH.push( cachedLocalStatus = cachedLocalStatus );
    
    console.log('START promisesLocal');
    await Promise.allSettled( promisesLocal )
    console.log('STOP promisesLocal');
    
    console.log('START promisesSSH');
    await Promise.allSettled( promisesSSH )
    console.log('STOP promisesSSH');
    
    // If settings window is currently open, refresh its repo table so it reflects the updated SSH/network status
    if (localState.settings && typeof updateSettingsRepoTable === 'function') {
        try {
            await updateSettingsRepoTable();
        } catch(e) {}
    }
    
    
    // Internal function
    async function testLocalStatus( repoNumber, folder){
        let repoKey = (state.repos[repoNumber] && state.repos[repoNumber].sshKey) ? state.repos[repoNumber].sshKey : '';
        cachedLocalStatus.localFolder[ repoNumber]  = folder;  // For debugging purposes
        
        if ( !cachedLocalStatus.reason ){
            cachedLocalStatus.reason = new Array(state.repos.length).fill('');
        }

        // Figure out if git repository two ways: 1) if ssh, look for .git/HEAD first (single SSH call); 2) if local repo, use git to check 

        if ( folder.startsWith('ssh:') ){
            // Probe .git/HEAD first (with worktree .git file fallback): verifies both folder and repo in a single SSH call for standard repos
            let hasGitHead = await fs_isGitRepo( folder, repoKey );
            if ( hasGitHead ){
                cachedLocalStatus.exists[ repoNumber] = true;
                cachedLocalStatus.isRepo[ repoNumber] = true;
                cachedLocalStatus.ping[ repoNumber] = true;  // true because we know that .git/HEAD existed on ssh-server
                cachedLocalStatus.reason[ repoNumber] = '';
                cachedLocalStatus.platform[ repoNumber] = await typeOfRepoServer(folder, repoKey);
            } else {
                // Skip secondary folder probe if SSH already failed due to network or rejected key
                let headReason = (typeof fs_existsSync.lastReason !== 'undefined' && fs_existsSync.lastReason) ? fs_existsSync.lastReason : '';
                if (headReason === 'no network' || headReason === 'key rejected') {
                    cachedLocalStatus.exists[ repoNumber] = false;
                } else {
                    cachedLocalStatus.exists[ repoNumber] = await fs_existsSync(folder, repoKey);
                }

                if ( cachedLocalStatus.exists[ repoNumber] ){
                    cachedLocalStatus.ping[ repoNumber] = true;
                    cachedLocalStatus.isRepo[ repoNumber] = false;
                    cachedLocalStatus.reason[ repoNumber] = 'not a repo';
                    cachedLocalStatus.platform[ repoNumber] = await typeOfRepoServer(folder, repoKey);
                } else {
                    cachedLocalStatus.isRepo[ repoNumber] = false;
                    cachedLocalStatus.platform[ repoNumber] = undefined;
                    let reason = (typeof fs_existsSync.lastReason !== 'undefined' && fs_existsSync.lastReason) ? fs_existsSync.lastReason : 'not a folder';
                    
                    // If key was rejected, SSH actively responded -- ping is unnecessary and must NOT overwrite the reason!
                    if ( reason === 'key rejected' ){
                        cachedLocalStatus.ping[ repoNumber] = true;
                    }else{
                        // Check if host responds to ping to differentiate 'no network' from 'not a folder'
                        try {
                            let hostname = new URL( folder).hostname;
                            let pingCmd = (process.platform === 'win32') ? `ping -n 1 ${hostname}` : `ping -c 1 -W 1 ${hostname}`;
                            await runCommandWithTimeout(pingCmd, args = [], timeoutMs = 1500);
                            cachedLocalStatus.ping[ repoNumber] = true;  
                        }catch (err){
                            cachedLocalStatus.ping[ repoNumber] = false;  
                            reason = 'no network';
                        }
                    }
                    cachedLocalStatus.reason[ repoNumber] = reason;
                }
            }
            
        }else{
            cachedLocalStatus.exists[ repoNumber] = await fs_existsSync(folder);
            cachedLocalStatus.platform[ repoNumber] = 'Local';
            if ( !cachedLocalStatus.exists[ repoNumber] ){
                cachedLocalStatus.isRepo[ repoNumber] = false;
                cachedLocalStatus.reason[ repoNumber] = 'not a folder';
            }else{
                await simpleGit(folder).checkIsRepo(onCheckIsRepo);  
                function onCheckIsRepo(err, checkResult) { 
                    if ( checkResult == undefined || !checkResult){
                        checkResult = false;  // Set to false
                        cachedLocalStatus.reason[ repoNumber] = 'not a repo';
                    }else{
                        cachedLocalStatus.reason[ repoNumber] = '';
                    }
                    cachedLocalStatus.isRepo[ repoNumber]  = checkResult;
                }
            }
        }
        
        
        console.log(`cacheLocalFolderExistStatus.testLocalStatus( ${repoNumber}, ${folder} ) : `);
        console.log(`  folder[${repoNumber}] =  ${folder}`);
        console.log(`  exists[${repoNumber}] =  ${cachedLocalStatus.exists[ repoNumber]}`);
        console.log(`  platform[${repoNumber}] =  ${cachedLocalStatus.platform[ repoNumber]}`);
        console.log(`  isRepo[${repoNumber}] =  ${cachedLocalStatus.isRepo[ repoNumber]}`);
        console.log(`  reason[${repoNumber}] =  ${cachedLocalStatus.reason[ repoNumber]}`);
  
    }
}

    
function makeBranchMenu(menu, currentBranch, branchList, callbackName){ // helper for branchClicked, mergeClicked, clickedCherryPick
        // menu is a nw.Menu
        // currentBranch is a string
        // branchList is a struct where branchList.all is an array of branch names
        // callbackName is a string
        
            const ONLY_AHEAD_UPSTREAMS = false; // true = show; false = show all upstreams
        
            
            workaround_store_submenus = []; // Clear submenu-item references to avoid premature Windows10 garbage collection
        
            let branchNames = branchList.all;
                        
            // If detached HEAD, remove one item from menu
            if (currentBranch === 'HEAD') { 
                branchNames.shift();  // Remove first item
            }
        
        
            //
            // Loop branch list
            //           
            
            let submenuInProgress = false;
            let cachedFirstPart = ' ';
            let numberOfHiddenBranches = 0;
            let submenu = new gui.Menu(); // Prepare an empty submenu for future use
            let remoteSubmenu = new gui.Menu(); // Prepare an empty submenu for future use
            let upstreamMenuItems = []; // Direct menu items for relevant upstream branches
            
            let isRemoteUpstreamAhead = false;  // Flag to tell if remotes/upstream main menu should be flagged as having upstreams ahead
            let upstreamAheadCount = 0;         // Total upstream updates pending
            const UPSTREAM_AHEAD_MARKER = '!  ';
            
            let isCurrentSubmenuBranch = false;  // Signal to true when I want to checkbox the main menu-item (where one submenu item is currentBranch)
            
            let localFolder = (state.repos && state.repos[state.repoNumber]) ? state.repos[state.repoNumber].localFolder : '';
            let upstreamDefault = getUpstreamDefaultBranch(localFolder, 'upstream');

            for (var i = 0; i < branchNames.length; ++i) {
                
                // Populate utility variables 
                let firstPart = branchNames[i].split('/',1).toString();
                let secondPart = branchNames[i].substring( branchNames[i].indexOf('/') + 1);
                let myEvent = { selectedBranch: branchNames[i], currentBranch: currentBranch, branchNumber: i }; // Will be used when creating menu callback 
                
                // Logics
                let isSubMenuItem = branchNames[i].includes("/") ;
                let requireNewSubMenu = (firstPart !== cachedFirstPart);

                let isRemoteBranch = (firstPart === 'remotes');
                let isOrigin = secondPart.startsWith('origin');
                let isLocalBranch = !isRemoteBranch;
                let showRemote = branchList.branches[ branchNames[i] ].show; 
                
                let isCurrentBranch = ( currentBranch === branchNames[i] );
                
                // 1) Branch menu :
                //     only show remote/origin  and   locals (skip remotes/xxx except origin)
                //
                // 2) Merge menu : 
                //     show all remotes except remote/origin (skip remotes/origin)
                //     (remote/origin can't be merged, but use local branch instead.
                //      remote/xxx    can be merged because it is an upstream branch which is fetched and merged from this menu)
                //
                // 3) Cherrypick menu : 
                //     only show locals (nothing starting with remotes)
                //
                // 4) Merge detached head menu : 
                //     only show locals (nothing starting with remotes)
                
                
                // 1) Branch menu
                //    only show remote/origin and locals (skip all other remotes including upstream)
                if ( isRemoteBranch && !isOrigin && ( callbackName === "clickedBranchContextualMenu") ) {
                    continue
                }

                
                // 2) Merge menu
                if ( isRemoteBranch && ( isOrigin ) && ( callbackName === "clickedMergeContextualMenu")  ){
                    continue
                }

                                
                // 3) Cherrypick menu
                if ( isRemoteBranch && ( callbackName === "clickedCherryPickContextualMenu")  ){
                    continue
                }
                
                // 4) Merge detached head menu
                if ( ( isRemoteBranch && ( callbackName === "clickedDetachedMergeSelectBranchContextualMenu") )
                    || ( ( callbackName === "clickedDetachedMergeSelectBranchContextualMenu") && isCurrentBranch ) ){
                    continue
                }                
                
                 
                // Add finished submenu to menu
                if ( submenuInProgress && (firstPart !== cachedFirstPart) ) {
                    menu.append( 
                        new gui.MenuItem( { 
                            label : cachedFirstPart, 
                            submenu: submenu, 
                            type: 'checkbox', 
                            checked: isCurrentSubmenuBranch 
                        }  
                    )); 
                    submenuInProgress = false;
                    isCurrentSubmenuBranch = false;
                    submenu = new gui.Menu(); // Prepare an empty submenu for future use
                }                   
                       
                               
                // Skip hidden menus  
                if ( util.isHiddenBranch( state.repos[ state.repoNumber].hiddenBranches, branchNames[i]) ){
                    console.log(`Hidden branch = ${branchNames[i]}`);
                    numberOfHiddenBranches++; 
                    continue;
                }
                
                        
                // If upstream ahead -- add hint
                let isUpstreamBranch = isRemoteBranch && secondPart.startsWith('upstream');
                let isRelevantUpstream = isUpstreamBranch && isRelevantUpstreamBranch(branchNames[i], currentBranch, upstreamDefault);
                
                // Only include relevant upstream branches (default branch or matching current branch) in upstream menu
                if (isUpstreamBranch && !isRelevantUpstream) {
                    continue;
                }

                if ( isRelevantUpstream && cachedBranchList.branches[ branchNames[i] ].upstreamAhead ){
                    let countHint = (cachedBranchList.branches[ branchNames[i] ].behindCount > 1) 
                        ? ` (+${cachedBranchList.branches[ branchNames[i] ].behindCount})` 
                        : '';
                    secondPart = '★ ' + secondPart + countHint;
                    isRemoteUpstreamAhead = true;
                    upstreamAheadCount += (cachedBranchList.branches[ branchNames[i] ].behindCount || 1);
                }
                                                         
                // Skip upstream not needing fetch
                if ( ONLY_AHEAD_UPSTREAMS && isRemoteBranch && !isOrigin & !isRemoteUpstreamAhead){
                    continue;
                }
                
                
                // Show simple branch name 
                if ( !isSubMenuItem ){
                    menu.append( new gui.MenuItem( { 
                        label : branchNames[i], 
                        type: 'checkbox',
                        checked : isCurrentBranch,
                        enabled: true,
                        click :  () => { _callback(callbackName,myEvent);}  
                    }));    
                }
                
                // Submenu item
                if ( isSubMenuItem ){
                    //console.log( `Branch : ${firstPart}/${secondPart}`);
                   
                    // Special case for remote origin
                    if (isRemoteBranch && isOrigin ){    
                        myEvent.selectedBranch = secondPart.substring( myEvent.selectedBranch.indexOf('/') ); // Shorten to look like a local branch in callback
                    }
                    
                    // Add to submenu
                    if ( (isRemoteBranch && showRemote) || isLocalBranch ) {

                        
                        let tempSubMenu = new gui.MenuItem( { 
                                label: secondPart,
                                type: 'checkbox',
                                checked : isCurrentBranch,
                                enabled: true,  
                                click :  () => { _callback( callbackName, myEvent); }  
                            });
                        
                        if (isRemoteBranch && showRemote) {
                            if (isUpstreamBranch) {
                                upstreamMenuItems.push( tempSubMenu);
                            } else {
                                remoteSubmenu.append( tempSubMenu);
                            }
                            submenuInProgress = false;
                        }else {
                            submenu.append( tempSubMenu); 
                            submenuInProgress = true;
                        }
                        
                        workaround_store_submenus.push( tempSubMenu); // Keep submenu-item reference to avoid premature Windows10 garbage collection
                        
                        console.log(`${i}:  Local branch = ${branchNames[i]}  showRemote = ${showRemote} `);
                        
                        // Finally mark that current branch is inside submenu
                        if (isCurrentBranch){
                            isCurrentSubmenuBranch = true;
                        }
                        
                    }
 
                    
                }
                cachedFirstPart = firstPart;
  
            } // End - branch list loop 
                 
                
            // Add upstream directly to menu (no extra hover submenu needed for 1-2 items)
            if ( upstreamMenuItems.length > 0 ){
                menu.append(new gui.MenuItem({ type: 'separator' }));
                for (let item of upstreamMenuItems) {
                    menu.append(item);
                }
            }

            // Add remotes to menu
            if ( remoteSubmenu.items.length > 0 ){
                menu.append(new gui.MenuItem({ type: 'separator' }));
                let remoteLabel = 'Remotes';
                menu.append( new gui.MenuItem( { label : remoteLabel, submenu: remoteSubmenu }  )); 
            }
                 
                 
            // Add last submenu to menu 
            if ( submenuInProgress) {
                menu.append( new gui.MenuItem( { label : cachedFirstPart, submenu: submenu }  )); 
                
            }   
  
            // Indicate how many hidden branches exists
            if (numberOfHiddenBranches > 0){
                menu.append(new gui.MenuItem({ type: 'separator' }));
                menu.append(new gui.MenuItem({ label: '(' + numberOfHiddenBranches + ' hidden branches )', enabled : false }));
            }
            
 

        };


// Utility functions

async function typeOfRepoServer( sshUrl, sshKey = '' ){  // For ssh-folders, returns : Mac, Linux or undefined.   For local, returns 'Local'
    
    if ( !sshUrl.startsWith('ssh:') ){
        return 'Local'
    }
    if (!typeOfRepoServer._cache) {
        typeOfRepoServer._cache = {};
    }
    
    const urlParts = new URL( sshUrl);  // ssh://jan@home-jan-ubuntu:22/home/jan/Desktop/ssh_local_test'
    const serverHost = urlParts.host || urlParts.hostname;
    const serverKey = `${urlParts.username}@${serverHost}`;

    // Fast path 1: infer directly from path prefix without any SSH call
    if (urlParts.pathname.startsWith('/home/')) {
        typeOfRepoServer._cache[serverKey] = 'Linux';
        return 'Linux';
    }
    if (urlParts.pathname.startsWith('/Users/')) {
        typeOfRepoServer._cache[serverKey] = 'Mac';
        return 'Mac';
    }

    // Fast path 2: return cached server platform if already probed in this session
    if (typeOfRepoServer._cache[serverKey]) {
        return typeOfRepoServer._cache[serverKey];
    }
    
    // Check home directory
    try{
        // Assume linux
        let baseUrl = `${urlParts.protocol}//${urlParts.username}@${serverHost}/home/${urlParts.username}`;  // ssh://host/home/jan
        if ( await fs_existsSync(baseUrl, sshKey)){
            typeOfRepoServer._cache[serverKey] = 'Linux';
            return 'Linux';
        }
        
        // Assume MacOS
        baseUrl = `${urlParts.protocol}//${urlParts.username}@${serverHost}/Users/${urlParts.username}`;  // ssh://host/Users/jan
        if ( await fs_existsSync(baseUrl, sshKey)){
            typeOfRepoServer._cache[serverKey] = 'Mac';
            return 'Mac';
        }
        
        
    }catch (err){
        console.error(err);
        return undefined
    }
    
    
}

async function setupSshServer( force = false ){ // Copies config, and executables to ssh server "$HOME/.Pragma-git" folder
    if (state.repoNumber < 0 || !state.repos || !state.repos[state.repoNumber]) {
        return;
    }
    const sshUrl = state.repos[state.repoNumber].localFolder;  
    if ( !sshUrl || !sshUrl.startsWith('ssh:') ){
        //console.log(`NOT A SSH URL -- ${sshUrl}`);
        return
    }
    if (!setupSshServer._initialized) {
        setupSshServer._initialized = new Set();
    }
    const urlParts = new URL( sshUrl);  // ssh://jan@home-jan-ubuntu:22/home/jan/Desktop/ssh_local_test'
    const serverHost = urlParts.host || urlParts.hostname;
    const serverKey = `${urlParts.username}@${serverHost}`;

    // Skip if helper scripts have already been uploaded to this user@host:port during this session
    if (!force && setupSshServer._initialized.has(serverKey)) {
        return;
    }

    // Query exact remote $HOME first (supports Linux, macOS, domain/LDAP home paths, and ~/.ssh/config aliases without username@)
    const userPrefix = urlParts.username ? `${urlParts.username}@` : '';
    const cachedPlat = (typeOfRepoServer._cache && typeOfRepoServer._cache[serverKey]) || (cachedLocalStatus && cachedLocalStatus.platform && cachedLocalStatus.platform[state.repoNumber]);
    const isMac = (urlParts.pathname.startsWith('/Users/') || cachedPlat === 'Mac');
    const primaryHome = isMac ? `/Users/${urlParts.username}` : `/home/${urlParts.username}`;
    const fallbackHome = isMac ? `/home/${urlParts.username}` : `/Users/${urlParts.username}`;
    let remoteHome = '';
    try {
        const probed = await sshExec(sshUrl, 'printf "%s" "$HOME"', { timeoutMs: 5000 });
        if (probed && probed.trim().startsWith('/')) {
            remoteHome = probed.trim();
        }
    } catch (probeErr) {}

    try{
        const baseUrl = `${urlParts.protocol}//${userPrefix}${serverHost}${remoteHome || primaryHome}`;
        await putFiles(baseUrl);
        setupSshServer._initialized.add(serverKey);
    }catch (err){
        try {
            const baseUrl = `${urlParts.protocol}//${userPrefix}${serverHost}${fallbackHome}`;
            await putFiles(baseUrl);
            setupSshServer._initialized.add(serverKey);
        } catch (err2) {
            console.warn('setupSshServer failed:', err2);
        }
    }
    
    // Internal function
    async function putFiles(baseUrl){
        // Ensure .Pragma-git exists and clean up any stale signaling or temp files from previous crashed sessions in a single SSH call
        try {
            await sshExec(baseUrl, `mkdir -p "$HOME/.Pragma-git" && rm -f '/tmp/git_diff_file_list.txt' "$HOME/.Pragma-git/.tmp/pragma-merge-running-ssh" "$HOME/.Pragma-git/.tmp/pragma-askpass-running-ssh" "$HOME/.Pragma-git/.tmp/askpass_first-ssh"`);
        } catch (ignoreErr) {}

        // Upload config, pragma-merge, and pragma-askpass-ssh concurrently over SFTP
        await Promise.all([
            sshPutSimple(
                CWD_INIT + pathsep + 'gitconfigs' + pathsep + 'pragma-git-config_linux_ssh_server',
                `${baseUrl}/.Pragma-git/pragma-git-config-ssh`
            ),
            sshPutSimple(
                CWD_INIT + pathsep + 'pragma-merge',
                `${baseUrl}/.Pragma-git/pragma-merge`
            ),
            sshPutSimple(
                CWD_INIT + pathsep + 'pragma-askpass',
                `${baseUrl}/.Pragma-git/pragma-askpass-ssh`
            )
        ]);
    }
 
}

function getMode(){
    return localState.mode;
}
function waitTime( delay) {
// Delay in milliseconds
   console.log("starting delay ")
   return new Promise( resolve => {
        setTimeout(
            function() {
                    resolve("delay ")
                    console.log("delay is done")
            }
            , delay
        )
  })
}

async function mkdir(dir, sshKey = ''){        // Make local or ssh folder
    if (! await fs_existsSync(dir, sshKey)){
        await fs_mkdir(dir, sshKey);   // Use this for both ssh-folder and local folder
    }
}
function rmLocalFile(localFile){
    if (fs.existsSync(localFile)){
        fs.unlinkSync(localFile);
    }
}

function setPath( additionalPath){
    
    let sep = ':';  // mac or linux
    if ( os.platform().startsWith('win') ){
        sep = ';';
    }
    
    // Add to path 
    try{
        process.env.PATH = defaultPath + sep + additionalPath; 
    }catch(err){
        console.log(err);
    }
    
    // Correct if empty
    if (additionalPath.length  == 0 ){
         process.env.PATH = defaultPath;
    }
    
}
function getSettingsDir(){
    return settingsDir;
}
function getDownloadsDir(){
    
    try{
        return downloadsFolder();  // This wasn't allowed on Windows with McAffee end point security, due to calling Windows registry
        
    }catch(err){
        // Multiple options
        
        // 1) Guess for Windows
        if ( ( process.platform == 'win32' ) && fs_existsSync( path.resolve( process.env.USERPROFILE + pathsep + 'Downloads' )) ){
           let downloadsFolder = path.resolve( process.env.USERPROFILE + pathsep + 'Downloads' );
           console.warn('getDownloadsDir - GUESSED DOWNLOADS FOLDER = ' + downloadsFolder);
           return downloadsFolder;
        }

        // TODO : Fallback: Use saved downloadsDir if folder exists, othrewise ask for download folder
        if ( fs_existsSync( state.downloadsDir ) ){
            // Saved downloadsDir exists
            console.error('TODO in getDownloadsDir - NOT IMPLEMENTED YET, SAVED DOWNLOADS FOLDER');
            return state.downloadsDir;
        }else{
            // Ask for downloads folder
            console.error('TODO in getDownloadsDir - NOT IMPLEMENTED YET, ASK FOR DOWNLOADS FOLDER');
            return 
        }
    }
    
}

function fixWindowsMappedNetworkDrive( folder, topFolder){  // Windows OS, return mapped network path (Z:/ ...)
/**     
    Purpose : Fix that 'git rev-parse --show-toplevel' returns UNC path when using mapped network drive
    
 
     folder    : a folder with mapped network (Z:\...) or UNC ( \\vll.se\Ytor\....)
     topFolder : "git rev-parse --show-toplevel" reports the repos top folder as a UNC network path (thus changing path if a mapped drive). 
     This function returns either:
      - topFolder's UNC path if not a mapped drive
      - topFolder with restored mapped path (Z:/...) 
    
     The idea:
    
     folder = "Z:\abc\repoTop\repoSubdir" => folder2 = "Z:/abc/repoTop/repoSubdir" ( work with '/' as path separators )
     topFolder = "//vll.se/Ytor/abc/repoTop"  (Thus "Z:"\ == "//vll.se/Ytor" )
    
     Compare paths
    
     
       folder2 :          Z:/           abc/repoTop/repoSubdir
       topFolder:         //vll.se/Ytor/abc/repoTop
    
       mappedTopFolder:   Z:/           abc/repoTop
    
                          drive         common
    
     Examples: 
     
       fixWindowsMappedNetworkDrive( "Z:\\abc\\repoTop\\repoSubdir", "//vll.se/Ytor/abc/repoTop")                 //  "Z:/abc/repoTop"
       fixWindowsMappedNetworkDrive( "\\\\vll.se\\Ytor\\abc\\repoTop\\repoSubdir", "//vll.se/Ytor/abc/repoTop")   //  "//vll.se/Ytor/abc/repoTop"
**/
                    
    // Exchange  ‘\’ with ‘/’
    let folder2 = folder.replaceAll('\\','/');    // Exchange ‘\’ with ‘/’
    
    // If folder2 is UNC path (//vll.se/...) then topFolder is correct
    if ( folder2.startsWith('//') ){
        return topFolder.replaceAll( '/', '\\');  // Return using Windows '\'
    }
    
    // Only applies if git rev-parse returned a UNC path (//server/share/...) for a mapped drive (Z:/...)
    let topFolderSlash = topFolder.replaceAll('\\', '/');
    if (!topFolderSlash.startsWith('//')) {
        return topFolder.replaceAll('/', '\\');
    }
    
    // 
    // Mapped drive -- replace path
    //
    
    let drive = folder2.substring(0,3);  // "Z:/"
    let rest = folder2.substring(3);     // "abc/repoTop/repoSubdir"

    console.log( `drive  = ${drive}`);
    console.log( `rest   = ${rest}`);
    
    // Determine common (loop increasing intial part of rest until not found within topFolder)
    let i = 1;
    while ( ( i < rest.length) & (  topFolder.includes( rest.substring(0,i) ) ) ){ 
        i++;
    }    
    let common = rest.substring(0,i);
    console.log( `common = ${common}`);
    
    // Remove trailing '/'
    if (common.endsWith('/')){
        common = common.substring( 0, common.length - 1);
    }
    console.log( `common = ${common}`);
    
    let mappedTopFolderPath = drive + common

    console.log( `topFolder = ${topFolder}`);
    console.log( `topFolder = ${mappedTopFolderPath}`);
    
    return mappedTopFolderPath.replaceAll( '/', '\\');     // Return using Windows '\' 
}

async function addExistingRepo( folder) {
		console.log(`Add repository folder = ${folder}`);
	
        // Get top folder
        var topFolder;
        try{

            
            // if ssh -- use full URL, if local figure out repo-top-folder
            if (folder.startsWith('ssh:')){

                topFolder = folder;  // adding ssh-folder assumes the URL points to the top folder of the repo
            }else{
					
	            // Find top folder of Repo
	            await simpleGit(folder).raw([ 'rev-parse', '--show-toplevel'], onShowToplevel);
	            function onShowToplevel(err, showToplevelResult){ console.log(showToplevelResult); topFolder = showToplevelResult } //repeated for readibility
			}
            
            // Remove windows EOL characters
            topFolder = topFolder.replace(/(\r\n|\n|\r)/gm, ""); 
    
        }catch(error){
            console.log(error);
        }
        
        // Windows -- keep mapped network drive (Z:)
        if ( (process.platform == 'win32') &&( !folder.startsWith('ssh:') ) ){
			topFolder = fixWindowsMappedNetworkDrive( folder, topFolder);
		}
        


        // Add folder last in  state array
        var index = state.repos.length;
        state.repos[index] = {}; 
        state.repos[index].localFolder = topFolder;
        
        // Fill in state array
        state.repos[index] = fixRepoSettingWithDefault( state.repos[index]);
        
        // Update only last repo -- Saves a lot of time compatred to cacheFolderStatus() which updates all repos
        await cacheLocalFolderExistStatus(index);   // sets  cachedLocalStatus
		await cacheRemoteOriginStatus(index);    // sets  cachedRemoteOrigins

        // Figure out URL of fork-parent (undefined if not a forked repo)
        let forkParentUrl;
        try{
            let remoteurl = state.repos[index].remoteURL;
            let provider = await gitProvider(remoteurl);
            
            forkParentUrl = await provider.getValue('fork-parent');
            
            state.repos[index].forkedFromURL = forkParentUrl;
            await opener.addUpstream( forkParentUrl);
            
        }catch (err){
            console.warn('Failed getting fork-parent URL :');
            console.warn(err);
        }
        
        // Clean duplicates from state based on name "localFolder"
        state.repos = util.cleanDuplicates( state.repos, 'localFolder' );  // TODO : if cleaned, then I want to set state.repoNumber to the same repo-index that exists
        try{
            // Set index to match the folder you added
            index = util.findObjectIndex( state.repos, 'localFolder', topFolder);  // Local function
        }catch(err){
            index = state.repos.length; // Highest should be last added
        }
        
        // Set to current
        state.repoNumber = index;
        localState.branchNumber = 0; // Should always start at 0, because that is the first one found in git lookup ( such as used in branchedClicked()  )
    
        // Set global
        state.repos[state.repoNumber].localFolder = topFolder;
        console.log( 'Git  folder = ' + state.repos[state.repoNumber].localFolder );
        
        await cacheBranchList();
}    
function selectInGraph(hash){
        
        if (localState.graphWindow){  
            const prevSelectedId = (localState.selectedDiv && localState.selectedDiv.id) ? localState.selectedDiv.id : '';
            if (graph_win && graph_win.window && typeof graph_win.window.selectCommitByHash === 'function') {
                graph_win.window.selectCommitByHash(hash, prevSelectedId);
            } else if (hash !==''){
                // Select by clicking
                let div = graph_win.window.document.getElementById( hash );
                if (div) {
                    div.scrollIntoView({behavior: "smooth", block: "center", inline: "nearest"});
                    div.firstElementChild.click();
                }
            }else if (prevSelectedId){
                // Deselect
                let div = graph_win.window.document.getElementById(prevSelectedId);
                if (div) div.classList.remove('selected');
            }
        }
    }

function setButtonText(){  // Store or Commit, depending on setting for autopush
    
    // Do nothing if no repos are defined
    if (state.repoNumber < 0){
        return  
    }
    
    // Store-button : Store or Commit depending on setting
    if (state.repos[state.repoNumber].autoPushToRemote && state.repos[state.repoNumber].allowPushToRemote){
        document.getElementById('store-button').innerText = 'Store';
    }else{
        document.getElementById('store-button').innerText = 'Commit';
    }
         
}
async function getLatestRelease( url,  wantPreRelease){  
    // getLatestRelease( RELEASE_URL, true)  // Get latest normal release
    // getLatestRelease( RELEASE_URL, false) // Get latest pre-release

    wantNormalRelease = !wantPreRelease;

    let outData; 
    
    await fetch(url)
    .then(response => response.json())
    .then(data => { 
        // First guess (use if wanting prerelease; or nothing else found)
        outData = data[0];
        
        // Make sure it is a normal release
        if (wantNormalRelease){
            let i = 0;
            while ( data[i].prerelease || (i < data.length)  ){
                if ( data[i].prerelease == false ){
                    outData = data[i];
                    console.log('i = ' + i + ' data[i].tag_name = ' +  data[i].tag_name);
                    break
                }else{
                    console.log('i = ' + i + ' data[i].tag_name = ' +  data[i].tag_name + '  (PRERELASE)');
                }
                i++; 
            }
        }
    });
    return outData; // outData.tag_name is latest release
} 

async function runCommandWithTimeout(command, args = [], timeoutMs = 10000) {
/**
 * Runs any shell command with a timeout, simulating execSync behavior without blocking the event loop.
 * @param {string} command - The command to run (e.g., 'ssh', 'ls', 'curl')
 * @param {object|array} args - Options or array of arguments for the command
 * @param {number} timeoutMs - Timeout in milliseconds
 * @returns {Promise<string>} - Resolves with stdout or throws with stderr
 */
  let execOptions = Array.isArray(args) ? {} : (args || {});
  return new Promise((resolve, reject) => {
    const proc = exec(command, execOptions);

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timeout = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGTERM');
      reject(new Error(`Time out after ${timeoutMs} ms --  ${command}`));
    }, timeoutMs);

    proc.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    proc.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    proc.on('close', (code) => {
      clearTimeout(timeout);
      if (timedOut) return;
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        reject(new Error(stderr.trim() || `Command failed with code ${code} --  ${command}`));
      }
    });
  });
}
async function multiPlatformExecSync( folder, cmd, forcelocal = false, mode, timeoutInMs = 2000, execExtra = {} ){  // Run git bash in 'folder', on all platforms. 
	 // Run command line program as in terminal
     //
     // Inputs:
     //    folder           folder to run command in
     //    cmd              command to run in terminal
     //
     // Optional inputs:
     //     forcelocal      Kept for backward compatibility (Windows always uses local Git Bash)
     //     mode            'timeout'
     //     timeoutInMs     
     //     execExtra       optional object, e.g. { sshKey: '...' }
     //
     // Output
     //     string output of command, trimmed  (without leading and trailing spaces)
	console.log(cmd.toString())
    let options = {};
    let out;
    
    // Set path if known (only for real local directories)
    let isDefinedFolder = ( folder !== undefined );
    let isLocalFolder = ( typeof folder === 'string' && !folder.startsWith('ssh:') );
    if ( isDefinedFolder && isLocalFolder ){  
        options.cwd = folder;
    }
    
    // Set time-out if defined
    if (mode == 'timeout'){
        options.timeout = timeoutInMs;  
    }

    // Attach SSH key environment if running an ssh operation
    if (folder && folder.startsWith('ssh:') && typeof sshKeyEnv === 'function') {
        let keyOverride = (execExtra && execExtra.sshKey) ? execExtra.sshKey : '';
        let keyEnvs = sshKeyEnv(folder, keyOverride);
        if (keyEnvs && Object.keys(keyEnvs).length > 0) {
            options.env = Object.assign({}, process.env, options.env || {}, keyEnvs);
        }
    }

    //
    // MacOS or Linux
    //
	if ( (process.platform === 'darwin') || (process.platform === 'linux') ) {
        try {
            return await runCommandWithTimeout(cmd, options, timeoutInMs);
        } catch (err) {
            if (folder && folder.startsWith('ssh:')) {
                console.error(err);
            }
            throw err;
        }
	}

    //
    // Windows (Git Bash for both local and SSH helper commands)
    //
	if (process.platform === 'win32') {
		if (folder && folder.startsWith('ssh:') && !forcelocal) {
			// Normalize embedded Windows drive paths (e.g. C:\foo -> /c/foo) for Git Bash
			cmd = cmd.replaceAll('\\', '/').replaceAll(/(^|[\s"'])([a-zA-Z]):\//g, (match, prefix, drive) => `${prefix}/${drive.toLowerCase()}/`);
		}

		const gitBashExe = (typeof getGitBashExecutable === 'function')
			? getGitBashExecutable()
			: 'C:\\Program Files\\Git\\bin\\bash.exe';
		const gitRoot = path.resolve(path.dirname(gitBashExe), gitBashExe.toLowerCase().includes('\\usr\\bin\\') ? '../..' : '..');
		const extraPaths = [
			path.join(gitRoot, 'cmd'),
			path.join(gitRoot, 'mingw64', 'bin'),
			path.join(gitRoot, 'usr', 'bin')
		];
		const baseEnv = Object.assign({}, process.env, options.env || {});
		const existingPath = baseEnv.PATH || baseEnv.Path || baseEnv.path || '';
		for (const k of Object.keys(baseEnv)) {
			if (k.toUpperCase() === 'PATH' && k !== 'PATH') {
				delete baseEnv[k];
			}
		}
		baseEnv.PATH = extraPaths.concat(existingPath ? [existingPath] : []).join(';');

		try {
			const winOptions = {
				...options,
				env: baseEnv,
				shell: gitBashExe
			};
			out = await runCommandWithTimeout(cmd, winOptions, timeoutInMs);
			return out;
		} catch (err) {
			console.warn('Warning:', err.message);
			const stderrStr = err.stderr ? err.stderr.toString() : '';
			if (stderrStr) console.warn('stderr:', stderrStr);
			const detailedMsg = stderrStr ? `${err.message || err} (stderr: ${stderrStr.trim()})` : (err.message || err);
			throw new Error(`multiPlatformExecSync error: = ${detailedMsg}`);
		}
	}

}
async function multiPlatformStartApp( folder, cmd, append){  // Start cmd in 'folder', on all platforms. 
    // Start freerunning program (so it will not be attached to pragma-git anymore
    //
    // append = true means that cmd and folder are appended after each other (good for fileBrowser, bad for opening terminal)
    
	 //Return string output without leading and trailing spaces
	console.log(cmd.toString())
	const { exec } = require('child_process');
    
    // Win Fix "/" to "\" 
    if (process.platform === 'win32') {
        folder = path.normalize(folder);
    }
    
    let appendedCmd = cmd;
    if (append){
        appendedCmd = `"${cmd}" "${folder}"`;
    }
    
    // Test if command starts from bash
    try{
        // Test if command is in bash path
        await multiPlatformExecSync( folder, `which "${cmd}" `);  // Fails if not in path
        
        // Run (and unref from pragma-git) if which command existed in path ( catch otherwise)
        if (process.platform === 'win32') {
            return exec( `"%PROGRAMFILES%\\Git\\bin\\sh.exe" -c " ${cmd} "`, {cwd: folder} ).unref();
        }else{
            return  exec( appendedCmd, {cwd: folder} ).unref();
        }
        return
    }catch (err){
        console.log(err);
    }
    
	if (process.mas) {
		console.warn('Skipping external launcher in Mac App Store sandbox:', cmd);
		return;
	}
	if (process.platform === 'darwin') {
		exec( `open -a "${cmd}" "${folder}"`).unref();  // On MacOS you can always append
	}else{
		exec( `${appendedCmd}`, {cwd: folder} ).unref();   
	}
}


// Git provider function

async function gitProvider(giturl, initialize = true){
    // Returns the provider instance (github, gitlab, or bitbucket) for giturl via General_git_rest_api.
    // If optional parameter 'initialize' = false, then provider is not initialized (useful for static calls like 'icon' or 'git-username').
    
    global.log( `gitProvider( ${giturl}) `)

    let General_git_rest_api = require(`${CWD_INIT}/apis_github_and_others/general_git_rest_api.js`);

    let provider;
    try{
        if (initialize){
            let creds = await getCredential(giturl);
            console.log(creds);
            let TOKEN = creds.password;
            let username = creds.username;
            provider = new General_git_rest_api(giturl, username, TOKEN);
            await provider.initialize( initialize);
        }else{
            await General_git_rest_api.detectProvider(giturl);
            provider = new General_git_rest_api(giturl);
        }
    }catch (err){
        provider = new General_git_rest_api(giturl);
        if (initialize){
            await provider.initialize( initialize);
        }
    }
    
    return provider;
}

//
// CI Status Cache & Query Functions
//

let ciQueryInProgress = false;
let ciMemoryCache = {};

function normalizeRepoUrl(url) {
    if (!url || typeof url !== 'string') return '';
    let clean = url.trim();

    // Local filesystem paths or file:// URLs are not remote hosting providers
    if (clean.startsWith('/') || clean.startsWith('\\') || /^[a-zA-Z]:[\\\/]/.test(clean) || clean.startsWith('file://')) {
        return '';
    }

    // Convert scp-style SSH: git@host:owner/repo(.git) or ssh://git@host:owner/repo
    clean = clean.replace(/^ssh:\/\//, '');
    if (clean.startsWith('git@')) {
        let afterAt = clean.substring(4);
        let colonIdx = afterAt.indexOf(':');
        let slashIdx = afterAt.indexOf('/');
        if (colonIdx !== -1 && (slashIdx === -1 || colonIdx < slashIdx)) {
            let host = afterAt.substring(0, colonIdx);
            let path = afterAt.substring(colonIdx + 1);
            clean = 'https://' + host + '/' + path;
        } else if (slashIdx !== -1) {
            clean = 'https://' + afterAt;
        }
    }

    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
        clean = 'https://' + clean;
    }

    try {
        let parsed = new URL(clean);
        let host = parsed.hostname.toLowerCase();
        let pathname = parsed.pathname.replace(/\/+$/, '');
        if (pathname.endsWith('.git')) {
            pathname = pathname.slice(0, -4);
        }
        return 'https://' + host + pathname;
    } catch (e) {
        clean = clean.replace(/\.git\/?$/, '').replace(/\/+$/, '');
        return clean;
    }
}

function findCachedCommit(commitMap, commitSha) {
    if (!commitMap || !commitSha) return null;
    if (commitMap[commitSha]) {
        return commitMap[commitSha];
    }
    let shaLower = commitSha.toLowerCase();
    if (shaLower.length >= 6) {
        for (let key of Object.keys(commitMap)) {
            let keyLower = key.toLowerCase();
            if (keyLower.startsWith(shaLower) || (keyLower.length >= 6 && shaLower.startsWith(keyLower))) {
                return commitMap[key];
            }
        }
    }
    return null;
}

function loadCiCache() {
    try {
        if (fs.existsSync(ciCacheFile)) {
            let data = fs.readFileSync(ciCacheFile, 'utf8');
            let cache = JSON.parse(data);
            let unified = {};
            for (let url of Object.keys(cache)) {
                let norm = normalizeRepoUrl(url) || url;
                if (!unified[norm]) unified[norm] = {};
                Object.assign(unified[norm], cache[url]);
                if (url !== norm) {
                    if (!unified[url]) unified[url] = {};
                    Object.assign(unified[url], cache[url]);
                }
            }
            return unified;
        }
    } catch (e) {
        console.error('Failed to load ci_cache.json:', e);
    }
    return {};
}

function saveCiCache(cache) {
    try {
        fs.writeFileSync(ciCacheFile, JSON.stringify(cache, null, 2), 'utf8');
    } catch (e) {
        console.error('Failed to save ci_cache.json:', e);
    }
}

function getCachedCiStatus(repoUrl, commitSha) {
    if (!repoUrl || !commitSha) return null;
    let normUrl = normalizeRepoUrl(repoUrl);
    let cache = loadCiCache();

    // 1. Check normalized URL in persistent cache
    let found = null;
    if (normUrl && cache[normUrl]) {
        found = findCachedCommit(cache[normUrl], commitSha);
    }
    // 2. Check raw repoUrl in persistent cache (backward compatibility)
    if (!found && cache[repoUrl]) {
        found = findCachedCommit(cache[repoUrl], commitSha);
    }
    // 3. Check any key whose normalized form matches normUrl
    if (!found && normUrl) {
        for (let key of Object.keys(cache)) {
            if (normalizeRepoUrl(key) === normUrl) {
                found = findCachedCommit(cache[key], commitSha);
                if (found) break;
            }
        }
    }
    if (found) {
        return found;
    }

    // 4. Check memory cache (exact and prefix)
    let keysToCheck = [
        (normUrl || repoUrl) + '#' + commitSha,
        repoUrl + '#' + commitSha
    ];
    for (let k of keysToCheck) {
        if (ciMemoryCache[k]) return ciMemoryCache[k];
    }
    if (commitSha.length >= 6) {
        let prefix = (normUrl || repoUrl) + '#';
        let shaLower = commitSha.toLowerCase();
        for (let k of Object.keys(ciMemoryCache)) {
            if (k.startsWith(prefix)) {
                let kSha = k.substring(prefix.length).toLowerCase();
                if (kSha.startsWith(shaLower) || (kSha.length >= 6 && shaLower.startsWith(kSha))) {
                    return ciMemoryCache[k];
                }
            }
        }
    }

    return null;
}

function setCachedCiStatus(repoUrl, commitSha, ciData) {
    if (!repoUrl || !commitSha || !ciData) return;
    let normUrl = normalizeRepoUrl(repoUrl) || repoUrl;
    let memKey = normUrl + '#' + commitSha;
    ciMemoryCache[memKey] = {
        status: ciData.status,
        url: ciData.url || null,
        timestamp: Date.now()
    };
    if (ciData.status === 'success' || ciData.status === 'failure') {
        let cache = loadCiCache();
        if (!cache[normUrl]) {
            cache[normUrl] = {};
        }
        cache[normUrl][commitSha] = {
            status: ciData.status,
            url: ciData.url || null
        };
        saveCiCache(cache);
    }
}

let lastRenderedCiKey = '';

function updateCiBadge(ciData) {
    let badge = document.getElementById('top-titlebar-ci-badge');
    let rerunBadge = document.getElementById('top-titlebar-ci-rerun');
    if (!badge) return;

    const status = (ciData && ciData.status) ? ciData.status : 'none';
    const unacquired = (ciData && ciData.unacquiredCount) ? ciData.unacquiredCount : 0;
    const renderKey = `${status}:${unacquired}`;
    if (renderKey === lastRenderedCiKey) return;
    lastRenderedCiKey = renderKey;

    if (!ciData || ciData.status === 'none' || !ciData.status) {
        badge.style.display = 'none';
        if (rerunBadge) rerunBadge.style.display = 'none';
        return;
    }

    if (rerunBadge) {
        const unacquired = ciData.unacquiredCount || 0;
        if (unacquired > 0) {
            rerunBadge.style.display = 'inline-block';
            rerunBadge.setAttribute('data-tooltip', `${unacquired} job${unacquired === 1 ? '' : 's'} did not start — click to rerun`);
        } else {
            rerunBadge.style.display = 'none';
        }
    }

    badge.style.display = 'inline-block';

    if (ciData.status === 'success') {
        badge.className = 'top-titlebar-ci-badge top-titlebar-ci-success tooltip-bottom';
        if ((ciData.unacquiredCount || 0) > 0) {
            // Wavy border on all 4 sides (offset phase) to indicate partial success
            badge.innerHTML = '<svg width="34" height="19" viewBox="0 0 34 19"><path d="M 2,1.5 Q 5.5,0 9,1.5 T 16,1.5 T 23,1.5 T 30,1.5 Q 32.5,2 31.5,5 T 31.5,11 T 31,16 Q 28,17.5 24,16 T 17,16 T 10,16 T 3,16 Q 0.5,14.5 1.5,11 T 1.5,5 T 2,1.5 Z"/><text x="10.25" y="9" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold">C</text><text x="23.5" y="9" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold">I</text></svg>';
            badge.setAttribute('data-tooltip', 'CI: Partial — some jobs did not start (click to view)');
        } else {
            badge.innerHTML = '<svg width="34" height="19" viewBox="0 0 34 19"><rect x="0.5" y="0.5" width="31" height="16" rx="3"/><text x="10.25" y="8.5" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold">C</text><text x="23.5" y="8.5" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold">I</text></svg>';
            badge.setAttribute('data-tooltip', 'CI: Passed (click to view)');
        }
    } else if (ciData.status === 'failure') {
        badge.className = 'top-titlebar-ci-badge top-titlebar-ci-failure tooltip-bottom';
        badge.innerHTML = '<svg width="34" height="19" viewBox="0 0 34 19"><g class="ci-piece-left"><path d="M 3.5,0.5 L 16,0.5 L 18,5 L 15,11 L 17,16.5 L 3.5,16.5 A 3,3 0 0 1 0.5,13.5 L 0.5,3.5 A 3,3 0 0 1 3.5,0.5 Z" stroke-linejoin="round"/><text x="10.25" y="8.5" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold">C</text></g><g class="ci-piece-right" transform="translate(8, 1.2) rotate(7 23.5 8.5)"><path d="M 18.5,0.5 L 28.5,0.5 A 3,3 0 0 1 31.5,3.5 L 31.5,13.5 A 3,3 0 0 1 28.5,16.5 L 19.5,16.5 L 17.5,11 L 20.5,5 L 18.5,0.5 Z" stroke-linejoin="round"/><text x="23.5" y="8.5" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold">I</text></g></svg>';
        badge.setAttribute('data-tooltip', 'CI: Failed (click to view)');
    } else if (ciData.status === 'pending') {
        badge.className = 'top-titlebar-ci-badge top-titlebar-ci-pending tooltip-bottom';
        badge.innerHTML = '<svg width="42" height="19" viewBox="0 0 42 19"><rect x="0.5" y="0.5" width="39" height="16" rx="3" stroke-dasharray="3,2" fill-opacity="0.05"/><text x="9" y="8.5" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold" font-style="italic">C</text><text x="18" y="8.5" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold" font-style="italic">I</text><text x="29" y="7.5" dominant-baseline="central" text-anchor="middle" font-family="Arial, sans-serif" font-size="10" font-weight="bold">...</text></svg>';
        badge.setAttribute('data-tooltip', 'CI: In progress (click to view)');
    } else {
        badge.style.display = 'none';
    }
}

async function queryCommitCiStatus(forceRefresh = false, targetSha = null) {
    if (!state.repos || state.repos.length === 0 || state.repoNumber === undefined || !state.repos[state.repoNumber]) {
        updateCiBadge({ status: 'none', url: null });
        return;
    }

    let repo = state.repos[state.repoNumber];
    let rawRemoteUrl = repo.remoteURL;
    let localFolder = repo.localFolder;

    if (!rawRemoteUrl) {
        updateCiBadge({ status: 'none', url: null });
        return;
    }

    let remoteUrl = normalizeRepoUrl(rawRemoteUrl);
    if (!remoteUrl || !remoteUrl.startsWith('http')) {
        updateCiBadge({ status: 'none', url: null });
        return;
    }

    let commitSha = (targetSha && typeof targetSha === 'string') ? targetSha.trim() : '';
    if (!commitSha) {
        let currentMode = (typeof getMode === 'function') ? getMode() : (localState.mode || '');
        if ((currentMode === 'HISTORY' || localState.historyNumber >= 0) && localState.historyHash && localState.historyHash !== '') {
            commitSha = localState.historyHash.trim();
        } else {
            try {
                let result = await simpleGit(localFolder).raw(['rev-parse', 'HEAD']);
                commitSha = (result || '').trim();
            } catch (e) {
                updateCiBadge({ status: 'none', url: null });
                return;
            }
        }
    }

    if (!commitSha) {
        updateCiBadge({ status: 'none', url: null });
        return;
    }

    // Try resolving full SHA if commitSha is short (e.g. "c22469")
    if (commitSha.length < 40 && localFolder) {
        try {
            let fullSha = await simpleGit(localFolder).raw(['rev-parse', commitSha]);
            if (fullSha && fullSha.trim().length === 40) {
                commitSha = fullSha.trim();
            }
        } catch (e) {}
    }

    // Check persistent and memory cache FIRST for an instant initial display (stale-while-revalidate)
    let cached = getCachedCiStatus(remoteUrl, commitSha);
    if (!forceRefresh && cached) {
        if (cached.status === 'success' || cached.status === 'failure') {
            updateCiBadge(cached);
        } else if (cached.status === 'pending') {
            updateCiBadge({ status: 'pending', url: cached.url || null, unacquiredCount: cached.unacquiredCount || 0 });
        }
    } else if (localState.ciStatus && localState.ciStatus.commitSha !== commitSha) {
        // If active commit changed and is not yet cached, hide badge to prevent displaying previous commit's badge
        updateCiBadge({ status: 'none', url: null });
    }

    // Debounce live network queries (30 seconds for terminal states, 4 seconds for pending/none)
    // Only skip the network request if we already performed a live query for this commit in this session
    let now = Date.now();
    let debounceMs = (localState.ciStatus && localState.ciStatus.status === 'pending') ? 4000 : 30000;
    if (!forceRefresh && localState.ciStatus &&
        localState.ciStatus.repoUrl === remoteUrl &&
        localState.ciStatus.commitSha === commitSha &&
        localState.ciStatus.lastChecked &&
        (now - localState.ciStatus.lastChecked < debounceMs)) {
        updateCiBadge(localState.ciStatus);
        return;
    }

    // Serialize non-cached network requests
    if (ciQueryInProgress) return;
    ciQueryInProgress = true;
    try {
        let provider = await gitProvider(remoteUrl, true);
        let ciResult = await provider.getValue('ci-status', commitSha);
        if (ciResult && ciResult.status && ciResult.status !== 'none') {
            setCachedCiStatus(remoteUrl, commitSha, ciResult);
        } else if (ciResult && ciResult.status === 'none') {
            setCachedCiStatus(remoteUrl, commitSha, { status: 'none', url: null });
        }

        if (ciResult && ciResult.status === 'pending') {
            setTimeout(() => {
                queryCommitCiStatus(true, commitSha);
            }, 4000);
        }

        // Only update UI if the active commit is still this commit!
        let activeNow = '';
        let curModeNow = (typeof getMode === 'function') ? getMode() : (localState.mode || '');
        if ((curModeNow === 'HISTORY' || localState.historyNumber >= 0) && localState.historyHash && localState.historyHash !== '') {
            activeNow = localState.historyHash.trim();
        } else {
            try {
                let res = await simpleGit(localFolder).raw(['rev-parse', 'HEAD']);
                activeNow = (res || '').trim();
            } catch (e) {}
        }

        if (activeNow === commitSha || (activeNow && (activeNow.startsWith(commitSha) || commitSha.startsWith(activeNow)))) {
            let finalStatus = (ciResult && ciResult.status) ? ciResult.status : 'none';
            let finalUrl = (ciResult && ciResult.url) ? ciResult.url : null;
            localState.ciStatus = {
                repoUrl: remoteUrl,
                commitSha: commitSha,
                status: finalStatus,
                url: finalUrl,
                unacquiredCount: (ciResult && ciResult.unacquiredCount) ? ciResult.unacquiredCount : 0,
                lastChecked: Date.now()
            };
            updateCiBadge(localState.ciStatus);
        }
    } catch (err) {
        console.warn('Error querying CI status:', err);
        // On error (e.g. rate limit 403 or server without CI), cache negative result in memory for 60 seconds
        // so we don't repeatedly spam the server or console on every 1-second interval loop
        localState.ciStatus = {
            repoUrl: remoteUrl,
            commitSha: commitSha,
            status: 'none',
            url: null,
            lastChecked: Date.now()
        };
        // Keep displaying the cached status if available; otherwise hide if commit changed
        if (cached && (cached.status === 'success' || cached.status === 'failure' || cached.status === 'pending')) {
            updateCiBadge(cached);
        } else {
            updateCiBadge({ status: 'none', url: null });
        }
    } finally {
        ciQueryInProgress = false;
    }
}

global.normalizeRepoUrl = normalizeRepoUrl;
global.findCachedCommit = findCachedCommit;
global.loadCiCache = loadCiCache;
global.saveCiCache = saveCiCache;
global.getCachedCiStatus = getCachedCiStatus;
global.setCachedCiStatus = setCachedCiStatus;
global.updateCiBadge = updateCiBadge;
global.queryCommitCiStatus = queryCommitCiStatus;
global.updateUpstreamBadge = updateUpstreamBadge;
global.updateMergeTooltip = updateMergeTooltip;
listUnstarredGithub = async function( state, owner, repo) {
    // state is state for pragma-git
    // owner is the repo-owner for the repo we wish to check if it has been starred by current (looped) repo
    // repo  is the repo with owner 'owner', which we want to checi if starred by current (looped) repo
    
    let myModule =  require('github-star.js');
    let allUnstarred = [];
    
    for (i = 0; i < state.repos.length; i++) {
        
        try{    
            let remoteUrl = state.repos[ i].remoteURL;
            if (! remoteUrl.includes('github.com')){
                continue;
            }
            
            let localFolder = state.repos[ i].localFolder;
            
            // TOKEN for current repo
            let creds = await getCredential( remoteUrl);
            let token = creds.password;
            
            let isStarred = await myModule.isRepositoryStarred( owner, repo, token);
            console.log( localFolder.split('/').pop() +  ' -- ' + token  + '  isStarred = ' + isStarred)
            if ( !isStarred){
               allUnstarred.push( state.repos[ i] );
            }
        }catch(err){
            console.warn(err);
        }
        
    }
    
    return allUnstarred
}

// Logging to file

const MAX_LOG_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB threshold
const KEEP_LOG_SIZE_BYTES = 1 * 1024 * 1024; // Keep latest 1 MB when rotating

function checkAndTruncateLogs() {
    truncateFileIfTooBig(MAINLOGFILE, MAX_LOG_SIZE_BYTES, KEEP_LOG_SIZE_BYTES, () => {
        // Reset the write stream so it reopens against the rotated file
        if (mainLogFileStream) {
            try { mainLogFileStream.end(); } catch (e) {}
            mainLogFileStream = undefined;
        }
    });

    // Also check mergelog.txt and askpasslog.txt
    truncateFileIfTooBig(SIGNALDIR + pathsep + 'mergelog.txt', MAX_LOG_SIZE_BYTES, KEEP_LOG_SIZE_BYTES);
    truncateFileIfTooBig(SIGNALDIR + pathsep + 'askpasslog.txt', MAX_LOG_SIZE_BYTES, KEEP_LOG_SIZE_BYTES);
}

function truncateFileIfTooBig(filePath, maxBytes, keepBytes, onRotated) {
    try {
        if (!fs.existsSync(filePath)) return;
        const stats = fs.statSync(filePath);
        if (stats.size > maxBytes) {
            const fd = fs.openSync(filePath, 'r');
            const buffer = Buffer.alloc(keepBytes);
            const startPos = stats.size - keepBytes;
            fs.readSync(fd, buffer, 0, keepBytes, startPos);
            fs.closeSync(fd);

            // Find first newline to avoid starting with a partial line
            let startIdx = buffer.indexOf(10); // '\n'
            const contentToKeep = (startIdx !== -1 && startIdx < buffer.length - 1)
                ? buffer.slice(startIdx + 1).toString('utf8')
                : buffer.toString('utf8');

            const header = `[--- LOG ROTATED: Truncated from ${(stats.size / (1024 * 1024)).toFixed(1)} MB at ${new Date().toISOString()} ---]` + os.EOL;
            fs.writeFileSync(filePath, header + contentToKeep, 'utf8');
            if (typeof onRotated === 'function') {
                onRotated();
            }
        }
    } catch (err) {
        console.warn('Error during log truncation check for ' + filePath, err);
    }
}

function pragmaLog(message){
    
    if ( message == undefined){
        message = 'undefined';
    }
    
    message = message.toString();
    

    // Remove anything between :// and @ 
    // Example : BLABLA https://user:passwd@github.com/JanAxelsson/imlook4d.git BLABLA 
    // =>        BLABLA https://CREDENTIALS@github.com/JanAxelsson/imlook4d.git BLABLA
    //
    // (works also for multiple URLs in text )
    let cleanedMessage = message.replace(/:\/\/[^/@]+@/g, "://CREDENTIALS@");

    
    // Create stream if not defined
    if (mainLogFileStream == undefined){
        mainLogFileStream = require('fs').createWriteStream(MAINLOGFILE, { 'flags': 'a', 'encoding': 'utf8'} );
    }
    
    // Write message to stream (strip NUL bytes from git output to keep log clean text for editors like Geany)
    let timeStamp = new Date().toISOString();
    let space = '   ';
    let safeMessage = cleanedMessage.replaceAll('\0', '');
    let output = timeStamp + space + safeMessage + os.EOL;
    mainLogFileStream.write( output);
}
function sendGitOutputToFile( id) {
    
    return (cmd, stdOut, stdErr, args) => {
        
        //const id = gitCounter;
        
        // Simplify simpleGit command to normal git
        filteredArgs = args.filter( e => { 
            let found = false;
            found = found || (e == '-c');
            found = found ||  e.includes( 'include.path');
            found = found ||  e.includes( 'porcelain');
            return !found}
        )
         
        pragmaLog( `   GIT [${id}]    : ${ ['git'].concat(filteredArgs).join(' ') }`);  // Add 'git' to args, and make string with ' ' between array elements
        pragmaLog( `   GIT [${id}]    : ${ ['git'].concat(args).join(' ') }`);  // Add 'git' to args, and make string with ' ' between array elements

        pragmaLog('');
        
        stdOut.on('data', buffer => { separateLines( `STDOUT [${id}]` , buffer.toString() ); pragmaLog( ' '); }); // End with blank line
        stdErr.on('data', buffer => { separateLines( `STDERR [${id}]` , buffer.toString() ) }); 
        
        
        function separateLines( prefix, multiLineString){
            // Add prefix before each row of message
            let lines = multiLineString.split("\n");
            for (var i = 0; i < lines.length; i++) {
                pragmaLog( `     ${prefix} ${lines[i]}`);
            }
        }
        
        //pragmaLog( '\n\n');
        
    }
}
function stackInfo( level ){
    //let stack = global.__stack;
    
    var orig = Error.prepareStackTrace;
    Error.prepareStackTrace = function(_, stack){ return stack; };
    var err = new Error;
    Error.captureStackTrace(err, arguments.callee);
    var stack = err.stack;
    

    if (stack.length <= level){ 
        return ' ';
    }


    let stackItem = stack[ level ]; // Stack level to report
    
    
    if (stackItem == undefined){
        return ' ';
    }
    
    let file = stackItem.getFileName().split('/');
    let fileName = file[file.length-1];
    
    let line = stackItem.getLineNumber();
    let funcName = stackItem.getFunctionName();
    
    return '   (' + funcName + '/' + fileName + '  line ' + line + ')';


}


// Update other windows

function getSensibleWindowSize(idealWidth, idealHeight) {
    const marginW = 40;
    const marginH = 60;
    const screenW = (window.screen && window.screen.availWidth) ? window.screen.availWidth : 1400;
    const screenH = (window.screen && window.screen.availHeight) ? window.screen.availHeight : 900;
    return {
        width: Math.min(idealWidth, Math.max(600, screenW - marginW)),
        height: Math.min(idealHeight, Math.max(500, screenH - marginH))
    };
}

async function showWindow(win){ // Show external window that was opened hidden
    
        // It seems that MacOS and Linux handles this differently (nwjs 0.85)
        // MacOS needs to set multiple windows BEFORE show.  Linux is the opposite 
        
        if (process.platform === 'linux') { 
            win.show();
        }
    
        // For systems that have multiple workspaces (virtual screens)
        if ( win.canSetVisibleOnAllWorkspaces() ){
            await win.setVisibleOnAllWorkspaces( state.onAllWorkspaces ); 
            await win.setAlwaysOnTop(state.alwaysOnTop);
        }
        
        
        if (process.platform === 'darwin') { 
            win.show();
        }
        
        if (process.platform === 'win32') { 
            win.show();
        }
        
                
        // General event listeners for all windows (Add Ctrl W, Inhibit Ctrl Q)
        //   NOTE: windows using  extended_find-in-nw  have its own closing of window
        win.window.document.addEventListener("keydown", evt => { 
            
                // Add Ctrl W event listener for closing window (except Main, which should not be closed this way -- preventing closing before others)
                if ( (evt.ctrlKey || evt.metaKey) && evt.keyCode === 87 ){
                    if ( win.title !== 'Main Window'){
                        win.close();
                    }
                }
                //console.log(evt.keyCode);
                
                // Inhibit Ctrl Q event listener for closing window
                if ( (evt.ctrlKey || evt.metaKey) && evt.keyCode === 81 ){
                    evt.preventDefault();
                    
                }
            } 
        )

} 
function fixNwjsBug7973( win){
    // Function name not relevant any more, since issue 7973 is fixed
    //
    // Commented out code was to fix the 7973 issue
    //
    // The end of the function is not related to the issue, and hence the function should still be called (TODO: give the function a better name)
    
    // Commented out code for issue 7973 -- because issue is fixed in nwjs 0.100.0 :
        // This function should be called after intercepting 'close' event for a spawned window
        // Nwjs bug 7973 is related to windows with same id growing each time they are opened again
        // See : https://github.com/nwjs/nw.js/issues/7973
        
        //// Hide and resize
        //win.hide();
        //resizeHeightBy = win.window.outerHeight - win.window.innerHeight;
        //win.resizeBy(0,-resizeHeightBy);
    
    // Code to keep :
    
    // Remove 'close' event handler, and then close window
    win.removeAllListeners('close');
    win.close(true)
}

async function updateGraphWindow(){
    
    await _update();
    if (localState.graphWindow){
        _callback( 'clicked-graph');
    }

    //win.focus();
}
async function updateSettingsWindow(){     // Update selected repo

    await _update();

    if (localState.settings){
        //settings_win.window.injectIntoSettingsJs(settings_win.window.document)  // Update whole settings window
                
                
        // Update repo in settings_win 
        try{
            await settings_win.window._callback('systemInfoClicked', {id: state.repoNumber }); // Updates everything in System Info tab
            await settings_win.window._callback('repoRadiobuttonChanged', {id: state.repoNumber });
            
        }catch(err){ 
        }
    }
    
    //win.focus();
}
async function updateSettingsRepoTable(){  // Only update Repo table
	try{
	    if (settings_win && settings_win.window && typeof settings_win.window.refreshSettingsRepoTable === 'function') {
	        await settings_win.window.refreshSettingsRepoTable();
	    } else {
	        settings_win.window.document.getElementById("settingsTableBody").innerHTML = ""; 
	        await settings_win.window.createHtmlTable(settings_win.window.document);
	    }
	    await updateSettingsWindow();  
        //win.focus();
	}catch(err){ 
	}
}

function syncGitignoreText(content) {
    try {
        if (settings_win && settings_win.window && typeof settings_win.window.setGitignoreText === 'function') {
            settings_win.window.setGitignoreText(content);
        }
    } catch (err) {}
}

function syncGitattributesText(content) {
    try {
        if (settings_win && settings_win.window && typeof settings_win.window.setGitattributesText === 'function') {
            settings_win.window.setGitattributesText(content);
        }
    } catch (err) {}
}

function applyCreatedRemoteUrl(outputURL) {
    try {
        if (settings_win && settings_win.window && typeof settings_win.window.applyCreatedRemoteUrl === 'function') {
            settings_win.window.applyCreatedRemoteUrl(outputURL);
        }
    } catch (err) {}
}
async function updateChangedListWindow(){
    
    //await _update();
    if (localState.fileListWindow){
        _callback('clicked-status-text')
    }

    //win.focus();
}

function showSshFileBrowser(sshFolder) {
    if (!sshFolder) return;

    if (sshFileBrowserWindows[sshFolder]) {
        try {
            sshFileBrowserWindows[sshFolder].focus();
            return;
        } catch (err) {
            delete sshFileBrowserWindows[sshFolder];
        }
    }

    let repoName = sshFolder.split('/').filter(Boolean).pop() || sshFolder;
    let title = `SSH Server Files - ${repoName}`;
    let browserSize = getSensibleWindowSize(650, 720);
    let url = 'sshFileBrowser.html?repo=' + encodeURIComponent(sshFolder);

    // If an SSH file browser is already open, offset the new window by ~20px down and right
    let openCount = Object.keys(sshFileBrowserWindows).length;
    let windowOptions = {
        show: false,
        width: browserSize.width,
        height: browserSize.height,
        title: title
    };

    let baseWin = ssh_file_browser_win;
    if (openCount > 0 && baseWin) {
        try {
            let offset = 20 * openCount;
            let screenW = (window.screen && window.screen.availWidth) ? window.screen.availWidth : 1400;
            let screenH = (window.screen && window.screen.availHeight) ? window.screen.availHeight : 900;
            let targetX = baseWin.x + offset;
            let targetY = baseWin.y + offset;
            if (targetX + browserSize.width > screenW) targetX = Math.max(0, screenW - browserSize.width - 20);
            if (targetY + browserSize.height > screenH) targetY = Math.max(0, screenH - browserSize.height - 20);
            windowOptions.x = targetX;
            windowOptions.y = targetY;
        } catch (e) {
            windowOptions.position = 'center';
        }
    } else {
        windowOptions.position = 'center';
    }

    gui.Window.open(url, windowOptions,
        win => win.on('loaded', () => {
            ssh_file_browser_win = win;
            sshFileBrowserWindows[sshFolder] = win;
            updateWindowMenu(title, 'ssh_file_browser_win');
            showWindow(win);

            win.on('close', function() {
                if (win.window && typeof win.window.requestCloseWithWarning === 'function') {
                    win.window.requestCloseWithWarning();
                } else {
                    onSshFileBrowserClosed(sshFolder, win);
                    fixNwjsBug7973(win);
                }
            });
        })
    );
}

function onSshFileBrowserClosed(sshFolder, closedWin) {
    if (sshFolder && sshFileBrowserWindows[sshFolder]) {
        delete sshFileBrowserWindows[sshFolder];
    }
    if (ssh_file_browser_win === closedWin) {
        let remainingKeys = Object.keys(sshFileBrowserWindows);
        ssh_file_browser_win = remainingKeys.length > 0 ? sshFileBrowserWindows[remainingKeys[remainingKeys.length - 1]] : undefined;
    }
    try {
        updateWindowMenu();
    } catch (e) {}
}

function showSshTerminal(sshFolder) {
    if (!sshFolder) return;

    if (sshTerminalWindows[sshFolder]) {
        try {
            sshTerminalWindows[sshFolder].focus();
            return;
        } catch (err) {
            delete sshTerminalWindows[sshFolder];
        }
    }

    let repoName = sshFolder.split('/').filter(Boolean).pop() || sshFolder;
    let title = `SSH Terminal - ${repoName}`;
    let termSize = getSensibleWindowSize(820, 520);
    let url = 'sshTerminal.html?repo=' + encodeURIComponent(sshFolder);

    let openCount = Object.keys(sshTerminalWindows).length;
    let windowOptions = {
        show: false,
        width: termSize.width,
        height: termSize.height,
        title: title
    };

    let baseWin = ssh_terminal_win;
    if (openCount > 0 && baseWin) {
        try {
            let offset = 24 * openCount;
            let screenW = (window.screen && window.screen.availWidth) ? window.screen.availWidth : 1400;
            let screenH = (window.screen && window.screen.availHeight) ? window.screen.availHeight : 900;
            let targetX = baseWin.x + offset;
            let targetY = baseWin.y + offset;
            if (targetX + termSize.width > screenW) targetX = Math.max(0, screenW - termSize.width - 20);
            if (targetY + termSize.height > screenH) targetY = Math.max(0, screenH - termSize.height - 20);
            windowOptions.x = targetX;
            windowOptions.y = targetY;
        } catch (e) {
            windowOptions.position = 'center';
        }
    } else {
        windowOptions.position = 'center';
    }

    gui.Window.open(url, windowOptions,
        win => win.on('loaded', () => {
            ssh_terminal_win = win;
            sshTerminalWindows[sshFolder] = win;
            updateWindowMenu(title, 'ssh_terminal_win');
            showWindow(win);

            win.on('close', function() {
                onSshTerminalClosed(sshFolder, win);
                fixNwjsBug7973(win);
            });
        })
    );
}

function onSshTerminalClosed(sshFolder, closedWin) {
    if (sshFolder && sshTerminalWindows[sshFolder]) {
        delete sshTerminalWindows[sshFolder];
    }
    if (ssh_terminal_win === closedWin || !closedWin) {
        let remainingKeys = Object.keys(sshTerminalWindows);
        ssh_terminal_win = remainingKeys.length > 0 ? sshTerminalWindows[remainingKeys[remainingKeys.length - 1]] : undefined;
    }
    try {
        updateWindowMenu();
    } catch (e) {}
}


// Dialogs

async function tag_list_dialog(){
            
            let tagList;
            
            try{
                // List tags

                await simpleGit( state.repos[state.repoNumber].localFolder ).tag( ['--list'], onTagList);
                function onTagList(err, result) {console.log(result);console.log(err); tagList = result };
                
                // Make array of tags (from one result-string)
                localState.arrayTagList = tagList.split(os.EOL);
            
            }catch(err){
                console.log('Error in tagList()');
                console.log(err);
            }
    
    
            gui.Window.open('tagList.html#/new_page' ,
                {
                    id: 'tagListWindowId',
                    position: 'center',
                    title: "Select one tag"
                }
            ); 
            
            localState.tagListWindow = true;

}
function displayAlert(title, message){
    
    // Copied from settings.js
    
    // Writes into alertDialog in settins.html
    // Example:
    //  divId = "resultRepo" (with title=resultRepoTitle, message=resultRepoMessage)
    //
    // first argument is ignored
    
    pragmaLog('   displayAlert : ' );
    pragmaLog('      title   = ' + title);
    pragmaLog('      message = ' + message);
    

    document.getElementById('alertTitle').innerHTML = title;
    document.getElementById('alertMessage').innerHTML = message;
    
    // Show message
    document.getElementById('alertDialog').showModal();
}
function displayLongAlert(title, message, type){
    /**
     * A simple wrapper to make a long alert with same paramters as for the short displayAlert
     * 
     * title   --message title 
     * message -- message text 
     * type -- 'warning' (yellow border) or 'error' (red border)
     * 
     * Example: 
     *   displayLongAlert('test', 'test message text', 'warning')
     */

    pragmaLog('   displayLongAlert : ' );
    pragmaLog('      type    = ' + type);
    pragmaLog('      title   = ' + title);
    pragmaLog('      message = ' + message);

    let buttonHtml = `<button class="OK-button" onclick="window.close(true);"> OK  </button> `;
    showDialogInOwnWindow(title, message, buttonHtml, 'auto', type);
}
  
    function showDialogInOwnWindow( title, message, buttonsHtml, maxHeight, type){  // External alert dialog
        /**
         * title   --message title 
         * message -- message text 
         * buttonsHtml -- html for buttons
         * maxHeight -- max dialog window height ( 260,  'auto')
         * type -- 'warning' (yellow border) or 'error' (red border)
         * 
         * The dialog opens and is placed center top with main window.
         * Dialog grows up to certain height, after which the message gets a scroll bar
         * OK button does nothing more than closing the dialog
         * 
         * Multiline messages have \n end of lines, which are converted to <br>
         * 
         * If there is a suggested git command starting the line, a "run"-link is added
         */
         
            // Harden, if message is object
            if (typeof message == 'object'){
                message = message.toString();
            }
            
            let messageHtmlFormat = '<code>' + message.replaceAll('\n', '<br>')+ '</code>';
            messageHtmlFormat = makeGitCommandRunnable( messageHtmlFormat);
            
            console.log('win.cWindow.left = ' + win.cWindow.left);
            console.log('win.cWindow.top = ' + win.cWindow.top);
        
            console.log(gui.Window.get());
        
            // Open new window -- and create closed-callback
            gui.Window.open('externalDialog.html#/new_page', 
                {   position: 'center',
                    frame: false,
                    show: false
                },
                function(cWindows){ 


                    cWindows.on('loaded', 
                        function(){
                            
                            cWindows.on('close', function() { 
                                fixNwjsBug7973( cWindows);
                            } );

                            if (cWindows.window && typeof cWindows.window.setDialogContent === 'function') {
                                const mainWin = gui.Window.get();
                                cWindows.window.setDialogContent(
                                    type,
                                    title,
                                    messageHtmlFormat,
                                    buttonsHtml,
                                    maxHeight,
                                    mainWin.x,
                                    mainWin.y,
                                    mainWin.width,
                                    global.state.zoom
                                );
                            } else {
                                // Set Class
                                cWindows.window.document.body.classList.add(type)
                                 
                                // Set HTML
                                cWindows.window.document.getElementById('title').innerHTML = title;
                                cWindows.window.document.getElementById('messageText').innerHTML = messageHtmlFormat;
                                cWindows.window.document.getElementById('buttonDiv').innerHTML = buttonsHtml;
                                                       
                                // Set initial dialog dimensions 
                                let dialogHeight = cWindows.window.document.getElementById('content').scrollHeight + 50;
                                let dialogWidth = cWindows.window.document.getElementById('messageText').scrollWidth + 100;  // Add paddings etc which are used on parent elements
                                
                                // Position centered in x, aligned near top
                                let pMidx = gui.Window.get().x + 0.5 * gui.Window.get().width;
                                const offsetY = 48;  // slightly below main window
                                let x = pMidx - 0.5 * dialogWidth;
                                if (x <0)
                                    x = 0;
                                cWindows.moveTo( Math.round(x) , gui.Window.get().y + offsetY);

                                
                                // Handle too 'auto' when dialog becomes too high
                                MAXHEIGHT = 800;
                                if ( (maxHeight == 'auto')&&(dialogHeight > MAXHEIGHT) ){
                                    dialogHeight = MAXHEIGHT;
                                }
                                
                                // Zoom setting for windows (see Settings dialog)
                                let windowZoom = global.state.zoom;
                                dialogWidth = Math.round(dialogWidth * windowZoom);
                                dialogHeight = Math.round(dialogHeight * windowZoom);

                                // Set window size and show
                                cWindows.resizeTo( dialogWidth, dialogHeight)
                                showWindow(cWindows); // state.onAllWorkspaces=true opens in 1:st workspace. Workaround: creating window hidden (and then show)
                    
                                // Workaround so it is not hidden by windows
                                cWindows.setAlwaysOnTop(true); 
                                
                                // Set window title-bar text
                                cWindows.window.document.title = type;
                            }
                        }
                    );
    
                }

            );
            
            function makeGitCommandRunnable(messageHtmlFormat){
                    // The purpose of this function is to make any git command in the html text clickable
                    
                    // Example input : messageHtmlFormat = "<code>Error: fatal: detected dubious ownership in repository at '/mnt/Data/Projects/PETALGORITHMS/Code Master'<br>To add an exception for this directory, call:<br><br>\tgit config --global --add safe.directory '/mnt/Data/Projects/PETALGORITHMS/Code Master'<br></code>"
                    lines = messageHtmlFormat.split('<br>')
                    
                    let CD = `cd '${localState.lastSimpleGitFolder}'`;  
                    
                    let a = '';
                    for (let line of lines) {
                        
                        if (line.trim().startsWith('git') ){  //Work with line starting with "git"
                            let inputline = line;
                            
                            // NOTE : multiPlatformExecSync is ALSO defined in externalDialog.html, where this link is used
                            let CMD = `let out = multiPlatformExecSync( \`${CD} ; ${line}\` );`  // Works also if CD fails (runs second command without a cd)
                            line = inputline.replaceAll('\t','&nbsp;&nbsp;&nbsp;&nbsp;');  // Tabs
                            line = `${line} </code>
                                <a  href="javascript:void(0);"  onclick="
                                    try{ 
                                        ${CMD}
                                        document.getElementById('onRunExitStatus').style.color='var(--green-text)';
                                        document.getElementById('onRunExitStatus').innerText = ' -- DONE!';
                                    }catch(err){
                                        document.getElementById('onRunExitStatus').style.color='var(--red-text)'
                                        document.getElementById('onRunExitStatus').innerText = ' -- FAIL!';
                                        opener.displayLongAlert('Failed command', err, 'error')
                                    }
                                    "
                                >[run]</a>
                                <span id="onRunExitStatus"></span>
                            <code> `;  // Replace output line
                            
                            console.log(CMD);

                        }                                 
                        a += line + '<br>';  // Build modified text
                    }
                    return a;
                }
            
    
    }
    async function showUserDialog(test){
        // input: test -- if true, bail out when authorName is known
        //
        // Bails out if git is not installed
        
        
        if (state.git == false){
            return    // Bail out if git is not installed -- no way to get author info without git
        }
         
        let folder = state.repos[state.repoNumber].localFolder;
        
        // Get values according to git-config
        let authorName = '';
        let authorEmail = '';
     
        let configList = await gitConfigList(folder); 
        
        try{
            console.log(configList);
            authorName = configList['user.name'];
            console.log('authorName = ' + authorName);
        }catch(err){
            console.log(err);
            authorName = undefined;
        }
        
        try{
            console.log(configList);
            authorEmail = configList['user.email'];
            console.log('authorEmail = ' + authorEmail);
        }catch(err){
            console.log(err);
            authorEmail = undefined;
        }
        
        let authorNameIsKnown = (  authorName !== undefined );
        authorNameIsKnown = authorNameIsKnown && (  authorName.trim() !== '' ); // Add that it has to be non-empty string
        if ( test &&  authorNameIsKnown){
            return // Bail out if authorname-test is asked for, AND authorname is known
        }
        
        
        // Make empty string for dialog
        if (authorName == undefined){
            authorName = '';
        }       
         
        if (authorEmail == undefined){
            authorEmail = '';
        }

        const title = 'Git needs Author information';
        
        console.warn(`'Git needs Author information'  -- showUserDialog( ${test} )`);
        
        // Message text
        let message =  
        `
            <dialog id="alertDialog"  class="warning">  
                <b><div> Input missing </div></b>
                <br> 
                <div>
                    Author's information cannot be empty &nbsp;&nbsp;&nbsp;
                    <button style="float:right" onclick="document.getElementById('alertDialog').close();">
                        OK
                    </button>  
                </div> 
            </dialog>  

            <p>
                Required global author information (your user).
            </p>
            
            <table>            
              <tr style="border: none;">
                    <td>
                        <label for="authorName"> Author's name (required):</label> <br>
                        <input id="authorName" type="text" size="80" value="${authorName}"/>
                    </td>
              </tr>
              <tr>
                    <td>                
                        <label for="authorEmail"> Author's email :</label> <br>
                        <input id="authorEmail" type="text" size="80" value="${authorEmail}"/>
                    </td>
                </tr>
            </table>   
            `; 
        message = message.replaceAll('\n',' '); // Remove EOL from html formatting 

        
        let buttonHtml = `
            <button id="okButton"
                onclick=" 
                    author = document.getElementById('authorName').value;
                    email = document.getElementById('authorEmail').value;
                    console.log(author)
                    if ( author.trim() == ''){ 
                        document.getElementById('alertDialog').show();
                    }else{
                        opener.setAuthorInfo( author, email );
                        window.close();
                    } "
                    >
                OK
            </button>  
            `;

        
               
        showDialogInOwnWindow(title, message, buttonHtml, 'auto', 'warning');        
    }
        async function setAuthorInfo( authorName, authorEmail){
            if (authorName.trim() !== ''){
                try{
                    commands = [ 'config', '--global', 'user.name', authorName];
                    console.log('set authorName = ' + authorName);
                    await simpleGitLog().raw(commands ,onConfig);
                    function onConfig(err, result ){ console.log(result); console.log(err);   }
                }catch(err){
                    console.log('Failed storing git user.name');
                }
            }else{
                console.log('Skipped storing git user.name -- because empty');
            }   
            
            if (authorEmail.trim() !== ''){
                try{  
                    commands = [ 'config', '--global', 'user.email', authorEmail];
                    console.log('set authorEmail = ' + authorEmail);
                    await simpleGitLog().raw(commands ,onConfig);
                    function onConfig(err, result ){ console.log(result); console.log(err);   }
                }catch(err){
                    console.log('Failed storing git user.email');
                }
            }else{
                console.log('Skipped storing git user.email -- because empty');
            }   
        }
    

function downloadNewVersionDialog(){
    
    
    document.getElementById('currentVersion').innerText = localState.currentVersion;
    document.getElementById('newVersion').innerText = localState.LATEST_RELEASE;
    document.getElementById('newVersion2').innerText = localState.LATEST_RELEASE;
    
    // Show only if you have not previously selected to skip this version
    if ( localState.LATEST_RELEASE !== state.ignoredVersion ){
        pragmaLog('show modal dialog = newVersionDetectedInputDialog' );
        pragmaLog('   currentVersion = ' + localState.currentVersion );
        pragmaLog('   newVersion     = ' + localState.LATEST_RELEASE );
        document.getElementById('newVersionDetectedInputDialog').showModal();
    }
}


// "Window"-menu (Tray and MacOS) 
async function updateWindowMenu(){  // Updates MacOS and Tray "Window"-menus
    //updateMacMenu();  // (Ignores if not MacOS)
    createMacMenu()
    await updateTrayMenu(); 
    
   //await window.setTimeout( () =>{tray.menu = tray.menu}, 500 )
}
function createMacMenu(){  // Creates MacOS menu (or ignores if not MacOS)

     if (process.platform !== 'darwin'){
        return
    }     
    
      // Assumption:  Window menu exists, and is last to the right
    
    
    // Read localized Window name (using original Window menu)
    let mb0 = new gui.Menu({type: 'menubar'});
    mb0.createMacBuiltin('Main Window',{hideEdit: false, hideWindow: false}); // NOTE: hideEdit = true, stops shortcuts for copy/paste
    
    let localWindowMenuName = mb0.items[mb0.items.length -1].label;  // Copy correct name for current language
    
    
    // Replace with own Window Menu (use localized name from above)
    mb = new gui.Menu({type: 'menubar'});
    mb.createMacBuiltin('Main Window',{hideEdit: false, hideWindow: true}); // NOTE: hideEdit = true, stops shortcuts for copy/paste

    mb.append(
        new gui.MenuItem({
            label: localWindowMenuName,
            submenu: new gui.Menu()
        })
    );
    
    
    // Assume Window menu is last to the right
    let WindowMenu = mb.items.length - 1;    
    macWindowsMenu = mb.items[WindowMenu];
    macWindowsMenu.submenu = makeWindowMenu();
    
    // Show menu
    gui.Window.get().menu = mb;
    
}
function createTrayMenu(){  // Creates Tray menu
    tray = new nw.Tray( { icon: 'images/iconx32.png' ,  iconsAreTemplates: false } );
    tray.tooltip = 'Pragma-git';
    updateTrayMenu();
    showWindowsTrayHintIfFirstTime();
}

function showWindowsTrayHintIfFirstTime() {
    // Only execute on Windows OS
    if (process.platform !== 'win32') {
        return;
    }

    // Check if user has already seen the hint via settings.json
    if (state.hasSeenTrayHint === true) {
        return;
    }

    try {
        nw.Screen.Init();
    } catch (e) {
        // Safe to ignore if already initialized
    }

    const screens = nw.Screen.screens;
    if (!screens || screens.length === 0) {
        return;
    }

    const primaryScreen = screens.find(s => s.is_primary) || screens[0];
    const bounds = primaryScreen.bounds;
    const workArea = primaryScreen.work_area;

    const HINT_WIDTH = 350;
    const HINT_HEIGHT = 345;
    const marginFromTaskbar = 10;
    const arrowOffsetFromRight = 260; // Offset from right edge (shifted ~1 icon width to the left)

    let posX = Math.round(bounds.x + bounds.width - arrowOffsetFromRight - (HINT_WIDTH / 2));
    let posY = Math.round(workArea.y + workArea.height - HINT_HEIGHT - marginFromTaskbar);

    posX = Math.max(bounds.x + 10, Math.min(posX, bounds.x + bounds.width - HINT_WIDTH - 10));
    posY = Math.max(bounds.y + 10, posY);

    const windowOptions = {
        frame: false,
        transparent: true,
        always_on_top: true,
        show_in_taskbar: false,
        resizable: false,
        width: HINT_WIDTH,
        height: HINT_HEIGHT,
        x: posX,
        y: posY,
        show: true
    };

    // Slight delay so main window startup settles before hint appears
    setTimeout(() => {
        nw.Window.open('hint.html', windowOptions, function(hintWin) {
            // Window stays open until user interacts with it (no auto-dismiss timer)
        });
    }, 800);
}

async function updateTrayMenu(){  // Update Tray menu   (same as MacOS but with additional 'Quit')
    tray.menu = makeWindowMenu(true);
    
    // Only in tray-menu ( Somehow 
    tray.menu.append(new gui.MenuItem({ type: 'separator' }));
       
    let click = () =>  {  _callback('clicked-close-button') } ;
    let quitLabel = (process.platform === 'win32') ? 'Quit    ' : 'Quit';
    tray.menu.append(new gui.MenuItem( {  label: quitLabel,  click: click }  )); 
    tray.menu.append(new gui.MenuItem({ type: 'separator' }));
    
    // Linux fix
    await window.setTimeout( () =>{tray.menu = tray.menu}, 100 ); // Any short delay seems to work (even 0)
}
    function makeWindowMenu(isTrayMenu = false){ // Generates the "Window" Menu 
        let newWindowMenu = new nw.Menu();
        
        // On Windows tray menus, add ~4 characters of trailing padding so text doesn't look cut off next to the wide left gutter
        const pad = (text) => (isTrayMenu && process.platform === 'win32') ? text + '    ' : text;
        
        //
        // Show, Hide, Close window items
        //
        
        // Menu : Show all
        let click = `() =>  { showAllWindows( ) } `;
        newWindowMenu.append(new gui.MenuItem( {  label: pad("Show Windows"),  click: eval(click) }  )); 
        
        click = `() =>  { hideAllWindows( ) } `;
        newWindowMenu.append(new gui.MenuItem( {  label: pad("Hide Windows"),  click: eval(click) }  ));
        
        click = `() =>  { closeAllWindows( ) } `; 
        newWindowMenu.append(new gui.MenuItem( {  label: pad("Close Windows"),  click: eval(click) }  )); 
         
        // Add separator
        newWindowMenu.append(new gui.MenuItem({ type: 'separator' }));
        
        //
        // List of Windows
        //
        gui.Window.getAll( 
            
            function allWindowsCallback( windows) {
                for (let i = 0; i < windows.length; i++) {
                    let win_handle =  windows[i];
                    
                    try{
                        // Get start of title, to use to lookup variable name
                        let title = win_handle.title;
                        let firstWordInTitle = title.split(' ')[0]
                        let winHandleNameAsString = windowNamesStartsWith[firstWordInTitle];  // Lookup name of handle-variable from first word in title
                        
                        // Fix for Pragma-merge window, which has title 'Pragma-merge (<filename>)' or 'File = <filename>'
                        if (firstWordInTitle === 'File') {
                            let fileName = path.basename(title.replace(/^File\s*=\s*/, ''));
                            title = fileName ? `Pragma-merge (${fileName})` : 'Pragma-merge';
                        } else if (title.startsWith('Pragma-merge (')) {
                            // Already formatted as Pragma-merge (<filename>)
                        } else if (title.startsWith('Pragma-merge -- ')) {
                            let fileName = path.basename(title.substring('Pragma-merge -- '.length).replace(/\s*\( READ-ONLY VIEW \)\s*$/, ''));
                            let isReadOnly = title.includes('( READ-ONLY VIEW )');
                            title = fileName ? `Pragma-merge (${fileName})${isReadOnly ? ' (READ-ONLY)' : ''}` : title;
                        }
        
                        console.log('Adding to menu = ' + title);
                            
                        // Add to menu (focus the specific window instance directly)
                        newWindowMenu.append( new gui.MenuItem( { label: pad(title), click: () => { win_handle.focus(); } } ) ); 
                        
                    }catch (err){
                        
                    }
    
                }    
            } 
        );
    
        // Return menu
        return newWindowMenu;
    }
    function showAllWindows(){
    
        gui.Window.getAll( 
            
            function allWindowsCallback( windows) {
                for (let i = 0; i < windows.length; i++) {
                    let win_handle =  windows[i];
                    win_handle.focus();
                }    
            } 
        );
    }
    function hideAllWindows(){
    
            gui.Window.getAll( 
            
                function allWindowsCallback( windows) {
                    for (let i = 0; i < windows.length; i++) {
                        let win_handle =  windows[i];
                        if ( win_handle.title !== 'Main Window'){
                            win_handle.minimize();
                        }
                    }    
    
                } 
            );
    }
    function closeAllWindows(){
        
            gui.Window.getAll( 
            
                function allWindowsCallback( windows) {
                    for (let i = 0; i < windows.length; i++) {
                        let win_handle =  windows[i];
                        if ( win_handle.title !== 'Main Window'){
                            win_handle.close();
                        }
                    }    
    
                } 
            );
            
            
    }
    function closeWindowsByTitle( title){  // Close all windows with document.title
        
            gui.Window.getAll( 
            
                function allWindowsCallback( windows) {
                    for (let i = 0; i < windows.length; i++) {
                        let win_handle =  windows[i];
                        if ( win_handle.title == title){
                            win_handle.close();
                        }
                    }    
    
                } 
            );
            
            
    }



// Title bar

function setTitleBar( id, text){
    if (text.length == 0){
        text = " ";
    }
    // Update only if changed (no need to redraw)
    if ( document.getElementById(id).innerHTML !== text){
        document.getElementById(id).innerHTML = text;
    }
    //console.log('setTitleBar (element ' + id + ') = ' + text);
}
function updateImageUrl(image_id, new_image_url) {
  var image = document.getElementById(image_id);
  if (image)
    image.src = new_image_url;
}
function focusTitlebars(focus) {
  if (focus === undefined) {
    focus = (typeof document !== 'undefined' && document.hasFocus && document.hasFocus());
  }
  let isDark = (document.body && document.body.classList.contains('dark')) || (typeof localState !== 'undefined' && localState.dark);
  let bg_color;
  if (isDark) {
    bg_color = focus ? "#404040" : "#303030";
  } else {
    bg_color = focus ? "#ebedf0" : "#e0e2e6";
  }
    
  var titlebar = document.getElementById("top-titlebar");
  if (titlebar)
    titlebar.style.backgroundColor = bg_color;
  titlebar = document.getElementById("bottom-titlebar");
  if (titlebar)
    titlebar.style.backgroundColor = bg_color;
  titlebar = document.getElementById("left-titlebar");
  if (titlebar)
    titlebar.style.backgroundColor = bg_color;
  titlebar = document.getElementById("right-titlebar");
  if (titlebar)
    titlebar.style.backgroundColor = bg_color;
}
function updateContentStyle() {
 
    
    
    // zoom factor
    var zoom = state.zoomMain;
    window.document.body.style.zoom = zoom;
    
    return
}


// Message

function writeTextOutput(textOutputStruct){
    document.getElementById('message').value = textOutputStruct.value;
    
    if (textOutputStruct.placeholder !== undefined){
        document.getElementById('message').placeholder = textOutputStruct.placeholder; 
    }
     
    if (textOutputStruct.readOnly !== undefined){
        document.getElementById('message').readOnly = textOutputStruct.readOnly;  
    }    
    
    // Set message color for edit or for history
    if (textOutputStruct.readOnly){
        document.getElementById('message').style.color='var(--message-color)';  // History
    }else{
        document.getElementById('message').style.color='var(--text)'; // Edit
    }

    let badgeEl = document.getElementById('messageBadge');
    if (badgeEl) {
        if (textOutputStruct.readOnly && typeof localState !== 'undefined' && localState.historyNumber >= 0 && localState.historyDate) {
            let longDate = localState.historyDate;
            let shortDate = longDate.length >= 16 ? (longDate.substring(11, 16) + ' (' + longDate.substring(0, 10) + ')') : longDate;
            badgeEl.textContent = shortDate;
            badgeEl.title = (localState.historyAuthor ? localState.historyAuthor + ' — ' : '') + longDate;
            badgeEl.setAttribute('data-mode', 'history');
            badgeEl.style.display = shortDate ? 'inline-block' : 'none';
        } else {
            badgeEl.style.display = 'none';
            badgeEl.removeAttribute('data-mode');
        }
    }
    
    textOutput = textOutputStruct;
}
async function writeTimedTextOutput(textOutputStruct, time){
    // Give the user the time to read the message, then restore previous message
    
    // Pause timer
    isPaused = true;
    
    
    // Store old message
    let oldTextOutput = textOutput;
    
    // Show new message and wait
    //writeMessage( message, placeholder);
    textOutput.value = textOutputStruct.value;
    textOutput.placeholder = textOutputStruct.placeholder;
    writeTextOutput( textOutput);
    await waitTime( time).catch({});

    
    // Restore old message (if user hasn't written something in the wait time
    if ( (textOutput.value.length )== 0 ){
        //writeMessage( oldMessage, placeholder);
        textOutput = oldTextOutput;
        writeTextOutput( textOutput);
    }
    
    // Restart timer
    isPaused = false;      
    
}
function readMessage(){
    // returns message text ( which consists of a title row, OPTIONALLY followed by an empty line and a long multi-line message)
    try{
        let message = document.getElementById('message').value;
        return message;
    }catch(err){
        console.log(err);
        textOutput.value = '';
        return textOutput;
    }
    
}

let _saveDraftTimeout = null;

function saveCurrentRepoDraftMessage(syncSave = false, repoIdx = state.repoNumber) {
    if (typeof window !== 'undefined' && !window._msgAllowAction && getMode() === 'NO_FILES_TO_COMMIT') {
        return;
    }
    if (repoIdx >= 0 && state.repos && state.repos[repoIdx]) {
        if (localState.historyNumber < 0 && getMode() !== 'HISTORY') {
            state.repos[repoIdx].draftMessage = readMessage();
            if (syncSave) {
                if (_saveDraftTimeout) {
                    clearTimeout(_saveDraftTimeout);
                    _saveDraftTimeout = null;
                }
                saveSettings();
            } else {
                if (_saveDraftTimeout) {
                    clearTimeout(_saveDraftTimeout);
                }
                _saveDraftTimeout = setTimeout(() => {
                    _saveDraftTimeout = null;
                    saveSettings();
                }, 800);
            }
        }
    }
}

function getRepoDraftMessage(repoIdx = state.repoNumber) {
    if (repoIdx >= 0 && state.repos && state.repos[repoIdx] && state.repos[repoIdx].draftMessage) {
        return state.repos[repoIdx].draftMessage;
    }
    return '';
}

function restoreRepoDraftMessage(repoIdx = state.repoNumber) {
    if (localState.historyNumber < 0) {
        let draft = getRepoDraftMessage(repoIdx);
        textOutput.value = draft;
        textOutput.readOnly = false;
        // Keep existing placeholder if already set (e.g. Last commit : "..."), otherwise fallback
        if (!textOutput.placeholder || textOutput.placeholder === '') {
            textOutput.placeholder = "No previous commits";
        }
        writeTextOutput(textOutput);
        if (draft.length > 0) {
            if (getMode() === 'CHANGED_FILES' || getMode() === 'CHANGED_FILES_TEXT_ENTERED') {
                _setMode('CHANGED_FILES_TEXT_ENTERED');
            }
        }
        if (typeof updateEditCommitTextDiv === 'function') {
            updateEditCommitTextDiv();
        }
    }
}

function setStoreButtonEnableStatus( enableStatus) {
    document.getElementById('store-button').disabled = !enableStatus;
}
function historyMessage(history, historyNumber ){

            
    // Test : get branches for current commit  (TODO : If useful -- maybe incorporate.  Now a bit cluttered display)
    var historyBranchesAtPoint = ""; // Do not comment out this row !
    //try{              
        //await simpleGit(state.repos[state.repoNumber].localFolder).branch(['--contains', history[historyNumber + 1].hash], onHistoryBranches );
        //function onHistoryBranches(err, result){console.log(result);console.log(err); historyBranchesAtPoint = result.all;} 
        //historyBranchesAtPoint = ' [ ' + historyBranchesAtPoint + ' ]'; 
            
    //}catch(err){        
        //console.log(err);
        //console.log(historyBranchesAtPoint )       
    //}
    
    
    
    let historyHash = history[historyNumber].hash; // Store hash
    localState.historyDate = history[historyNumber].date || '';
    localState.historyAuthor = history[historyNumber].author_name || '';
    
    return formatHistoryMessage( history[historyNumber].date, history[historyNumber].message, history[historyNumber].body)

}
function formatHistoryMessage( longDate, message, body){
    let trimmedBody = (body || '').trim();
    return trimmedBody ? (message + os.EOL + os.EOL + trimmedBody) : message;
}


// Output row (below message)

function writeOutputRow( htmltext){
    document.getElementById("output_row").style.visibility = 'visible';
    document.getElementById("output_text").innerHTML = htmltext;
}
function clearOutputRow( ){
    document.getElementById("output_row").style.visibility = 'collapsed';
    document.getElementById("output_text").innerHTML = '';
}


// Statusbar

function updateStatusBar( text){
    newmessage = document.getElementById('bottom-titlebar-text').innerHTML + text;
    document.getElementById('bottom-titlebar-text').innerHTML = newmessage;
    console.log('updateStatusBar = ' + newmessage);
}
function setStatusBar( text){
    if (devTools){
        if ( document.getElementById('bottom-titlebar-text').innerHTML !== text){
            document.getElementById('bottom-titlebar-text').innerHTML = text + '   (' + getMode() + ')'; // Show app's mode when in devMode
        }
    }else {
        // Update only if changed (no need to redraw)
        if ( document.getElementById('bottom-titlebar-text').innerHTML !== text){
            document.getElementById('bottom-titlebar-text').innerHTML = text;
        }
        
        // Pinned commit
        if (localState.pinnedCommit === ''){
            let hashText = '';
            if ( getMode() === 'HISTORY'){
                hashText = '< ' + localState.historyHash.substring(0,6) + ' >';
            }
            if ( document.getElementById('bottom-titlebar-pinned-text').innerHTML !== hashText){
                 document.getElementById('bottom-titlebar-pinned-text').innerHTML = hashText;
            }
        }else{
            let pinnedText = '< <u>compared to ' + localState.pinnedCommit.substring(0,6) + '</u> >';
            if ( document.getElementById('bottom-titlebar-pinned-text').innerHTML !== pinnedText){
                 document.getElementById('bottom-titlebar-pinned-text').innerHTML = pinnedText;
            }
        }
    }
}
function fileStatusString( status_data){

    
    let historyStatus = '&nbsp;&nbsp;  (' 
        + ( localState.historyNumber + 1 )  
        + ' of ' 
        + localState.historyLength 
        + ')';

       
    if (localState.mode == 'HISTORY'){
        // Work on hash from current history pointer
        
        if (  isNaN( localState.historyNumber ) || ( localState.historyNumber < 0 )  ){ // Can only be if set off-branch from click in graph.  Will be NaN if pinned, otherwise -1
            historyStatus = '<B>&nbsp;&nbsp;  (off branch)</B>';
        }
        
        return 'Modified = ' 
            + status_data.modified.length 
            + ' |  New = ' + ( status_data.added.length )
            + ' |  Deleted = ' + status_data.deleted.length
            + ' ' + historyStatus;
        
    }else{
        // Normal operation, work on git status from HEAD
        try{
            if (status_data.conflicted.length > 0){
                return 'Conflicts = ' + status_data.conflicted.length + ' (click here to resolve)';
                
            }else{
                return 'Modified = ' 
                + ( status_data.modified.length + status_data.renamed.length )
                + ' |  New = ' + ( status_data.not_added.length + status_data.created.length )
                + ' |  Deleted = ' + status_data.deleted.length;

            }
        }catch(err){
            
        }
    }
};
function drawPinImage(isPinned){


        // Store pinned history number and branch
        localState.pinnedHistoryNumber = localState.historyNumber;
        localState.pinnedBranch = document.getElementById('top-titlebar-branch-text').innerText;
        localState.pinnedBranchNumber = localState.branchNumber;
        
        // Store find settings
        localState.pinned_findTextInput = document.getElementById('findTextInput').value;
        localState.pinned_findFileInput = document.getElementById('findFileInput').value;
        localState.pinned_findDateInputAfter = document.getElementById('findDateInputAfter').value;
        localState.pinned_findDateInputBefore = document.getElementById('findDateInputBefore').value;
        localState.pinned_findCode = document.getElementById("message_code_switch").checked;

        
        // Set or unset
        if ( isPinned && ( getMode() === 'HISTORY' ) ){
            // Do not allow to pin if outside history mode
            localState.pinnedCommit = localState.historyHash;
            updateImageUrl('top-titlebar-pinned-icon', 'images/pinned_enabled_hover.png');
            
            document.getElementById('commit_tool_tip').setAttribute('data-tooltip', 'Compare with commit, click jumps to  this commit');
        }
        if (!isPinned){
            localState.pinnedCommit = '';
            updateImageUrl('top-titlebar-pinned-icon', 'images/pinned_disabled_hover.png');
            
            document.getElementById('commit_tool_tip').setAttribute('data-tooltip', 'Commit hash, click to copy');
        }
    
}


// Settings

function saveSettings(){
    
    pragmaLog('' );
    pragmaLog('Save settings to file = ' + settingsFile);
    
    // Update current window position
        win = gui.Window.get();
        state.position.x = win.x;
        state.position.y = win.y;
        state.position.width = win.width;
        state.position.height = win.height;  
    
    // Save settings
    let jsonString = JSON.stringify(state, null, 2);
    fs.writeFileSync(settingsFile, jsonString);
    
    // Note: Automatic writing of credential.username to local .git/config has been removed
    // because it locks repos to the wrong account and causes authentication/password popup loops.
    
    pragmaLog('Done saving settings');
    pragmaLog('');
}
function loadSettings(settingsFile){
    // 1) Try to read file into state_in
    // 2) If fails, set state_in empty
    // Use internal function "setting" to :
    // 3) If some struct keys are missing in state_in, create them
    // 4) Build a new state struct -- setting default value for each undefined parameter (otherwise, keep parameter value from state_in)
    
    
    pragmaLog('' );
    pragmaLog('Load settings from file = ' + settingsFile);

    try{
        // 1) Read json
        let jsonString = fs.readFileSync(settingsFile, 'utf8');
        state_in = JSON.parse(jsonString);
        
        console.log('state -- read from json file');
        console.log(state_in);


    }catch(err){
        console.log('Error loading settings -- setting defaults');
        // 2) Defaults
        state_in = {};            
    }
    
    //
    // Set from state_in, or default value if parameter missing
    //
        
        // 3) Make sure multiple struct levels exist in state_in
                            
            state_in.tools = setting( state_in.tools, {} ); 
            state_in.settingsWindow = setting( state_in.settingsWindow, {} ); 
            state_in.notesWindow = setting( state_in.notesWindow, {} ); 
            state_in.pragmaMerge = setting( state_in.pragmaMerge, {} ); 
            state_in.graph = setting( state_in.graph, {} ); 
    
        // 4) Build new state (with keys in the order I want them;  making json-file easier for humans, if always same ordr)
            state = {};

        // Update
            state.ignoredVersion = setting( state_in.ignoredVersion, '0.0.0');
            state.allowPrerelease = setting( state_in.allowPrerelease, false); // Don't user prerelases on github.  Set to true manually to override
            
        
        // Visual
            console.log('- setting visual settings');
            state.darkmode = setting( state_in.darkmode, 'dark');
            state.hasSeenTrayHint = setting( state_in.hasSeenTrayHint, false);
            
            state.alwaysOnTop = setting( state_in.alwaysOnTop, false);
            state.onAllWorkspaces = setting( state_in.onAllWorkspaces, true);
            state.displayToolTip = setting( state_in.displayToolTip, true)
            
            
            state.zoom = setting( state_in.zoom, '1.0');
            state.zoomMain = setting( state_in.zoomMain, '1.0');
            
            // Repair if zoom values are non-numeric
                function isDecimal(str) {
                  // Check if the string converts to a finite number 
                  // and isn't empty or whitespace-only
                  return str.trim() !== '' && !isNaN(str) && isFinite(str);
                }
                
                if ( !isDecimal(state.zoom) ){
                    state.zoom = '1.0';
                } else {
                    let z = parseFloat(state.zoom);
                    if (z < 0.5) z = 0.5;
                    if (z > 3.0) z = 3.0;
                    state.zoom = String(z);
                }
                if ( !isDecimal(state.zoomMain) ){
                    state.zoomMain = '1.0';
                } else {
                    let zm = parseFloat(state.zoomMain);
                    if (zm < 0.5) zm = 0.5;
                    if (zm > 3.0) zm = 3.0;
                    state.zoomMain = String(zm);
                } 
            
        
        // Git
            console.log('- setting git settings');
            state.forceCommitBeforeBranchChange = setting( state_in.forceCommitBeforeBranchChange, true);
            state.FirstParent = setting( state_in.FirstParent, true);
            state.StashPop = setting( state_in.StashPop, true);
            state.maxRecentRepos = setting( state_in.maxRecentRepos, 5);
         
         // Debug   
            state.debug  = setting( state_in.debug, false );  // Note, set by editing settings.json
            
        // External tools (three levels -- state.tools.difftool )
            console.log('- setting external tools ');

            state.tools = setting( state_in.tools, {} ); 
            state.tools.difftool = setting( state_in.tools.difftool, "");
            state.tools.mergetool = setting( state_in.tools.mergetool, "");
            state.tools.editor = setting( state_in.tools.editor, "pragma-merge");
            state.tools.terminal = setting( state_in.tools.terminal, "");
            state.tools.sshTerminalMode = setting( state_in.tools.sshTerminalMode, "builtin");
            state.tools.fileBrowser = setting( state_in.tools.fileBrowser, "");
            state.tools.addedPath = setting( state_in.tools.addedPath, "");
            state.tools.defaultSshKey = setting( state_in.tools.defaultSshKey, "");
            
            console.log('State after amending non-existing with defaults ');
            console.log(state);
        
        // Position
            state.position = setting( state_in.position, {} ); 
        
        // Settings window folding  (four levels -- state.settingsWindow.unfolded.repoSettings )
            state.settingsWindow = setting( state_in.settingsWindow, {} );
            state.settingsWindow.selectedTab = setting( state_in.settingsWindow.selectedTab, 0 );
            
            // Remove historical settings (used when folding instead of tabs)
            delete state.settingsWindow.unfolded;
        
        // Notes window (this setting is updated when closing notes window)
            state.notesWindow = setting( state_in.notesWindow, {} );
            state.notesWindow.editMode = setting( state_in.notesWindow.editMode, "wysiwyg");
            
        // Diff viewer mode
            state.pragmaMerge = setting( state_in.pragmaMerge, {} );
            state.pragmaMerge.hide_unchanged = setting( state_in.pragmaMerge.hide_unchanged, false );
            state.pragmaMerge.align = setting( state_in.pragmaMerge.align, false );
            state.pragmaMerge.ignoreWhitespace = setting( state_in.pragmaMerge.ignoreWhitespace, false );
            state.pragmaMerge.codeTheme = setting( state_in.pragmaMerge.codeTheme, 'default' );
            state.pragmaMerge.mergePanes = setting( state_in.pragmaMerge.mergePanes, 2 );
            state.pragmaMerge.window = setting( state_in.pragmaMerge.window, {} );
            state.pragmaMerge.windowSinglePane = setting( state_in.pragmaMerge.windowSinglePane, {} );
            state.pragmaMerge.windowMultiPane = setting( state_in.pragmaMerge.windowMultiPane, {} );
            
        // Graph window 
            state.graph = setting( state_in.graph, {} );
            state.graph.zoom = setting( state_in.graph.zoom, 1 );
            state.graph.showdate = setting( state_in.graph.showdate, false );
            state.graph.showall = setting( state_in.graph.showall, false );
            state.graph.showHiddenBranches = setting( state_in.graph.showHiddenBranches, true );
            state.graph.swimlanes  = setting( state_in.graph.swimlanes, false );
            state.graph.debug  = setting( state_in.graph.debug, false );  // Note, set by editing settings.json
            state.graph.showLongHash = setting( state_in.graph.showLongHash, false );  
            
        
        // Repos (default is empty)
            console.log('- setting repos');
            state.repoNumber = setting( state_in.repoNumber, -1);
            state.repoGroupFilter = setting( state_in.repoGroupFilter, 'ALL');
            //state.repos = setting( state_in.repos, [] );
            state.repos = [];
            
            
        // Set values individual repos
            try {
                    
                for (let i = 0; i < state_in.repos.length; i++){
                    state.repos[i] = fixRepoSettingWithDefault(state_in.repos[i]);
                }
                
            }catch(err){
                console.warn('Failed reading individual repos');
            }
            
        // Preserve any unknown/newer top-level keys from incoming state at the end
        if (typeof state_in === 'object' && state_in !== null) {
            for (let key of Object.keys(state_in)) {
                if (!(key in state)) {
                    state[key] = state_in[key];
                }
            }
        }
  
    //
    // Post-process state
    //
        pragmaLog('Starts post-processing settings' );
        
        // If missing repo-folder, find another repo
        try {
            if ( !fs_existsSync(state.repos[ state.repoNumber ].localFolder ) ) {
                // Look for first existing repo-folder
                let i = 0;
                while  ( ( i < (state.repos.length - 1) ) &&  !fs_existsSync(state.repos[ i ].localFolder ) ){
                    i++;
                }
                state.repoNumber = i;
                
                // Didn't find any
                if ( state.repoNumber == (state.repos.length - 1) ){
                    state.repoNumber = -1;
                } 
            }
        }catch(err){
            console.warn('Failed finding an existing repo folder, state.repoNumber = ' + state.repoNumber );
        }
    
        // Sanity check on repoNumber
        if ( state.repoNumber >= state.repos.length ){
            state.repoNumber = 0;
        }        
        
        // Sanity check on repoNumber
        if ( state.repos.length == 0){
            state.repoNumber = -1;
        }
    
            
        // Clean duplicate in state.repos based on name "localFolder"
        state.repos = util.cleanDuplicates( state.repos, 'localFolder' );
        console.log('State after cleaning duplicates');
        console.log(state);
        
        if ( state.repoNumber > state.repos.length ){
            state.repoNumber = 0; // Safe, because comparison  (-1 > state.repos.length)  is false
        }
        
        // Validate repoGroupFilter - fall back to 'ALL' if no repos match
        if (state.repoGroupFilter && state.repoGroupFilter !== 'ALL') {
            let matchFound = false;
            if (state.repos && state.repos.length > 0) {
                for (let r of state.repos) {
                    let g = (r && r.group) ? r.group.trim() : '';
                    if (state.repoGroupFilter === '__UNGROUPED__' && g.length === 0) {
                        matchFound = true;
                        break;
                    } else if (g === state.repoGroupFilter) {
                        matchFound = true;
                        break;
                    }
                }
            }
            if (!matchFound) {
                state.repoGroupFilter = 'ALL';
            }
        }
        
        
        // Scale minimum window size to zoom level
        win = gui.Window.get();
            
        let manifest = require('./package.json');
        let min_width =  Math.round( manifest.window.min_width * state.zoomMain );
        let min_height = Math.round( manifest.window.min_height * state.zoomMain);
        win.setMinimumSize( min_width, min_height);
    
        // Position window
        try{
            // Validate position on screen
            if ( (state.position.x + state.position.width) > screen.width ) {
                state.position.x = screen.availLeft;
            }
            
            if ( (state.position.y + state.position.height) > screen.height ){
                state.position.y = screen.availTop;
            }
            
            // Position and size from saved setting 
            win.moveTo( state.position.x, state.position.y);
            win.resizeTo( state.position.width, state.position.height );
     
          
        }catch(err){
            console.log('Error setting window position and size');
            console.log(err);
        }
    
    
        // Update using same functions as when leaving settings window
        updateWithNewSettings();
        
    
        cacheBranchList();
        
        // Ensure active repo has a lastOpened timestamp
        if (state.repoNumber >= 0 && state.repos[state.repoNumber]) {
            if (!state.repos[state.repoNumber].lastOpened) {
                state.repos[state.repoNumber].lastOpened = new Date().toISOString();
            }
        }
        
        console.log('END LOAD SETTINGS');
        console.log('localState:');
        console.log(localState);
        console.log('state:');
        console.log(state);
        
        pragmaLog('Done post-processing settings' );
    
    return state;
}
    // Utility functions for loadSettings
    function fixRepoSettingWithDefault(repoStateIn){    // Set repo's empty values to default values
                        
        let repoState = {};
        
        // LocalFolder and URLs
        repoState.localFolder = setting( repoStateIn.localFolder, '' );
        repoState.remoteURL = setting( repoStateIn.remoteURL, '' ); // This will be corrected with the git origin URL in cacheRemoteOriginStatus()
        repoState.forkedFromURL = setting( repoStateIn.forkedFromURL, '' );  // Note : this is not actively used, but is a way to document the original upstream from a Fork operation
        repoState.sshKey = setting( repoStateIn.sshKey, '' ); // Path to local private SSH key if custom key used
        
        // Group name
        repoState.group = setting( repoStateIn.group, '' );
        
        // Display alias (empty string means use folder basename)
        repoState.alias = setting( repoStateIn.alias, '' );
        
        // Last opened date/time
        repoState.lastOpened = setting( repoStateIn.lastOpened, '' );
        
        // Local author info
        repoState.authorName = setting( repoStateIn.authorName, '' );
        repoState.authorEmail = setting( repoStateIn.authorEmail, '' );
        
        // Local allowPushToRemote, autoPush, No-fast-forward
        repoState.allowPushToRemote = setting( repoStateIn.allowPushToRemote, true ); 
        repoState.autoPushToRemote = setting( repoStateIn.autoPushToRemote, true );
        repoState.NoFF_merge = setting( repoStateIn.NoFF_merge, true );
        
        // Hidden branches & graph text alignment
        repoState.hiddenBranches = setting( repoStateIn.hiddenBranches, [] );
        repoState.rightAlignGraphText = setting( repoStateIn.rightAlignGraphText, true );
        
        // Draft message / Mental note
        repoState.draftMessage = setting( repoStateIn.draftMessage, '' );

        // Preserve any unknown/newer keys from incoming repo state at the end
        if (typeof repoStateIn === 'object' && repoStateIn !== null) {
            for (let key of Object.keys(repoStateIn)) {
                if (!(key in repoState)) {
                    repoState[key] = repoStateIn[key];
                }
            }
        }

        return repoState;
    }
    function getRepoDisplayName(repo) {
        if (!repo) return '';
        if (typeof repo.alias === 'string' && repo.alias.trim().length > 0) {
            return repo.alias.trim();
        }
        const localFolder = repo.localFolder || '';
        return path.basename(localFolder) || localFolder;
    }

    function refreshRepoDisplayNames() {
        cachedRepoMenu = null;
        if (state && state.repoNumber >= 0 && state.repos && state.repos[state.repoNumber]) {
            setTitleBar('top-titlebar-repo-text', getRepoDisplayName(state.repos[state.repoNumber]));
        }
    }

    function setting( input, defaultValue){             // Utility function to set a single undefined value to its default
        if (input == undefined){
            return defaultValue
        }
        return input;
    }
function updateWithNewSettings(){                   // Call from window that modifies setting
    //Called when left settings window (or directly from other windows that modify settings, for instance graph)
    //
    // NOTE : To implement a new setting that affects the gui, 
    // add code to these places :
    // - app.js/updateWithNewSettings (this function)  -- applies directly after settings window is left
    // - app.js/loadSettings                           -- applies when starting app.js
    // - settings.js/injectIntoSettingsJs              -- correctly sets the parameter in the settings.html form  
    // - settings.html                                 -- where the form element for the setting is shown
    //
    // Two top rows if settings are modified outside settings-window
    
    localState.dark = state.darkmode;
    
    win.setAlwaysOnTop( state.alwaysOnTop );
    
    // For systems that have multiple workspaces (virtual screens)
    showWindow(win); 
    
    // Update path (skip custom PATH additions in Mac App Store sandbox)
    if (!process.mas) {
        setPath( state.tools.addedPath);
    }

    
    // Blank external diff (or any value under MAS sandbox) -> use built in pragma-merge
    if ( process.mas || state.tools.difftool.trim().length == 0 ){
        state.tools.difftool = "pragma-git";
    }      
    
    // Blank external merge (or any value under MAS sandbox) -> use built in pragma-merge
    if ( process.mas || state.tools.mergetool.trim().length == 0 ){
        state.tools.mergetool = "pragma-git";
    }   

    // Blank external editor -> use built in pragma-merge (under MAS sandbox, allow only pragma-merge or system)
    if ( !state.tools.editor || state.tools.editor.trim().length == 0 ){
        state.tools.editor = "pragma-merge";
    } else if ( process.mas && state.tools.editor.trim().toLowerCase() !== 'system' ){
        state.tools.editor = "pragma-merge";
    }

    // Set dark mode variable
    switch (state.darkmode) {
      case 'system': {
        localState.dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        break;
      }
      case 'light': {
        localState.dark = false;
        break;
      }
      case 'dark': {
        localState.dark = true;
        break;
      }
    }

    // Apply immediately to current main window synchronously
    if (typeof document !== 'undefined' && document.body) {
        document.body.classList.remove('light');
        document.body.classList.remove('dark');
        if (localState.dark) {
            document.body.classList.add('dark');
        } else {
            document.body.classList.add('light');
        }
        if (typeof focusTitlebars === 'function') {
            focusTitlebars();
        }
    }
    
    // Set mode on all opened windows (this is used when settings dark/light mode is changed)
    gui.Window.getAll( 
        
        function callback( windows) {

            for (let i = 0; i < windows.length; i++) {
                
                // window 
                
                    let win_handle =  windows[i];
                    
                    
                // Dark / light mode
                
                    win_handle.window.document.body.classList.remove('light');
                    win_handle.window.document.body.classList.remove('dark');
                    
                    // windows iframe
                    let iframe_handle = win_handle.window.document.getElementById('iframe');
                    if ( iframe_handle != null ){ 
                       iframe_handle.contentWindow.document.body.classList.remove('light');
                       iframe_handle.contentWindow.document.body.classList.remove('dark');
                    }  
                    
                    if (localState.dark){
                        win_handle.window.document.body.classList.add('dark');
                        
                        if ( iframe_handle != null ){ 
                            iframe_handle.contentWindow.document.body.classList.add('dark');
                        } else if (typeof win_handle.eval === 'function') {
                            try {
                                win_handle.eval(null, "(function(){var f=document.getElementById('iframe');if(f&&f.contentWindow&&f.contentWindow.document&&f.contentWindow.document.body){f.contentWindow.document.body.classList.remove('light','dark');f.contentWindow.document.body.classList.add('dark');}})()");
                            } catch (e) {}
                        }
                    }else{
                        win_handle.window.document.body.classList.add('light');
                        
                        if ( iframe_handle != null ){ 
                           iframe_handle.contentWindow.document.body.classList.add('light');
                        } else if (typeof win_handle.eval === 'function') {
                            try {
                                win_handle.eval(null, "(function(){var f=document.getElementById('iframe');if(f&&f.contentWindow&&f.contentWindow.document&&f.contentWindow.document.body){f.contentWindow.document.body.classList.remove('light','dark');f.contentWindow.document.body.classList.add('light');}})()");
                            } catch (e) {}
                        }
                    }

                    // Refresh titlebar colors immediately when theme changes
                    if (win_handle.window.focusTitlebars) {
                        try {
                            win_handle.window.focusTitlebars();
                        } catch(e) {}
                    }
                    
                    // Notify window of theme change (e.g. settings icon swap and layout refresh)
                    if (win_handle.window.onThemeChanged) {
                        try {
                            win_handle.window.onThemeChanged();
                        } catch(e) {}
                    }

                    // Update editor label in open SSH File Browser windows
                    if (win_handle.window.updateEditorHeaderInfo) {
                        try {
                            win_handle.window.updateEditorHeaderInfo();
                        } catch(e) {}
                    }
                    
                                    
                
                // Zoom level
                
                    if ( win_handle.title.startsWith('Notes') || win_handle.title.startsWith('File') ) {
                        
                        let root = win_handle.window.document.documentElement;
                        root.style.setProperty('--windowScaling', global.state.zoom);
                        root.style.setProperty('--vw', Math.round( 100 * (1 / global.state.zoom ) ) + 'vw') ;
                        root.style.setProperty('--vh', Math.round( 100 * (1 / global.state.zoom ) ) + 'vh') ;
                    }
                    else if (win_handle.title !== 'Main Window'){
                        win_handle.window.document.body.style.zoom = state.zoom;
                    }
                    
            }    
        } 
    );
    
    
    // Tootip
    try{
        document.body.classList.remove('display_tooltip');
        if (state.displayToolTip){
            document.body.classList.add('display_tooltip');
        }
        
    }catch(err){}    

}


// Dev test

function dev_show_all_icons(){
    isPaused = true;
    document.getElementById('bottom-titlebar-stash-icon').style.visibility = 'visible'
    document.getElementById('bottom-titlebar-stash_pop-icon').style.visibility = 'visible'
    document.getElementById('top-titlebar-branch-icon').style.visibility = 'visible'
    document.getElementById('top-titlebar-tag-icon').style.visibility = 'visible'
    let mergeIconWrapper = document.getElementById('top-titlebar-merge-icon-wrapper');
    if (mergeIconWrapper) {
        mergeIconWrapper.style.visibility = 'visible';
    } else {
        document.getElementById('top-titlebar-merge-icon').style.visibility = 'visible';
    }
    document.getElementById('top-titlebar-push-icon').style.visibility = 'visible'
    document.getElementById('top-titlebar-pull-icon').style.visibility = 'visible'
    document.getElementById('top-titlebar-pinned-icon').style.visibility = 'visible' 
    document.getElementById('bottom-titlebar-pinned-text').style.visibility = 'visible'
    //document.getElementById('bottom-titlebar-revert-icon').style.visibility = 'visible'
    document.getElementById('bottom-titlebar-cherry-pick-icon').style.visibility = 'visible'
    
    console.warn('Set isPaused = true -- set to false to start Pragma-git update-loop' );
}


// WINDOW EVENTS

window.onfocus = function() { 
  console.log("focus");
  focusTitlebars(true);
};
window.onblur = function() { 

  // Allow to blur if not alwaysOnTop
  if ( state.alwaysOnTop === false){
    focusTitlebars(false);  
  }
};
window.onresize = function() {
  //win.reload();
  updateContentStyle();
  if (typeof adjustMessageOverlayOffset === 'function') {
    adjustMessageOverlayOffset();
  }
};
window.onload = async function() {
    
  
  pragmaLog('' );
  pragmaLog('Starting app (app.js/window.onload)');
  
  var win = nw.Window.get();
  main_win = win;
  global.windows['main_win'] = main_win.window;  // The Window (main_win itself is an NWwindow)

  
  //console.log('PATH= ' + process.env.PATH);
  //defaultPath = process.env.PATH;


  updateContentStyle(); 
  updateContentStyle(); 
  
  focusTitlebars(true);
  win.setAlwaysOnTop(true);
  
  
  if (devTools == true){
      win.showDevTools();  // WARNING : causes redraw issues on startup
  }
  
  restoreRepoDraftMessage();
  _setMode('UNKNOWN');
  _update();

  win.setAlwaysOnTop( state.alwaysOnTop );

  
  // Write signal file that pragma-git is running
  fs.writeFileSync(MAINSIGNALFILE,'running','utf8'); // Signal file that pragma-git is up
  pragmaLog('Showing main app window');

  win.show();


       
   
  // Map of stashes        
    try{
        if (state.repos[state.repoNumber] !== undefined) {
            await gitStashMap( state.repos[state.repoNumber].localFolder );
        }
     }catch(err){
        console.error('Could not get local folder (maybe not a repo?)');
    }    
    
  // "Window" Menus  
  createMacMenu();
  createTrayMenu()
  
  // Throws an alert dialog if git missing
  await gitIsInstalled() // sets state.git = true / false
  
    
  // New Release available
  if (state.git == true){
    let releaseData = 'could not determine';
    try{
        let releaseData = await getLatestRelease( RELEASE_URL, state.allowPrerelease ); // second argument : false = prerelease,  true = normal release
        localState.LATEST_RELEASE = await releaseData.tag_name;
        console.log('Latest release = ' + localState.LATEST_RELEASE );
        
        localState.currentVersion = await require('./package.json').version;
        if ( localState.LATEST_RELEASE > localState.currentVersion){
           downloadNewVersionDialog(); // Ask about downloading if new version released
        }
    }catch(err){
        console.error('Could not check Github for latest release');
    } 
  }
  
  // Dialog if author's name is unknown (for  local folder)
  if (state.repos && state.repos[state.repoNumber] && state.repos[state.repoNumber].localFolder) {
    let folder = state.repos[state.repoNumber].localFolder;
    if ( ! folder.startsWith('ssh:') ){
      showUserDialog(true)  // test = true, will show only if author is unknown
    }
  }
 
  // Hide settings icon
  document.getElementById('bottom-titlebar-settings-icon').style.visibility = 'hidden'
  
  // Cache local folder status (can take a while if ssh )
  cachedLocalStatus.exists = new Array(state.repos.length).fill(false);
  cachedLocalStatus.isRepo = new Array(state.repos.length).fill(false);
  cachedLocalStatus.localFolder = new Array(state.repos.length).fill(null);
  cachedLocalStatus.platform = new Array(state.repos.length).fill(null);
  cachedLocalStatus.ping = new Array(state.repos.length).fill(null);  // For ssh-folder, this tests ssh-server online.  null if not ssh-server, false if ping fails, true if ping ok.
  cachedLocalStatus.reason = new Array(state.repos.length).fill('');
        
  await cacheLocalFolderExistStatus();
  await cacheRemoteOriginStatus();
  
  // Show settings icon
  document.getElementById('bottom-titlebar-settings-icon').style.visibility = 'visible'
  
  setupSshServer() // Copy config and pragma-merge executable to server
 
  pragmaLog('Done starting app');
  pragmaLog('');
  
  // Fix that is it hidden when starting (was misplaced in GUI at start)
  document.getElementById('top-titlebar-ci-placeholder').style.visibility = 'visible';
  let upstreamPlaceholder = document.getElementById('top-titlebar-upstream-placeholder');
  if (upstreamPlaceholder) upstreamPlaceholder.style.visibility = 'visible';
  

};
async function closeWindow(a){
    // Check if any open SSH File Browser window has active watched files before closing Pragma-git
    if (a !== true) {
        for (let repoKey of Object.keys(sshFileBrowserWindows)) {
            let browserWin = sshFileBrowserWindows[repoKey];
            try {
                if (browserWin && browserWin.window && typeof browserWin.window.hasOpenWatchedFiles === 'function' && browserWin.window.hasOpenWatchedFiles()) {
                    browserWin.window.requestCloseWithWarning(() => {
                        closeWindow(true);
                    });
                    return;
                }
            } catch (e) {
                delete sshFileBrowserWindows[repoKey];
            }
        }
    }
  
    win.hide(); // Close to make it swifter
    closeAllWindows();  // Close all except main window
    
    // Commit settings
    try{
        await commitSettingsDir('Saved settings when Pragma-git closed');    
    }catch (err){
        
    }
    
    // Remove signaling file
    rmLocalFile(MAINSIGNALFILE);
    
    // Remove dev mode config
    let devConfigFilePath = settingsDir + pathsep + 'pragma-git-config-dev'; 
    rmLocalFile(devConfigFilePath);

    
    // Fold search fields
    if (document.getElementById('output_row').style.visibility == 'visible' ){
        _callback('clicked-find');
    }
    
    // Store window position
    state.position = {}; // New level
    state.position.x = gui.Window.get().x;
    state.position.y  = gui.Window.get().y;
    state.position.height = gui.Window.get().height;
    state.position.width = gui.Window.get().width;
    
    saveCurrentRepoDraftMessage(true);
    saveSettings();

    // After closing the new window, close the main window.
    window.close(true);
}

const LARGE_FILE_WARNING_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Checks whether any working-tree files about to be committed by Store/Commit
 * are >= 50 MB and not tracked by Git LFS.
 * Prompts the user with a confirmation dialog (and a per-repo "Don't ask again" option).
 * Returns true to proceed, or false if the user cancelled.
 */
async function checkLargeFilesWithoutLfsInRepo(unstagedFiles = []) {
    try {
        const repo = state.repos && state.repos[state.repoNumber];
        if (!repo) {
            return true;
        }
        const localFolder = repo.localFolder;
        if (!localFolder || localFolder.startsWith('ssh://')) {
            return true;
        }

        const unstagedSet = new Set(unstagedFiles || []);
        const rawStatus = await simpleGit(localFolder).raw(['status', '--porcelain', '-uall']);
        const candidateFiles = [];
        for (const line of String(rawStatus || '').split('\n')) {
            if (!line || line.length < 4) continue;
            const statusCode = line.slice(0, 2);
            if (statusCode.includes('D')) continue; // Ignore deleted files
            let filePath = line.slice(3).trim();
            if (filePath.includes(' -> ')) {
                filePath = filePath.split(' -> ').pop().trim();
            }
            if (filePath.startsWith('"') && filePath.endsWith('"')) {
                filePath = filePath.slice(1, -1);
            }
            if (filePath && !unstagedSet.has(filePath)) {
                candidateFiles.push(filePath);
            }
        }
        if (candidateFiles.length === 0) return true;

        const largeCandidates = [];
        for (const f of candidateFiles) {
            try {
                const stat = fs.statSync(path.join(localFolder, f));
                if (stat.isFile() && stat.size >= LARGE_FILE_WARNING_BYTES) {
                    largeCandidates.push({ file: f, size: stat.size });
                }
            } catch (e) {}
        }
        if (largeCandidates.length === 0) return true;

        const lfsTracked = new Set();
        try {
            const attrOut = await simpleGit(localFolder).raw([
                'check-attr', 'filter', '--', ...candidateFiles
            ]);
            for (const line of String(attrOut || '').split('\n')) {
                const match = line.match(/^(.*): filter: lfs\s*$/);
                if (match) lfsTracked.add(match[1]);
            }
        } catch (e) {}

        if (lfsTracked.size > 0) {
            let lfsInstalled = false;
            try {
                const ver = await simpleGit(localFolder).raw(['lfs', 'version']);
                lfsInstalled = Boolean(ver && String(ver).trim());
            } catch (e) {}
            if (!lfsInstalled) {
                if (typeof displayLongAlert === 'function') {
                    displayLongAlert(
                        'Git LFS Not Installed',
                        'This repository tracks files with Git LFS, but git-lfs is not installed on your system.\n\nYou cannot commit LFS-tracked files until git-lfs is installed (or you remove/ignore the file).',
                        'error'
                    );
                }
                return false;
            }
        }

        const nonLfsLarge = largeCandidates.filter(c => !lfsTracked.has(c.file));
        if (nonLfsLarge.length === 0) return true;

        const summary = nonLfsLarge
            .map(c => `${c.file} (${(c.size / (1024 * 1024)).toFixed(1)} MB)`)
            .join('<br>');

        return await new Promise((resolve) => {
            let settled = false;
            const finish = (result) => {
                if (settled) return;
                settled = true;
                resolve(result);
            };

            gui.Window.open('externalDialog.html#/new_page',
                {
                    position: 'center',
                    frame: false,
                    show: false
                },
                function(cWindows) {
                    cWindows.on('loaded', function() {
                        cWindows.on('close', function() {
                            fixNwjsBug7973(cWindows);
                            finish(false);
                        });

                        const doc = cWindows.window.document;
                        doc.body.classList.add('warning');
                        doc.getElementById('title').innerHTML =
                            `Large file(s) without Git LFS` +
                            `<img id="largeFileHelpIcon" src="images/questionmark_black.png" title="Git LFS Help" ` +
                            `style="position:fixed; top:12px; right:15px; width:17px; height:17px; cursor:pointer; app-region:no-drag;" ` +
                            `onmouseover="this.src='images/questionmark_hover.png'" ` +
                            `onmouseout="this.src='images/questionmark_black.png'">`;
                        doc.getElementById('messageText').innerHTML =
                            `The following file(s) are 10 MB or larger and not tracked by Git LFS:<br><br>` +
                            `<code>${summary}</code><br><br>` +
                            `Large files bloat Git history and are rejected by many hosting providers (e.g., GitHub's 100 MB limit).<br><br>` +
                            `<b>Options:</b>` +
                            `<div style="margin-top: 4pt; padding-left: 14px; text-indent: -14px;">&bull; <a href="#" id="includeAnywayLink" style="app-region: no-drag;">Include Anyway</a> &mdash; proceed with Store (stores the large file(s) inside the Git repository, instead of via LFS).</div>` +
                            `<div style="margin-top: 4pt; padding-left: 14px; text-indent: -14px;">&bull; <a href="#" id="openModifiedFilesLink" style="app-region: no-drag;">Open Modified Files</a> to handle without storing in Git:<br>` +
                            `&nbsp;&nbsp;&ndash; <b>Uncheck</b> the file to skip it for this commit only (temporary)<br>` +
                            `&nbsp;&nbsp;&ndash; Click <b>(ignore)</b> to add it to <code>.gitignore</code><br>` +
                            `&nbsp;&nbsp;&ndash; Click <b>(lfs)</b> to track it with Git LFS</div>`;
                        doc.getElementById('buttonDiv').innerHTML =
                            `<button id="largeFileCloseBtn">Close</button>`;

                        const dialogWidth = Math.max(420, Math.min(700, doc.getElementById('messageText').scrollWidth + 100));
                        const dialogHeight = Math.max(220, doc.getElementById('content').scrollHeight + 70);
                        const pMidx = gui.Window.get().x + 0.5 * gui.Window.get().width;
                        const posX = Math.round(pMidx - 0.5 * dialogWidth);
                        const posY = Math.round(gui.Window.get().y + 48);

                        cWindows.resizeTo(dialogWidth, dialogHeight);
                        cWindows.moveTo(posX, posY);
                        cWindows.show();
                        cWindows.focus();

                        doc.getElementById('largeFileHelpIcon').addEventListener('click', () => {
                            _callback('help', { name: 'Git LFS' });
                        });
                        doc.getElementById('includeAnywayLink').addEventListener('click', (e) => {
                            e.preventDefault();
                            finish(true);
                            cWindows.close();
                        });
                        doc.getElementById('largeFileCloseBtn').addEventListener('click', () => {
                            finish(false);
                            cWindows.close();
                        });
                        doc.getElementById('openModifiedFilesLink').addEventListener('click', (e) => {
                            e.preventDefault();
                            finish(false);
                            _callback('clicked-status-text');
                            setTimeout(() => {
                                if (typeof changed_win !== 'undefined' && changed_win) {
                                    changed_win.on('closed', () => {
                                        try { cWindows.close(); } catch (err) {}
                                    });
                                }
                            }, 200);
                        });
                    });
                }
            );
        });
    } catch (err) {
        console.warn('checkLargeFilesWithoutLfsInRepo error:', err);
        return true;
    }
}


