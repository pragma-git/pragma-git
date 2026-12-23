### 🛠️ Tech Stack
* **Runtime & Framework**: NW.js (`0.100.1`) med Chromium och Node.js
* **Core Libraries**: `simple-git` (^4.0.2), `ssh2`, `ssh-config`, `@hackolade/keytar`, `chokidar`, `diff-match-patch`, `@toast-ui/editor`
* **Packaging & Signing**: `create-dmg`, macOS `codesign`, Apple `notarytool` / `stapler`
* **Coding Standard**: Always write code comments, documentation, and variable/function names in **American English**.

---

### 🏛️ Architecture & Files
* **Git Wrapper & In-Process SSH Executor (`lib/simpleGitWithRetry.js`)**: Proxy wrapper for `simple-git` providing retry logic on lock collisions and zero-subprocess in-process execution of `ssh://` repositories via `ssh_folder/ssh-connection-pool.js`.
* **SSH2 Connection Pool (`ssh_folder/ssh-connection-pool.js`)**: Persistent Node.js `ssh2` + SFTP connection pool (`global.__pragmaSshPool`) providing channel multiplexing across macOS, Linux, and Windows without WSL. Handles `~/.ssh/config` parsing, pure-JS ED25519 key generation, and remote `pragma-merge` / `GIT_ASKPASS` relay.
* **SSH Folder Integration (`ssh_folder/ssh-folder-lib.js`)**: Cross-platform SSH file/folder helpers (`fs_existsSync`, `fs_mkdir`, `sshGet`, `sshPut`, `sshLs`, `sshTestLogin`, `generateLocalSshKey`). On Windows, uses Git Bash executable detection and native `cmd.exe /k ssh ...` for interactive terminal sessions.
* **SSH Server File Browser (`sshFileBrowser.html`, `sshFileBrowser.js`)**: Remote file browser with folder navigation, `sshGet`/`sshPut` auto-sync via `chokidar` for external editors, and awareness of built-in `pragma-merge` editor.
* **Diff & Merge Engine (`merge/pragma-merge.js`, `merge/pragma-merge.html`, `pragma-merge`)**: Built-in 2-way/3-way diff/merge tool supporting local and remote SSH files.
* **Settings, .gitignore & .gitattributes Editors (`settings.html`, `settings.js`, `edit_ignore.html`, `edit_attributes.html`, `lib/gitattributesHelper.js`)**: Repository/Branch/Software configuration and remote/local `.gitignore` and `.gitattributes` (Git LFS) editing via `sshGet`/`sshPut` and in-process `simpleGit`.
* **Application Core & State (`app.html`, `app.js`)**: Main window, event loop, repository status polling, and state management.
* **Testing Suites (`automated-tests/`)**: Non-GUI tests (`automated-tests/non_gui/`) with ephemeral SSH servers (`ssh_test_server.sh`, `ssh_test_server.js`) and CDP-based UI tests (`automated-tests/ui/`).

---

### 📋 Current Status & Tasks
* **Settings `Attributes (LFS)` (.gitattributes) Tab & Editor**:
  - Reordered Settings Repository tool tabs in `settings.html`, `settings.css`, and `HELP/Settings.html` into two visually separated rounded tab groups (`Software (this repo)` → `Clone` → `Add Repo` → `Remote`, then spaced muted-grey `Pro:` label + `Ignore` → `Attributes (LFS)`).
  - Added `#gitAttributesDiv` (`Attributes (LFS)` tab) with `.gitattributes` preview (`#gitattributesText`), Git LFS status summary (`#gitattributesLfsStatus`), and `openGitattributesEditor()` in `settings.js` (with `isRepoLfsEnabledAsync()` / `sshLfsStatusCache` supporting both local and SSH repos in the Repository table LFS badge and System Info, plus comment-safe `hasLfsRule()`).
  - Created `lib/gitattributesHelper.js`, `fs_getFileSizes()` in `ssh_folder/ssh-folder-lib.js` (`getFileSizes()` via multiplexed SFTP in `ssh_folder/ssh-connection-pool.js`), and `edit_attributes.html` (window registered in `app.js` as `gitattributes_win` / `localState.gitattributesWindow`) with quick-add rule presets (`lfs`, `binary`, `text-auto`, `text-lf`, `text-crlf`, `export-ignore`), debounced local/SSH save & live `git check-attr -a` + `git lfs ls-files` preview, large non-LFS file shortcuts (local & SSH), `Renormalize` (`git add --renormalize .`), and `Reset`.
  - Added `#top-titlebar-lfs-badge` in `app.html`, `style.css`, and `app.js` (`updateLfsBadge()`, `clicked-lfs-badge`, synced from `settings.js`), showing the `LFS` pill (with amber warning if `git-lfs` is missing) for the active local or SSH repo, and tracking `repo.lfsPullNeeded` to automatically run `git lfs install --local` + `git lfs pull` when `git-lfs` transitions from missing to installed.
  - Added `Size` column in `listChanged.html` / `listChanged.js` (`fs_getFileSizes()` in working-tree mode for local & SSH, `git ls-tree -l` via `parseLsTreeEntries()` + `parseLfsPointerSize()` for LFS pointers in History mode, and unified `(lfs)` link threshold).
  - Updated `listChanged.js` (`lfsTrackLink`) to close `Git-attributes Editor` if open and refresh Settings' `.gitattributes` preview/LFS badge; added `HELP/Git-attributes Editor.html` (novice-friendly breakdown of patterns, flag forms `flag`/`-flag`/`flag=value`/`!flag`, dedicated **Git LFS** section explaining `filter=lfs diff=lfs merge=lfs -text` and how remotes handle LFS files, **Other things you may want to do** with per-flag breakdowns of `binary`, `text eol=lf`/`crlf`, `-diff`, `export-ignore`, and **Renormalize**) and `automated-tests/non_gui/app_function_calls/test_07_gitattributes_editor.js` (7/7 app function suites passing).
