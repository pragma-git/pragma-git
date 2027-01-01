// ---------
// INIT
// ---------

// Constants and variables 

    // Note: colorImageNameDefinitions values are echoed to console, when generating colored images with script 'colorize.bash'
    const colorImageNameDefinitions = [
    'red',
    'blue',
    'orange',
    'purple',
    'salmon',
    'orange4',
    'tan',
    'goldenrod1',
    'olive',
    'LawnGreen',
    'PaleTurquoise1',
    'DeepSkyBlue'
    ];
    
    let STROKE = { color: '#888', width: 3};  // Line color

    
    var MODE = 'git-log-graph'; // Default, is set by state.graph.swimlane;
    var allowAutoDisableRightAlign = true; // Disabled once the user manually toggles #rightAlignText in this window session
    
    const UNIQUE_EOL = 'X3.17X';  // Used as EOL in git log to split rows to make it improbable to mix up output with EOL
    const unsetNodeImageFile = 'images/circle_grey.png';
    
    var gui = require("nw.gui"); 
    var os = require('os');
    var fs = require('fs');
    const simpleGit = opener.simpleGit; 
    var util = require('./util_module.js'); // Pragma-git common functions
           
    const pathsep = require('path').sep;  // Os-dependent path separator
    
    var win
    
    var sumFound;
    
    var graphContent = '';  // This is where output is collected before putting it into graphContent element
    var dateContent = '';   // This is where date output is collected for swim-lane version of Graph
    
    var branchNames;        // map  branchname => index 0, 1, 2, ... calculated in drawGraph
    var unadvancedBranchColors; // map  0-commit branchName => colorFileName
    var mapVisibleBranchToTopCommit;  // map branchName to hash of newest commit
    var mapTopCommitToBranchName; // reverse, map first commit on branch to branchName
    var childMap ;          // Store mapping from parent to child hashes
    
    var nodeMap;            // Map hash to commit (same object as in commitArray, but can be looked up)
    var commitArray;        // Array with same commits as in nodeMap
    var columnOccupiedStateArray; // Array used to mark occupied columns, stores last known occupied row-number of branch segment
    
    const BUFFERTCOLS = '  '; // Allows to look to the left of current character
    const BUFFERTROW = '                                                                                                                                                                    ';
    
    let NUMBER_OF_KNOWN_BRANCHES = 0;  // This marks the last branch with known branchname in branchNames map
    
    var lastSelectedBranchName = '';  // Used to set default when renaming commit's branch name
    
    var infoNodes = [];  // An array of nodes that have been redrawn with mouse-over svg node circle
    
    const FIRSTPASSLENGTH = 70; // Number of git-log rows for first pass drawing
    const INFINITY = 100000000;  // Used in first pass of drawing when position of parent node is not known (because of truncated git-log) 

// GUI constants
        
    // Node image
    const IMG_H = 12;
    const IMG_W = 12;
        
    // Grid dimensions
    const COL_WIDTH = 20; // 20
    const LEFT_OFFSET = 10;
    const TOP_OFFSET = 0.5 * IMG_H; 
    
    var ROW_HEIGHT;  // Read from CSS in drawGraph
    const R = 15; // arc radius for branch and merge.  Note : R <= COL_WIDTH & R <= ROW_HEIGHT
            

// Global for whole app
    var state = global.state; // internal name of global.state
    var localState = global.localState; 

// Global in this window
    let history = '';
    var graphText;  // Output from git log
    
    var COMPRESS;
    const DEBUG = state.graph.debug;       // true = show debug info on commit messages
    
    let firstRun = true; 
    
    var showLongHash =  state.graph.showLongHash;               // Default display format within graph window (popup) 

//
// Functions
//

// Start
async function injectIntoJs(document){
    win = gui.Window.get();
    initRightInsertPanel();
        
    //
    // Init
    //  
        document.getElementById('zoombox').style.zoom = state.graph.zoom;
        document.getElementById('showDate').checked = state.graph.showdate;
        document.getElementById('showAll').checked = state.graph.showall;
        document.getElementById('showHidden').checked = state.graph.showHiddenBranches;
        document.getElementById('graph_mode_switch').checked = state.graph.swimlanes;
        colorSwitchTexts(); // Set switch-text-colors (see graph.html)
        
        // Create empty hiddenBranches list if undefined
        if ( state.repos[state.repoNumber].hiddenBranches == undefined ){
            state.repos[state.repoNumber].hiddenBranches = [];
        }
        if ( state.repos[state.repoNumber].rightAlignGraphText == undefined ){
            state.repos[state.repoNumber].rightAlignGraphText = true;
        }
        const rightAlignEl = document.getElementById('rightAlignText');
        if (rightAlignEl) {
            rightAlignEl.checked = !!state.repos[state.repoNumber].rightAlignGraphText;
        }
        
        
        if  ( state.graph.swimlanes ){
            MODE = 'swim-lanes';
        }else{
            MODE = 'git-log-graph';
        }
              
        // For systems that have multiple workspaces (virtual screens)
        if ( win.canSetVisibleOnAllWorkspaces() ){
            win.setVisibleOnAllWorkspaces( state.onAllWorkspaces ); 
        }
        
        let folder = state.repos[ state.repoNumber].localFolder;

    //
    // Read history
    //    
        
        // History from Pragma-git (honoring settings)
        //   If --first-parent  then off-branch commits will yield branch-number NaN, and be marked 'off-branch' by Pragma-git
        //   If not --first-parent, then all commits will be shown with commit number
        history = await opener.gitHistory();
        console.log(history);
    
        // Commit log output format
        let messageFormat = `--format=S=%s T=%aI D=%d H=%H P=%P B=%b N=%N${UNIQUE_EOL}`;  // %aI = author date, strict ISO 8601 format
    
    //
    // Set HTML
    //

        // Write header text
        let repoName = opener.window.document.getElementById('top-titlebar-repo-text').innerText;
        let branchName = opener.window.document.getElementById('top-titlebar-branch-text').innerText;
        document.getElementById('repoName').innerText = repoName;
        document.getElementById('branchName').innerText = branchName;
        
        // Hide "Show hidden branches checkbox" visible only when hidden branches
        if (( state.repos[state.repoNumber].hiddenBranches == undefined ) || ( state.repos[state.repoNumber].hiddenBranches.length == 0) ){
            document.getElementById('hiddenBranchesDiv').style.contentVisibility = 'hidden' ;
        }else{
            document.getElementById('hiddenBranchesDiv').style.contentVisibility = 'visible' ; 
        }
        
    //
    // Create git-log commands
    //
           
        // Normal log command    
        let commands = [ 'log',  '--date-order', '--oneline',  '--pretty',   messageFormat];       
         
        // Show all log command 
        if (state.graph.showall){
            commands = [ 'log',  '--branches', '--tags',  '--date-order', '--oneline',  '--pretty',  messageFormat];
        }
        

        
    //
    // Draw graph in HTML
    //   
            
        try{
            // Make work with remembered branch-names for both ssh and normal 
            commands.push('--notes=refs/notes/branchname');
            await opener.simpleGitLog( folder).raw(  commands, onLog);
            
            
            
            function onLog(err, result ){graphText = result; console.log(result); };  
        }catch(err){        
            console.log(err);
        }
        
        // Draw full graph, and label current branch
        let branchHistory = await readBranchHistory();
        
        
        //
        // Speed up by drawing 
        //
        
            
            draw = SVG();  // Canvas -- global variable
            
            let splitted;  // Git-log row array
            
            // Short part for pass 1, and all for pass 2
            shortSplitted = graphText.split( UNIQUE_EOL + '\n').slice(0, FIRSTPASSLENGTH);  // Lines first pass
            allSplitted  = graphText.split( UNIQUE_EOL + '\n');
            
            
            
            if (firstRun){ // Speed up on when window is opened first time
                if ( FIRSTPASSLENGTH > allSplitted.length ){
                    
                    // Fewer lines than pass 1 => do everything in one pass
                    
                    await drawGraph( document, allSplitted, branchHistory, history);
                    
                }else{
                    
                    // first pass (top commits)
                    try{
                        await drawGraph( document, shortSplitted, branchHistory, history);
                    }catch(err){
                        
                    }

                    // Wait for redraw (I have a feeling that it helps with lines being visible before circles)
                    function sleep(ms) {
                        return new Promise(resolve => setTimeout(resolve, ms));
                    }
                    await sleep(50); 
                                       
                    // second pass (all)
                    await drawGraph( document, allSplitted, branchHistory, history);  // Need to await so branchNames will be ready for drawBranchColorHeader           
                }
            }else{
                // If not second run -- draw everything in one pass (otherwise changing checkboxes and moves will make it jump)
                await drawGraph( document, allSplitted, branchHistory, history);
            }
            
        // ColorHeader
        document.getElementById('colorHeader').innerHTML = ''; // Clear 'colorHeader' html
        drawBranchColorHeader( branchNames); // Append to 'colorHeader' html
        
        // Populate branch-name edit menu
        populateDropboxBranchSelection();
        
        
        //Make MouseOver callbacks for node circles  
        makeMouseOverNodeCallbacks();
 
    
    //
    // Draw current and pinned commits
    //
             
    
        // Select current history commit in opened graph
        try{
            let divSelect = document.getElementById( localState.historyHash );
            divSelect.classList.add('selected');  
            
            // Selected should not be graphed if
            // - same commit is pinned
            if (localState.pinnedCommit !== localState.historyHash ) {
                localState.selectedDiv = divSelect;
            }
        }catch(err){  
        }
        try{
            opener.selectInGraph(localState.historyHash);
        }catch(err){}
        
        // Select pinned commit in opened graph
        try{
            let divPin = document.getElementById( localState.pinnedCommit );
            divPin.firstElementChild.firstElementChild.src = PINNED_ENABLED_IMAGE; // Note -- defined in graph.html, dark/light mode image paths
            divPin.classList.add('selected');  
            localState.pinnedDiv = divPin;
        }catch(err){  
        }


    // Finish
    firstRun = false;

}

// Util
function stop(commit){  // Use for conditional-debug-stop in debugger
    // Debug stop on commit selected in graph-window (use in conditional break-point in debugger)
    //
    // Create a conditional break point, and write condtion : stop(commit)
    // (where variable commit is within scope)
    return (opener.localState.historyHash == commit.hash)
}
async function readBranchHistory(){ // history of current branch (--first-parent)

    let command = ['--first-parent'];
    let history = '';
    
    try{
        await simpleGit(state.repos[state.repoNumber].localFolder).log( command, onHistory);
        function onHistory(err, result){console.log(result); history = result.all; console.log(' ============ Found N = ' + history.length);} 
    }catch(err){        
        console.log(err);
    }  
    return history;
}
function getColorFileName( name){
    // Determine name of color class
    let colorFileName = unsetNodeImageFile;
    
    // Test, to show all colors on nodes without notes
    //let colorName = colorImageNameDefinitions[ row % colorImageNameDefinitions.length ];
    //colorFileName = `images/circle_colors/circle_${colorName}.png`;
    
    if ( branchNames.has(name) ){
        let colorNumber = branchNames.get(name) % colorImageNameDefinitions.length; // start again if too high number
        let colorName = colorImageNameDefinitions[ colorNumber];
        colorFileName = `images/circle_colors/circle_${colorName}.png`;
    }
    return colorFileName
}
function showBranch( branchName){ // True if branch should be shown (in contrast to hidden)
    if (state.graph.showHiddenBranches ){
        return true;
    }else{
        return !state.repos[state.repoNumber].hiddenBranches.includes(branchName );
    }
    
}

