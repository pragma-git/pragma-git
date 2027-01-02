//
// NOTE: 
// To run locally is relatively easy
// To run on a folder over ssh requires quite a bit of passing files from ssh server to local, and back.  See Tech-overview.pptx

// Learned from :
// https://blog.beardhatcode.be/2018/03/your-own-git-mergetool.html

 

// ---------
// INIT
// ---------
var gui = require("nw.gui"); 
var os = require('os');
var fs = require('fs');
const path = require('path');
const isBinaryFileSync = require("isbinaryfile").isBinaryFileSync;
var mime = require('mime-types'); // Mime
const util = require('./util_module.js'); // Pragma-git common functions

const simpleGit = parent.opener.simpleGit;         // Defined in app.js
const pragmaLog = parent.opener.pragmaLog;         // Defined in app.js
const simpleGitLog = parent.opener.simpleGitLog;   // Defined in app.js

const pathsep = require('path').sep;  // Os-dependent path separator

var win;

// Remember state
var panes = global.state.pragmaMerge.mergePanes;
var lastPaneNumber = panes; // Updates every InitUI

// Struct to store content from files loaded 
// where for instance cachedFile.LOCAL = { FileContent, FilePath, hasCRLF}
// with  'FileContent' being the  text from file, 'FilePath' is obviously filepath to that file, and hasCRLF is true if windows EOL
var cachedFile = { 
    BASE: {}, 
    LOCAL: {}, 
    REMOTE: {}, 
    MERGED: {} 
    };  


var SAVED = false; // Flag to show that save has been performed.
var CLOSED = false;// Flag to show that it was closed by code (and not by clicking to close window)
var EDIT = false;  // Flag if pragma-merge is used as editor instead of diff tool (called with args: file --edit)

//
// PARAMETER PASSING MODES:
// 1) File-based mode (Standard Git diff/merge):
//    Invoked by the 'pragma-merge' shell script via git difftool / mergetool.
//    Parameters are written to ~/.Pragma-git/.tmp/ files: 'first', 'second', 'third', 'fourth'.
//    A lockfile 'pragma-merge-running' is monitored by the script until the window closes.
//
// 2) Direct URL mode (Multi-window editor / viewer):
//    Invoked directly from NW.js (e.g. from SSH File Browser or Modified Files list) via:
//    pragma-merge.html?first=<path>&second=--edit&third=--rw&root=<repo>
//    Parameters are read directly from URL query parameters without touching .tmp files or
//    the 'pragma-merge-running' lockfile. This allows opening unlimited simultaneous editor
//    windows without locking or colliding with Git diff/merge operations.
//

// Check if parameters are passed directly via URL query string (direct editor/viewer mode)
const urlParams = (typeof window !== 'undefined' && window.location && window.location.search)
    ? new URLSearchParams(window.location.search)
    : null;
const DIRECT_MODE = Boolean(urlParams && urlParams.has('first'));
const SESSION_ID = (urlParams && urlParams.has('sessionId')) ? urlParams.get('sessionId') : null;
const SESSION_DIR = (urlParams && urlParams.has('sessionDir')) ? urlParams.get('sessionDir') : null;

// Read paths

// Base signal directory in user profile / home directory
const DEFAULT_SIGNALDIR = os.homedir() + pathsep + '.Pragma-git'+ pathsep + '.tmp';
const SIGNALDIR = (SESSION_DIR && fs.existsSync(SESSION_DIR)) ? SESSION_DIR : DEFAULT_SIGNALDIR;
const SIGNALFILE = SIGNALDIR + pathsep + 'pragma-merge-running';
const EXITSIGNALFILE = SIGNALDIR + pathsep + 'exit-pragma-merge';
const LEGACY_SIGNALFILE = DEFAULT_SIGNALDIR + pathsep + 'pragma-merge-running';
const LEGACY_EXITSIGNALFILE = DEFAULT_SIGNALDIR + pathsep + 'exit-pragma-merge';

//const SSH_TEMP_FILE_LOCATION='/tmp/pragma-git-ssh-folders';   // Same path defined in lib/ssh-functions

// Read file names from URL parameters if present (direct mode), otherwise from .tmp / session files
const ROOT = (DIRECT_MODE && urlParams.get('root')) 
    ? urlParams.get('root') 
    : global.state.repos[global.state.repoNumber].localFolder;

const BASE = (DIRECT_MODE && urlParams.has('first'))
    ? urlParams.get('first')
    : loadFile(path.join(SIGNALDIR, 'first')).replace(/(\r\n|\n|\r)/gm, "");    // name of a temporary file containing the common base for the merge

const SECOND = (DIRECT_MODE && urlParams.has('second'))
    ? urlParams.get('second')
    : loadFile(path.join(SIGNALDIR, 'second')).replace(/(\r\n|\n|\r)/gm, "");  // name of a temporary file containing the contents of the file on the current branch
const LOCAL = SECOND;

const THIRD = (DIRECT_MODE && urlParams.has('third'))
    ? urlParams.get('third').trim()
    : loadFile(path.join(SIGNALDIR, 'third')).replace(/(\r\n|\n|\r)/gm, "").trim();  // name of a temporary file containing the contents of the file to be merged
const REMOTE = THIRD;

var MERGED = (DIRECT_MODE && urlParams.has('fourth'))
    ? urlParams.get('fourth')
    : loadFile(path.join(SIGNALDIR, 'fourth')).replace(/(\r\n|\n|\r)/gm, ""); // name of the file to which the merge tool should write the result

var IS_BINARY_HISTORICAL = false;  // Assume non-binary historical file in view or edit mode