* **Repository Alias & Rename**:
  - Added `repoState.alias` (defaulting to `''` via `setting(repoStateIn.alias, '')` for backward compatibility with old settings files) and `getRepoDisplayName()` / `refreshRepoDisplayNames()` in `app.js`.
  - Updated `app.js` titlebar (`_setMode`) and repo/recent-repos menus to display the alias instead of the folder basename when set.
  - Added a `⋮` dropdown menu in the Settings Repository table (`settings.html` / `settings.js`) with **Set alias...**, **Clear alias**, **Rename Repo** (renames local repo folder, updates `state.repos[i].localFolder`, and renames `.Pragma-git/Notes/<name>.md` if present), and **Forget Repo** (replacing the standalone Forget button), using `#repoInputDialog` and `displayAlert()` instead of browser `prompt`/`alert`.
* **Git LFS Badge & System Info**:
  - Added a right-aligned `LFS` column (`th.lfsCol`, `td.lfsCol`) left of `Group` in `settings.html` and `settings.js` (`isRepoLfsEnabled()`, `isGitLfsInstalled()`, `showGitLfsMissingDialog()`, `generateRepoTable()`), rendering a CI-badge-styled SVG `LFS` pill when `.gitattributes` contains `filter=lfs` (with an amber `.lfs-badge-warning` state and OS-specific install dialog if `git-lfs` is missing).
  - Added `Git LFS (repo)` to `updateProjectFolderInfo()` and `Git LFS version` (`#gitLfsVersion`) under `Git version` in `settings.html` / `settings.js`.
  - Added `checkMissingGitLfsForCurrentRepo()` in `app.js` (`_setMode`) to warn once per session per repo when the active repository uses Git LFS but `git-lfs` is not installed, and added a 50 MB non-LFS warning dialog (`#largeFileWarningDialog` in `listChanged.html` / `app.html`, `checkLargeFilesWithoutLfs` in `listChanged.js`, `checkLargeFilesWithoutLfsInRepo` in `app.js` `store()`) with a persistent per-repo `ignoreLargeFileWarning` option.
* **CI Rerun (`!`) Badge & Tooltip Fix**:
  - Added `unacquiredCount` to `ci-status` and `rerunCI(commitSha)` in `apis_github_and_others/github.com.js` (`POST /actions/runs/<id>/rerun-failed-jobs`), treating `cancelled` separately from `failure`/`timed_out` so partial passes show a wavy `CI` box + `!`.
  - Added `#top-titlebar-ci-rerun` (`!`) in `app.html`, `style.css`, and `app.js` (`updateCiBadge`, `clicked-ci-rerun` with `lastRenderedCiKey` no-flicker guard, instant `pending` feedback before `rerunCI` with 4s delayed re-query, and clearing `localState.ciStatus = null` in `push()` so `queryCommitCiStatus(true)` does not hide the `pending` badge while fetching), and added `lastRenderedCiKey: ''` to `sandbox` in `automated-tests/non_gui/app_function_calls/test_03_ci_cache.js`.
  - Fixed generic tooltip balloon sizing in `lib/css-tooltip.css` by setting `font-size: var(--tooltip_font_size); font-weight: normal; font-style: normal; line-height: normal;` directly on `[data-tooltip]:before` so balloons never inherit `line-height` / `font-weight` / `font-size` from their host elements.