// Callbacks
async function setPinned(hash, isPinned){ // Called from EventListener added in html
    // This function updates main window

    localState.pinnedCommit = hash; 
    localState.historyHash = hash;
    localState.historyNumber = util.findObjectIndex(history,'hash', hash);  // Will be NaN if off-branch
    opener.drawPinImage(isPinned);
    
    console.log(localState.pinnedDiv);
    
}
async function setHistoricalCommit(hash){ // Called prior to DOM update

    // Get item number in history of current branch (or NaN if off-branch)
    localState.historyNumber = util.findObjectIndex(history,'hash', hash); 
    
    // Set history in main window
    localState.historyHash = hash;
    localState.historyLength = history.length;

    let commit = nodeMap.get(hash);
    
    localState.historyString = await opener.formatHistoryMessage( commit.date, commit.message, commit.messageBody)

    // Off-branch is NaN, set to -1 
    if ( isNaN( localState.historyNumber ) ){
        localState.historyNumber = -1;
    }
     
    await opener._setMode('HISTORY');
    await opener._update();
    if (typeof opener.queryCommitCiStatus === 'function') {
        opener.queryCommitCiStatus(false, hash);
    }
}
function closeWindow(){
    localState.graphWindow = false;  // Show to main program that window is closed
    
    // Store setting
    state.graph.zoom = document.getElementById('zoombox').style.zoom;
    state.graph.showdate = document.getElementById('showDate').checked;
    state.graph.showall = document.getElementById('showAll').checked;
    state.graph.swimlanes = document.getElementById('graph_mode_switch').checked;  // True if swimlanes, false if compressed view
    state.graph.showHiddenBranches = document.getElementById('showHidden').checked;
    const rightAlignEl = document.getElementById('rightAlignText');
    if (rightAlignEl && state.repos[state.repoNumber]) {
        state.repos[state.repoNumber].rightAlignGraphText = rightAlignEl.checked;
    }
    state.graph.showLongHash = showLongHash;  // Value changed in popup window (but stored in variable instead, since popup may not be open)
    opener.saveSettings();

    
    // Remove from menu
    opener.updateWindowMenu('Graph');
    
    win.close(); 
}
function toggleDate( show){
    if (show){
          document.getElementById('datesSwimLane').style.visibility = 'visible';  
          document.getElementById('datesSwimLane').style.width = 'fit-content'; 
    }else{
          document.getElementById('datesSwimLane').style.visibility = 'hidden';  
          document.getElementById('datesSwimLane').style.width = '0'; 
    }
    const mySvg = document.getElementById('mySvg');
    document.getElementById('graphContent').style.left = mySvg.offsetLeft + 'px';

}
function updateImageUrl(image_id, new_image_url) {
  var image = document.getElementById(image_id);
  if (image)
    image.src = new_image_url;
}
 
// Info popup functionality
function makeMouseOverNodeCallbacks(){  // Callbacks to show info on mouseover commit circles

    // Add mouse events for each circle ( mouse out event is created when overlay image is done)
    var arrElem = document.getElementsByTagName('image');
    for (var i = 0; i < arrElem.length ; i++ ) {
        arrElem[i].onmouseenter = mouseOverNodeCallback;
    }
}       
    // State variables
    var isMouseOverCommitCircle = false;  // Used to stop infoBox from getting caught when leaving a commit circle before infoBox is drawn
    var lockedNodeInfoWindow = false;     // Used to keep node info window open until close-button pressed.
    var currentImageNode = '';
    var currentHash = '';
    // callbacks
    async function mouseOverNodeCallback(e) {
        
        resetNodeSize(); // Clear previously resized nodes
                    
        // Set mouse position
        isMouseOverCommitCircle = true;
        
        // Lock window (stays open)
        lockedNodeInfoWindow = true;
            
        let hash = e.toElement.id.substring(4);  // Because element id starts with "img_" followed by hash
        await makePopupWindow(e, hash);
    }
    function mouseOverExistingNodeCallback(hash, isCallbackFromImg ){
        console.log('mouseOverExistingNodeCallback');
        let id = 'img_' + hash;
        
        
        if ( (currentImageNode == id) && (isCallbackFromImg == true) ){
            return
        }
        currentImageNode = id;
        currentHash = hash;
        
        let e = {};
        e.toElement = {};
        e.toElement.id = id;
        
        e.target = {};
        e.target.href = {};
        e.target.href.baseVal = 'img_' + hash;
        e.target.href.baseVal = document.getElementById(id).href.baseVal;
        
        mouseOverNodeCallback(e);
    }
    function mouseLeavingNodeCallback(){
        isMouseOverCommitCircle = false;
        if (lockedNodeInfoWindow == true){
            return
        }
        closeInfoBox();
        return
    };
    // utility functions
    async function makePopupWindow(e, hash){

            let imageSrc = e.target.href.baseVal;
      
            let commit = nodeMap.get(hash);
            
            let maxColumn = commit.x;
            
            // Get git author
            let author = await gitCommitAuthor(hash);
              
            console.log( 'commit : ' + commit.message );
            
            
            // Parents      
            let parentHashes = commit.parents;
            let ParentHeader = 'Parent';
            if (parentHashes.length > 1)
                ParentHeader = 'Parents';
            
            // HTML 
            let html =``
            // DEV : Displays where branch name info comes from (uncomment to use)
            if (DEBUG) {
                html = 'branch name :  1) from note = ' + commit.branchNameFromNote  + '  2) from decoration = ' + commit.branchNameFromDecoration  + '<br>';
            }
            
            // Close button
            html += `<img id="close-icon" style="width: 17px; float: right;"
                onclick="lockedNodeInfoWindow = false; mouseLeavingNodeCallback();closeInfoBox()" 
                onmouseover="updateImageUrl('close-icon', 'images/button_close_hover.png');" 
                onmouseout= "updateImageUrl('close-icon', 'images/button_close_black.png');" 
                src="images/button_close_black.png">`
            
            
            let branchName = commit.branchName;
            
            
            let parenthesis = '';
  
            if ( commit.hiddenBranchName ){
                branchName = mapTopCommitToBranchName.get(commit.branchName); // Because branchName is the hash for hidden branches
                parenthesis = ' (hidden)';
            }
            
            if ( commit.unknownBranchName ){
                parenthesis = ' (' + commit.branchName.substring(0,6) + ')';
                branchName = 'unknown '
            }
            
            
            
            
            // HTML Branch
            html += `<h2> 
                <img class="node" src="${imageSrc}" style="display:inline; position : unset" > &nbsp;
                <span> ${branchName}  ${parenthesis} </span>
                 </h2>` 
                 
            html += '<HR><BR>'   

            if (commit.unadvancedBranches && commit.unadvancedBranches.length > 0) {
                for (const extraBranch of commit.unadvancedBranches) {
                    html += `<div style="margin: 2px 0 6px 6px; font-size: 12px; opacity: 0.9;">
                        <img class="node" src="${extraBranch.colorFileName}" style="display:inline; position: unset; width: 11px; height: 11px; vertical-align: middle;"> &nbsp;
                        <span>${extraBranch.name} <i>(branched here, no commits yet)</i></span>
                    </div>`;
                }
                html += '<BR>';
            }
            
                     
            
            
            // HTML Commit
            let mBody = '';
            if (commit.messageBody.length > 0)
                mBody += '<br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;' + 
                    commit.messageBody.replaceAll('\n', '<br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;') + 
                    '<br>';
            
            
            html += `     <div> 
                     <p>&nbsp; 
                        <img class="node" src="${imageSrc}" style="display:inline; position : unset" > &nbsp;
                        <b><span style = "left: 30 px; position: relative"> ${commit.message}</span></b>
                     </p>
                 </div>
                 <BR><BR>`
                 
            
            // HTML Commit message body (if multiple lines in message)
            html += `<span> ${mBody}</span><BR>`
            
            html += `<div  class="lightInfo" style="width: -webkit-fill-available;"> ${makeInnerHtmlFromHash(commit.hash)} </div><BR>`
            
            html += `<div  class="lightInfo" style="width: -webkit-fill-available;"> Author : <i> ${author} </i> </div><BR>
                       <div  class="lightInfo" style="width: -webkit-fill-available;"> Time : &nbsp;&nbsp; <i> ${commit.date.substr(11,8)} &nbsp; ( ${commit.date.substr(0,10)} )</i> <BR><BR>
                     </div><BR><BR>`;
            
            html += '<BR><HR><BR>' 
            
            
             // Change commit node size
            sizeNodes( hash, IMG_H + 6);
            infoNodes.push(hash);  // Remember hash of resized node
            
            
            // HTML Parents   
            html += `<B> ${ParentHeader}: </B> <BR><BR>` 
            
            for (let i = 0; i < parentHashes.length; i++){
                
                // First commit has no parent hashes
                if (parentHashes[i] == "")
                    continue

                 let id = "img_" + parentHashes[i];
                 let imageSrc = document.getElementById(id).href.baseVal;
                 
                html += `
                <p>&nbsp; 
                    <img class="node" src="${imageSrc}" style="display:inline; position : unset" > &nbsp;
                    <b> <span style = "left: 30 px; position: relative"> ${nodeMap.get( parentHashes[i] ).message} </span></b>
                </p>`
                  
                // Change parent node size  
                sizeNodes( parentHashes[i], IMG_H + 6); 
                
                infoNodes.push(parentHashes[i]); // Remember hash of resized node
                
                // Column
                let commit = nodeMap.get(parentHashes[i]);
                if ( commit.x > maxColumn)
                    maxColumn = commit.x;
                
            }
            
            
            
            
            // HTML Parent Hashes
            for (let i = 0; i < parentHashes.length; i++){
                html +='<BR><div class="lightInfo">';
                html +=  makeInnerHtmlFromHash( parentHashes[i]);
                html +='</div>';
            }
            
            html +='</div><BR><BR>';
            
            
            // Selector short / long hash
            let checked = '';
            if (showLongHash){
               checked = 'checked';
            }
            
           html += ` <span class="normal-text" style="display: inline;position: absolute; font-size: 11px; right: 20px; bottom: 10px;">             
                        <span id="shortHash" style="color: var(--text)">short hash</span> 
                        <label class="switch">
                            <input id="hash_length_switch" type="checkbox" class="slider round" onclick="updateInfoWindow();" ${checked}>
                            <span class="slider round"></span> 
                        </label> 
                        <span id="longHash" style="color: var(--dim-text)">long hash</span> 
                </span>`
            
                
            
            // Display HTML 
            
            document.getElementById('displayedMouseOver').innerHTML = html;
              
            document.getElementById('displayedMouseOver').style.visibility = 'visible';
            
            // Set x to the right of lane
            x = maxColumn;    

            let X0 = LEFT_OFFSET + (x + 1) * COL_WIDTH;
            document.getElementById('displayedMouseOver').style.left = e.clientX + X0 + 20;
            
            // Set y so that info box always on screen
            let top = e.clientY - 15 - document.getElementById('displayedMouseOver').getBoundingClientRect().height;
            if (top < 0)
                top = e.clientY - 15;

            document.getElementById('displayedMouseOver').style.top = top;
            
            console.log( 'maxColumn : ' + maxColumn);
            
            colorSwitchTexts()
        }; 
        function makeInnerHtmlFromHash( hash){  // Splits hash in two parts
            const hashLength = 6;
            let html = '';
            let startHash = hash.substring(0,hashLength);

            if (showLongHash){
                // Make long
                html +=  '<span>' + hash + '</span>';
            }else{
                html +=  '<span>' + startHash+ '</span>';
            }

            return html
        }
    function updateInfoWindow(){
        // Called when pressing shift in graph.html
        try{
            showLongHash = document.getElementById('hash_length_switch').checked;
            mouseOverExistingNodeCallback(currentHash, false)  // false = means that it is not a callback from GUI
        }catch(err){
            
        }

    }
    
    function sizeNodes( hash, size){    // Make large node overlay image
        
        
        let node = draw.node.getElementById( 'img_' + hash);
        let commit = nodeMap.get(hash);

        let X0 = commit.x * COL_WIDTH + 0.5;
        let Y0 = commit.y * ROW_HEIGHT - 3;
    
        
        // Position node ontop, in mySvg-space (which is zoomed due to zoom-box -- so that zoom follows automatically)
        img = document.createElement('img'); 
        img.style.left = X0; 
        img.style.top = Y0; 
        img.style.width = size; 
        img.style.height = size; 
        img.setAttribute('pointer-events', 'none')
        img.setAttribute('z-index', 5000)
        img.style.position='absolute'; 
        img.src = node.href.baseVal; 
        img.setAttribute('onmouseleave', 'mouseLeavingNodeCallback()');
        
        img.id='selectedImage_' + hash;
        
        img.setAttribute('onmouseenter', 'console.log("ENTER");mouseOverExistingNodeCallback( "' + hash + '", true )' );

        document.getElementById('mySvg').appendChild(img);
    }
    function resetNodeSize(){           // Reset node overlay image
            // Reset node sizes
            for (let i = 0; i < infoNodes.length; i++){
                let hash = infoNodes[i];
                let id='selectedImage_' + hash;
                document.getElementById(id).remove();
            }
            infoNodes = [];
            return
    }
    function closeInfoBox(){            // Info box closing
            document.getElementById('displayedMouseOver').style.visibility = 'collapse';
            resetNodeSize();
    }


// Git
async function gitCommitAuthor(hash){ 
    let folder = state.repos[ state.repoNumber].localFolder;
    let text = '';
    try{
        let commands = [ 'show',  '-s', '--format=%aN (%aE)', hash]; // Author
        
        await simpleGit( folder).raw(  commands, onGitCommitAuthor);
        function onGitCommitAuthor(err, result ){
            text = result; 
            // Remove parenthesis if email is empty
            if (text.includes('()') ){
                text = text.substring(0, text.length-3);  
            }
        };
        
    }catch(err){        
        console.log(err);
    }
    return text;
}