console.log('PATHS : ')
console.log('$ROOT   = ' + ROOT);
console.log('$BASE   = ' + BASE);
console.log('$LOCAL  = ' + LOCAL);
console.log('$REMOTE = ' + REMOTE);
console.log('$MERGED = ' + MERGED);

// Set mode if called as editor
if (SECOND == '--edit'){
    setupAsBinary();
    EDIT = true; 
    MERGED = BASE;  // MERGED is OUTPUT file for diff, and therefore I use it also in editor mode
}

// Set working folder (only for non-ssh, since ssh works with absolute paths)
if (! ROOT.startsWith('ssh:')){
    try { process.chdir( ROOT); } catch (e) {}  // Now all relative paths work
} else if (parent && parent.opener && parent.opener.CWD_INIT) {
    try { process.chdir( parent.opener.CWD_INIT); } catch (e) {}
}


// HTML Title (use only the basename of the file in the title)
var HTML_TITLE = 'Pragma-merge (' + path.basename(MERGED) + ')';
        
// Define help icon
const helpIcon =     `  <!-- Help icon --> 
                <img id="help-icon" style="vertical-align:middle;float: right; padding-right: 20px" height="17" width="17"  
                    onclick="parent.opener._callback('help',{name: 'Merge Window'})"  
                    onmouseover="document.getElementById('help-icon').src='../images/questionmark_hover.png' " 
                    onmouseout="document.getElementById('help-icon').src='../images/questionmark_black.png' " 
                    src="../images/questionmark_black.png" >`;

// Modified from GUI
var connect = null; // null or "align"
var collapse = false; 
var ignoreWhitespace = false;

// Options for MergeView
const optionsTemplate = {
    lineNumbers: true,
    mode: "text/html",
    highlightDifferences: true,
    connect: connect,
    ignoreWhitespace: false,
    readOnly: false
  };
var options = optionsTemplate;
  
var dv = {}; // initUI sets this CodeMirror.MergeView instance 
dv.panes = panes; // Initial value



//-----------
// FUNCTIONS
//-----------

function safeIsBinaryFile(filePathOrBuffer) {
    if (!filePathOrBuffer) {
        return false;
    }
    if (Buffer.isBuffer(filePathOrBuffer)) {
        try {
            return isBinaryFileSync(filePathOrBuffer);
        } catch (err) {
            return false;
        }
    }
    try {
        if (typeof filePathOrBuffer === 'string' && fs.existsSync(filePathOrBuffer) && fs.statSync(filePathOrBuffer).isFile()) {
            return isBinaryFileSync(filePathOrBuffer);
        }
    } catch (err) {
        return false;
    }
    return false;
}

async function setupAsBinary(){
        
    // Set Read-Only for Editor-mode 
    if ( (SECOND == '--edit') ){

        if  (THIRD == '--show'){
          
            // Override file with one from git
            let hash = global.localState.historyHash;
            let folder = ROOT || global.state.repos[global.state.repoNumber].localFolder;
            await simpleGit( folder ).show( [ hash + ':' + BASE ], onCatFile)
            function  onCatFile(err, res){
                cachedFile.BASE.FileContent = res;
            }
            
            // Figure out if binary
            let fileBuffer = await Buffer.from( cachedFile.BASE.FileContent);
            //IS_BINARY_HISTORICAL = await require("isbinaryfile").isBinaryFile( fileBuffer );
            IS_BINARY_HISTORICAL = isBinaryFileSync( fileBuffer );
            console.log('IS_BINARY_HISTORICAL = ' + IS_BINARY_HISTORICAL);
            
        }       

    }
}

