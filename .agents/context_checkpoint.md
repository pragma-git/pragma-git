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
  - Next step: rebuild `--mas-dev`, test folder permission persistence across restarts, `settings.json` import, and System Info git credentials.
* **Electron / MAS Testing**:
  - Remaining: test the built-in SSH terminal in Electron/MAS and check `spawn('open', [folder, '-a', 'Terminal.app'])` for local repos under MAS App Sandbox.

---

### 🐛 Open Bugs & Blockers
* **MAS `git-credential-osxkeychain` bundling (uncommitted)**:
  - Updated `make_binaries/build-electron` (`ensure_mas_git_for_arch`) to build and install `contrib/credential/osxkeychain/git-credential-osxkeychain` into `libexec/git-core/` using the same `git_make_flags` (`NO_GETTEXT=1`, `NO_HOMEBREW=1`, etc.) as the main git build, check `otool -L` on both binaries, and require `git-credential-osxkeychain` before skipping a cached git build.
  - Updated `app.js` `multiPlatformExecSync()` on macOS to inject `resolveBundledGitToolchain()` (`PATH`, `GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`) and `configFilePath()` to write `pragma-git-config-mas` with `credential.helper = osxkeychain` when `process.mas` is true.
  - Logged errors in `lib/pragma-credentials-lib.js` `getCredential()` catch block.
  - Next step: re-run `./make_binaries/build-electron --mas-dev --arm64` (with network access) and test credentials in System Info.
