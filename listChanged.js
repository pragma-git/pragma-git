
// Define DEBUG features
var devTools = false;
var isPaused = false; // Stop timer. In console, type :  isPaused = true

// ---------
// INIT
// ---------
var gui = require("nw.gui"); // TODO : don't know if this will be needed
var os = require('os');
var fs = require('fs');
const nodePath = require('path');
const { exec, execFile } = require('child_process');
const util = require('util_module');
const { chunkFilePaths, parseLsTreeEntries, parseLfsPointerSize, formatFileSize } = require('./lib/gitattributesHelper.js');
        
const pathsep = require('path').sep;  // Os-dependent path separator
        
const simpleGit = opener.simpleGitLog;

const STARTDIR = process.cwd(); // Folder where this file was started

var state = global.state; // internal copy of global.state
var localState = global.localState; 

var lowRange = 1;
var rangeWidth = 1000;  // Update also in listChanged.html id="highRange"
var maxRange;

var win

var origFiles = [];  // Store files found to be conflicting.  Use to remove .orig files of these at the end

// ---------
// FUNCTIONS
// ---------    

// Start initiated from settings.html
async function injectIntoJs(document) {

    
    console.log('listChanged.js entered');
    win = gui.Window.get();
    
    // For systems that have multiple workspaces (virtual screens)
    if ( win.canSetVisibleOnAllWorkspaces() ){
        win.setVisibleOnAllWorkspaces( state.onAllWorkspaces ); 
    }
    
    let status_data;
    
    // Git Status
    try{
        if (localState.mode == 'HISTORY'){
            status_data = await opener.gitShowHistorical();  
        }else{
            status_data = await listGitStatus();    
        }
        maxRange = status_data.files.length;
    }catch(err){
        console.log("injectIntoJs -- Error " );
        console.log(err);
        return
    }
    
          
    if (devTools == true){
        win.showDevTools();  // WARNING : causes redraw issues on startup
    }

    // Update rangeWidth
    document.getElementById('lowRange').innerText = lowRange;
    document.getElementById('highRange').innerText = Math.min(   lowRange + rangeWidth - 1 , status_data.files.length );
    if (maxRange > rangeWidth){
        document.getElementById('fileRange').style.display = 'block';
    }
    
 
    // Draw table
    origFiles = await createFileTable(status_data);
       
    
    // Change text that does not match History mode 
    if (localState.mode == 'HISTORY'){
        
        ////document.getElementById('instructionsHEAD').style.display = 'none'; // Only show instructions for history

        //// Change from default text (two alternatives, if pinned or simple history)
        //if (localState.pinnedCommit !== ''){ 
            //document.getElementById('listFiles').innerHTML = '&nbsp;  Files changed since commit ' + localState.pinnedCommit.substring(0,6) + ' :';  
        //}else{
            //document.getElementById('listFiles').innerHTML = '&nbsp;  Files changed since previous revision :';  
        //}
    }
    
    
    //win.focus();  // NOTE: I don't want this to focus, since the window is updated from main, and should stay below main


};