* **Settings Group Filter & Current Repo**:
  - Updated `settings.js` (`generateRepoTable`, `filterRepoTableByGroup`, `repoRadiobuttonChanged`, `updateRepoGroup`) so the currently selected repository (`selectedRepoRow`) remains visible and is pinned to the top of `#settingsTableBody` when it does not match the active group filter, and re-applies the filter when switching the current repository so the previous one is hidden if it does not match.
* **Recent Repos Menu**:
  - Updated `getRecentRepoIndices()` in `app.js` to exclude the currently active repo (`state.repoNumber`) so the previous repo appears at the top (`(No recent repos)` is shown when empty).
* **Chromium Background Networking Disabled**:
  - Updated `package.json` `chromium-args` with `--disable-background-networking --disable-component-update --disable-sync --metrics-recording-only --no-pings` to prevent NW.js Chromium "call home" traffic.
* **UI Test & App Pull Robustness Fixes**:
  - Updated `app.js` (`clicked-pull-button`) to `await gitPull()` before refreshing Graph/ChangedList windows, avoiding concurrent git operations on Windows, and updated `push()` to also match `non-fast-forward` rejections so `#forcePushOrPullPushDialog` opens even with `--porcelain` output.
  - Updated `app.js` (`_setMode` and `clicked-push-button`) to hide `#top-titlebar-pull-icon` when `ahead === 1 && behind === 1 && await isAmendCommit()`, and to fall back to normal push (`forcePush = false`) if `postFetchStatus.behind > 1` after `gitFetch()` so `#forcePushOrPullPushDialog` prompts before overwriting new remote commits.
  - Updated `automated-tests/ui/lib/cdp_client.js` (`waitForSelector`, `isVisible`, added `waitForVisible`, and pinned evaluated promises in `eval` on `window.__cdpPendingPromises` to prevent V8/NW.js `Promise was collected` errors) so elements inside closed `<dialog>` elements are not treated as present/clickable.
  - Updated `automated-tests/ui/lib/run_ui_tests.js` so `assert_text` uses `waitForText` (waiting for dialogs/elements to open and populate) and added `wait_for_visible`.
  - Updated `automated-tests/ui/lib/ui_fixtures.js` (`teardown`) to kill the full NW.js process tree on Windows via `taskkill /PID ... /T /F`.
  - Replaced hardcoded `wait` sleeps in `test_02_pull_uncommitted_warning.yaml` and `test_03_merge_upstream.yaml` with deterministic polling, and increased step 15 timeout in `test_03_merge_upstream.yaml` to 40s with diagnostic error details for loaded Windows CI runners.
* **CI Robustness Fixes**:
  - Updated `automated-tests/non_gui/app_function_calls/test_06_ssh_file_browser_editor_awareness.js` to mock `util` (`isNonTextFile`, `openInOsDefaultApp`) and `gui` in `browserSandbox` after `sshFileBrowser.js` began using `util_module`.
  - Added `generateValidatedEd25519KeyPair()` in `ssh_folder/ssh-connection-pool.js` (reused in `automated-tests/ssh_test_server.js`) to validate generated ED25519 keys with `ssh2Utils.parseKey()` and retry on intermittent `ssh2` `Malformed OpenSSH private key` output.
  - Updated `.github/workflows/rerun_unacquired.yml` to automatically rerun failed/cancelled CI jobs when all failures are unacquired hosted runners (`steps | length == 0`, and for `cancelled` jobs, verifying the `"The job was not acquired by Runner"` annotation, capped at `run_attempt < 3`).
  - Updated `apis_github_and_others/github.com.js` (and `automated-tests/non_gui/apis/test_04_ci_status.js`) so GitHub CI status links select `failRun || pendingRun || successRun || firstRun` and strip `/job/<id>` and `/attempts/<id>` to open the full workflow run overview across all OSes.
  - Updated `automated-tests/non_gui/app_function_calls/test_02_history_message.js` for the date-free `formatHistoryMessage` output, added `setAttribute`/`removeAttribute`/`textContent` to the `getElementById` fallback mock in `test_04_draft_message.js` for `#messageBadge`, and made the `git.ecmwf.int` Bitbucket check in `automated-tests/non_gui/apis/test_05_live_ci_status.js` (5.9) non-fatal when the external host returns 403.