// Start is initiated from html
function isBinaryFile(){

    try{
        if ( safeIsBinaryFile(MERGED)  ){
            pragmaLog('Pragma-merge open file = "' + MERGED + '" (binary)');
            return true
        }        
    }catch (err){  
    }
        
    try{
        if ( (getMode() == 'EDITOR') && (THIRD == '--show') ){   
            console.log('IS_BINARY_HISTORICAL in isBinaryFile() = ' + IS_BINARY_HISTORICAL); 
            return IS_BINARY_HISTORICAL
        }
        
    }catch (err){  
    }
    
    return false
}
async function injectIntoJs(document) {
    win = gui.Window.get();
    
    // Read the file content
    if (SECOND == '--edit' && THIRD == '--show') {
        // In historical view mode, the file is retrieved from git, not from disk
        cachedFile.BASE.FileContent = "";
        cachedFile.BASE.FilePath = BASE;
    } else {
        cachedFile.BASE.FileContent = loadFile(BASE);
        cachedFile.BASE.FilePath = BASE;
    }
    
    cachedFile.LOCAL.FileContent = loadFile(LOCAL);
    cachedFile.LOCAL.FilePath = LOCAL;
    
    cachedFile.REMOTE.FileContent = loadFile(REMOTE);
    cachedFile.REMOTE.FilePath = REMOTE;
    
    cachedFile.MERGED.FileContent = loadFile(MERGED);
    cachedFile.MERGED.FilePath = MERGED;
  
    // Automatic cleaning of (\r)
    for (let key in cachedFile) {
        if (Object.prototype.hasOwnProperty.call(cachedFile, key) && typeof cachedFile[key].FileContent === 'string') {
            // ignore binary files ( and don't test non-files where we have arguments  --edit, --show, --ro, --rw  )
            if (  !cachedFile[key].FilePath.startsWith( '--')  ) {
				if ( !safeIsBinaryFile(cachedFile[key].FilePath) ) {
					cachedFile[key].FileContent = cachedFile[key].FileContent.replace(/\r/g, '');
					cachedFile[key].hasCRLF = cachedFile[key].FileContent.includes('\r');
				}
			}
        }
    }

    
    
    console.log("-------------------------------");
    
    // Set mode if called as editor
    if (SECOND == '--edit'){
        await setupAsBinary();
        EDIT = true; 
        MERGED = BASE;  // MERGED is OUTPUT file for diff, and therefore I use it also in editor mode
        HTML_TITLE = 'Pragma-merge (' + path.basename(MERGED) + ')';
    }
    
    
    
    pragmaLog('Pragma-merge open file = "' + MERGED + '"');
    
    parent.document.title = HTML_TITLE;
    


    // Set saved gui mode settings
    collapse = global.state.pragmaMerge.hide_unchanged;
    ignoreWhitespace = Boolean(global.state.pragmaMerge.ignoreWhitespace);

    if ( global.state.pragmaMerge.align ) {
        connect = 'align';
    }else{
        connect = null;
    }   
    
    console.log('Mime-modes : ');
    console.log(CodeMirror.mimeModes);

    
    // Set theme-selection GUI to current
    document.getElementById('theme-select').selectedIndex = 
        util.findObjectIndex( document.getElementById('theme-select').options, 'text', global.state.pragmaMerge.codeTheme );
    
    // Set Read-Only for Editor-mode (load historical content before initUI)
    if ( (SECOND == '--edit') ){
        if  (THIRD == '--ro'){
            readOnlyOption( true); // Hides and changes some HTML
        }
        
        if  (THIRD == '--show'){
            readOnlyOption( true); // Hides and changes some HTML
          
            // Override file with one from git
            let hash = global.localState.historyHash;
            let folder = ROOT || global.state.repos[global.state.repoNumber].localFolder;
            await simpleGit( folder ).show( [ hash + ':' + BASE ], onCatFile)
            function  onCatFile(err, res){
                cachedFile.BASE.FileContent = res;
            }
            
            // Figure out if binary
            let fileBuffer = await Buffer.from( cachedFile.BASE.FileContent);
            //IS_BINARY_HISTORICAL = await require("isbinaryfile").isBinaryFile( fileBuffer );
            IS_BINARY_HISTORICAL = isBinaryFileSync( fileBuffer );
            console.log('IS_BINARY_HISTORICAL = ' + IS_BINARY_HISTORICAL);
            
        }       

    }

    await initUI();
    
    // Force show binary scroll bar
    if (isBinaryFile() && dv && dv.edit){
        dv.edit.refresh();  // Force redraw -- makes binary show scroll bars
    }
    
    if (dv) {
        document.getElementById('down').click();
    }

};

function loadFile(filePath)  { 
    let content = "";
    try {
        content = fs.readFileSync(filePath, 'utf8');
        console.log('Success reading "' + filePath + '"');
        
        // Remove Byte Order Mark (BOM) if present
        if (content.startsWith('\uFEFF')) {
            content = content.slice(1);
        }
        
        // Normalize line endings to LF for the diff engine (skip binary files)
        if ( !safeIsBinaryFile(filePath) ) {
            content = content.replace(/\r/g, '');
        }
        
    } catch(err) {
        console.warn('failed reading "' + filePath + '"', err);
    }
    
    return content;
}

function findMimeFromExtension( extension){
    
    // Read  "../node_modules/codemirror/mode/meta.js"  to find mime-type  
    
    // My version below works better than this :
    //found = CodeMirror.findModeByFileName(extension);
    
    console.log('Find mime-mode from extension (=' + extension + ')');
    
    let found = undefined;
    
    modeInfo = CodeMirror.modeInfo;
    
    
    //
    // Search extensions
    //   
    
    modeInfo.forEach( handleMode);
    
    function handleMode( row){
        if (row.ext == undefined){
            return;
        }
        
        i = row.ext.length - 1;
        while ( ( i >= 0 )  ){
            if ( row.ext[i] == extension ){
                found = row;
            }
            //console.log( row.ext[i] );
            i--;
        }
        
    }
    
    console.log( 'Found mime-mode = ' + found);
    
    if (found !== undefined){
        return  found.mime
    }
    
    //
    // Reach here if undefined -- search using shebang
    //
    let sheBang = cachedFile.BASE.FileContent.split('\n')[0].split(' ')[0].split('/').pop();  // #!/bin/bash -x => bash 
    console.log('Plan B) Find mime-mode from shebang (=' + sheBang + ')');
    
    modeInfo.forEach( handleShebang);
    function handleShebang( row){
        if (row.ext == undefined){
            return;
        }
        
        i = row.ext.length - 1;
        while ( ( i >= 0 )  ){
            if ( row.ext[i] == sheBang ){
                found = row;
            }
            //console.log( row.ext[i] );
            i--;
        }
        
    }
    
    console.log( 'Found mime-mode = ' + found);
    
    if (found !== undefined){
        return  found.mime
    }  
    
    //
    // End with false if nothing found
    //   
    return false 
    
}