// Main functions 
async function _callback( name, event, event2){

    let id = event.id;
    let file;
    let commit;
    let status_data;
    let tool;
    
    let folder = state.repos[state.repoNumber].localFolder;
    
    // Allow opening multiple merge/diff windows simultaneously via session IDs
    const importantCallback = false; // Multi-window difftool/mergetool enabled
    if ( ( opener.merge_win !== undefined ) &&  importantCallback ){
        
        // Focus pragma-merge window
        opener.merge_win.focus();
        
        // Show warning dialog
        opener.merge_win.window.iframe.contentDocument.getElementById('isOpenDialog').showModal();
        
        return
    }

    
    // 
    console.log('_callback = ' + name);
    switch(name) {
        case 'applySelectedFilesButton': {
            console.log('applySelectedFilesButton');
            console.log(event);
            
            localState.unstaged = makeListOfUnstagedFiles();
            const stagedCandidates = (origFiles || []).filter(f => !localState.unstaged.includes(f));
            if (!(await checkLargeFilesWithoutLfs(stagedCandidates))) {
                return;
            }

            // Note : This will be done once again after pressing Store (in case something has happened)
               
            // Add all files to index (all newest versions of working-tree files will be in index)
            var path = '.'; // Add all
            await simpleGit( state.repos[state.repoNumber].localFolder )
                .add( path, onAdd );   
            function onAdd(err, result) {console.log(result) ;console.log(err); }
            
            // Remove localState.unstaged from index
            for (let file of localState.unstaged) {
                 await simpleGit( state.repos[state.repoNumber].localFolder )
                .raw( [  'reset', '--', file ] , onReset); 
            }
            function onReset(err, result) {console.log(result) ;console.log(err);}

            break;
        }         
        case 'applyRestoreAllButton': {
            console.log('applyRestoreAllButton');
            console.log(event);
            
            // Add all files to index (all newest versions of working-tree files will be in index)
            var path = '.'; // Add all
            await simpleGit( state.repos[state.repoNumber].localFolder )
                .add( path, onAdd );   
            function onAdd(err, result) {console.log(result) ;console.log(err); }
            
            // Reset all tracked files            
            await simpleGit( state.repos[state.repoNumber].localFolder )
                .raw( [  'reset', '--hard' ] , onReset); 

            function onReset(err, result) {console.log(result) ;console.log(err);}

            opener.writeTextOutput( { value: '' } );  // Clean message
            closeWindow();
            break;
        }         
        case 'diffLinkAll' : { // NOTE : Hidden in html now
            console.log('diffLinkAll');
            console.log(event);
            
            tool = state.tools.difftool;

            
            // Prepare command  --  Can be either history mode, or normal mode
            if (localState.mode == 'HISTORY') {
                // History
                console.log('diffLinkAll -- history');
                
                commit = event;

                tool = state.tools.difftool;
    
                // Prepare for git diff with previous commit and selected commit in history log
                command = [  
                    'difftool',  
                    '--tool',
                    tool,
                    '--dir-diff',
                    commit + "^" ,
                    commit
                ];  
                    
                
            } else {
                // Not history
                console.log('diffLinkAll -- normal');
                
                // Prepare for git diff HEAD (which compares staged/unstaged workdir file to HEAD)
                command = [  
                    'difftool',
                    '--tool',
                    tool,
                    '--dir-diff',
                    'HEAD'
                ];
            }
       
            // Git 
            try {
                await simpleGit( state.repos[state.repoNumber].localFolder ).raw(command);
            } catch(err) {
                console.error('diffLinkAll -- caught error:', err);
                if (opener && typeof opener.pragmaLog === 'function') {
                    opener.pragmaLog('diffLinkAll error: ' + (err.message || err));
                }
            }
            
            
            
            
            break;
        }
        case 'fileCheckoutLink': {
            // Checks for already modified version, and warns with dialog
            // If allow overwrite, or uncommitted does not exist => call callback 'fileCheckout'
            let commit = event;
            let file = event2;   
            
            
            // Check if uncommited modified
            let status_data = await listGitStatus();
            console.log(status_data);
            if ( status_data.modified.includes(file) ){
                selectedFile = file;
                selectedCommit = commit;
                document.getElementById('fileCheckoutDialog').showModal();
                return
            }
            
            // Use same callback as for Modal dialog
            _callback('fileCheckout', commit, file);
                  
            break;
        }
        case 'fileCheckout': {
            let commit = event;
            let file = event2;   

   
             // Prepare for git diff 
            command = [  
                'checkout',
                commit,
                file
            ];


            console.log(command);

            // Git 
            try{
                simpleGit( state.repos[state.repoNumber].localFolder).raw(command );
            }catch(err){
                console.error('fileCheckoutLink -- caught error ');
                console.error(err);
            }
            
                                
            break;
        }
        case 'diffLink': {
            console.log('diffLink');
            console.log(event);
            
            file = event;
            file = file.replace('/','//');
            
            tool = state.tools.difftool;

            // Prepare for git diff HEAD (which compares staged/unstaged workdir file to HEAD)
            command = [  
                'difftool',
                '-y',  
                '--tool',
                tool,
                'HEAD',
                '--',
                file
            ];

            // Git 
            try {
                await simpleGit( state.repos[state.repoNumber].localFolder ).raw(command);
            } catch(err) {
                console.error('diffLink -- caught error:', err);
                if (opener && typeof opener.pragmaLog === 'function') {
                    opener.pragmaLog('diffLink error: ' + (err.message || err));
                }
            }
        

            break;
        }
        case 'diffLinkHistory': {
         
            // Three inputs
            console.log('diffLinkHistory');
            console.log(event);

            tool = state.tools.difftool;
            
            // Set first commit to previous historical; or to pinned commit
            let commit1 = event;
            let commit2 = event2;
            
             // Prepare for git diff 
            command = [  
                'difftool',
                '-y',  
                '--tool',
                tool,
                commit1,
                commit2
            ];

            console.log( 'git ' );
            console.log( command.join(' ') );

            // Git 
            try {
                await simpleGit( folder).raw(command );
            } catch(err) {
                console.error('diffLinkHistory -- caught error:', err);
                if (opener && typeof opener.pragmaLog === 'function') {
                    opener.pragmaLog('diffLinkHistory error: ' + (err.message || err));
                }
            }
        

            break;
        }
        case 'viewLocalFile': {
            let file = event;
            let isShift = Boolean(event2 && event2.shiftKey);
            if (isShift) {
                try {
                    const rawBuf = await fetchHistoricalBlobBuffer(folder, 'HEAD', file);
                    if (rawBuf) {
                        const viewDir = nodePath.join(os.tmpdir(), 'pragma-git-view');
                        if (!fs.existsSync(viewDir)) {
                            fs.mkdirSync(viewDir, { recursive: true });
                        }
                        const tempViewPath = nodePath.join(viewDir, `HEAD_${nodePath.basename(file)}`);
                        fs.writeFileSync(tempViewPath, rawBuf);
                        if (await tryOpenNonTextFile(tempViewPath)) {
                            break;
                        }
                        if (opener && typeof opener.openPragmaMergeDirect === 'function') {
                            opener.openPragmaMergeDirect(tempViewPath, '--ro', { root: folder });
                            break;
                        }
                    }
                } catch (prevErr) {
                    console.warn('Failed opening previous (HEAD) binary version:', prevErr);
                }
                break;
            }
            let localTargetPath = folder.startsWith('ssh:')
                ? await sshGet(folder, file)
                : nodePath.join(folder, file);
            if (!(await tryOpenNonTextFile(localTargetPath))) {
                await _callback('editLinkHistory', event, '--ro ');
            }
            break;
        }
        case 'editLinkHistory': {  // Used both for historical and uncommmitted new files
         
            // Three inputs
            console.log('editLinkHistory');
            console.log(event);

            let file = event;
            let rw_switch = event2; // --rw or --ro  or --show or --show-prev
            
            let SSH_EDIT = ( folder.startsWith('ssh:') && rw_switch.startsWith('--rw') );
            
            // NOTE: pragma-merge.js knows to use the hash when finding --show
            //       so I don't need to supply the hash here

            if (rw_switch && (rw_switch.trim() === '--show' || rw_switch.trim() === '--show-prev')) {
                const targetCommit = (rw_switch.trim() === '--show-prev')
                    ? ((localState.pinnedCommit && localState.pinnedCommit !== '') ? localState.pinnedCommit : `${localState.historyHash}^`)
                    : localState.historyHash;
                const tag = (rw_switch.trim() === '--show-prev') ? 'prev' : (localState.historyHash || 'hist').slice(0, 7);
                try {
                    const rawBuf = await fetchHistoricalBlobBuffer(folder, targetCommit, file);
                    if (rawBuf && (rw_switch.trim() === '--show-prev' || util.isNonTextFile(rawBuf))) {
                        const viewDir = nodePath.join(os.tmpdir(), 'pragma-git-view');
                        if (!fs.existsSync(viewDir)) {
                            fs.mkdirSync(viewDir, { recursive: true });
                        }
                        const tempViewPath = nodePath.join(viewDir, `${tag}_${nodePath.basename(file)}`);
                        fs.writeFileSync(tempViewPath, rawBuf);
                        if (await tryOpenNonTextFile(tempViewPath)) {
                            break;
                        }
                        if (rw_switch.trim() === '--show-prev' && opener && typeof opener.openPragmaMergeDirect === 'function') {
                            opener.openPragmaMergeDirect(tempViewPath, '--ro', { root: folder });
                            break;
                        }
                    }
                } catch (histErr) {
                    console.warn('Historical binary check failed, falling back to pragma-merge:', histErr);
                }
            } else {
                try {
                    let localTargetPath = folder.startsWith('ssh:')
                        ? await sshGet(folder, file)
                        : nodePath.join(folder, file);
                    if (SSH_EDIT) {
                        file = localTargetPath;
                    }
                    if (await tryOpenNonTextFile(localTargetPath)) {
                        break;
                    }
                } catch (nonTextErr) {
                    console.warn('Non-text file check failed, falling back to pragma-merge:', nonTextErr);
                }
            }
            

            // Setup running pragma-merge in edit mode. Edit mode means one pane (not rw, which is another flag)
            try{
                if (opener && typeof opener.openPragmaMergeDirect === 'function') {
                    opener.pragmaLog('Starting pragma-merge in edit mode (direct)');
                    opener.openPragmaMergeDirect(file, rw_switch, { root: folder });
                    break;
                }

                const { exec } = require("child_process");
                opener.pragmaLog('Starting pragma-merge in edit mode');
                
                // Mac or Linux
                let CD = 'cd  "' + folder + '"; ';  // Change to repo folder
                if ( SSH_EDIT ){
                    CD='';  // Cannot cd to URL.  file is absolute path instead
                }
                let RUN = opener.CWD_INIT + pathsep + 'pragma-merge "' + file + '"' + '  --edit ' + rw_switch; // Start using absolute path of pragma-merge
                let COMMAND = CD + RUN;
                
                // Windows
                if (process.platform === 'win32') {
                    let PRAGMA_MERGE = `${opener.CWD_INIT}/pragma-merge`
					//"%PROGRAMFILES%\\Git\\bin\\sh.exe" -c " cd 'C:/Users/jan/menu-test2'; 'C:\\Users\\jan\\test-clone\\pragma-git\\pragma-merge ' 'New folder/tjena.txt.txt' --edit --rw "
	                let EXE = `"%PROGRAMFILES%\\Git\\bin\\sh.exe" -c ` ;
	                let RUNWIN  = `" cd '${folder}'; '${PRAGMA_MERGE}' '${file}'  --edit ${rw_switch}`; 
                    
                    if ( SSH_EDIT ){
                        RUNWIN  = `"'${PRAGMA_MERGE}' '${file}'  --edit ${rw_switch}`;   // Cannot cd to URL.  file is absolute path instead
                    }
                    
	                COMMAND = EXE + RUNWIN;
				}
                
                exec( COMMAND, 
                    (error, stdout, stderr) => {
                      // catch err, stdout, stderr
                        if (error) {
                            opener.pragmaLog('-Error starting pragma-merge');
                            opener.pragmaLog(error.toString());
                            return;
                        }
                        if (stderr) {
                            opener.pragmaLog('-An error occured running pragma-merge');
                            return;
                        }
                        opener.pragmaLog('-Result of running pragma-merge script',stdout);
                    }
                );
                
                
            }catch(err){
                console.log('editLinkHistory -- caught error ');
                console.log(err);
            }
        

            break;
        }
        case 'discardLink': {
            console.log('discardLink');
            console.log(event);
            
            file = event;   
            try{
                
                // Unstage (may not be needed, but no harm)
                 await simpleGit( state.repos[state.repoNumber].localFolder )
                    .raw( [  'reset', '--', file ] , onReset); 
                    function onReset(err, result) {console.log(result) }
             
                // Checkout, to discard changes
                await simpleGit( state.repos[state.repoNumber].localFolder)
                    .checkout(file, onGitCheckout );
                    function onGitCheckout(err, result){ console.log(result); console.log(err);  };

                
            }catch(err){
                console.warn('discardLink -- caught error ');
                console.warn(err);
            }
                
    
            // Git Status
            let status_data;
            try{
                if (localState.mode == 'HISTORY'){
                    status_data = await opener.gitShowHistorical();  
                }else{
                    status_data = await listGitStatus();
                }
            }catch(err){
                console.log("discardLink -- Error " );
                console.log(err);
            }
            

            origFiles = await createFileTable(status_data); // Redraw, and update origFiles;
            break;
        }
        case 'restoreRenameLink': {
            console.log('restoreRenameLink');
            console.log(event);
            
            files = event;  // Is on formaton {from: 'frompath', to: 'topath'} 
            file = event.to;
            try{
                
                //// Unstage (may not be needed, but no harm)
                 //await simpleGit( state.repos[state.repoNumber].localFolder )
                    //.raw( [  'reset', '--', file ] , onReset); 
                    //function onReset(err, result) {console.log(result) }
             
                // Checkout, to discard changes
                await simpleGit( state.repos[state.repoNumber].localFolder)
                    .mv(files.to, files.from, onGitRestoreRenamed );
                    function onGitRestoreRenamed(err, result){ console.log(result); console.log(err);  };

                
            }catch(err){
                console.log('discardLink -- caught error ');
                console.log(err);
            }
                
    
            // Git Status
            let status_data;
            try{
                if (localState.mode == 'HISTORY'){
                    status_data = await opener.gitShowHistorical();  
                }else{
                    status_data = await listGitStatus();
                }
            }catch(err){
                console.log("discardLink -- Error " );
                console.log(err);
                return
            }
            

            origFiles = await createFileTable(status_data); // Redraw, and update origFiles;
            break;
        }
        case 'deleteLink': {
            console.log('deleteLink');
            console.log(event);
            
            file = event;   
            try{
                await simpleGit( state.repos[state.repoNumber].localFolder ).add( file ); 
                let command = [  'rm', '-f', '--',  file];
                await simpleGit( state.repos[state.repoNumber].localFolder ).raw( command ); 
  
            }catch(err){
                console.log('deleteLink -- caught error ');
                console.log(err);
            }
                
    
            // Git Status
            try{
                if (localState.mode == 'HISTORY'){
                    status_data = await opener.gitShowHistorical();  
                }else{
                    status_data = await listGitStatus();
                }
            }catch(err){
                console.log("deleteLink -- Error " );
                console.log(err);
                return
            }

            origFiles = await createFileTable(status_data); // Redraw, and update origFiles;
            break;
        }           
        case 'ignoreLink': {
            console.log('ignoreLink');
            console.log(event);
            
            // File paths
            let ignoreFileName = global.state.repos[global.state.repoNumber].localFolder + pathsep + '.gitignore';      // Assume local folder (not ssh)
            const settingsDir = os.homedir() + pathsep + '.Pragma-git';        
            
            file = event;   
            
            // Close Git-gitignore Editor
                gui.Window.getAll( 
        
                    function allWindowsCallback( windows) {
                        for (let i = 0; i < windows.length; i++) {
                            let win_handle =  windows[i];
                            let winTitle = win_handle.title || (win_handle.window && win_handle.window.document && win_handle.window.document.title) || '';
                            console.log(winTitle);
                            if ( winTitle == 'Git-ignore Editor' ){
                                win_handle.close();
                            }
                        }    
                    }
                ); 
            
            
            // Append to file
                try{
                    
                    let  gitIgnoreExists = await fs_existsSync(global.state.repos[global.state.repoNumber].localFolder + pathsep + '.gitignore' );
                    
                    // If ssh -- Get server .gitignore
                    if ( gitIgnoreExists && global.state.repos[global.state.repoNumber].localFolder.startsWith('ssh:') ){
                        ignoreFileName = await sshGet( global.state.repos[global.state.repoNumber].localFolder, '.gitignore'); // Get file from server, and put temp-file in ignoreFileName
                    }
                    
                    // If ssh and .gitignore missing -- make path so it can be created later (in fs.appendFileSync)
                    if ( !gitIgnoreExists && global.state.repos[global.state.repoNumber].localFolder.startsWith('ssh:') ){
                        ignoreFileName = SSH_TEMP_FILE_LOCATION + pathsep + '.gitignore'; // Get file from server, and make temp-file in ignoreFileName
                    }
                    
                    //
                    // Update local .gitignore (local or temp-file if ssh-server) 
                    //
                    
                        // Unstage (may not be needed, but no harm)
                         await simpleGit( state.repos[state.repoNumber].localFolder )
                            .raw( [  'reset', '--', file ] ); 
                            
                        // Append to .gitignore  (will create file if missing)               
                        await fs.appendFileSync(ignoreFileName, '\n' + file, function (err) {
                            if (err) throw err;
                            console.log('Added "' + file +'" to gitignore = ' + ignoreFileName);
                        });
                        
                    // IF ssh -- update server .gitignore
                     if ( global.state.repos[global.state.repoNumber].localFolder.startsWith('ssh:') ){
                        await sshPut( global.state.repos[global.state.repoNumber].localFolder, '.gitignore'); // Get file from server, and put temp-file in ignoreFileName
                    }                   
      
                }catch(err){
                    console.log('ignoreLink -- caught error ');
                    console.log(err);
                }
                
                
             // This used to be a button in listChanged.html, no apply selected files 
            await _callback('applySelectedFilesButton',this);  
            
               
            // Git Status
                try{
                    if (localState.mode == 'HISTORY'){
                        status_data = await opener.gitShowHistorical();  
                    }else{
                        status_data = await listGitStatus();
                    }
                }catch(err){
                    console.log("ignoreLink -- Error " );
                    console.log(err);
                    return
                }


            await injectIntoJs(document)

            // Finish
                origFiles = await createFileTable(status_data); // Redraw, and update origFiles;
            break;
        }           
        case 'lfsTrackLink': {
            const fileToTrack = event;
            const localFolder = state.repos[state.repoNumber].localFolder;

            // Close Git-attributes Editor if open so it does not overwrite changes on close
            gui.Window.getAll(function allWindowsCallback(windows) {
                for (let i = 0; i < windows.length; i++) {
                    let win_handle = windows[i];
                    let winTitle = win_handle.title || (win_handle.window && win_handle.window.document && win_handle.window.document.title) || '';
                    if (winTitle == 'Git-attributes Editor') {
                        win_handle.close();
                    }
                }
            });

            try {
                await opener.simpleGit(localFolder).raw(['lfs', 'track', fileToTrack]);
                status_data = await listGitStatus();
                origFiles = await createFileTable(status_data);
                if (opener && opener.settings_win && opener.settings_win.window) {
                    const sw = opener.settings_win.window;
                    if (typeof sw.refreshGitattributesTab === 'function') {
                        const updatedContent = await sw.refreshGitattributesTab();
                        if (typeof sw.refreshCurrentRepoLfsBadge === 'function') {
                            sw.refreshCurrentRepoLfsBadge(updatedContent);
                        }
                    }
                }
            } catch (err) {
                console.warn('lfsTrackLink error:', err);
                if (typeof opener.displayLongAlert === 'function') {
                    opener.displayLongAlert('Git LFS Error', err && err.message ? err.message : String(err), 'error');
                }
            }
            break;
        }
        case 'radioButtonChanged' : {
            // TODO : stage or unstage depending on what happened
            // see https://stackoverflow.com/questions/31705665/oncheck-listener-for-checkbox-in-javascript
            
            let checked = event.checked;
            let file2 = event.dataset.filePath || (event.parentElement && event.parentElement.children[1] ? event.parentElement.children[1].innerText.trim() : event.parentElement.innerText.trim());
            //file2 = '"' + file2 + '"';
            
            if ( checked ) {
                if (!(await checkLargeFilesWithoutLfs([file2]))) {
                    event.checked = false;
                    return;
                }
                await simpleGit( state.repos[state.repoNumber].localFolder )
                .add( [file2], onAdd );   
    
            } else {
                 await simpleGit( state.repos[state.repoNumber].localFolder )
                .raw( [  'reset', '--', file2 ] , onReset); 
            }
            // Local functions
            function onAdd(err, result) {console.log(result) ;console.log(err);}
            function onReset(err, result) {console.log(result) ;console.log(err);}

            localState.unstaged = makeListOfUnstagedFiles();

            break;
        }

    } // End switch

    const LARGE_FILE_WARNING_BYTES = 10 * 1024 * 1024; // 10 MB

    /**
     * Checks whether any of the given files are >= 50 MB and not tracked by Git LFS.
     * Prompts the user with a confirmation dialog (and a per-repo "Don't ask again" option).
     * Returns true to proceed with staging, or false if the user cancelled.
     */
    async function checkLargeFilesWithoutLfs(files) {
        try {
            const repo = state.repos && state.repos[state.repoNumber];
            if (!repo || repo.ignoreLargeFileWarning || !files || files.length === 0) {
                return true;
            }
            const localFolder = repo.localFolder;
            if (!localFolder || localFolder.startsWith('ssh://')) {
                return true;
            }

            const largeCandidates = [];
            for (const f of files) {
                try {
                    const stat = fs.statSync(nodePath.join(localFolder, f));
                    if (stat.isFile() && stat.size >= LARGE_FILE_WARNING_BYTES) {
                        largeCandidates.push({ file: f, size: stat.size });
                    }
                } catch (e) {}
            }
            if (largeCandidates.length === 0) return true;

            // Filter out files already tracked by Git LFS
            const lfsTracked = new Set();
            try {
                const attrOut = await opener.simpleGit(localFolder).raw([
                    'check-attr', 'filter', '--', ...largeCandidates.map(c => c.file)
                ]);
                for (const line of String(attrOut || '').split('\n')) {
                    const match = line.match(/^(.*): filter: lfs\s*$/);
                    if (match) lfsTracked.add(match[1]);
                }
            } catch (e) {}

            const nonLfsLarge = largeCandidates.filter(c => !lfsTracked.has(c.file));
            if (nonLfsLarge.length === 0) return true;

            const dialog = document.getElementById('largeFileWarningDialog');
            const msgEl = document.getElementById('largeFileWarningMessage');
            const dontAskCheckbox = document.getElementById('largeFileDontAskAgain');
            const stageBtn = document.getElementById('largeFileStageAnywayBtn');
            const cancelBtn = document.getElementById('largeFileCancelBtn');
            if (!dialog || !msgEl || !stageBtn || !cancelBtn) return true;

            const summary = nonLfsLarge
                .map(c => `${c.file} (${(c.size / (1024 * 1024)).toFixed(1)} MB)`)
                .join(', ');
            msgEl.textContent = `The following file(s) are 10 MB or larger and not tracked by Git LFS: ${summary}`;
            if (dontAskCheckbox) dontAskCheckbox.checked = false;

            return await new Promise((resolve) => {
                const cleanup = () => {
                    stageBtn.removeEventListener('click', onStage);
                    cancelBtn.removeEventListener('click', onCancel);
                    dialog.removeEventListener('cancel', onCancel);
                };
                const onStage = () => {
                    cleanup();
                    if (dontAskCheckbox && dontAskCheckbox.checked) {
                        repo.ignoreLargeFileWarning = true;
                        if (typeof opener.saveSettings === 'function') {
                            opener.saveSettings();
                        }
                    }
                    dialog.close();
                    resolve(true);
                };
                const onCancel = () => {
                    cleanup();
                    dialog.close();
                    resolve(false);
                };
                stageBtn.addEventListener('click', onStage);
                cancelBtn.addEventListener('click', onCancel);
                dialog.addEventListener('cancel', onCancel);
                dialog.showModal();
            });
        } catch (err) {
            console.warn('checkLargeFilesWithoutLfs error:', err);
            return true;
        }
    }
    
    // ---------------
    // LOCAL FUNCTIONS
    // ---------------

    function makeListOfUnstagedFiles(){
        let unStaged = [];
        
        var table = document.getElementById("listFilesTableBody");
        if (!table) return unStaged;
        
        for (var i = 0, row; row = table.rows[i]; i++) {
            //iterate through rows
            //rows would be accessed using the "row" variable assigned in the for loop
            
            let col = row.cells[0]; // First column
            if (!col) continue;
        
            let checkbox = col.querySelector('input[type="checkbox"]');
            let isChecked = checkbox ? checkbox.checked : true;
            let file = (checkbox && checkbox.dataset.filePath) ? checkbox.dataset.filePath : (col.children[1] ? col.children[1].innerText.trim() : '');
            if (isChecked == false && file) {
                unStaged.push(file);
            }

            console.log(col);

        }

        return unStaged;
    };
    window.makeListOfUnstagedFiles = makeListOfUnstagedFiles;

    async function launchConfiguredExternalEditor(targetFilePath) {
        let editorSetting = (global.state && global.state.tools && global.state.tools.editor)
            ? global.state.tools.editor.trim()
            : '';
        let lowerEditor = editorSetting.toLowerCase();
        if (lowerEditor === '' || lowerEditor === 'pragma-merge' || lowerEditor === 'pragma-git') {
            return false;
        }
        if (lowerEditor === 'system' || process.mas) {
            gui.Shell.openItem(nodePath.resolve(targetFilePath));
            return true;
        }
        let fileDir = nodePath.dirname(nodePath.resolve(targetFilePath));
        let targetFile = (process.platform === 'win32') ? nodePath.normalize(targetFilePath) : targetFilePath;
        try {
            if (opener && typeof opener.multiPlatformExecSync === 'function') {
                await opener.multiPlatformExecSync(fileDir, `which "${editorSetting}"`);
                if (process.platform === 'win32') {
                    exec(`"%PROGRAMFILES%\\Git\\bin\\sh.exe" -c "\\"${editorSetting}\\" \\"${targetFile}\\""`, { cwd: fileDir }).unref();
                } else {
                    exec(`"${editorSetting}" "${targetFile}"`, { cwd: fileDir }).unref();
                }
                return true;
            }
        } catch (e) {
            // Fall through to OS application launch
        }
        if (process.platform === 'darwin') {
            exec(`open -a "${editorSetting}" "${targetFile}"`, { cwd: fileDir }).unref();
        } else if (process.platform === 'win32') {
            exec(`start "" "${editorSetting}" "${targetFile}"`, { cwd: fileDir }).unref();
        } else {
            exec(`"${editorSetting}" "${targetFile}"`, { cwd: fileDir }).unref();
        }
        return true;
    }

    async function tryOpenNonTextFile(targetFilePath) {
        if (!util.isNonTextFile(targetFilePath)) {
            return false;
        }
        const osResult = await util.openInOsDefaultApp(targetFilePath, gui.Shell);
        if (osResult && osResult.opened) {
            if (opener && typeof opener.pragmaLog === 'function') {
                opener.pragmaLog(`Changed Files: opened non-text file "${targetFilePath}" in OS default app`);
            }
            return true;
        }
        if (opener && typeof opener.pragmaLog === 'function') {
            opener.pragmaLog(`Changed Files: no OS default app for "${targetFilePath}", falling back to configured editor`);
        }
        return await launchConfiguredExternalEditor(targetFilePath);
    }

    function fetchHistoricalBlobBuffer(repoFolder, commitHash, relFilePath) {
        if (repoFolder && repoFolder.startsWith('ssh:')) {
            const sq = (s) => `'${String(s || '').replace(/'/g, "'\\''")}'`;
            let remotePath = '';
            try {
                remotePath = decodeURIComponent(parseSshUrl(repoFolder).folder || '');
            } catch (e) {
                remotePath = parseSshUrl(repoFolder).folder || '';
            }
            const cmd = `git -C ${sq(remotePath)} show ${sq(`${commitHash}:${relFilePath}`)}`;
            return _getPragmaSshPool().execCommand(repoFolder, cmd, { timeoutMs: 30000 }).then((res) => {
                if (!res || res.exitCode !== 0) {
                    throw new Error((res && res.stderr) ? res.stderr : `git show failed with code ${res ? res.exitCode : 'unknown'}`);
                }
                return res.stdoutBuffer;
            });
        }
        return new Promise((resolve, reject) => {
            execFile(
                'git',
                ['show', `${commitHash}:${relFilePath}`],
                { cwd: repoFolder, encoding: 'buffer', maxBuffer: 50 * 1024 * 1024 },
                (err, stdout) => {
                    if (err) {
                        reject(err);
                    } else {
                        resolve(stdout);
                    }
                }
            );
        });
    }


// ================= END CALLBACK =================  
}
    function quoteGitPath( input) {
        // Example usage:
        // const original = "7c1b6811a73aa38de05e89729b4100f54062ce1c^:imlook4d/external  functions/checkForNewVersion.m";
        // const quoted = quoteGitPath(original);
        // console.log(quoted);  // Gives: "7c1b6811a73aa38de05e89729b4100f54062ce1c^:'imlook4d/external  functions/checkForNewVersion.m'"
        
        // Bail out if not SSH (simpleGit does not allow quoted -- it seems to do add quote internally, so I'll get two quotes if I add this)
        if ( ! state.repos[state.repoNumber].localFolder.startsWith('ssh:')){
            return input;
        }
        
        const separatorIndex = input.indexOf(':');
        if (separatorIndex === -1) return input; // No colon found, return as-is
        
        const prefix = input.slice(0, separatorIndex + 1); // includes the colon
        const path = input.slice(separatorIndex + 1);
        
        // Wrap the path in single quotes
        const quotedPath = `'${path}'`;
        
        return `${prefix}${quotedPath}`;
    }