* **OS Default App First (with Editor Fallback) for Non-Text Files**:
  - Added shared `isNonTextFile` and `openInOsDefaultApp` helpers in `util_module.js` (using `isbinaryfile`, treating 0-byte files as text).
  - Updated `sshFileBrowser.js` / `sshFileBrowser.html`: non-text files open in the OS default app first (with fallback to configured editor) while keeping `chokidar` auto-sync active in **Open Files** so saved edits sync back to the SSH server.
  - Updated `listChanged.js` & `listChanged.html`: `(edit)` and historical `(view)` open non-text files in the OS default app first (extracting raw historical bytes to a temp file), and modified binary files in both working tree and History mode (local and SSH via `git diff --numstat`) display `(view*)` alongside `(diff)` with a conditional `#viewFootnote`, tooltip, and `Shift+click` support to open the previous (`HEAD` / `commit^` / pinned) version.
  - Updated `HELP/SSH File Browser.html` and `HELP/Modified Files.html`.
* **SSH File Browser UI Streamlined & Help Updated**:
  - Resized default window dimensions to 650x720 in `app.js`, streamlined `..` parent row and open-files layout, and updated `HELP/SSH File Browser.html`.
  - Adjusted `.folder-img-icon` (18×18px, warm amber/gold filter) and `.file-svg-icon` (11.5×16px, cool slate-blue paper SVG) in `sshFileBrowser.html` / `sshFileBrowser.js` for balanced height and cross-OS light/dark visual distinction.
* **Commit Message Placeholder & Floating Badge**:
  - Added `font-style: italic;` to `.message::placeholder` and `.message-badge` styling in `style.css`, plus `#messageBadge` in the titlebar in `app.html` and updated `about.html` mockup placeholder.
  - Updated `app.js` (`_setMode`, `stash`, `formatHistoryMessage`, `writeTextOutput`) to show full commit messages without `"Last commit :"` or date/time rows inside the text, displaying the centered `HH:MM (YYYY-MM-DD)` pill in History mode only.
* **Help Pages Styling**:
  - Created shared `HELP/help_common.css` (with explicit `.help-doc table` `font-size`/`line-height`/`color` inheritance for Quirks Mode `TEMPLATE_help.html`) and restyled all one-page help windows (`Credentials.html`, `Detached HEAD.html`, `Git-ignore Editor.html`, `Graph.html`, `Local Branch Behind.html`, `Merge Window.html`, `Modified Files.html`, `Notes.html`, `Remote Provider.html`, `Resolve Conflicts.html`, `SSH Connection.html`, `SSH File Browser.html`, `Stored Detached HEAD.html`) using `about.html`-inspired full-width section cards, clean system typography, and light/dark support.
  - Restyled `HELP/Settings.html` with an `about.html`-inspired sidebar navigation, one `.help-card` per tab section (**Overview**, **Repository**, **Branch**, **Software**, **System Info**), and nested `.help-subcard` / `.help-col-card` blocks for Repository table columns and Repository tools. Removed the filter bar from both `HELP/Settings.html` and `about.html`.
  - Added `openHelp(file)` and `.full-help-link` buttons in `about.html` linking feature cards (`topic-ci`, `topic-notes`, `topic-merge`, `topic-folder`, `topic-modified`, `topic-graph`, `topic-settings`) directly to their standalone `HELP/*.html` pages.

---

### 🐛 Open / Historical Bugs
* **Historical: Too many authentication failures in deployPublicKey**: When a user had multiple SSH keys in `~/.ssh`, `deployPublicKey` exhausted the remote server's `MaxAuthTries` before reaching password fallback. Fixed by capping candidate keys to 3 in `deployPublicKey`.
* **Historical: CI Flakiness on Gitea/HTTPS Network Blips**: Tests 2.4 and 2.5 failed intermittently on Windows runners when public third-party endpoints hung or threw transient network resets. Added timeouts, retries, and skip handling.
* **Historical: Handshake Timeouts on Loaded CI VMs**: macOS runner triggered `Timed out while waiting for handshake` in `ssh/test_07_ssh_key_generation.js`. Increased handshake and connection timeout to 10000ms.
* **Historical: Upstream Merge Draft Message Overwrite**: Fixed race condition in `_setMode('CHANGED_FILES')` erasing commit message during automated merge updates.