// Graphics
async function drawGraph( document, splitted, branchHistory, history){
    // document :       HTML document
    // splitted :      output from  raw git log graph, as array (one row per array item)
    // branchHistory :  output from  git log with --oneParent (used to find which commits are in current branch)
    // history :        the history after search, used to set different color for  commits found/not found in Search
          
    
    //
    // SETUP
    //  
  
  
        
            // Get ROW_HEIGHT from graph.html css  
            r = document.querySelector(':root');
            ROW_HEIGHT = getComputedStyle(r).getPropertyValue('--textRowHeight'); 
 
    
        // Initiate variables
        
            var NUMBER_OF_BRANCHES = 1 // Default, will be changed below
            
            var graphContent = '';
            var dateContent = '';
            
            branchNames = new Map();   // Empty list of branch names
            unadvancedBranchColors = new Map(); // Empty list of 0-commit branch colors
            
            // Add current branchName as first branch (will be to left)
            let branchName = opener.window.document.getElementById('top-titlebar-branch-text').innerText;
            //branchNames.set(branchName, branchNames.size);
            
            
            childMap = new Map();  // List of children for commits
            nodeMap = new Map();  // Map of commit nodes
            mapVisibleBranchToTopCommit = new Map();  // Map of branchName to commit hash of first commit on branch (used for clickable branch names)
            mapTopCommitToBranchName = new Map(); // Map of hash (of first commit on hidden branch) to branchName
            
            commitArray = [];
            
            columnOccupiedStateArray = [];  
     
            
            let previousDate = 'dummy'
    
    
        // Initiate drawing
     
            
            // Define arcs used for branch and merge curves
            const arc = draw.defs().path(`M ${R} 0 A ${R} ${R} 0 0 1  0 ${R}`)
                .fill('none')
                .stroke(STROKE);
            const arcBranch = draw.defs().use(arc).move(-R,-R);
            const arcBranch2  = draw.defs().use(arc).flip('x').move(-R,-R);
            
            const arcMerge  = draw.defs().use(arc).flip('y').move(-R,-R);
            const arcMerge2  = draw.defs().use(arc).flip('both').move(-R,-R);
         
    
    //
    // Pass 1 : Loop each row - collect commit info
    //
        /*
            Get values from graphText (which comes from 'git log graph'), and store commits
            Some values are updated in Pass 2 (parent branchName, lane, hidden and unknown status)
            
            Commits stored two ways :
                commitArray[row]
                nodeMap.set( thisCommit.hash, thisCommit);
                
            Also maps :
                mapTopCommitToBranchName - used to map a hash to a branchName.  Used for hidden commits
                mapVisibleBranchToTopCommit  - reverse, maps branch to hash.  Used to create href from branch-list to top commit
            
            For each row, the struct is populated :
                thisCommit.hash                 - commit hash
                thisCommit.parents              - array of parents
                thisCommit.notFoundInSearch     - true is the commits reachable from pragma-git ( false if on other branch, or filtered by search)
                thisCommit.message              - commit message
                thisCommit.decoration           - commit decoration (branch HEAD, tag, etc)
                thisCommit.branchName           - derived from 1) Notes, 2) from decoration (if Notes empty).  If hidden this ""
                thisCommit.unknownBranchName    - if branch name not determined     ( pass 2 copies this to all in same branch)
                thisCommit.hiddenBranchName     - if branch is hidden               ( pass 2 copies this to all in same branch)
                thisCommit.y                    - row
         
         */
        let line = 0; 
        
        let branchList =  await opener.gitBranchList();
        let localBranchList = branchList.local;
        
        let sortedLocalBranchList = localBranchList.sort(function(a, b) {
                return a.length - b.length; // sort by length (shortest first, longest last)
            });        
        
        for(var row = 0; row < splitted.length; row++) {
    
            // Disect git-log row into useful parts
            [ longDate, hashInThisRow, thisRow, decoration, noteInThisRow, parents, messageBody] = splitGitLogRow( splitted[row] );
            
            if (noteInThisRow == 'HEAD') {
                noteInThisRow = "";
            }
            
            
            let date =  longDate.substring(0,10);  // Short date
            
            console.log(row + ' -- ' + noteInThisRow + '   ' + thisRow);
     
            // Style if commit is not in history (because of search)
            let index = util.findObjectIndex( history, 'hash', hashInThisRow );
            let notFoundInSearch = isNaN( index);  // history shorter than full git log and branchHistory, because of search 

                     
            // Add date (only print when date is different to previous)
            if ( date == previousDate){
                date = '';
            }else{
                // Keep date, and remember new date
                previousDate = date; 
            }
            dateContent += '<div class="date"><pre>' +  date + '</pre></div>';
     
     
            /* Record children hashes
               (Allows me to go up (children) and down (parents)
               So, the git parent info from each commit NODE, is transformed to a
               childMap of the CHILDREN of a commit NODE 

                   
                     NODE                       CHILDREN                   
                    / |  \   git commits   =>    \ | /      childMap(NODE-hash)  =>  array of CHILDREN-hashes
                    PARENTS                       NODE      nodeMap(NODE-hash)   =>  commit node           
                            
             */
             
            // Make new entry for mapping from node to children (only if there are parents)
            if ( parents[0] !== ""){
                for (let i = 0; i < parents.length; i++){
                    if (childMap.has( parents[i] )){
                        childMap.get( parents[i] ).push( hashInThisRow) ;
                    }else{
                        childMap.set( parents[i],  [ hashInThisRow ] ); 
                    } 
    
                }
            }
            
            
            
            // Store commit info & NUMBER_OF_BRANCHES (additional info will be added in PASS 2)
                let thisCommit = {};
    
                thisCommit.x = 0;
                thisCommit.y = line;  // Row number
                thisCommit.hash = hashInThisRow;
                thisCommit.parents = parents;
                thisCommit.notFoundInSearch = notFoundInSearch;
                thisCommit.message = thisRow;
                thisCommit.decoration = decoration;
                thisCommit.branchName = thisCommit.hash;   // Default (hidden or unknown)
                thisCommit.messageBody = messageBody;
                thisCommit.date = longDate;
          
          		// DEV : Track where branch name info comes from 
                thisCommit.branchNameFromNote = noteInThisRow;  // Remember what notes think is the branch name (not used)
                thisCommit.branchNameFromDecoration = '';       // Remember what decoration think is the branch name (not used)
                
                
            // Get branchName
            
                // If stored with committed
                let branchName = noteInThisRow; // ("" if not stored in a git-note)

                // Branch from decoration (used only when no git-note is recorded,
                // so unadvanced branch pointers like HEAD -> new-branch do not steal
                // an existing commit's original branch lane)
                let branchFromDecoration = '';
                thisCommit.decorationBranches = [];
                if (decoration !== '') {
                    thisCommit.decorationBranches = parseDecorationBranches(decoration, sortedLocalBranchList);
                    branchFromDecoration = selectBranchFromCandidates(thisCommit.decorationBranches, branchNames);
                    thisCommit.branchNameFromDecoration = branchFromDecoration;
                }

                if (branchName === '' && branchFromDecoration !== '') {
                    branchName = branchFromDecoration;
                }
                
                // is topmost commit on a branch
                let isTopCommit = ( ( !branchNames.has(branchName) && ( branchName !== "") ) || (row == 0) );   
                
            // Visible / hidden branch
                if ( showBranch(branchName) ){
                    // Visible branch
                    
                    thisCommit.hiddenBranchName = false; 
                    
                    // First time seeing branch -- register branchName to next integer number
                    if (isTopCommit){
                        mapVisibleBranchToTopCommit.set( branchName, thisCommit.hash);  // BranchName -> top commit  (used to link GUI branch-list href to commit)
                        
                        if (showBranch(branchName)){
                            branchNames.set(branchName, branchNames.size);       // Add to branchNames map, thus obtain an index for this branch in that map
                        }
                    }                   
                }else{
                    // Hidden branch      
                    thisCommit.hiddenBranchName = true;
                }
                

            // Top commit -> branchName (both hidden and visible branches)
                if ( isTopCommit ){ 
                    mapTopCommitToBranchName.set( thisCommit.hash, branchName); 
                }
                
                   // mapTopCommitToBranchName.set( thisCommit.hash, branchName); 


            // Unknown branch ?
                thisCommit.unknownBranchName = false; 
                if (branchName == ''){      
                    thisCommit.unknownBranchName = true; 
                }               
            
            
            // Store 
                thisCommit.branchName = branchName;
                thisCommit.x = branchNames.get(branchName);
    

            // Store thisCommit (only if a commit row)
                if ( hashInThisRow !== ""){
                    commitArray.push( thisCommit);
                    nodeMap.set( hashInThisRow, thisCommit);
                }
            
                           
            line++;
        } // End for
        
      
         NUMBER_OF_KNOWN_BRANCHES = branchNames.size;
         //let HIGHEST_LANE = 1;
         let HIGHEST_LANE = 1;

         
         nodeMap.delete("");  // Delete empty node

     //
     // PASS 2 :  x-position  +  draw connections
     //          
        /*
            Definitions :
            
              A segment goes beween a branchPoint and a mergePoint, following first-parent
         
              *                                            (mergePoint)
              |\
              | *  startOfSegment         on segment                          START when DEBUG==true
              | *                         on segment
              | *  segment ends here      on segment 
              |/
              *    afterEndOfSegment      not on segment   (branchPoint)      END when DEBUG==true
               
            First-parents afterEndOfSegment may have an unknown branch name.  Lane 0 is reserved for unknown first-parent branches.

   
            Add following fields to commit-struct created in PASS 1 :
                commit.x                        - the lane to display the commit node
                commit.occupiedColumns          - array, each element represent a lane. Each stores a number which is the row of next commit in that lane.
                                                  If the number is the same as the array element number, the lane is free 
                                                  (example: [229, 1, 2, 512], means that lane 1 and 2 are free)
                commit.START                    - see above drawing. Start of segment. Commit before mergepoint
                commit.END                      - see above drawing. End of segment. Branchpoint
         
         */
             
        // Config variables
        
        COMPRESS = false;   // Placement of known nodes.  true = compressed lanes  false = swim-lanes
        if (MODE == 'git-log-graph') {  // Use switch in graph.html to set compress on / off
            COMPRESS = true;
        }
        
        // Placement of unknown nodes
        let COMPRESSUNKNOWN1 = true;        // Unknown node placement -- find first. 
        let COMPRESSUNKNOWN2 = COMPRESS;   // Connection placement. True = find free lane starting from left.  False = find last free lane (to the right)
                    
        for(var i = 0; i < commitArray.length; i++) {

            
            let commit = commitArray[i];
            
            // Can be used for determining (5) and (6) ? .  Not used so far -- maybe remove ?
            commit.START = false;
            commit.END = false;
            
            
            // Figure out stashes on this commit (most often zero or one, but can be multiple)
            let stashArray = [];
            if ( localState.stashMap.has(commit.hash) ){
                stashArray = localState.stashMap.get(commit.hash);
             }
                
            
            if (DEBUG) {
                let stashes = ' [ 0 stashes ] ';
                if ( localState.stashMap.has(commit.hash) ){
                    let length = localState.stashMap.get(commit.hash).length;
                    stashes = ' [' + length + ' stashes] ';
                }
                    
                commit.message =  i + '. ' + stashes + ' -- ' + commit.message;  // DEBUG : Show number and stashes
            }
            
            //
            // Start of Segment -- get lane + assign branch if unknown
            //
                
                if ( isStartOfSegment(commit)  ){ 
                    commit.START = true;
                    
                    if (DEBUG) 
                        commit.message = 'START -- ' + commit.message;  // DEBUG : Mark that first in segment
                    
                    // Assign a branchname if unknown
                    if ( !branchNames.has(commit.branchName)){
                        commit.branchName = commit.hash;  // Name of branch = hash of latest commit
                        
                        // Lane for unknown branch should land compressed, instead of to far right
                        let bestLane = getFreeLane(commit, true); 
                        
                        branchNames.set( commit.branchName, bestLane ); // Add unknown or hidden branch as hash
                        NUMBER_OF_BRANCHES = branchNames.size +1; 
                    }
    
                    console.log( `i = ${i}   NEW SEGMENT ${commit.x} AT   ${commit.message}  [${columnOccupiedStateArray.toString()}]`);
    
                }
            
            //
            // On a segment
            //
                     
                // Set lane
                if (MODE == 'swim-lanes') {  
                    commit.x = branchNames.get( commit.branchName);
                }   
                if (MODE == 'git-log-graph') {  
                    commit.x = getFreeLane(commit, COMPRESS) ;
                }

                  
                // Get lane if same branch as prior.
                // Copy branchName from firstChild if branchName is unknown ( child having this as first parent)
                copyFromPriorInSegment(commit);
                
                
               // Reserve space for connections between nodes
                let hashInThisRow = commit.hash;
                if ( childMap.has( hashInThisRow ) ){
                    let childHashes = childMap.get(hashInThisRow);
                    let numberOfChildren = childHashes.length;
                    for (let i = 0; i < childHashes.length; i++){
                        let child = nodeMap.get(childHashes[i]);
                        let x1 = child.x;
                        let y1 = child.y;
                        
                        // Get new lane, if crossing a commit lane 
                       if ( isCrossingNodeOrLane( commit, child) ){
                            let lineCol = getFreeLane(commit, COMPRESSUNKNOWN2);  // Find first free lane (false = rightmost)
                            //console.log('lineCol = ' + lineCol);
                            markConnectionAsOccupied(commit, child, lineCol)
                        }

                    }
                }
                

                // Mark Node as occupied lane
                markLaneAsOccupied(commit);   
                               

   
            //
            // If after end of segment
            //
                if ( isAfterEndOfSegment(commit, true)){ // NOTE: isEndOfSegment performs some actions ( marks lanes as free, because of second argument = true)
                    
                    commit.END = true;

                   // Set first-parent (if branch was not explicitly named)
                   let unknownBranchName = commit.unknownBranchName ;
                   if ( isOnFirstParentLane(commit) && unknownBranchName ){
                       commit.x = 0;  // Put on lane reserved for unknown first-parent
                   }
                   
                   
                }

            //
            // Draw connections
            //
            
                commit.occupiedColumns = [...columnOccupiedStateArray];  // Store copy of array in each commit
                
                
                                
                // Draw connections between nodes
                if ( childMap.has( hashInThisRow ) ){
                    let childHashes = childMap.get(hashInThisRow);
                    let numberOfChildren = childHashes.length;
                    for (let i = 0; i < childHashes.length; i++){
                        let child = nodeMap.get(childHashes[i]);
                        let x1 = child.x;
                        let y1 = child.y;

                        drawConnection( draw, commit, child, R, numberOfChildren)
                    }
    
                }

                if (DEBUG) {
                    
                    commit.message = `( U=${commit.unknownBranchName}  H=${commit.hiddenBranchName} )   ` + 
                        `${commit.message}      (branchName=${commit.branchName.substring(0,12)})     [${columnOccupiedStateArray.toString()}]       lane=${commit.x}` // DEBUG : Write out columnOccupiedStateArray
                }
                
                if (commit.x > HIGHEST_LANE){
                    HIGHEST_LANE = commit.x;
                }
                   
                commit._stashArray = stashArray;
  
        } // End PASS 2
 
     
    //
    // PASS 3 : Draw nodes & help-line
    //   
        /*
         
             *    x1, y1 is coordiante of one of the children of commit
             |
             *    x0, y0 is coordinate of a commit
          
        */
        // Compute per-row rightmost active lane (including connection spans) and apply ±1 row local smoothing
        const baseRowMaxLane = commitArray.map((commit, j) => {
            let maxLane = (commit._rowMaxLane !== undefined) ? commit._rowMaxLane : commit.x;
            if (Array.isArray(commit.occupiedColumns)) {
                for (let col = 0; col < commit.occupiedColumns.length; col++) {
                    if (commit.occupiedColumns[col] > commit.y && col > maxLane) {
                        maxLane = col;
                    }
                }
            }
            if (j > 0 && Array.isArray(commitArray[j - 1].occupiedColumns)) {
                const prevCols = commitArray[j - 1].occupiedColumns;
                for (let col = 0; col < prevCols.length; col++) {
                    if (prevCols[col] >= commit.y && col > maxLane) {
                        maxLane = col;
                    }
                }
            }
            return maxLane;
        });

        const maxGraphLane = baseRowMaxLane.reduce((acc, lane) => (lane > acc ? lane : acc), HIGHEST_LANE);
        HIGHEST_LANE = maxGraphLane;
        const currentRepo = state && state.repos && state.repos[state.repoNumber];
        let useRightAlignedText = currentRepo ? (currentRepo.rightAlignGraphText !== false) : true;
        const flowMargins = [];
        const helpLines = [];

        for(var j = 0; j < commitArray.length; j++) { 
 
            let commit = commitArray[j];
            let x0 = commit.x;
            let y0 = commit.y;
            
            let hashInThisRow = commit.hash;

            let rowMaxLane = baseRowMaxLane[j];
            if (j > 0 && baseRowMaxLane[j - 1] > rowMaxLane) {
                rowMaxLane = baseRowMaxLane[j - 1];
            }
            if (j + 1 < baseRowMaxLane.length && baseRowMaxLane[j + 1] > rowMaxLane) {
                rowMaxLane = baseRowMaxLane[j + 1];
            }
            const flowMarginPx = LEFT_OFFSET + (rowMaxLane + 1) * COL_WIDTH;
            flowMargins.push(flowMarginPx);
            const effectiveRowLane = useRightAlignedText ? maxGraphLane : rowMaxLane;
            const textLeftMarginPx = LEFT_OFFSET + (effectiveRowLane + 1) * COL_WIDTH;
            graphContent += parseMessage( commit.hash, commit.message, commit.decoration, commit.notFoundInSearch, commit._stashArray || [], sortedLocalBranchList, textLeftMarginPx );
            
            
  
            // Draw SVG horizontal help-line 
            helpLines.push(
                draw.line( LEFT_OFFSET + x0 * COL_WIDTH, 
                           TOP_OFFSET + y0 * ROW_HEIGHT , 
                           textLeftMarginPx - 4 , 
                           TOP_OFFSET + y0 * ROW_HEIGHT
                        ).stroke({ color: '#888', width: 0.25})
            ); 
  

            // Identify unadvanced 0-commit local branches pointing to this commit
            commit.unadvancedBranches = [];
            if (commit.decorationBranches && commit.decorationBranches.length > 0) {
                for (const candidate of commit.decorationBranches) {
                    if (!candidate.isRemote && candidate.name !== commit.branchName && !branchNames.has(candidate.name)) {
                        if (!unadvancedBranchColors.has(candidate.name)) {
                            const colorIndex = NUMBER_OF_KNOWN_BRANCHES + unadvancedBranchColors.size;
                            const colorName = colorImageNameDefinitions[colorIndex % colorImageNameDefinitions.length];
                            unadvancedBranchColors.set(candidate.name, `images/circle_colors/circle_${colorName}.png`);
                        }
                        if (showBranch(candidate.name) && !mapVisibleBranchToTopCommit.has(candidate.name)) {
                            mapVisibleBranchToTopCommit.set(candidate.name, commit.hash);
                        }
                        commit.unadvancedBranches.push({
                            name: candidate.name,
                            colorFileName: unadvancedBranchColors.get(candidate.name)
                        });
                    }
                }
            }

            // Draw node
            let id = 'img_' + commitArray[j].hash;
            drawNode( draw, commitArray[j], commitArray[j].branchName, commitArray[j].unknownBranchName,id );
        }                  

    
    // 
    // Attach graph and text to HTML
    //
        {
            document.getElementById('datesSwimLane').innerHTML = dateContent;      
        
            document.getElementById('mySvg').innerHTML = ''; // Clear
            await draw.addTo( document.getElementById('mySvg') ).size( LEFT_OFFSET + (HIGHEST_LANE + 1) * COL_WIDTH , TOP_OFFSET + (line +1) * ROW_HEIGHT  )
        
            document.getElementById('graphContent').innerHTML = graphContent;    
        
            toggleDate( state.graph.showdate); // Show / hide date column    

            // Auto-disable Right-align text if rendered commit messages extend behind #rightInsert (unless user manually toggled it)
            if ((typeof allowAutoDisableRightAlign === 'undefined' || allowAutoDisableRightAlign) && useRightAlignedText && maxGraphLane >= 2 && typeof document !== 'undefined') {
                const rightInsertEl = document.getElementById('rightInsert');
                const mySvgEl = document.getElementById('mySvg');
                const zoomboxEl = document.getElementById('zoombox');
                const graphContentEl = document.getElementById('graphContent');
                if (rightInsertEl && mySvgEl && graphContentEl && typeof rightInsertEl.getBoundingClientRect === 'function' && typeof mySvgEl.getBoundingClientRect === 'function') {
                    const isPanelCollapsed = rightInsertEl.classList && rightInsertEl.classList.contains('collapsed');
                    const rightInsertRect = rightInsertEl.getBoundingClientRect();
                    const isPanelOnRightSide = typeof window === 'undefined' || rightInsertRect.left > window.innerWidth * 0.4;
                    const svgRect = mySvgEl.getBoundingClientRect();
                    const zoomVal = (zoomboxEl && parseFloat(zoomboxEl.style.zoom)) || 1;
                    const rightAlignedMargin = LEFT_OFFSET + (maxGraphLane + 1) * COL_WIDTH;
                    const textStartViewportX = svgRect.left + rightAlignedMargin * zoomVal;

                    let rowsBehindCount = 0;
                    let movableRowsCount = 0;
                    if (!isPanelCollapsed && isPanelOnRightSide && typeof graphContentEl.querySelectorAll === 'function') {
                        const textEls = graphContentEl.querySelectorAll('.text');
                        for (let k = 0; k < textEls.length && k < flowMargins.length; k++) {
                            if (flowMargins[k] < rightAlignedMargin) {
                                movableRowsCount++;
                                if (typeof textEls[k].getBoundingClientRect === 'function') {
                                    const r = textEls[k].getBoundingClientRect();
                                    if (r.right > rightInsertRect.left + 40) {
                                        rowsBehindCount++;
                                    }
                                }
                            }
                        }
                    }

                    const tooClose = !isPanelCollapsed && isPanelOnRightSide && rightInsertRect.width > 0 && rightInsertRect.left > 0 && textStartViewportX >= rightInsertRect.left - 120;
                    const tooManyBehind = !isPanelCollapsed && isPanelOnRightSide && rightInsertRect.width > 0 && rightInsertRect.left > 0 && movableRowsCount > 0 && (rowsBehindCount >= 3 || (rowsBehindCount / movableRowsCount) >= 0.2);
                    if (tooClose || tooManyBehind) {
                        if (currentRepo) {
                            currentRepo.rightAlignGraphText = false;
                        }
                        const rightAlignEl = document.getElementById('rightAlignText');
                        if (rightAlignEl) {
                            rightAlignEl.checked = false;
                        }
                        if (typeof opener !== 'undefined' && opener && typeof opener.saveSettings === 'function') {
                            opener.saveSettings();
                        }
                        let flowHtml = '';
                        for (let k = 0; k < commitArray.length; k++) {
                            const c = commitArray[k];
                            flowHtml += parseMessage(c.hash, c.message, c.decoration, c.notFoundInSearch, c._stashArray || [], sortedLocalBranchList, flowMargins[k]);
                            if (helpLines[k] && typeof helpLines[k].attr === 'function') {
                                helpLines[k].attr('x2', flowMargins[k] - 4);
                            }
                        }
                        graphContentEl.innerHTML = flowHtml;
                    }
                }
            }
    
    
            // Draw branch-title circle in correct color
            let branchName = opener.window.document.getElementById('top-titlebar-branch-text').innerText;
            if ( branchNames.has(branchName) ){
    
                if ( branchNames.get(branchName) < NUMBER_OF_KNOWN_BRANCHES ){
                    
                    // Get image file name
                    let colorNumber = branchNames.get(branchName) % colorImageNameDefinitions.length; // start again if too high number
                    let colorName = colorImageNameDefinitions[ colorNumber];
                    colorFileName = `images/circle_colors/circle_${colorName}.png`;
                    
                    // Change HTML image
                    document.getElementById('headerBranchCircle').src = colorFileName;
                }
            } else if ( unadvancedBranchColors.has(branchName) ) {
                document.getElementById('headerBranchCircle').src = unadvancedBranchColors.get(branchName);
            } 
            

    }   

        function drawConnection( draw, commit, child, R, numberOfChildren){
            
            /* Inputs : 
                    draw - draw object
                    commit - X0, Y0 coordiantes
                    child - X1, Y1 coordinates
                    R - bend radius in pixels
                    numberOfChildren - not used
            
             
            
               Different connection types :
               
                  (1) "going-around"                               (2) "merge"                (3) "branch"      (4) "straight"
                                                                                       
                               x1                                       x1                           x1                x1                        
                            y1 * ------\    rounded corner ,         y1 * ---\                   y1  *                 *
                                       |    radius R                         |                       |                 |
                                       |                                     |                       |                 |
                                       |                                     |                       |                 |
                       x0              |                                     |                       |                 |
                   y0  *  -------------/    rounded corner,              y0  *          END y0 * ----/                 *
                                            radius R                         x0 START          x0                      x0
                                       ^                                               
                                       |                               x1 < x0               x1 > x0             x1 == x0
                                    lineCol                          lineCol == x0         lineCol == x1           
                               
                               
                                    
                  (5)  "right-merge"           (6) "left-branch"
                        (2) but going right               (3) but going left                                
                                                     
                                  x1                   x1
                        /-------- *  y1            y1  * 
                        |                              |
                        |                              |
                        |                              |
                        |                              |
                    y0  *                              \------- * y0 END
                  START x0                                      x0
                                                 
                            x1 > x0                   x1 < x0    
                        lineCol == x0              lineCol == x1  
                            
                                                            
                 (7) "going-around"                           
                                                               
                              x1                              
                      /------ *  y1     
                      |                     
                      |                       
                      |                       
                      |                       
                      \------------- * y0      
                                    x0            
                      ^                       
                      |                       
                   lineCol        



                   First 2-6 is identified
                   If the identified connection crosses a node which is not on correct branch, then 1 is chosen         
                             
             **/
            
            // Get row and column coordinates
                let x0 = commit.x;
                let y0 = commit.y;
                let x1 = child.x;
                let y1 = child.y;
            
            
            // Get lineColumn (used for case 1 - 3)
                let lineCol = x0; 
                if (x1 > x0)
                    lineCol = x1;  

         
    
            // Identify connection type 2-6
            
                let type;
    
                if (x0 == x1){
                    type = 4;  // Most common
                    lineCol = x0;
                }else if ( (x1 > x0) && commit.END) {  // branch
                    type = 3;
                    lineCol = x1;
                }else if ( (x1 > x0) ) { // merge right 
                    type = 5;
                    lineCol = x0;
                }else if ( (x1 < x0) && commit.END) { // branch left
                    type = 6; 
                    lineCol = x1;
                }else if ( (x1 < x0)) {  // merge
                    type = 2;
                    lineCol = x0;
                }
                
    
            // Identify connection type 1 or 7 ( go around)
                            
                if (  ( (y0 - y1) > 1 ) && isCrossingNodeOfWrongBranchVerticalSegment( commit, child, lineCol)  ){ // (y1 - y0) > 1  causes speedup 
                    lineCol = getFreeLane(commit,false); // false gives right-most free lane. true may give inbetween x1 and x0 (needs an S-shaped line, which I don't have)
                    
                    if ( (lineCol > x0) && (lineCol > x1) ) { // vertical to the right
                        type = 1;
                    }  
                    
                    // Prepared for vertical to left, but this cannot happen because of "false" in a above getFreeLane(commit,false) call.
                    if ( (lineCol < x0) && (lineCol < x1) ) { // vertical to the left
                        type = 7;
                    }
                }

            // Record the rightmost lane touched by this connection across all spanned rows
                const connMaxLane = Math.max(x0, x1, lineCol);
                for (let r = Math.max(0, y1); r <= Math.min(commitArray.length - 1, y0); r++) {
                    if (commitArray[r]._rowMaxLane === undefined || connMaxLane > commitArray[r]._rowMaxLane) {
                        commitArray[r]._rowMaxLane = connMaxLane;
                    }
                }
        
            
            // Convert to pixel coordinates (Capital letters)
            
                let X0 = LEFT_OFFSET + x0 * COL_WIDTH;
                let Y0 = TOP_OFFSET + y0 * ROW_HEIGHT
                
                let X1 = LEFT_OFFSET + x1 * COL_WIDTH;
                let Y1 = TOP_OFFSET + y1 * ROW_HEIGHT
                
                let LINECOL = LEFT_OFFSET + lineCol * COL_WIDTH;
                
                
            // Top horizontal
                
                if ((type == 1) || (type == 2)){
                    draw.line( X1, Y1, LINECOL - R, Y1).stroke(STROKE); // horizontal
                    draw.use(arcMerge).move( LINECOL, Y1  ); // arc
                }
                
                if (type == 5 ){
                    draw.line( X1, Y1, X0 + R, Y1).stroke(STROKE); // horizontal
                    draw.use(arcMerge2).move( X0, Y1  ); // arc
                }

                
            // Vertical
            
                switch (type){
                    case 1: draw.line( LINECOL, Y0 - R, LINECOL, Y1 + R).stroke( STROKE);  break;
                    case 2: draw.line( X0, Y0 - 0, X0, Y1 + R).stroke(STROKE);  break;
                    case 3: draw.line( X1, Y0 - R, X1, Y1 + 0).stroke(STROKE);  break;
                    case 4: draw.line( X0, Y0 - 0, X0, Y1 + 0).stroke(STROKE);  break;
                    case 5: draw.line( X0, Y0 + 0, X0, Y1 + R).stroke(STROKE);  break;
                    case 6: draw.line( X1, Y0 - R, X1, Y1 + 0).stroke(STROKE);  break;
                    case 7: draw.line( LINECOL, Y0 - R, LINECOL, Y1 + 0).stroke(STROKE);  break;
                }


            // Debug Vertical :  test for commits crossed on vertical line
                if (DEBUG){
                    let X = X0;
                    let x = x0;
                    
                    if ( (type == 3) || (type == 6 ) ){
                        x = x1;
                        X = X1;
                    }
                        
                    if ( isCrossingNodeOfWrongBranchVerticalSegment( commit, child, x) ){
                        commit.message = `CROSS WARN ( ${child.y} &#10142; ${commit.y} ) -- ${commit.message}`; // &#10142; = arrow
                    }
                }

                

                
            // Bottom horizontal
                
                if ((type == 1) || (type == 3)){
                    draw.line( X0, Y0, LINECOL - R, Y0).stroke(STROKE); // horizontal
                    draw.use(arcBranch).move( LINECOL, Y0  ); // arc
                }                  
                
                if (type == 6 ){
                    draw.line( X0, Y0, X1 + R, Y0).stroke(STROKE); // horizontal
                    draw.use(arcBranch2).move( X1 , Y0  );
                }
                
                
            
           
                
                
            return    

        };
        function isCrossingNodeOfWrongBranchVerticalSegment( commit, child, x){

            let thisBranchName = commit.branchName;
            
            for (let i = child.y + 1; i < commit.y; i++){
                
                // Skip if other lane
                if ( commitArray[i].x != x) {
                    continue;
                }
                
                if ( commitArray[i].branchName !== thisBranchName ){
                    return true
                }
            }
            return false
        }
        function isCrossingNodeOrLane( commit, child){
            
            let x0 = commit.x;
            let x1 = child.x;
            
            // Check if crossing a node between commit and child
            for(let row = child.y + 1; row < commit.y ; row++){
                let c = commitArray[row].occupiedColumns; // array with next occupied row number for each column
    
                if ( (x1 > x0) && ( c[x1] > commit.y) ){  // Compare with drawConnection, follow child lane x1
                    return true
                }
                if ( (x1 < x0) && ( c[x0] > commit.y) ){   // Compare with drawConnection, follow commit lane x0
                    return true
                }
            }
            return false
            
        }
        function drawNode( draw, commit, branchName, notFoundInSearch, id){
            
            let x0 = commit.x;
            let y0 = commit.y;
            
            // Figure out if known or current branch
            let colorFileName;
            let tooltipText = 'unknown';
     
            if (notFoundInSearch){
                colorFileName = unsetNodeImageFile;
                if (x0 == 0)
                    colorFileName = 'images/circle_green.png'; // Draw node
                    
            }else{
                colorFileName = 'images/circle_green.png'; // Draw node
    
                //// When branch is known from Notes
                //if ( branchNames.has(branchName) && (branchNames.get(branchName) <= NUMBER_OF_KNOWN_BRANCHES)){
                if ( commit.hiddenBranchName ){
                    colorFileName = unsetNodeImageFile;
                }else{
                    
                    // Get image file name
                    let colorNumber = branchNames.get(branchName) % colorImageNameDefinitions.length; // start again if too high number
        
                    let colorName = colorImageNameDefinitions[ colorNumber];
                    colorFileName = `images/circle_colors/circle_${colorName}.png`;
                    tooltipText = branchName;
        
                }
            }
    
            // Convert from col / row to pixel coordinates
            let X0 = LEFT_OFFSET + x0 * COL_WIDTH;
            let Y0 = TOP_OFFSET + y0 * ROW_HEIGHT

            // Draw overlapping indicator circle(s) for 0-commit branches anchored here
            if (commit.unadvancedBranches && commit.unadvancedBranches.length > 0) {
                const extraSize = IMG_W - 1;
                commit.unadvancedBranches.forEach((extraBranch, idx) => {
                    const offsetX = 5 + idx * 4;
                    draw.image(extraBranch.colorFileName)
                        .size(extraSize, extraSize)
                        .move(X0 + offsetX - 0.5 * extraSize, Y0 - 0.5 * extraSize)
                        .attr('pointer-events', 'none');
                });
            }
            
            draw.image(colorFileName).
            id(id).
            size(IMG_W,IMG_H).
            move( X0 - 0.5 * IMG_W, Y0 - 0.5 * IMG_H); // Center image on coordinate point
        };
        function splitGitLogRow( gitLogRow ){

            
            // gitLogRow -  is a full row from log
            
                // Example row format (all in one row) :
                // 'S=First running plugin 
                //  T=2023-11-03T17:59:28+01:00 
                //  D= 
                //  H=18083623b1647ad5df8a51829790bdb417885bd1 
                //  P=b1b7becd31b8445d9a1aea7283f879ea03851292 
                //  B=TO FIX : Now writes a defaced copy in same folder\nQUEUEPLUGIN=true -> lookup.txt\nPLUGINSCRIPT='/Users/jan/Documents/Projects/Dicom2usb2019-/Dicom2usb/Docker/deface_pluginscript' -> .env-proj1\n 
                //  N=develop\n'
         
         
                // Pick row apart from back to start
                
                let rest = gitLogRow;  // Remainder of strin to process om next step 
         
                // Notes : Separate log row from Notes at end
                let startOfNote = rest.lastIndexOf('N=');  // From git log pretty format .... H=%H (ends in long hash)
                let noteInThisRow = rest.substring(startOfNote + 2) ; // Skip N=  
                if ( (startOfNote !==-1) && ( noteInThisRow.length > 0) ){
                    noteInThisRow = getLastBranchInNote( rest.substring(startOfNote + 2) ); // Get if Note has multiple historical rows
                }
                rest = rest.substring(0, startOfNote + 2) ;
                
                // Parents : Separate log row from body (at end now when Notes removed)
                let startOfMessageBody = rest.lastIndexOf('B=');  // From git log pretty format .... B=%B (ends in Notes)
                let messageBodyInThisRow = rest.substring(startOfMessageBody + 2, startOfNote - 1); // Skip B=
                rest = rest.substring(0, startOfMessageBody + 2) ;
                
                // Parents : Separate log row from parents(at end now when Body removed)
                let startOfParents = rest.lastIndexOf('P=');  // From git log pretty format .... H=%H (ends in long hash)
                let parentInThisRow = rest.substring(startOfParents + 2, startOfMessageBody - 1); // Skip H=
                rest = rest.substring(0, startOfParents + 2) ;
                
                // Hash : Separate log row from long hash (at end now when Parents removed)
                let startOfHash = rest.lastIndexOf('H=');  // From git log pretty format .... H=%H (ends in long hash)
                let hashInThisRow = rest.substring(startOfHash + 2, startOfParents - 1); // Skip H=
                rest = rest.substring(0, startOfHash + 2) ;
                
                // Decoration : Separate log row from decorate (at end now when hash removed)
                let startOfDecore = rest.lastIndexOf('D=');  // From git log pretty format .... D=%d (ends in decoration)
                let decoration = rest.substring(startOfDecore + 2, startOfHash - 1); // Skip D=
                decoration = decoration.replace(/->/g, '&#10142;'); // Make arrow if '->'
                rest = rest.substring(0, startOfDecore + 2) ;
                 
                // Date : Separate log row from date (at end now when decorate removed)
                let startOfDate = rest.lastIndexOf('T=');  // From git log pretty format .... T=%d (ends in date)
                let date = rest.substring(startOfDate + 2, startOfDecore -1); // Skip T=
                //date = date.substring(0,10);
                rest = rest.substring(0, startOfDate + 2) ;
                  
                // Message : Separate log row from message (at end now when date removed)
                let startOfMessage = rest.lastIndexOf('S=');  // From git log pretty format .... S=%s (ends in message)
                let message = rest.substring(startOfMessage + 2, startOfDate -1); // Skip S=
                rest = rest.substring(0, startOfMessage + 2) ;

                                
                if (startOfDate == -1){
                    date = ''; // When no date found (set blank date)
                }
                
                // Current row
                let thisRow = message;
                thisRow = thisRow.replace(/</g, '&lt;').replace(/>/g, '&gt;');  // Make tags in text display correctly
        
                // Parse missing features (= lines without commits)
                if (startOfHash == -1){
                    thisRow = gitLogRow; // When no hash found (lines without commits)
                }
                
                // Split parents into array
                let parents = parentInThisRow.split(' ');
        
                
                return [ date, hashInThisRow, thisRow, decoration, noteInThisRow, parents, messageBodyInThisRow] 
          
            // Internal functions
                function getLastBranchInNote( noteInThisRow){
                    /*
                      Format from git log graph command:
        
                        N=feature/swim-lanes
                        |\  
                        | | develop
                        | | 
                        | | develop
                        | | 
                     
                      Strategy : 
                        - split by EOL
                        - get second to last
                        - split by ' ', and get last string 
        
                     */
                    
                    
        
                                
                    let multipleNotes = noteInThisRow.split('\n');
                    let lastNote = multipleNotes[ multipleNotes.length - 2].split(' ');  // Every second row, then split selected by space
                    let endOfLastNote = lastNote[lastNote.length - 1];

                    
                    noteInThisRow = endOfLastNote;

                    return noteInThisRow;
                }

               
        }
      

    
} // END DRAWGRAPH ------------------------------------------------------------
    function drawPinnedImage(hash){
        
        const PIN_IMG1 = '<img class="pinned-icon" height="17" width="17" style="vertical-align:middle;"';
        const PIN_IMG2 = ' src="' + PINNED_DISABLED_IMAGE + '"> ';
        return PIN_IMG1 + ` onclick="setPinned('` + hash + `')" ` + PIN_IMG2;
    }        
    function parseMessage( hash, text, decoration, notFoundInSearch, stashArray, localBranchList, leftMarginPx){
                
        let cl = 'text';
        
        let styling = '';
        if (notFoundInSearch){
            styling = ' notInSearch';
        }
        
        let stashHtml = '';
        if (stashArray.length > 0) {
            for (let i = 0; i < stashArray.length; i++){
                
                let imgId = `stash_${hash}_${i}`;
                let stashRef = stashArray[i].stash;
                let stashNumberId = stashRef;
                
                let imageHTML = `<img id='${imgId}' class="stashImg" height="17" width="auto" 
                        onclick="
                            updateImageUrl( '${imgId}', 'images/stash_pop.png'); 
                            opener.gitStashPop( '${stashRef}' );
                            if (global.state.StashPop){ // Directly remove icon
                                document.getElementById( '${imgId}').style.visibility = 'hidden';
                                document.getElementById( '${stashNumberId}').style.visibility = 'hidden';
                            } 
                        "
                        onmouseover="updateImageUrl( '${imgId}', 'images/stash_pop_hover.png');" 
                        onmouseout="updateImageUrl( '${imgId}', 'images/stash_pop.png')"
                        src="images/stash_pop.png">`
                

                if ( stashArray[i].message.startsWith('WIP') ) {
                    // Only show numbered icon
                    stashHtml +=  `<pre  id="${stashNumberId}" class="stashNumber"> ${imageHTML} ${stashArray[i].stashNumber} </pre>`;
                }else{
                    // If named stash -- show numbered icon, followed by stash message
                    let N = stashArray[i].message.indexOf(':');
                    let text = stashArray[i].message.substring(N + 1).trim();
                    stashHtml +=  `&nbsp;&nbsp;<div class="stashBox"><pre  class="stashText"> </pre>`;
                    stashHtml +=  `<pre  id="${stashNumberId}" class="stashNumber">${imageHTML}${stashArray[i].stashNumber}</pre>`;
                    stashHtml +=  `<pre  class="stashText">"${text}" &nbsp;</pre> </div>`;
                }
                
            }
        }
        
        
        const TAG_ICON_SVG = '<svg class="tagIcon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.41 11.58l-9-9C12.05 2.22 11.55 2 11 2H4c-1.1 0-2 .9-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58.55 0 1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41 0-.55-.23-1.06-.59-1.42zM5.5 7C4.67 7 4 6.33 4 5.5S4.67 4 5.5 4 7 4.67 7 5.5 6.33 7 5.5 7z"/></svg>';
        const HEAD_ICON_SVG = '<svg class="headIcon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm0-12a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"/></svg>';
        const BRANCH_ICON_SVG = '<svg class="branchIcon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M11.75 2.5a.75.75 0 100 1.5.75.75 0 000-1.5zm-2.25.75a2.25 2.25 0 113 2.122V6A2.5 2.5 0 0110 8.5H6a1 1 0 00-1 1v1.128a2.251 2.251 0 11-1.5 0V5.372a2.25 2.25 0 111.5 0v1.836A2.492 2.492 0 016 7h4a1 1 0 001-1v-.628A2.25 2.25 0 019.5 3.25zM4.25 12a.75.75 0 100 1.5.75.75 0 000-1.5zM3.5 3.25a.75.75 0 111.5 0 .75.75 0 01-1.5 0z"/></svg>';
        const { head, branches, tags } = extractDecorations(decoration, localBranchList);
        let headHtml = '';
        if (head) {
            const safeHead = head
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/->/g, '&#10142;');
            headHtml = `<div class="headBox">${HEAD_ICON_SVG}<pre class="headText">${safeHead} &nbsp;</pre></div>`;
        }
        let branchHtml = '';
        for (const branchName of branches) {
            const safeBranch = branchName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            branchHtml += `<div class="branchBox">${BRANCH_ICON_SVG}<pre class="branchText">${safeBranch} &nbsp;</pre></div>`;
        }
        let tagHtml = '';
        for (const tagName of tags) {
            const safeTag = tagName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            tagHtml += `<div class="tagBox">${TAG_ICON_SVG}<pre class="tagText">${safeTag} &nbsp;</pre></div>`;
        }

        const styleAttr = (leftMarginPx !== undefined) ? ` style="margin-left: ${leftMarginPx}px;"` : '';
        let html = '<div class="' + cl + styling + '" id="' + hash + '"' + styleAttr + ' >' + `<pre>` + drawPinnedImage(hash) +  text + `</pre>` + ' </div>' ;
        //html +=  '<pre  class="stash"> &nbsp;' + stashHtml  + '</pre>'
        html += stashHtml;
        html += headHtml;
        html += branchHtml;
        html += tagHtml;
        html += '<pre id="desc_' + hash + '" class="decoration"></pre>';

        return html 
    };