// Callbacks
function themeSelected( themeName){
    let root = document.documentElement;
    
    // Save setting
    global.state.pragmaMerge.codeTheme = themeName;
    
    if (themeName == "default"){
        root.style.setProperty('--markerColor', 'rgba(128, 128, 128, 0.25)');
        return
    }
    console.log(themeName);
    
    // Load theme into iframe head
    let themeDir = '../node_modules/codemirror/theme/';
    let themeCssFile = themeDir + themeName + '.css';
    loadjscssfile( themeCssFile, "css") //dynamically load and add this .css file
    
    // Load theme into iframe head -- Override CodeMirror theme catalog with own (will be a non-existing file reference if not exists -- and won't be used then)
    themeDir = 'codeMirror_theme_override/'; 
    themeCssFile = themeDir + themeName + '.css';
    loadjscssfile( themeCssFile, "css") //dynamically load and add this .css file

    // Replace selected theme
    cm = document.getElementsByClassName("CodeMirror");
    for (var i = 0; i < cm.length; i++) {
      let themeString = 'cm-s-' + themeName;
      let classString = themeString + ' editorBackground';
      if (cm[i].className.match(/cm-s-[\w-]+/)) {
        cm[i].className = cm[i].className.replace(/cm-s-[\w-]+/, themeString);
        if (!cm[i].className.includes('editorBackground')) {
          cm[i].className += ' editorBackground';
        }
      } else {
        cm[i].className += ' ' + classString;
      }
    }
    
    // Read chunk color from html option-tag
    let index = util.findObjectIndex( document.getElementById('theme-select').options, 'text', global.state.pragmaMerge.codeTheme );
    let chunkColor = document.getElementById('theme-select').options[index].getAttribute('chunk-color')
    
    // Set color from specification in pragma-merge_iframe.html 
    
    // Alt 1) specified chunkColor
    let color = chunkColor;
    
    // Alt 2) specified alpha
    if (chunkColor.substr(0,2) == "0.") {
        alpha = chunkColor;
        color = 'rgba(128, 128, 128, ' + alpha + ')';

    }
    
    root.style.setProperty('--markerColor', color);   
}
    function loadjscssfile(filename, filetype){
        // From http://www.javascriptkit.com/javatutors/loadjavascriptcss.shtml
        if (filetype=="js"){ //if filename is a external JavaScript file
            var fileref=document.createElement('script')
            fileref.setAttribute("type","text/javascript")
            fileref.setAttribute("src", filename)
        }
        else if (filetype=="css"){ //if filename is an external CSS file
            var fileref=document.createElement("link")
            fileref.setAttribute("rel", "stylesheet")
            fileref.setAttribute("type", "text/css")
            fileref.setAttribute("href", filename)
        }
        if (typeof fileref!="undefined")
            document.getElementsByTagName("head")[0].appendChild(fileref)
    }
async function keepThis(){
    pragmaLog('Pragma-merge : Selected to keep THIS binary file.');
     await gitCheckout([ MERGED, '--ours']);

    closeWindowNicely(0);
    document.getElementById('isBinaryMerge').close();
    
    parent.window.close();  // Implies finish('unloadWindow');  because of pragma-merge_iframe.html unload-eventlistener
}
async function keepOther(){
    pragmaLog('Pragma-merge : Selected to keep OTHER binary file.');
    await gitCheckout([ MERGED, '--theirs']);
    
    closeWindowNicely(0);
    document.getElementById('isBinaryMerge').close();
    
    parent.window.close();  // Implies finish('unloadWindow');  because of pragma-merge_iframe.html unload-eventlistener
}
async function gitCheckout(options){
    let file = options[0];
    
    let folder = global.state.repos[global.state.repoNumber].localFolder;
    
    await simpleGitLog(folder).checkout( options, onCheckout);
    function onCheckout(err, result){
        console.log(result); 
        console.log(err); 
    } 
    
    simpleGitLog(folder).add( file, onAdd);
    function onAdd(err, result){
        console.log(result); 
        console.log(err); 
    } 
    
}
function addAllButtonClicked( clickedButtonName){

    // Identify side
    if (clickedButtonName =='right'){
        codeMirror = dv.right.orig;
        diffView = dv.right;
        mergeAll( codeMirror, diffView);
    }
    if (clickedButtonName =='left'){
        codeMirror = dv.left.orig;
        diffView = dv.left;
        mergeAll( codeMirror, diffView);
    }
    

   function mergeAll( pane, diffView){
        let chunks = diffView.chunks;
        console.log('Found ' + chunks.length + ' elements');
        for (let i = chunks.length -1; i >= 0 ; i--) {  // Replace from end to top, so character positions are not destroyed before using them
            copyChunk(dv, dv.edit, pane, chunks[i]);
        }
        chunks = diffView.chunks;
    }

     // Copied from merge.js -- and modified
     function copyChunk(dv, to, from, chunk) {
        let Pos = CodeMirror.Pos;  // Import function from CodeMirror
        
        if (dv.diffOutOfDate) return;
        var origStart = chunk.origTo > from.lastLine() ? Pos(chunk.origFrom - 1) : Pos(chunk.origFrom, 0)
        var origEnd = Pos(chunk.origTo, 0)
        var editStart = chunk.editTo > to.lastLine() ? Pos(chunk.editFrom - 1) : Pos(chunk.editFrom, 0)
        var editEnd = Pos(chunk.editTo, 0)
        to.replaceRange(from.getRange(origStart, origEnd), editStart, editEnd); 
     }

}

// Standard CodeMirror
function toggleDifferences() {
  dv.setShowDifferences(highlight = !highlight);
}
function mergeViewHeight(mergeView) {
  function editorHeight(editor) {
    if (!editor) return 0;
    return editor.getScrollInfo().height;
  }
  return global.state.zoom * Math.max(editorHeight(mergeView.leftOriginal()),
                  editorHeight(mergeView.editor()),
                  editorHeight(mergeView.rightOriginal()));
}
function resize() {
    
    let elements = document.getElementsByClassName('CodeMirror');
    for (i = 0;  i< elements.length; i++){
        document.getElementsByClassName('CodeMirror')[i].style.height = document.body.offsetHeight  - 86 + 'px'
    }
    document.getElementsByClassName('CodeMirror-merge')[0].style.height = document.body.offsetHeight  - 86+ 'px'


}

