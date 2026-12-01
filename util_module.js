// Methods common to more than one .js-file, in Pragma-git project

const myModule = {}

var fs = require('fs');

// String tests
myModule.isEmptyString = function( str) { 
    // True if string is: '', contains only spaces, undefined, or null
    // False is string contains non-empty characters
    if (str === undefined || str === "" | str === null ) {
        return true;
    }
    if (str.trim() === ''){
      return true;
    }
    return false;
}


// Work on array with fields
myModule.cleanDuplicates = function ( myArray, objectField ){ 
    // Removes all elements in "myArray"  where the field "objectField" are duplicates
    //
    // So if objectField = 'localFolder' the duplicates in this kind of array are removed :
    // cleanDuplicates( [ {localFolder: "/Users/jan/Desktop/TEMP/Test-git"}, {localFolder: "/Users/jan/Desktop/TEMP/Test-git"}], 'localFolder' );
    // returns [ {localFolder: "/Users/jan/Desktop/TEMP/Test-git"}]
    
    // Display the list of array objects 
    console.log(myArray); 

    // Declare a new array 
    let newArray = []; 
      
    // Declare an empty object 
    let uniqueObject = {}; 
      
    // Loop for the array elements 
    for (let i in myArray) { 

        // Extract the title 
        objTitle = myArray[i][objectField]; 

        // Use the title as the index 
        uniqueObject[objTitle] = myArray[i]; 
    } 
      
    // Loop to push unique object into array 
    for (i in uniqueObject) { 
        newArray.push(uniqueObject[i]); 
    } 
      
    // Display the unique objects 
    console.log(newArray); 



    return newArray;
}
myModule.findObjectIndex = function ( myArray, objectField, stringToFind ){ 
    
    var foundIndex; //last found index
    // Loop for the array elements 
    for (let i in myArray) { 
        
        if ( myArray[i][objectField] == undefined){
            continue
        }

        if (stringToFind === myArray[i][objectField]){
            foundIndex = i;
        }
    } 
    
    return Number(foundIndex);
}
myModule.findObjectIndexStartsWith = function ( myArray, objectField, stringToFind ){ 
    
    var foundIndex; //last found index
    // Loop for the array elements 
    for (let i in myArray) { 
        
        if ( myArray[i][objectField] == undefined){
            continue
        }

        if (myArray[i][objectField].startsWith( stringToFind)){
            foundIndex = i;
        }
    } 
    
    return Number(foundIndex);
}

myModule.findOAllbjectsIndexStartsWith = function ( myArray, objectField, stringToFind ){ 
    
    var foundIndeces = []; //last found index
    // Loop for the array elements 
    for (let i in myArray) { 
        
        if ( myArray[i][objectField] == undefined){
            continue
        }

        if  (myArray[i][objectField].startsWith( stringToFind)){
            foundIndeces.push(Number(i));
        }
    } 
    
    return foundIndeces;
}

// Parse string containing multiple key value pairs 
myModule.parseKeyValuePairsFromString = function (inputString) {
    const result = {};
    
    // Split the input string by line breaks
    const lines = inputString.split('\n');
    
    lines.forEach(line => {
        // Split each line by the first equal sign
        const key = line.split('=')[0];
        const value = line.split('=').slice(1).join('=')
        
        result[key] = value; 
    });
    
    return result;
}

// Branch name filtered by allowed chars
myModule.branchCharFilter = function ( string ){
    
     // Remove ^~?:*[\ 
    string = string.replace( /[\^\~\?\:\*\[]/g, ''); //   (Test:   'abc:^~?*\[:d'.replace( /[\^\~\?\:\*\[\\]/g, '')   // should give abcd )
    // Remove more
    string = string.replace(/[\x00-\x1F\x7F-\x9F]/g, ""); // Remove control characters
    string = string.replace( ' ', '_'); // Removing space
    string = string.replace( '..', '.'); // Removing consecutive dots@{
    string = string.replace( '@{', '@'); // Stop sequence @{
    
    return string;   
    
}

// True if hidden branch
myModule.isHiddenBranch = function( hiddenBranchNames, branchToCheck){
    // Checks if localBranchToCheck is listed in hiddenBranchNames
    if (hiddenBranchNames === undefined){
        return false
    }

    let result = false;
    for (let j = 0; j < hiddenBranchNames.length; j++) { // Loop all branches
        if  ( branchToCheck === hiddenBranchNames[j] ){
            result = true;
        }
    }
    return result;
}      




// Non-text (binary) file detection and OS default application launcher
myModule.isNonTextFile = function(filePathOrBuffer) {
    const { isBinaryFileSync } = require('isbinaryfile');
    try {
        if (!filePathOrBuffer) {
            return false;
        }
        if (Buffer.isBuffer(filePathOrBuffer)) {
            return filePathOrBuffer.length > 0 && isBinaryFileSync(filePathOrBuffer);
        }
        if (typeof filePathOrBuffer === 'string' && fs.existsSync(filePathOrBuffer)) {
            const stat = fs.statSync(filePathOrBuffer);
            if (!stat.isFile() || stat.size === 0) {
                return false;
            }
            return isBinaryFileSync(filePathOrBuffer);
        }
    } catch (err) {
        return false;
    }
    return false;
};

myModule.openInOsDefaultApp = function(filePath, guiShell) {
    const path = require('path');
    const { execFile } = require('child_process');
    const resolvedPath = path.resolve(filePath);

    return new Promise((resolve) => {
        if (process.platform === 'win32') {
            try {
                const ok = guiShell && typeof guiShell.openItem === 'function'
                    ? guiShell.openItem(resolvedPath)
                    : false;
                resolve({ opened: Boolean(ok) });
            } catch (err) {
                resolve({ opened: false, error: err });
            }
            return;
        }

        const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
        execFile(cmd, [resolvedPath], (err) => {
            if (err) {
                resolve({ opened: false, error: err });
            } else {
                resolve({ opened: true });
            }
        });
    });
};

// Export
module.exports = myModule 