/**
 * Extract HEAD ref, branch refs (local-centric: local branches before remote),
 * and tag names from a git log decoration string.
 *
 * @param {string} decoration - Raw or arrow-formatted decoration string.
 * @param {string[]} [localBranchList] - Branch list from gitBranchList (remotes prefixed with "remotes/").
 * @returns {{ head: string, branches: string[], tags: string[] }}
 */
function extractDecorations(decoration, localBranchList = []) {
    if (!decoration || !decoration.trim()) {
        return { head: '', branches: [], tags: [] };
    }
    let inner = decoration.trim();
    if (inner.startsWith('(') && inner.endsWith(')')) {
        inner = inner.slice(1, -1).trim();
    }
    if (!inner) {
        return { head: '', branches: [], tags: [] };
    }

    const localSet = new Set();
    const remoteSet = new Set();
    for (const entry of localBranchList) {
        if (entry.startsWith('remotes/')) {
            remoteSet.add(entry.slice(8));
        } else {
            localSet.add(entry);
        }
    }

    let head = '';
    const localBranches = [];
    const remoteBranches = [];
    const tags = [];
    for (const rawToken of inner.split(',')) {
        const token = rawToken.trim();
        if (!token) {
            continue;
        }
        if (token === 'HEAD' || token.startsWith('HEAD &#10142; ') || token.startsWith('HEAD -> ')) {
            head = token;
        } else if (token.startsWith('tag: ')) {
            const tagName = token.slice('tag: '.length).trim();
            if (tagName) {
                tags.push(tagName);
            }
        } else {
            // Partition local vs remote branch tips so local branches always render before origin/...
            const isRemote = remoteSet.has(token) || (!localSet.has(token) && token.startsWith('origin/'));
            if (isRemote) {
                remoteBranches.push(token);
            } else {
                localBranches.push(token);
            }
        }
    }

    // Local-centric order: all local branch pills first, then remote tracking branch pills
    return { head, branches: localBranches.concat(remoteBranches), tags };
}
    function markLaneAsOccupied(commit){


        //if (nodeMap.get(commit.parents[0]) == undefined){
            //return
        //}
        
        if ( commit.parents[0] == undefined){
            return
        }
        
        let until;
         
        if (nodeMap.has(commit.parents[0])){
            until = nodeMap.get(commit.parents[0]).y;  
        }else{
            until = INFINITY; // Set as occupied 
        }
        
        if ( until == undefined ){ // 
            until = INFINITY;
        }

        
        let lane = commit.x ;
        ////let until;
        //if (nodeMap.get(commit.parents[0]) == undefined){
            //until = INFINITY; // Set as occupied always
        //}else{
            //until = nodeMap.get(commit.parents[0]).y;  // Add one extra row
        //}
        
        // Fill up if array too short
        while (lane > columnOccupiedStateArray.length){
            columnOccupiedStateArray.push(0);
        }
        
        // Mark as occupied
        columnOccupiedStateArray[ lane] = until;
          
    }
    function markConnectionAsOccupied(commit, child, occupiedColumn){
        for ( row = child.y; row < commit.y; row++){
            commitArray[row].occupiedColumns[ occupiedColumn] = commit.y;
            //console.log(row);
        }
    }
    function getFreeLane(commit, COMPRESS){
        // Look for lowest row-number in all children
        // That of parent[0] 
        
        /*
           commit.occupiedColumns is an array showing how far a lane is occupied downwards (or a number lower than the commit's row, when not occupied)
           
         
           1) A free lane must be available from the child that is furthest up, called lowestY down to the commit. 
           2) Best lane is the next lane to the right,  which is 
              A) not occupied (in the whole range of rows examined) , or 
              B) not on reaching below the start of one of the known branches
              
              An unknown branch can not be placed on the swim-lane of a known branch 

              Lane 0 is reserved for unknown first-parents
         
         
        */

        let lowestY  = commit.y;  // Start search at this commit
   
        // 1) Find child that starts furthest up
            let childrenHashes;
            if (childMap.has(commit.hash) ){
                childrenHashes = childMap.get( commit.hash );                
                for(let i = 0; i < childrenHashes.length; i++){
                    let child = nodeMap.get(childrenHashes[i]);

                    if (child.y < lowestY){
                        lowestY = child.y;
                    }
                }
            
            }else{
                // Typically this happens at HEAD of a branch
                lowestY = commit.y - 1;  // Next commit
                if (lowestY < 0){  // Top of graph
                    lowestY = 0;
                }
            }
        
        // 2) Find highest occupied column in range between lowestY and commit
            let highestOccupiedCol = (MODE == 'git-log-graph') ? 0 : 1; // In swim-lanes, column 0 is reserved for first-parent; in compress mode, start from column 0
            
            for(let row = lowestY; row < commit.y ; row++){
                let c = commitArray[row].occupiedColumns; // array with next occupied row number for each column
                
                // Find next occupied column      
                let col = highestOccupiedCol; // Start value  (I know that array never becomes shorter with higher row)          
                while ( col < c.length ){
                    if ( row < c[col] ){  // Either A) occupied down, or B) not reaching below start of branch on this column
                        highestOccupiedCol = col + 1;
                    }else{
                        // Here is the first non-occupied lane at this row
                        if (COMPRESS)
                            break  
                    }
                    col++;
                }
              
                                  
                // Mark occupied if commit is on an active swimlane
                while ( ( MODE == 'swim-lanes' ) &&  isOnActiveSwimlane(highestOccupiedCol, commit) ){ 
                    highestOccupiedCol = highestOccupiedCol + 1;
                }
                
            }
            
        return highestOccupiedCol

        
    };
    function isOnActiveSwimlane(lane, commit){
    // Looks from commit to end of segment
    
    // Extent of segment
    let start = commit.y;
    let end = commit.y - 1;
    

    while (  !isAfterEndOfSegment(commit, false) && ( commit.y < commitArray.length - 1) ){
        commit = nodeMap.get( commit.parents[0]);
        // If no parent, return false
        if ( commit == undefined ){
            return false;
        }
        end = commit.y - 1;
    }
    //console.log('start = ' + start + '   End = ' + end);
    
    // Return true any commit is on active swimlane
    let i = start;
    while ( i < end){
        if ( lane == branchNames.get(commitArray[i].branchName) ){
            console.log('commit.y = ' + commit.y );
            return true
        }
        i++;
    }
    return false
}

    function isOnNamedBranch(commit){
        if ( branchNames.has( commit.branchName ) ){
            return ( branchNames.get( commit.branchName ) < NUMBER_OF_KNOWN_BRANCHES ); // Named branches are below index NUMBER_OF_KNOWN_BRANCHES
        }
        return false
    }
    function isOnFirstParentLane(commit){
        
         if ( childMap.has(commit.hash) ){
            let childrenHashes = childMap.get(commit.hash); 
            
            // Check if commit is first-parent to one of the children
            if (childrenHashes.length >= 1){  // Octupus merge >1, normal merge == 1
                for(var i = 0; i < childrenHashes.length; i++){
                    let child = nodeMap.get( childrenHashes[i] );                       
                    if ( ( child.parents[0] == commit.hash ) && ( child.x == 0) ){
                        return true
                    }
                }
            }

        }    
        // Cannot be first-parent if came here
        return false                 
        
    }
    function isStartOfSegment(commit){
        /*
         Start of Segment is the top-most commit, o :
         
             1) Merge  => new segment if not first-parent
                     *      child
                     |\   
                     F o    F = first-parent,  is "start of segment"
                            o = commit to test (commit variable in this function)
                     
             2) o is latest commit on branch        
                         o  o has no child
                         |
                         *    
        */
        if ( childMap.has(commit.hash) ){
            let childrenHashes = childMap.get(commit.hash); 
            
            // Check if NOT start of segment 
            if (childrenHashes.length >= 1){  // Octupus merge >1, normal merge == 1
                for(var i = 0; i < childrenHashes.length; i++){
                    let child = nodeMap.get( childrenHashes[i] );                       
                    if ( child.parents[0] == commit.hash ){
                         // Found proof that commit is NOT start of segment
                        return false
                    }
                }
                
            // 1) Commit must be start of segment
            return true
            }

        }else{  
            // 2) o is last commit on branch    
            return true
        }
    };  
    function isAfterEndOfSegment(commit, cleanOccupied){
        /*
         Definition :
             "After end of Segment" is the bottom-most commit, o, from this a branch operation was performed 
             o has at least two children, with o as first-parent :
         
         Branch point o has two children. Commit c is at end of a branch segment
               
                     * c     *, c are two children that both has o as first-parent
                     |/   
                     o       o = branch-point = commit after segment
                     |       
                     
                     
                     * is not on a branch, but c is.  
        */ 
        
        let count = 0; // Number of branched segments converging at this commit  
        let lastOfSegment = [];  
          
        if ( childMap.has(commit.hash) ){
            let childrenHashes = childMap.get(commit.hash); 
            
            // Identify children that are "end of branch segment"
            if (childrenHashes.length >= 1){  
                for(var i = 0; i < childrenHashes.length; i++){
                    let child = nodeMap.get( childrenHashes[i] );                       
                    if ( child.parents[0] == commit.hash ){
                        // Only end of branched segment have a last point :
                        if ( child.x !== commit.x ){  
                            count ++;  // Count end of branch segments
                            lastOfSegment.push(child);  // Store last commit (c) in segment
                        }
                    }
                }
            }
            
            // Unset columns for all "end of branch segments" (identified above)
            if ( (count >= 1) && cleanOccupied ){  // is end of segment only if a branch point
                if (DEBUG)
                    commit.message = 'END -- ' + commit.message;  // DEBUG : Mark that first in segment
                
                 for(var i = 0; i < lastOfSegment.length; i++){              
                    let lane = lastOfSegment[i].x;      
                    columnOccupiedStateArray[ lane ] = lane; // This could be anything less than row, but for debugging purposes I set it to the same as lane
                    
                    if ( (lane == 0) && ( parents[0] !== "") ){ // Block column until next parent   
                        columnOccupiedStateArray[ lane ] =  nodeMap.get( commit.parents[0] ).y;  
                    }
                    
                    console.log( `i = ${commit.y}   END SEGMENT  ${lastOfSegment[i].x} AT   ${commit.message}  [${columnOccupiedStateArray.toString()}]`);
                }
            }

        }
        return (count >= 1);  // True if one or more 
  
    }
    function copyFromPriorInSegment(commit){
        /*
         Copy info from child, if in same segment as child
                    *      child
                    |
                    o      commit
        */
        if ( childMap.has(commit.hash) ){
            // Find which child is matched to this commit
            let childrenHashes = childMap.get( commit.hash );
            for(var i = 0; i < childrenHashes.length; i++){
                let child = nodeMap.get( childrenHashes[i] );
                if ( child.parents[0] == commit.hash ){ // Copy from first-parent
                    // Found the child to copy from
                    //if ( (commit.branchName == "") || ( commit.branchName == child.branchName) ){ 
                    if ( commit.hiddenBranchName  ||  commit.unknownBranchName || ( commit.branchName == child.branchName) ){ 
                        commit.branchName = child.branchName;
                        commit.x = child.x;
                        commit.unknownBranchName = child.unknownBranchName;
                        commit.hiddenBranchName = child.hiddenBranchName;
                    }
                }
            }
        }
    }

