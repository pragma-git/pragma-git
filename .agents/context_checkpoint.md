### 📋 Active Work & Uncommitted Changes
* **MAS Dev Build & Signing (`make_binaries/build-electron`, `electron/electron-builder.yml`, `.gitignore`)**:
  - Uncommitted changes adding `--mas-dev` (auto-detecting gitignored `*.provisionprofile` in `make_binaries/assets-mac/appstore-build/` or `--provisioning-profile` / `MAS_PROVISIONING_PROFILE` for local development-signed App Sandbox testing using `Apple Development`).
  - Fixed `--mas` signing in `make_binaries/build-electron` so `DEV_ID_CERT` is no longer exported as `CSC_NAME` for MAS builds.
* **CI Badge Fallback Text (`app.html`)**:
  - Removed literal `CI` fallback text inside `#top-titlebar-ci-badge` so it cannot display as raised plain text before `updateCiBadge()` injects the SVG.
* **MAS Onboarding & Security-Scoped Bookmarks (`entitlements.mas.plist`, `electron/electron-main.js`, `electron/nw-compat.js`, `masOnboarding.html`, `masOnboarding.js`, `settings.html`, `settings.js`)**:
  - Added `com.apple.security.files.bookmarks.app-scope` to `entitlements.mas.plist`.
  - Implemented persistent security-scoped bookmark storage (`userData/mas-sandbox.json`), startup restore (`restoreMasBookmarks()`), shutdown release (`releaseMasBookmarks()`), `settings.json` import, uncovered repo folder detection, and auto-open of `masOnboarding.html` on MAS startup whenever no folders are granted.
  - Removed the `dismissed` toggle/flag from `masOnboarding.html`, `masOnboarding.js`, and `electron/electron-main.js` (uncommitted).
  - Updated `DEFAULT` empty-state placeholder in `app.js` under `process.mas` to drop the misleading drag-and-drop instruction (uncommitted).
  - Moved `#masFolderAccessRow` to the top of the **Software** tab in `settings.html` under a **Folder Access (Mac App Store)** heading (uncommitted).
  - Updated `nw-compat.js` `<input type="file" nwdirectory>` under `process.mas` to use async `dialog.showOpenDialog({ securityScopedBookmarks: true })` and save bookmarks via IPC.
  - Added MAS-only `Folder Access & Import Settings...` button in `settings.html` / `settings.js`.
  - Fixed `gitReadConfigKey()` (`settings.js:1844`) to normalize leading dashes from `scope` and guard against `undefined` `output`; updated `'--local'` → `'local'` call sites at lines 1306 and 3886.
  - Added **2. Add a Repository** card in `masOnboarding.html` / `masOnboarding.js` with a vertical 2-column 3-step flow chart ("Now we will learn how to add a repository:" with icon/button pills `Settings` → `Add Repo` → `Get Folder` / `Add` on the left and short descriptions on the right; step 2 says *"Under the **Repository** tab, in the **Tools** section, select the **Add Repo** tab."*) and a single **Add Repository** button that launches the red spotlight tour (`mas-guide-add-repo`).
  - Collapsed the optional **Import existing settings** section into a subtle `<details id="import-details" class="optional-card">` disclosure in `masOnboarding.html` (auto-expanded by `renderUncovered()` in `masOnboarding.js` if any local repos still need folder permission).
  - Implemented live flow-chart tracking + 3-step spotlight tour in `electron/electron-main.js` (`buildSpotlightScript()`, `waitForSettingsWindow()`, `sendMasTourStep()`, and `mas-tour-user-step` click tracker injected into `main_win` / `settingsWindowId`): Step 1 (`directOutline: true` + `waitForTargetClick: true` on `#bottom-titlebar-settings-icon`) and Step 2 (`waitForTargetClick: true` on `#addTab`, quietly ensuring `Repository` tab is active first) stay highlighted until clicked; Step 3 is only marked `done` when `#addRepoButton` or `#addServerRepoButton` is clicked (not on `Get Folder` or spotlight dismissal); closing Settings resets all 3 flow-chart steps to unfilled.
  - Updated `electron/electron-main.js` auto-open to use `did-finish-load`, also trigger when `getConfiguredRepoCount() === 0`, and support test-driving without `--mas-dev` via `PRAGMA_TEST_MAS_ONBOARDING=1 npm run start:electron`.
  - Next step: test-drive with `PRAGMA_TEST_MAS_ONBOARDING=1 npm run start:electron`, then rebuild `--mas-dev` and verify bookmark persistence, `settings.json` import, and System Info git credentials.
* **Electron / MAS Testing**:
  - Remaining: test the built-in SSH terminal in Electron/MAS and check `spawn('open', [folder, '-a', 'Terminal.app'])` for local repos under MAS App Sandbox.

---

### 🐛 Open Bugs & Blockers
* **MAS `git-credential-osxkeychain` bundling (uncommitted)**:
  - Updated `make_binaries/build-electron` (`ensure_mas_git_for_arch`) to build and install `contrib/credential/osxkeychain/git-credential-osxkeychain` into `libexec/git-core/` using the same `git_make_flags` (`NO_GETTEXT=1`, `NO_HOMEBREW=1`, etc.) as the main git build, check `otool -L` on both binaries, and require `git-credential-osxkeychain` before skipping a cached git build.
  - Updated `app.js` `multiPlatformExecSync()` on macOS to inject `resolveBundledGitToolchain()` (`PATH`, `GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`) and `configFilePath()` to write `pragma-git-config-mas` with `credential.helper = osxkeychain` when `process.mas` is true.
  - Logged errors in `lib/pragma-credentials-lib.js` `getCredential()` catch block.
  - Next step: re-run `./make_binaries/build-electron --mas-dev --arm64` (with network access) and test credentials in System Info.