// Redraw 
async function initUI( keep) {
    /*
     * initUI is called when window opened, and when clicking in the GUI that changes the appearance
     * (Change 2-3 panes, "align" and "hide unchanged" checkboxes, "all"-buttons (MERGE and UNCOMMITTED_DIFF mode), 
     * 
     * Pragma-merge has the following  modes :
     * MERGE              2/3 panes R/W
     * UNCOMMITTED_DIFF   2 panes R/W
     * HISTORICAL_DIFF    2 panes R/O
     * EDITOR             1 pane  R/W or R/O
     * 
     * Opening in 3-pane mode (MERGE mode) the middle pane becomes empty for lines that are different in left and right panes.
     * Opening in 2-pane mode (MERGE mode) the left pane shows the whole local file, and the right pane the whole "remote" file.
     * 
     * The expected behavior switching between 3 and 2 pane mode would be the same as opening the file directly (above description)
     * 
     * Switching from 3 to 2 panes (MERGE mode) therefore shows the files as they were when first opened -- thus discarding any changes made in Pragma-merge
     * 
     * 
    */

    
    // New start
    options = optionsTemplate;
    
    // MIMI : New method (used)
    let fileExt = MERGED.split('.').pop();
    options.mode = findMimeFromExtension( fileExt)
    if (options.mode == false){
        let fileName = MERGED.split(pathsep).pop();
        let mime = CodeMirror.findModeByFileName( fileName );
        if (mime !== undefined){
            options.mode = mime.mime;
        }
    }
    
    
    console.log('MIME-type (new method) = ' + options.mode);
    
    
    // Set state as set with clicky-buttons
    options.collapseIdentical = collapse; // Updated from GUI button
    options.connect = connect; // null or 'align'
    options.ignoreWhitespace = ignoreWhitespace;
    
    // Set display of clicky-buttons
    document.getElementById("two-way").classList.add('enabled');
    document.getElementById("three-way").classList.remove('enabled');
    

    // Get executable bits 
    let showExecutableBitDiffersState = 'collapse'; // May be changed to 'visible' if relevant bits differ
    
    let execBits = { uncommitted: undefined, HEAD: undefined, HEAD_1: undefined, selected: undefined, previous: undefined };
    try{
        let flags = await getExecutableFlags(BASE);
        if (flags) execBits = flags;
    }catch (err){
        
    }
  
    
     //
     // 2 or 3 panes
     //
      if (getMode() !== 'MERGE'){
          // Only 'MERGE' can have 3 panes.  Fallback
          panes = 2;
          
          // Hide panes buttons
          document.getElementById('two-way').style.visibility = 'collapse';
          document.getElementById('two-way').style.width = '0px';
          
          document.getElementById('three-way').style.visibility = 'collapse';
          document.getElementById('three-way').style.width = '0px';
      }

      if ( panes == 3){  // This section is type MERGE if 3-panes (because above section forces others to 2-pane)
    
        // content
        options.origLeft = cachedFile.LOCAL.FileContent;

        if (keep){
            options.value = dv.editor().getValue();
        }else{
            options.value = cachedFile.BASE.FileContent;
        }
        
        

        options.orig = cachedFile.REMOTE.FileContent;
        
        // html
        document.getElementById('left3').innerHTML = 'this ';
        document.getElementById('editor3').innerHTML = 'merge here ';
        document.getElementById('right3').innerHTML = 'other' + helpIcon;
        
        document.getElementById('Headers2').style.visibility = 'collapse';
        document.getElementById('Headers3').style.visibility = 'visible';
        
        document.getElementById('right2_all').style.visibility = 'collapse';  // The one for 2 panes should be collapsed when 3 panes
        
        disable2('two-way');
        enable2('three-way');
      }  
      
      if ( panes == 2){
        options.origLeft = null;
        
        let editorLabel;
        let rightViewerLabel;
        
                
        document.getElementById('right2_all').style.visibility = 'collapse';  // Add-all button -- guess collapsed, correct if MERGE or UNCOMMITTED_DIFF
        
        // Set mode-dependent params
        switch (getMode() ){
          case 'UNCOMMITTED_DIFF': { 
            editorLabel = 'new'; 
            rightViewerLabel = 'stored';

            if (keep){
                options.value = dv.editor().getValue();
            }else{
                options.value = loadFile(REMOTE);
            }
            
            document.getElementById('right2_all').style.visibility = 'visible';  // Add-all button
            
            options.orig = cachedFile.LOCAL.FileContent;

            if ( execBits.uncommitted !== execBits.HEAD ){
                showExecutableBitDiffersState = 'visible';
                editorLabel = `${editorLabel} <code>(x${execBits.uncommitted ? '+' : '-'})</code>`;
                rightViewerLabel = `${rightViewerLabel} <code>(x${execBits.HEAD ? '+' : '-'})</code>`;
            }
            
            break; 
          }
          case 'HISTORY_DIFF':  { //
            editorLabel = 'selected'; 
            rightViewerLabel = 'previous';
            
            if (global.localState.pinnedCommit !== ''){ 
                rightViewerLabel = 'pinned commit < ' + global.localState.pinnedCommit.substring(0,6) + ' >';
            }
            
            options.value = cachedFile.REMOTE.FileContent; // Can't be changed, because readonly
            options.orig = cachedFile.LOCAL.FileContent;
            
            readOnlyOption(true); // Sets this mode to read only
            
            if ( execBits.previous !== execBits.selected ){
                showExecutableBitDiffersState = 'visible';
                editorLabel = `${editorLabel} <code>(x${execBits.selected ? '+' : '-'})</code>`;
                rightViewerLabel = `${rightViewerLabel} <code>(x${execBits.previous ? '+' : '-'})</code>`;
            }
            
            break;
          }
          case 'MERGE':  { 
            editorLabel = 'this'; 
            rightViewerLabel = 'other'; 
            
            if (keep){
                options.value = dv.editor().getValue();
            }else{
                options.value = cachedFile.LOCAL.FileContent;
            }
            
            document.getElementById('right2_all').style.visibility = 'visible';  // Add-all button
            
            options.orig = cachedFile.REMOTE.FileContent
            break;
          }
          case 'EDITOR':  { 
            editorLabel = 'this'; 
            rightViewerLabel = 'empty'; 
            
            if (THIRD == '--ro' || THIRD == '--show') {
                readOnlyOption(true);
            }

            if ( dv && dv.panes == panes ){ // Not changed number of panes
                // 1) dv.editor().getValue() if not changed from 3-pane
                try{
                    options.value = dv.editor().getValue();  // Use content, in case it has been edited
                }catch(err){
                    // Lands here on open when dv not fully defined
                    options.value = cachedFile.BASE.FileContent;
                }
            }else{
                // 2) cachedFile.LOCAL.FileContent if changed from 3-pane
                options.value = cachedFile.BASE.FileContent;
            }
            
            
            options.orig = cachedFile.BASE.FileContent
            
            
            break;
          }          
          
          
        } 
   
        // Apply mode-dependency html
        document.getElementById('editor2').innerHTML = editorLabel;
        document.getElementById('right2').innerHTML = rightViewerLabel + helpIcon;
        
        document.getElementById('Headers2').style.visibility = 'visible';
        document.getElementById('Headers3').style.visibility = 'collapse';
          
           
        enable2('two-way');
        disable2('three-way');
      }


    //
    // Set content 
    // 
    
    var target = document.getElementById("view");
    target.innerHTML = "";
    
    dv = CodeMirror.MergeView(target, options);
    
    // Remember current number of panes (not part of CodeMirror, but I chose to store it here)
    dv.panes = panes;
    
    //
    // Set buttons 
    // 
    if (connect == 'align'){
        enable('align'); 
    }else{
        disable('align'); 
    }
    
    if (collapse){
        enable('hide-unchanged'); 
    }else{
        disable('hide-unchanged'); 
    }

    if (ignoreWhitespace){
        enable('ignore-whitespace'); 
    }else{
        disable('ignore-whitespace'); 
    }
    
    //
    // Set size, theme, and show search icons
    //
        
    resize();
    
    if ( panes == 2){
        addSearch('editor2', 'CodeMirror-merge-editor');
        addSearch('right2', 'CodeMirror-merge-right');
    }
    if ( panes == 3){
        addSearch('left3', 'CodeMirror-merge-left');
        addSearch('editor3', 'CodeMirror-merge-editor');
        addSearch('right3', 'CodeMirror-merge-right');
    }
    if ( getMode() == 'EDITOR'){
        changeToEditor();
    }

    themeSelected( global.state.pragmaMerge.codeTheme);
    document.getElementById('showExecutableBitDiffers').style.visibility = showExecutableBitDiffersState;

}
function addSearch(headerId, editorId){
    
    let leftPos = document.getElementsByClassName(editorId)[0].getBoundingClientRect().x + 40;
    let searchIconElementId = headerId + '_search';
    
    let headerElement = document.getElementById(headerId);
        
    headerElement.innerHTML = headerElement.innerHTML + 
    `  <!-- Search button --> 
                <img id="${searchIconElementId}" style='left:${leftPos}px;position: absolute' height="17" width="17"  
                    onclick="pragmaMergeSearchInEditorId = '${editorId}'; positionSearchBoxPragmaMerge()" 
                    onmouseover="document.getElementById('${searchIconElementId}').src='../images/find_hover.png' " 
                    onmouseout="document.getElementById('${searchIconElementId}').src='../images/find_black.png' " 
                    src="../images/find_black.png" >`;
}
function changeToEditor(){
    document.getElementsByClassName('CodeMirror-merge-gap')[0].style.visibility = 'collapse';
    document.getElementsByClassName('CodeMirror-merge-right')[0].style.visibility = 'collapse';
    document.getElementsByClassName('CodeMirror-merge-editor')[0].style.width = '-webkit-fill-available';
    
    document.getElementById('right2_search').style.visibility = 'collapse';
    document.getElementById('right2').style.visibility = 'collapse';
    document.getElementById('right2').style.position = 'fixed'; // ;Makes editor2 header move to right
    document.getElementById('editor2').style.width = '-webkit-fill-available';
    
    
    document.getElementById('editor2_search').style.right = '20px';
    document.getElementById('editor2_search').style.left = 'unset';
    
    document.getElementById('find-in-nw-search-box').style.right = '20px';
    document.getElementById('find-in-nw-search-box').style.left = 'unset';

    document.getElementById('align').style.display = 'none';
    document.getElementById('align-text').style.display = 'none';
    document.getElementById('hide-unchanged').style.display = 'none';
    document.getElementById('hide-unchanged-text').style.display = 'none';
    document.getElementById('ignore-whitespace').style.display = 'none';
    document.getElementById('ignore-whitespace-text').style.display = 'none';
 
    document.getElementById('up').style.display = 'none';
    document.getElementById('down').style.display = 'none';
} 