/**
 * Parse a git log decoration string into structured branch ref candidates.
 */
function parseDecorationBranches(decoration, localBranchList) {
    let inner = decoration.trim();
    if (inner.startsWith('(') && inner.endsWith(')')) {
        inner = inner.slice(1, -1).trim();
    }
    if (!inner) {
        return [];
    }

    const localBranches = new Set();
    const remoteBranches = new Set();
    for (const entry of localBranchList) {
        if (entry.startsWith('remotes/')) {
            remoteBranches.add(entry.slice(8));
        } else {
            localBranches.add(entry);
        }
    }

    const candidates = [];
    for (const rawToken of inner.split(',')) {
        const token = rawToken.trim();
        if (!token || token === 'HEAD' || token.startsWith('tag: ')) {
            continue;
        }
        let refName = token;
        let isHead = false;
        if (refName.startsWith('HEAD &#10142; ')) {
            isHead = true;
            refName = refName.slice('HEAD &#10142; '.length).trim();
        } else if (refName.startsWith('HEAD -> ')) {
            isHead = true;
            refName = refName.slice('HEAD -> '.length).trim();
        }
        if (localBranches.has(refName)) {
            candidates.push({ name: refName, isHead, isRemote: false });
        } else if (remoteBranches.has(refName)) {
            candidates.push({ name: refName, isHead, isRemote: true });
        }
    }
    return candidates;
}