function closeWindow(){
    
    // This used to be a button in listChanged.html, no apply selected files when closing window instead
    _callback('applySelectedFilesButton',this);  

    // Return
    
    localState.fileListWindow = false;  // Show to main program that window is closed

    // Remove from menu
    opener.updateWindowMenu("Changed Files");
    
    win.close();
    
}
async function listGitStatus(){  
    
    // This function adds untracked files tostatus_data.files
    // That is not done by opener.gitStatus since it is very time consuming if alot of untracked files, and thus locks the main window.
    // Thus, it is delegated to be done if needed -- that is in listChanged.js
     
    let status_data = await opener.gitStatus(); 
      
    // Update status_data.files to reflect also the non-tracked files that gitStatus does not fill in
    let existingPaths = new Set((status_data.files || []).map(f => f.path));
    for (var i = 0; i < status_data.not_added.length; ++i) {              
        let fileName = status_data.not_added[i];            
        if (!existingPaths.has(fileName)) {
            status_data.files.push( { path : fileName, index: '?' , working_dir : '?'} ); // Mimicing the files-field in git status 
            existingPaths.add(fileName);
        }
    }  
    
    return status_data;
}
async function getChangedSinceHEAD( ){
    try{
        let currentCommit = localState.historyHash;
        return await simpleGit( state.repos[state.repoNumber].localFolder).diffSummary(['--name-only', currentCommit, 'HEAD'])
    }catch (err){
        // Gets here if not history mode
        return [];
    }
}
async function isFileChangedSinceHEAD( changedFilesSinceHeadStruct, filePath ){ 
    let index = util.findObjectIndex( changedFilesSinceHeadStruct.files, 'file', filePath);
    if ( isNaN(index) ){
        return false; // File is not changed, because it is not present in changedFilesSinceHeadStruct
    }else{
        return true;
    }
}
async function getBinaryChangedFilesSet() {
    const binaryFiles = new Set();
    try {
        const repoFolder = state.repos[state.repoNumber].localFolder;
        let cmd;
        if (localState.mode == 'HISTORY') {
            const commit = localState.historyHash;
            if (!commit) return binaryFiles;
            cmd = (localState.pinnedCommit && localState.pinnedCommit !== '')
                ? ['diff', '--numstat', localState.pinnedCommit, commit]
                : ['diff-tree', '--no-commit-id', '--numstat', '--root', '-r', commit];
        } else {
            cmd = ['diff', '--numstat', 'HEAD'];
        }
        const rawOut = await simpleGit(repoFolder).raw(cmd);
        if (typeof rawOut === 'string') {
            for (const line of rawOut.split(/\r?\n/)) {
                const match = line.match(/^-\t-\t(.+)$/);
                if (match && match[1]) {
                    binaryFiles.add(match[1].replace(/"/g, ''));
                }
            }
        }
    } catch (err) {
        // Ignore numstat errors (e.g. unborn HEAD)
    }
    return binaryFiles;
}
// Draw
async function createFileTable(status_data) {

    var index = 10000; // Checkbox id
    let cell, row;
    let foundFiles = [];
    let hasViewStarLink = false;
    
    let renamedStatusData;
    
    // This struct can be used to verify that HISTORY file is changed since HEAD :
    let changedFilesSinceHeadStruct =  await getChangedSinceHEAD( );  
    const binaryModifiedFiles = await getBinaryChangedFilesSet();

    const visibleEntries = status_data.files.slice(lowRange - 1, lowRange + rangeWidth - 1);
    const visibleFiles = visibleEntries.map(f => String(f.path || '').replace(/"/g, '')).filter(Boolean);
    const currentRepo = state.repos && state.repos[state.repoNumber];
    const currentRepoFolder = currentRepo ? currentRepo.localFolder : '';
    const currentRepoKey = (currentRepo && currentRepo.sshKey) || '';

    let fileSizeMap = new Map();
    let lfsPointerFiles = new Set();
    if (visibleFiles.length > 0 && currentRepoFolder) {
        if (localState.mode == 'HISTORY' && localState.historyHash) {
            const lfsCandidates = [];
            for (const chunk of chunkFilePaths(visibleFiles)) {
                try {
                    const lsOut = await simpleGit(currentRepoFolder).raw([
                        '-c', 'core.quotepath=false', 'ls-tree', '-l', localState.historyHash, '--', ...chunk
                    ]);
                    for (const [f, entry] of parseLsTreeEntries(lsOut).entries()) {
                        fileSizeMap.set(f, entry.size);
                        if (entry.size >= 80 && entry.size <= 256 && entry.sha) {
                            lfsCandidates.push({ file: f, sha: entry.sha });
                        }
                    }
                } catch (e) {
                    console.warn('ls-tree size lookup error:', e);
                }
            }
            for (let cIdx = 0; cIdx < lfsCandidates.length; cIdx += 10) {
                const batch = lfsCandidates.slice(cIdx, cIdx + 10);
                await Promise.all(batch.map(async ({ file: candFile, sha }) => {
                    try {
                        const blobText = await simpleGit(currentRepoFolder).raw(['show', sha]);
                        const realSize = parseLfsPointerSize(blobText);
                        if (typeof realSize === 'number') {
                            fileSizeMap.set(candFile, realSize);
                            lfsPointerFiles.add(candFile);
                        }
                    } catch (_) {}
                }));
            }
        } else if (typeof fs_getFileSizes === 'function') {
            fileSizeMap = await fs_getFileSizes(currentRepoFolder, visibleFiles, currentRepoKey);
        }
    }
    

        
    // Old tbody
    let old_tbody = document.getElementById('listFilesTableBody');

    // NOTE : Hidden in html now

    //// Table header (change onClick for history mode)
    //if (localState.mode == 'HISTORY'){
        //let commit = localState.historyHash;
        //document.getElementById('diffAllSpan').setAttribute( 
            //"onClick", 
            //"_callback('diffLinkAll', " + "'" + commit  + "') " 
            //);  // Send commit hash for history
    //}

    // Make  a new tbody
    let tbody = document.createElement("tbody"); // Empty tbody
    tbody.setAttribute('id','listFilesTableBody');
    
    console.log(status_data);

    // Fill tbody with content
    for (let j in status_data.files.slice( lowRange - 1, lowRange + rangeWidth - 1) ) { 
        i = Number(j) + lowRange - 1;
        let fileStruct = status_data.files[i];
        let file = fileStruct.path;
        let fileIsChanged = await isFileChangedSinceHEAD( changedFilesSinceHeadStruct, file );  // False if file is same as in HEAD, true if file is changed since HEAD

        file = file.replace(/"/g,''); // Replace all "  -- solve git bug, sometimes giving extra "-characters
        
        let filetext = file; // First guess is that text is file path (for rename, it will be different)
        
        // See : https://git-scm.com/docs/git-status
        let X = fileStruct.index;
        let Y = fileStruct.working_dir
        let XY = X + Y;  
        
        console.log(`${XY} -- ${file}`);
        
        //console.log( '[' + XY + '] ' + fileStruct.path);
        
        // Remember found file
        foundFiles.push(file);
        
        let row = tbody.insertRow();

        //
        // First cell  --  Filename + icon + checkbox 
        //
            cell = row.insertCell();
            cell.setAttribute("class", 'localFolder');
            
            // Add checkbox to cell 
            if (localState.mode != 'HISTORY'){
                var checkbox = document.createElement('input');
                checkbox.setAttribute("name", "fileGroup");
                checkbox.setAttribute("onclick", "_callback('radioButtonChanged', this );" ) ; // Quotes around file
                checkbox.type = 'checkbox';
                checkbox.id = index;
                checkbox.dataset.filePath = file;
                checkbox.checked = true;
                cell.appendChild(checkbox);
                
                // Adjust checkbox value according to localState.unstaged
                if ( localState.unstaged.includes(file) ){
                    checkbox.checked = false;
                }   
            }

            // Label
            let typeOfChanged;
            
            var label = document.createElement('label');
            label.htmlFor = index;

            let fileFolder = state.repos[state.repoNumber].localFolder;
            let fileExistsOnDisk = false;
            try {
                if (fileFolder && !fileFolder.startsWith('ssh:')) {
                    fileExistsOnDisk = fs.existsSync(fileFolder + pathsep + file);
                }
            } catch(e) {}

            let isDeleted = !fileExistsOnDisk && (Y === 'D' || X === 'D' || (status_data.deleted && status_data.deleted.includes(file)));
            let isRenamed = (X === 'R' || Y === 'R' || (status_data.renamed && status_data.renamed.some(r => r.to === file || r.from === file)));
            let isAdded = (Y === '?' || X === '?' || XY === '??' || Y === 'A' || X === 'A' || (status_data.not_added && status_data.not_added.includes(file)) || (status_data.created && status_data.created.includes(file)));
            let isModified = (Y === 'M' || X === 'M' || XY === 'MM' || (status_data.modified && status_data.modified.includes(file)));

            if (isDeleted) {
                label.setAttribute("class", "deleted");
                typeOfChanged = 'deleted';
            } else if (isRenamed) {
                label.setAttribute("class", "renamed");
                typeOfChanged = 'renamed';
            } else if (isAdded) {
                label.setAttribute("class", "added");
                typeOfChanged = 'added';
            } else if (isModified) {
                label.setAttribute("class", "modified");
                typeOfChanged = 'modified';
            } else {
                // Fallback matching to guarantee an icon is never empty
                if (XY.includes('D') && !fileExistsOnDisk) {
                    label.setAttribute("class", "deleted");
                    typeOfChanged = 'deleted';
                } else if (XY.includes('A') || XY.includes('?')) {
                    label.setAttribute("class", "added");
                    typeOfChanged = 'added';
                } else {
                    label.setAttribute("class", "modified");
                    typeOfChanged = 'modified';
                }
            }
            
            
            switch (X) {
                case "R" :
                    label.setAttribute("class","renamed"); // 
                    typeOfChanged = 'renamed';
                    
                    let substrings = file.split(String.fromCharCode(9)); // ["100", "imlook4d/HELP/Abdomen window.txt", "imlook4d/HELP/CT Abdomen window.txt"]
                    
                    if ( substrings.length <= 1){
                        
                        // Figure out "status_data.renamed.from" by matching "file" with "status_data.renamed.to"
                        renamedStatusData = getRenameInfo( status_data.renamed, file);  // status_data.renamed[i] where "i" is containing the correct file in .to-field
                        if ( renamedStatusData.to == ''){
                            filetext = file;
                        }else{
                            filetext = renamedStatusData.from + ' -> ' + renamedStatusData.to;
                        }
                        
                        
                        // Local function -- returns the renamed-struct matching file
                        function getRenameInfo( renamedArray, file){
                            for ( let renamedItem of renamedArray){
                                if ( renamedItem.to === file){
                                    return renamedItem;
                                }
                            }
                            return {from: '', to: 'Dockerize_defacing/dev/README-dev.txt'}
                        }
                        
                    }else{
                        filetext = substrings[1] + ' -> ' + substrings[2];
                    }
                    
                break;
            }
            
            
            var description = document.createElement('div');
            description.innerHTML =  filetext.replace(/->/g, '&#10142;'); // Make arrow if '->'
            
            label.appendChild(description);

            cell.appendChild(label);
  
        //
        // Second cell  --  action links 
        //      
            cell = row.insertCell();
            
            if (localState.mode == 'HISTORY'){  // IS HISTORY
                // diff-link for history vs previous history
                let commit = localState.historyHash;
                
                cell.appendChild( diffLinkHistory( document, commit, file) );
                if (typeOfChanged == 'modified' && binaryModifiedFiles.has(file)) {
                    var histViewBinLink = document.createElement('span');
                    histViewBinLink.setAttribute('class', "linkLike");
                    histViewBinLink.setAttribute('title', "Click to open this commit's version in default viewer; Shift+click to open previous version");
                    histViewBinLink.textContent = " (view*)";
                    histViewBinLink.addEventListener('click', (e) => {
                        _callback('editLinkHistory', file, (e && e.shiftKey) ? '--show-prev' : '--show ');
                    });
                    cell.appendChild(histViewBinLink);
                    hasViewStarLink = true;
                }
                if ( fileIsChanged){  // Only show checkout if there is a difference to HEAD (confusing otherwise)
                    //cell.appendChild( fileCheckoutLink( document, commit, file, fileIsChanged) );
                }
                cell.appendChild( fileCheckoutLink( document, commit, file, fileIsChanged) );
                
            }else{ // IS NOT HISTORY
                
                // diff-link for working_dir and staged vs HEAD
                let commit = 'HEAD'
                //cell.appendChild( diffLinkHistory( document, commit, file) );
                cell.appendChild( diffLink( document, file));

                if (typeOfChanged == 'modified' && (binaryModifiedFiles.has(file) || (fileFolder && !fileFolder.startsWith('ssh:') && util.isNonTextFile(nodePath.join(fileFolder, file))))) {
                    var viewBinLink = document.createElement('span');
                    viewBinLink.setAttribute('class', "linkLike");
                    viewBinLink.setAttribute('title', "Click to open current version in default viewer; Shift+click to open previous (HEAD) version");
                    viewBinLink.textContent = " (view*)";
                    viewBinLink.addEventListener('click', (e) => {
                        _callback('viewLocalFile', file, { shiftKey: Boolean(e && e.shiftKey) });
                    });
                    cell.appendChild(viewBinLink);
                    hasViewStarLink = true;
                }
                
                                    
                if (typeOfChanged == 'added'){  // two files to compare only in modified (only one file in added)
                    var addLink = document.createElement('span');
                    addLink.setAttribute('class', "linkLike");
                    addLink.setAttribute('onclick', "_callback('editLinkHistory', " + "'" + file + "' , '--rw ') ");
                    addLink.textContent=" (edit)";
                    cell.appendChild(addLink);  
                }  
                 
                // Make restore link (only if modified or deleted) 
                if (typeOfChanged == 'modified' || typeOfChanged == 'deleted'){  
                    var discardLink = document.createElement('span');
                    discardLink.setAttribute('class', "linkLike");
                    discardLink.setAttribute('onclick',
                        "selectedFile = '"  + file + "';" + 
                        "document.getElementById('restoreDialog').showModal();" );  // Opens dialog from html-page
                    discardLink.textContent=" (restore)";
                    cell.appendChild(discardLink);         
                }        
                
                // Make ignore link (only if added) 
                if ( typeOfChanged == 'added'){  
                    var ignoreLink = document.createElement('span');
                    ignoreLink.setAttribute('class', "linkLike");
                    ignoreLink.setAttribute('onclick',
                        "selectedFile = '"  + file + "';" + 
                        "document.getElementById('ignoreDialog').showModal();" );  // Opens dialog from html-page
                    ignoreLink.textContent=" (ignore)";
                    cell.appendChild(ignoreLink);         
                }    
                
                // Make delete link (only if modified or added) 
                if (typeOfChanged == 'modified' || typeOfChanged == 'added'){  
                    var discardLink = document.createElement('span');
                    discardLink.setAttribute('class', "linkLike");
                    discardLink.setAttribute('onclick',
                        "selectedFile = '"  + file + "';" + 
                        "document.getElementById('deleteDialog').showModal();" );  // Opens dialog from html-page
                    discardLink.textContent=" (delete)";
                    cell.appendChild(discardLink);         
                }

                // Make (lfs) link for files >= 10 MB that are not already tracked by Git LFS
                if (localState.mode !== 'HISTORY' && (typeOfChanged == 'modified' || typeOfChanged == 'added')) {
                    const fileSize = fileSizeMap.get(file);
                    if (typeof fileSize === 'number' && fileSize >= 10 * 1024 * 1024) {
                        const lfsLink = document.createElement('span');
                        lfsLink.setAttribute('class', 'linkLike');
                        lfsLink.setAttribute('title', 'Track this file with Git LFS');
                        lfsLink.onclick = () => _callback('lfsTrackLink', file);
                        lfsLink.textContent = ' (lfs)';
                        cell.appendChild(lfsLink);
                    }
                } 
                
                
                // Make renamed link 
                if (typeOfChanged == 'renamed' ){  
                    var discardLink = document.createElement('span');
                    discardLink.setAttribute('class', "linkLike");
                    discardLink.setAttribute('onclick',
                        "selectedFile = {from: '" + renamedStatusData.from + "', to: '" + renamedStatusData.to +  "' };" + 
                        "document.getElementById('restoreRenameDialog').showModal();" );  // Opens dialog from html-page
                    discardLink.textContent=" (restore)";
                    cell.appendChild(discardLink);         
                }                     
            }

            //
            // Third cell  --  file size
            //
            let sizeCell = row.insertCell();
            sizeCell.setAttribute('class', 'sizeCol');
            const sizeBytes = fileSizeMap.get(file);
            if (typeof sizeBytes === 'number') {
                if (lfsPointerFiles.has(file)) {
                    sizeCell.textContent = `${formatFileSize(sizeBytes)} (LFS)`;
                    sizeCell.title = 'Git LFS object size resolved from historical LFS pointer';
                } else {
                    sizeCell.textContent = formatFileSize(sizeBytes);
                }
            } else {
                sizeCell.textContent = '—';
            }

            // Internal functions

            function fileCheckoutLink(document, commit, file, fileIsChanged){
                
                let fileCheckoutLink = document.createElement('span');
                
                if (!fileIsChanged){
                    fileCheckoutLink.innerHTML="";
                    return  fileCheckoutLink;
                }
                
                // Make fileCheckout link (work_dir)
                if ( (typeOfChanged == 'modified')||(typeOfChanged == 'added') ){ // allow this for added or modified
                    fileCheckoutLink.setAttribute('class', "linkLike");
                    fileCheckoutLink.setAttribute('onclick', 
                        "_callback('fileCheckoutLink', "  + "'"  + commit + "', " + "'"  + file + "')" );
                    fileCheckoutLink.textContent=" (checkout)";
                    return  fileCheckoutLink;
                }else{
                    fileCheckoutLink.innerHTML="";
                    return  fileCheckoutLink;
                }
            };
            function diffLink(document, file){
                // Make diff link (work_dir)
                var diffLink = document.createElement('span');
                if (typeOfChanged == 'modified'){ // two files to compare only in modified (only one file in deleted or added)
                    diffLink.setAttribute('class', "linkLike");
                    diffLink.setAttribute('onclick', "_callback('diffLink'," + "'"  + file + "')");
                    diffLink.textContent=" (diff)";
                    return  diffLink;
                }else{
                    diffLink.innerHTML="";
                    return  diffLink;
                }
            };
            function diffLinkHistory(document, commit, file){
                // Make diff link (history)
                var diffLink = document.createElement('span');
                diffLink.innerHTML="";
                    
                if (typeOfChanged == 'modified'){  // two files to compare only in modified (only one file in deleted or added)
                    
                    let commit1 = commit + "^:" + file;
                    let commit2 = commit + ":" + file;  
                                               
                    // Correct if pinned commit                        
                    if (localState.pinnedCommit !== ''){ 
                        commit1 = localState.pinnedCommit + ":" + file;
                        commit2 = commit + ":" + file;           
                    }  

                    diffLink.setAttribute('class', "linkLike");
                    diffLink.setAttribute('onclick', "_callback('diffLinkHistory', " + "'" + commit1 + "', '" + commit2 + "') ");
                    diffLink.textContent=" (diff)";
                }
                    
                if (typeOfChanged == 'added'){  // only one file in added

                    diffLink.setAttribute('class', "linkLike");
                    diffLink.setAttribute('onclick', "_callback('editLinkHistory', " + "'" + file + "' , '--show ') ");
                    diffLink.textContent=" (view)";
                }   
                                 
                if (typeOfChanged == 'renamed'){  // two files to compare only in modified (only one file in deleted or added)
                    
                    let substrings = file.split(String.fromCharCode(9)); // ["100", "imlook4d/HELP/Abdomen window.txt", "imlook4d/HELP/CT Abdomen window.txt"]
                    
                     // Set first commit to previous historical; or to pinned commit
                    let commit1 = commit + "^:" + substrings[1];
                    let commit2 = commit + ":" + substrings[2];
                             
                    // Correct if pinned commit                        
                    if (localState.pinnedCommit !== ''){ 
                        commit1 = localState.pinnedCommit + ":" + substrings[2];
                        commit2 = commit + ":" + substrings[1];      
                    }   
                    
                    

                    diffLink.setAttribute('class', "linkLike");
                    diffLink.setAttribute('onclick', "_callback('diffLinkHistory', " + "'" + commit1 + "', '" + commit2 + "') ");
                    diffLink.textContent=" (diff)";
                    
                    // If 100% equal, don't make a link (diff is meaningless, and doesn't work)
                    if (substrings[0] === '100'){
                        diffLink.setAttribute('onclick', "");
                        diffLink.textContent="";
                    }
                    
                }               
                return  diffLink;
            };   

            
        //
        // Button
        //      
        
            if (localState.mode == 'HISTORY'){            
                document.getElementById("applyButtonDiv").style.display = "none"; 
                document.getElementById("applyButtonDiv").style.height= '0px';      
                
                
        document.getElementById('commitFootnote').style.display = 'none'; // Only show instructions for history
                
            }
            // ================= END  Internal functions  in  createFileTable =================

            
            
        index = index + 1;
    }
        
    // Replace old tbody content with new tbody
    old_tbody.parentNode.replaceChild(tbody, old_tbody);

    // Show conditional footnote when (view*) is present on modified binary files
    let viewFootnoteEl = document.getElementById('viewFootnote');
    if (viewFootnoteEl) {
        if (hasViewStarLink) {
            viewFootnoteEl.style.display = 'block';
            viewFootnoteEl.innerHTML = (localState.mode == 'HISTORY')
                ? '<sup class="footnoteText">*</sup> <code>(view*)</code> opens this commit\'s version in the default viewer (not a diff). <b>Shift+click</b> opens the previous version.'
                : '<sup class="footnoteText">*</sup> <code>(view*)</code> opens the current working-tree version in the default viewer (not a diff). <b>Shift+click</b> opens the previous (HEAD) version.';
        } else {
            viewFootnoteEl.style.display = 'none';
            viewFootnoteEl.innerHTML = '';
        }
    }

    return foundFiles;
}