// Show button states
function enable(id){
    document.getElementById(id).checked = true;
}
function disable(id){
    document.getElementById(id).checked = false;
}
function enable2(id){
    document.getElementById(id).classList.remove('disabled');
    document.getElementById(id).classList.add('enabled');
}
function disable2(id){
    document.getElementById(id).classList.remove('enabled');
    document.getElementById(id).classList.add('disabled');
}

// Get / set mode
function readOnlyOption( readonly){
    if (readonly){
        // Make readonly
        options.revertButtons = false;
        options.readOnly = true; 
        parent.document.title = `${HTML_TITLE}    ( READ-ONLY VIEW )`;
        
        // Hide Buttons
        document.getElementById('cancel').style.visibility = 'collapse';
        document.getElementById('save').style.visibility = 'collapse';
        document.getElementById('reload').style.visibility = 'collapse';

        // Show Close button
        document.getElementById('close').style.visibility = 'visible';
        document.getElementById('close').style.float = 'right';

    }
}
function getMode( ){
    
    if ( EDIT ){
        console.log('--edit');
        return 'EDITOR';
    }
    if ( REMOTE !== '' && REMOTE == MERGED){
        return 'UNCOMMITTED_DIFF';
    }    
    if ( BASE == MERGED){
        return 'HISTORY_DIFF';
    }  
    
    
    return 'MERGE'
}