/**
 * Choose the best branch name from parsed decoration candidates.
 */
function selectBranchFromCandidates(candidates, existingBranchNames) {
    if (!candidates || candidates.length === 0) {
        return '';
    }

    const match =
        candidates.find(c => existingBranchNames && existingBranchNames.has(c.name)) ||
        candidates.find(c => !c.isHead && !c.isRemote) ||
        candidates.find(c => c.isHead && !c.isRemote) ||
        candidates.find(c => !c.isHead) ||
        candidates[0];

    return match.name;
}

/**
 * Extract the best matching branch name from a git log decoration string.
 * Prefers already-registered or non-HEAD local branch refs when multiple refs
 * point to the same commit (e.g. "HEAD -> new-branch, main").
 */
function getBranchFromDecoration(decoration, localBranchList, existingBranchNames) {
    const candidates = parseDecorationBranches(decoration, localBranchList);
    return selectBranchFromCandidates(candidates, existingBranchNames);
}
        
// Branch name
function drawBranchColorHeader( branchNames){
    
    // Set new lastSelectedBranchName if incorrect
    let firstBranchNameInBranchNames = branchNames.entries().next().value[0]; // First element of map
    if ( !branchNames.has(firstBranchNameInBranchNames) ){
        lastSelectedBranchName = firstBranchNameInBranchNames;
    }
    
    
    
    const colorFileName = 'images/circle_green.png';
    
    let html = '';

    
    html += `
    <div id="unknown_first_parent_header" class="branchHeaderRow"> 
        <img class="node" src="${colorFileName}"> 
        <pre> Unknown first-parent branch </pre>
    </div>`;
    
    let unknownAndHiddenText = 'Unknown branch';
    if ( ( !state.graph.showHiddenBranches ) && ( document.getElementById('hiddenBranchesDiv').style.contentVisibility == 'visible' ) ){
        unknownAndHiddenText = 'Hidden / Unknown branch';
    }
    
    
    html += `
    <div class="branchHeaderRow"> 
        <img class="node" src="${unsetNodeImageFile}"> 
        <pre> ${unknownAndHiddenText} </pre> 
    </div>`;
    
    
    html += `
    <div class="branchHeaderRow"> 
        <pre> </pre> 
    </div>`;
    
          

    
    let longestBranchName = 'Unknown first-parent branch'.length;
    let idToLongestBranchName = 'unknown_first_parent_header';
    let count = 0;

    function appendBranchLegendRow(key, colorFileName, id) {
        html += `
        <div id="${id}" class="branchHeaderRow" style="cursor: pointer" 
            onclick = "
                var el=document.getElementById( '${mapVisibleBranchToTopCommit.get(key)}' );
                var desc=document.getElementById( 'desc_${mapVisibleBranchToTopCommit.get(key)}' );
                var img=document.getElementById( 'img_${mapVisibleBranchToTopCommit.get(key)}' );
                el.scrollIntoView(true);
                blink(el)
                blink(desc)
                blink(img)
        "> 
            <img class="node" src="${colorFileName}"> 
            <pre>${key} </pre>
        </div>`;

        if (key.length > longestBranchName){
            longestBranchName = key.length;
            idToLongestBranchName = id;
        }
    }
    
    branchNames.forEach(handleMapElements);
    
    function handleMapElements(value, key, map) {
        
        count++;
        
        if (count > NUMBER_OF_KNOWN_BRANCHES){
            return
        }
        
        appendBranchLegendRow(key, getColorFileName(key), `branchHeader_${value}`);
    }

    if (typeof unadvancedBranchColors !== 'undefined' && unadvancedBranchColors) {
        let extraIndex = 0;
        unadvancedBranchColors.forEach((extraColorFileName, key) => {
            if (showBranch(key)) {
                appendBranchLegendRow(key, extraColorFileName, `branchHeader_extra_${extraIndex++}`);
            }
        });
    }
    
    // Add text below table
    html += '<span class="footnoteText"> <br>(Click shows top of branch)</span>';
    
    // Set HTML
    document.getElementById('colorHeader').innerHTML = html;

    // Set width of Branch Color Header box (skip while collapsed so offsetWidth isn't 0)
    const rightInsertEl = document.getElementById('rightInsert');
    const longestEl = document.getElementById(idToLongestBranchName);
    if (rightInsertEl && longestEl && !(rightInsertEl.classList && rightInsertEl.classList.contains('collapsed'))) {
        if (document.getElementById('colorHeader').style.width < longestEl.offsetWidth) {
            rightInsertEl.style.width = longestEl.offsetWidth + 20;
        }
    }
    if (typeof clampRightInsertToViewport === 'function') {
        clampRightInsertToViewport();
    }
    
    
}
async function populateDropboxBranchSelection(){

    let html = '';
    
    // Local branches
    let localBranches;
    try{
        localBranches = await simpleGit(state.repos[state.repoNumber].localFolder).branchLocal( );
        console.log(localBranches);  
    }catch(err){        
        console.log('Error determining local branches, in branchClicked()');
        console.log(err);
        return
    }
    
    function onBranchList(err, result ){
        localBranches = result;
    }

    html += '<optgroup label="Local branches">';
    localBranches.all.forEach( function(value){
        if (value == lastSelectedBranchName){
            html += `<option value="${value}" selected="${value}">${value}</option>`
        }else{
            html += `<option value="${value}">${value}</option>`
        }
    });
    html += '</optgroup>';
       
    //  Commands
    html += '<optgroup label="Commands">';
    html += `<option value="remove">Unset branch name</option>`
    html += '</optgroup>';
    
    document.getElementById('branchDropboxSelection').innerHTML = html;
}
async function applyBranchNameEdit(){
    await loopSelectedRange( setNodeBranchNames);
    drawBranchColorHeader( branchNames);
}
async function loopSelectedRange( myFunction){
    console.log(`loopSelectedRange on function = ${Function.name}`);

    
    let oldest = localState.selectedDiv.id;
    let newest = localState.shiftSelectedDiv.id;
    
    let hashes = `${oldest}^..${newest}`;

    let commands = [ '--ancestry-path', '--oneline',  '--pretty', '--format="%H"',  hashes];    
         
    // Sometimes a complicated commit path is when oldest == newest. Simplify this known case
    if ( newest === oldest ){
        hashes = oldest;
        commands = [ '--oneline',  '--pretty', '--format="%H"',  hashes];
    }
    
    console.log(`oldest =  ${ document.getElementById(oldest).innerText} ` );
    console.log(`newest =  ${ document.getElementById(newest).innerText} ` );
    
    
    console.log(`hashes range = ${hashes}`);
    let foundHashes = '';
         
    // Find hashes
    try{
        await simpleGit( state.repos[ state.repoNumber].localFolder).log(  commands, await onLog);
    }catch(err){        
        console.log(err);
    }
    
    // Called by git log, delegating work to myFunction :
    async function onLog(err, result ){ 
        console.log(result); 
        foundHashes = result.latest.hash.split('\n');
        console.log(foundHashes); 
        
        // Sometimes a complicated commit path is when oldest == newest. Simplify this known case
        if ( newest === oldest ){
            foundHashes = [ oldest ];
        }
        
        // Iterate found hashes and call myFunction
        for (const hash of foundHashes) {
            let cleanedHashString = hash.replace(/\"/g,''); // Remove extra '"' -signs
            try{
                console.log(`CALL  in loopSelectedRange(${myFunction.name}).onLog  with hash = ${cleanedHashString}   ${document.getElementById(cleanedHashString).innerText}`);
                await myFunction(cleanedHashString);
                //await opener.waitTime(1000);
                
                // Redraw when last is done (this is only way I got it not to call  injectIntoJs(document)  prematurely)
                if ( (cleanedHashString == oldest) && ( myFunction.name == 'setNodeBranchNames')){
                    console.log('DONE WITH LAST -- CALL injectIntoJs(document) ');
                    injectIntoJs(document);
                    //await myFunction(cleanedHashString);
                }
                
            }catch(err){
                console.log(`ERROR in loopSelectedRange(${myFunction.name}).onLog  with hash = ${cleanedHashString}   ${document.getElementById(cleanedHashString).innerText}`);
            }
        }
        
    }
        
}
    function markNodeTexts(hashString) {
        let id = hashString;
        document.getElementById(id).classList.add('multimarked');
    }; 
    async function setNodeBranchNames(hashString) {
        var start = window.performance.now();
        var end;
 
        console.log(`Enter setNodeBranchNames with hash = ${hashString}  ${document.getElementById(hashString).innerText}`);
        
        let name = document.getElementById('branchDropboxSelection').value;
        lastSelectedBranchName = name;
        
        //
        // Do commands and bail out
        //
        if ( name == 'remove'){
            // Remove from git notes (git notes --ref=branchname remove )
            try{   
                await simpleGit( state.repos[state.repoNumber].localFolder )
                    .raw( [  'notes', '--ref', 'branchname', 'remove' , '--ignore-missing', hashString] , onNotes);
                function onNotes(err, result) {console.log( `Remove note for hash = ${hashString} `);console.log(result);};
                    
                let colorFileName = unsetNodeImageFile;
                document.getElementById( `img_${hashString}`).src = colorFileName;
                
            }catch(err){
                console.log('Error in setNodeBranchNames() -- removing branch-note');   
                console.log(err);
            }  
            // Bail out when command done
            return;
        }
        
        //
        // Set branch name
        //
        let id = hashString;
        let img_id = `img_${hashString}`;

       
        // Set image
        let colorNumber = branchNames.get(name) % colorImageNameDefinitions.length; // start again if too high number
        let colorName = colorImageNameDefinitions[ colorNumber];
        try{
            document.getElementById(img_id).href.baseVal = `images/circle_colors/circle_${colorName}.png`;  // svg node
        }catch (err){
            document.getElementById(img_id).src = `images/circle_colors/circle_${colorName}.png`;  // html img node
        }
        
        // Set name
        await opener.gitRememberBranch( hashString, name);
        end = window.performance.now();
        
        // Remove selected 
        document.getElementById(id).classList.remove('multimarked');
        
        // Clean shiftSelectedDiv (this will be done every time, but its simplest that way)
        localState.shiftSelectedDiv = '';
        
        
        console.log(`Exit setNodeBranchNames with hash = ${hashString}`);
        
        console.log(`Execution time: ${end - start} ms`);

    };

var rightInsertInitialized = false;

/**
 * Clamp the floating branch/color panel inside the visible graph viewport.
 */
function clampRightInsertToViewport() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const panel = document.getElementById('rightInsert');
    if (!panel || !panel.style.left || panel.style.left === 'auto') return;

    const zoom = parseFloat(document.body && document.body.style && document.body.style.zoom) || 1;
    const rect = panel.getBoundingClientRect();
    const minLeft = 8;
    const minTop = 64;
    const maxLeft = Math.max(minLeft, (window.innerWidth - rect.width - 8) / zoom);
    const maxTop = Math.max(minTop, (window.innerHeight - rect.height - 8) / zoom);

    const curLeft = parseFloat(panel.style.left);
    const curTop = parseFloat(panel.style.top);
    if (!isNaN(curLeft)) {
        panel.style.left = Math.min(Math.max(curLeft, minLeft), maxLeft) + 'px';
    }
    if (!isNaN(curTop)) {
        panel.style.top = Math.min(Math.max(curTop, minTop), maxTop) + 'px';
    }
}

/**
 * Reset the floating branch/color panel back to its default right-docked position.
 */
function resetRightInsertPosition() {
    const panel = document.getElementById('rightInsert');
    if (!panel) return;
    panel.style.left = '';
    panel.style.top = '';
    panel.style.right = '';
    if (state && state.graph) {
        delete state.graph.colorPanelPos;
        if (typeof opener !== 'undefined' && opener && typeof opener.saveSettings === 'function') {
            opener.saveSettings();
        }
    }
}

/**
 * Toggle collapsed/expanded state of the floating branch/color panel.
 */
function toggleRightInsertCollapse(evt) {
    if (evt) evt.stopPropagation();
    const panel = document.getElementById('rightInsert');
    const btn = document.getElementById('rightInsertToggleBtn');
    if (!panel) return;

    const collapsed = panel.classList.toggle('collapsed');
    if (btn) {
        btn.innerHTML = collapsed ? '&#43;' : '&#8722;';
        btn.title = collapsed ? 'Expand' : 'Collapse';
    }
    if (state && state.graph) {
        state.graph.colorPanelCollapsed = collapsed;
        if (typeof opener !== 'undefined' && opener && typeof opener.saveSettings === 'function') {
            opener.saveSettings();
        }
    }
    if (typeof clampRightInsertToViewport === 'function') {
        clampRightInsertToViewport();
    }
}