// Get info
function stripSshTempPrefix(filePath) {
    if (!filePath || typeof filePath !== 'string' || typeof SSH_TEMP_FILE_LOCATION !== 'string') {
        return filePath;
    }
    let normFile = filePath.replaceAll('\\', '/');
    let normBase = SSH_TEMP_FILE_LOCATION.replaceAll('\\', '/').replace(/\/+$/, '') + '/';
    if (normFile.startsWith(normBase)) {
        return normFile.slice(normBase.length);
    }
    if (process.platform === 'win32' && normFile.toLowerCase().startsWith(normBase.toLowerCase())) {
        return normFile.slice(normBase.length);
    }
    return normFile;
}

async function getExecutableFlags( file){
    
    // TODO: ROOT does not work for SSH -- will use pragma-git folder as repo_path 
    
    if (ROOT.startsWith('ssh:') ){
        file = stripSshTempPrefix(file);  // Work on remote file paths (Remove SSH_TEMP_FILE_LOCATION from file)
    }
    
    
    let executableResults = { uncommitted: undefined, HEAD: undefined, HEAD_1: undefined, selected: undefined, previous: undefined };

    // Uncommitted (check executable flag: for SSH repos query git index ls-files -s; for local check filesystem bit)
    if (ROOT.startsWith('ssh:')) {
        try {
            await simpleGit(ROOT).raw(['ls-files', '-s', file], (err, result) => {
                if (result && typeof result === 'string') {
                    let mode = result.trim().split(' ')[0];
                    executableResults.uncommitted = (mode === '100755');
                }
            });
        } catch (err) {
            console.warn('Error reading uncommitted executable flag over SSH:', err);
        }
    } else {
        try {
            if (process.platform === 'win32') {
                // Windows NTFS does not track POSIX executable bits (+x); query the Git index directly
                await simpleGit(ROOT).raw(['ls-files', '-s', file], (err, result) => {
                    if (result && typeof result === 'string') {
                        let mode = result.trim().split(' ')[0];
                        executableResults.uncommitted = (mode === '100755');
                    }
                });
            } else {
                executableResults.uncommitted = !!(fs.statSync(BASE).mode & fs.constants.S_IXUSR);
            }
        } catch (err) {
            executableResults.uncommitted = false;
        }
    }

    
    // HEAD
    await simpleGit( ROOT ).raw(  [ 'ls-tree', '-r', 'HEAD', file ], onLsFilesHEAD);
    function onLsFilesHEAD(err, result ){ 
        let info = result.split(' ')[0];  // '100755 4828b6ff0081ff5c16b026877dd348e85a0bb28e 0	Dockerize_defacing/deface.bash' => '100755'
        executableResults.HEAD = ( info == '100755');
    } 

    // HEAD~1
    await simpleGit( ROOT ).raw(  [ 'ls-tree', '-r', 'HEAD~1', file ], onLsFilesHEAD_1);
    function onLsFilesHEAD_1(err, result ){ 
        let info = result.split(' ')[0];  // '100755 4828b6ff0081ff5c16b026877dd348e85a0bb28e 0	Dockerize_defacing/deface.bash' => '100755'
        executableResults.HEAD_1 = ( info == '100755');
    } 
     
     
    // Bail out if not historical
    let hash = global.localState.historyHash;
    if ( (hash == undefined) || ( hash.trim() == '') ){
        return executableResults;
    }
    
    // selected (historical) 
    await simpleGit( ROOT ).raw(  [ 'ls-tree', '-r', hash, file ], onLsFilesSelected);
    function onLsFilesSelected(err, result ){ 
        let info = result.split(' ')[0];  // '100755 4828b6ff0081ff5c16b026877dd348e85a0bb28e 0	Dockerize_defacing/deface.bash' => '100755'
        executableResults.selected = ( info == '100755');
    }    
     
    // previous (historical) 
    await simpleGit( ROOT ).raw(  [ 'ls-tree', '-r', `${hash}~1`, file ], onLsFilesPrevious);
    function onLsFilesPrevious(err, result ){ 
        let info = result.split(' ')[0];  // '100755 4828b6ff0081ff5c16b026877dd348e85a0bb28e 0	Dockerize_defacing/deface.bash' => '100755'
        executableResults.previous = ( info == '100755');
    } 
       
    
    
    
    return executableResults;
}