/**
 * Initialize drag-to-move, double-click reset, and persisted state for #rightInsert.
 */
function initRightInsertPanel() {
    if (rightInsertInitialized || typeof document === 'undefined') return;
    const panel = document.getElementById('rightInsert');
    const header = document.getElementById('rightInsertHeader');
    const body = document.getElementById('rightInsertBody');
    const resizeHandle = document.getElementById('rightInsertResizeHandle');
    const btn = document.getElementById('rightInsertToggleBtn');
    if (!panel || !header) return;
    rightInsertInitialized = true;

    if (body && state && state.graph && typeof state.graph.colorPanelHeight === 'number') {
        body.style.maxHeight = 'none';
        body.style.height = state.graph.colorPanelHeight + 'px';
    }

    if (state && state.graph && state.graph.colorPanelCollapsed) {
        panel.classList.add('collapsed');
        if (btn) {
            btn.innerHTML = '&#43;';
            btn.title = 'Expand';
        }
    }

    if (state && state.graph && state.graph.colorPanelPos) {
        const pos = state.graph.colorPanelPos;
        if (typeof pos.left === 'number' && typeof pos.top === 'number') {
            panel.style.right = 'auto';
            panel.style.left = pos.left + 'px';
            panel.style.top = pos.top + 'px';
            if (typeof clampRightInsertToViewport === 'function') {
                clampRightInsertToViewport();
            }
        }
    }

    let isDragging = false;
    let isResizing = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let startBodyHeight = 0;

    header.addEventListener('mousedown', (evt) => {
        if (evt.button !== 0 || (btn && (evt.target === btn || btn.contains(evt.target)))) {
            return;
        }
        evt.preventDefault();
        const zoom = parseFloat(document.body && document.body.style && document.body.style.zoom) || 1;
        const rect = panel.getBoundingClientRect();
        startLeft = rect.left / zoom;
        startTop = rect.top / zoom;
        startX = evt.clientX / zoom;
        startY = evt.clientY / zoom;

        panel.style.right = 'auto';
        panel.style.left = startLeft + 'px';
        panel.style.top = startTop + 'px';
        panel.classList.add('dragging');
        isDragging = true;
    });

    header.addEventListener('dblclick', (evt) => {
        if (btn && (evt.target === btn || btn.contains(evt.target))) {
            return;
        }
        resetRightInsertPosition();
    });

    if (resizeHandle && body) {
        resizeHandle.addEventListener('mousedown', (evt) => {
            if (evt.button !== 0) return;
            evt.preventDefault();
            const zoom = parseFloat(document.body && document.body.style && document.body.style.zoom) || 1;
            startY = evt.clientY / zoom;
            startBodyHeight = body.getBoundingClientRect().height / zoom;
            body.style.maxHeight = 'none';
            body.style.height = startBodyHeight + 'px';
            panel.classList.add('dragging');
            isResizing = true;
        });

        resizeHandle.addEventListener('dblclick', () => {
            body.style.height = '';
            body.style.maxHeight = '';
            if (state && state.graph) {
                delete state.graph.colorPanelHeight;
                if (typeof opener !== 'undefined' && opener && typeof opener.saveSettings === 'function') {
                    opener.saveSettings();
                }
            }
            clampRightInsertToViewport();
        });
    }

    window.addEventListener('mousemove', (evt) => {
        if (isDragging) {
            const zoom = parseFloat(document.body && document.body.style && document.body.style.zoom) || 1;
            const dx = (evt.clientX / zoom) - startX;
            const dy = (evt.clientY / zoom) - startY;
            const rect = panel.getBoundingClientRect();
            const minLeft = 8;
            const minTop = 64;
            const maxLeft = Math.max(minLeft, (window.innerWidth - rect.width - 8) / zoom);
            const maxTop = Math.max(minTop, (window.innerHeight - rect.height - 8) / zoom);

            panel.style.left = Math.min(Math.max(startLeft + dx, minLeft), maxLeft) + 'px';
            panel.style.top = Math.min(Math.max(startTop + dy, minTop), maxTop) + 'px';
        } else if (isResizing && body) {
            const zoom = parseFloat(document.body && document.body.style && document.body.style.zoom) || 1;
            const dy = (evt.clientY / zoom) - startY;
            const panelTop = panel.getBoundingClientRect().top / zoom;
            const headerH = header.getBoundingClientRect().height / zoom;
            const handleH = resizeHandle ? (resizeHandle.getBoundingClientRect().height / zoom) : 0;
            const maxBodyHeight = Math.max(60, (window.innerHeight / zoom) - panelTop - headerH - handleH - 10);
            const newHeight = Math.min(Math.max(startBodyHeight + dy, 60), maxBodyHeight);
            body.style.height = newHeight + 'px';
        }
    });

    window.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            panel.classList.remove('dragging');
            if (state && state.graph) {
                state.graph.colorPanelPos = {
                    left: parseFloat(panel.style.left),
                    top: parseFloat(panel.style.top)
                };
                if (typeof opener !== 'undefined' && opener && typeof opener.saveSettings === 'function') {
                    opener.saveSettings();
                }
            }
        } else if (isResizing && body) {
            isResizing = false;
            panel.classList.remove('dragging');
            if (state && state.graph) {
                state.graph.colorPanelHeight = parseFloat(body.style.height);
                if (typeof opener !== 'undefined' && opener && typeof opener.saveSettings === 'function') {
                    opener.saveSettings();
                }
            }
        }
    });

    window.addEventListener('resize', clampRightInsertToViewport);
}

// Cross-window helpers used by app.js (works in both NW.js and Electron)
window.togglePinForHash = function(hash) {
    if (!hash) return;
    const div = document.getElementById(hash);
    if (div && div.firstElementChild && div.firstElementChild.firstElementChild) {
        div.firstElementChild.firstElementChild.click();
    }
};

window.selectCommitByHash = function(hash, prevSelectedId) {
    if (hash) {
        const div = document.getElementById(hash);
        if (div) {
            div.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
            if (div.firstElementChild) div.firstElementChild.click();
        }
    } else if (prevSelectedId) {
        const div = document.getElementById(prevSelectedId);
        if (div) div.classList.remove('selected');
    }
};