// Finishing
async function finish( wayToFinish){
    
    pragmaLog(`Pragma-merge  -- finish( ${wayToFinish}) called`)
    switch(wayToFinish) {
        case 'cancel':  {
            closeWindowNicely(1);
            //if (getMode() == 'MERGE'){
                //closeWindowNicely(100);  // Error code if Merge
            //}else{
                //closeWindowNicely(1);  // Error code if Diff
            //}
            break;
        }
        case 'close':  {
            closeWindowNicely(0);
            break;
        }
        case 'save':  {
            await save();
            SAVED=true;
            await closeWindowNicely(0);
            break;
        }
        case 'unloadWindow':  {
            // This function will be called when window is unloaded, regardless. 
            // 
            if (SAVED){
                closeWindowNicely(0);
            }else{
                closeWindowNicely(1);
            }

            break;
        }
    }
    if (parent && parent.opener) {
        if (SAVED && typeof parent.opener._update === 'function') {
            parent.opener._update();
        }
        if (typeof parent.opener.updateChangedListWindow === 'function') {
            parent.opener.updateChangedListWindow();
        }
    }
    win.close();

}
async function save(){
    pragmaLog('Pragma-merge  -- save() called');
    let content = "";
    try{
        content = dv.editor().getValue(); 
        
        // Reset windows CRLF:
        if ( cachedFile.MERGED.hasCRLF ) {
        //if (localFileHadCRLF && typeof content === 'string') {
			content = content.replace(/\r/g, '').replace(/\n/g, '\r\n');
		}
        
        fs.writeFileSync(MERGED,content,'utf8');
        
        // Copy to server if ssh-folder
        if ( ROOT.startsWith('ssh:') ){
            let MERGED_REL_PATH = stripSshTempPrefix(MERGED);
            pragmaLog('Pragma-merge  -- save() called -- ssh:');
            await sshPut( ROOT, MERGED_REL_PATH);  // Copies local tempFile to remote server's sshUrl
        }
        
    }catch(err){
        console.log('FAILED SAVING FILE = ' + MERGED);
        console.log(err);
    }    
}
async function closeWindowNicely(exitCode){
    
    pragmaLog(`Pragma-merge  -- closeWindowNicely( ${exitCode}) called`);
    
    // Write exit code and remove lock file only if not in direct URL mode
    if (!DIRECT_MODE) {
        try{
            fs.writeFileSync(EXITSIGNALFILE,exitCode+'','utf8'); // Exit code as string
            if (EXITSIGNALFILE !== LEGACY_EXITSIGNALFILE) {
                try { fs.writeFileSync(LEGACY_EXITSIGNALFILE, exitCode+'', 'utf8'); } catch (e) {}
            }
            pragmaLog('Pragma-merge exit code = ' + exitCode );
        }catch(err){
            console.log('FAILED SAVING EXIT CODE TO FILE = ' + EXITSIGNALFILE);
            console.log(err);
            fs.writeFileSync(EXITSIGNALFILE,2,'utf8');// Special exit code if failed
        }
    }

    
    // Store gui mode settings
    global.state.pragmaMerge.hide_unchanged = document.getElementById('hide-unchanged').checked;
    global.state.pragmaMerge.align = document.getElementById('align').checked;
    let ignoreWsEl = document.getElementById('ignore-whitespace');
    if (ignoreWsEl) {
        global.state.pragmaMerge.ignoreWhitespace = ignoreWsEl.checked;
    }
    global.state.pragmaMerge.mergePanes = panes;
    try {
        if (win && (win.width || win.window)) {
            let w = typeof win.width === 'number' ? win.width : (win.window && win.window.outerWidth);
            let h = typeof win.height === 'number' ? win.height : (win.window && win.window.outerHeight);
            if (typeof w === 'number' && typeof h === 'number' && w > 200 && h > 200) {
                let isSinglePane = (getMode() === 'EDITOR');
                if (isSinglePane) {
                    if (!global.state.pragmaMerge.windowSinglePane) {
                        global.state.pragmaMerge.windowSinglePane = {};
                    }
                    global.state.pragmaMerge.windowSinglePane.width = w;
                    global.state.pragmaMerge.windowSinglePane.height = h;
                } else {
                    if (!global.state.pragmaMerge.windowMultiPane) {
                        global.state.pragmaMerge.windowMultiPane = {};
                    }
                    global.state.pragmaMerge.windowMultiPane.width = w;
                    global.state.pragmaMerge.windowMultiPane.height = h;
                    if (!global.state.pragmaMerge.window) {
                        global.state.pragmaMerge.window = {};
                    }
                    global.state.pragmaMerge.window.width = w;
                    global.state.pragmaMerge.window.height = h;
                }
            }
        }
        if (parent && parent.opener && typeof parent.opener.saveSettings === 'function') {
            parent.opener.saveSettings();
        }
    } catch (e) {}
    
    
    // Remove from menu
    parent.opener.updateWindowMenu('Pragma-merge');
        
        
    // Remove signal file to let bash script know it has stopped (only if not in direct mode)
    if (!DIRECT_MODE) {
        try {
            if (fs.existsSync(SIGNALFILE)) {
                fs.unlinkSync(SIGNALFILE);
            }
            let sshSignal = SIGNALDIR + pathsep + 'pragma-merge-running-ssh';
            if (fs.existsSync(sshSignal)) {
                try { fs.unlinkSync(sshSignal); } catch (e) {}
            }
            if (SIGNALFILE !== LEGACY_SIGNALFILE && fs.existsSync(LEGACY_SIGNALFILE)) {
                try { fs.unlinkSync(LEGACY_SIGNALFILE); } catch (e) {}
            }
        } catch(err) {
            console.error(err)
            pragmaLog('ERROR in closeWindowNicely : ');
            pragmaLog(err);
        }
    }
    
    CLOSED = true;
    //win.close();
}



