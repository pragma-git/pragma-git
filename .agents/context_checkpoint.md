### 📋 Active Work & Uncommitted Changes
* **Shared Cross-Platform CSS Theme (`color_styles.css`, `style.css`, `settings.css`, `slider_switch.css`, `settings.html`, `masOnboarding.html`)**:
  - Added `--font-family` (`system-ui` stack), `color-scheme: light` / `dark`, and shared `--accent`, `--button-*`, `--card-*`, `--input-border`, and `--focus-ring` tokens in `color_styles.css`.
  - Added shared rounded `button`, `button.primary`, `.card`, and accent focus-ring styles; replaced `Arial` in `color_styles.css` and `style.css`.
  - Fixed missing `px` units in `settings.css` and `slider_switch.css`, removed stray `background-color: #444;` in `settings.html`, and scoped `settings.css` tab hover to `.tab-button:not(.active):hover` / `.tab-button-small:not(.active):hover`.
  - Cleaned up `.remoteURL textarea` in `settings.html` (kept `resize: vertical`, set `height: 31px` to peek the top of wrapped row 2, `min-height: 26px`, `line-height: 18px`, `scrollbar-width: none`, and subtle `::-webkit-resizer` diagonal grip), capped `.repoGroupCol` width from `17%` to `135px` so extra window width goes to `.remoteURL`, and restored `line-height: 1` + `scrollbar-width: thin` on `textarea` in `color_styles.css`.
  - Aligned `masOnboarding.html` with shared `color_styles.css` tokens (`--body-background`, `--body-text`, `--card-*`, `button.primary`) instead of hardcoded hex / undefined variables.
  - Next step: visually test light and dark modes in Main, Settings, and MAS Onboarding (`PRAGMA_TEST_MAS_ONBOARDING=1 npm run start:electron`), including checking any buttons that look overly padded in compact tables.
* **Electron / MAS Testing**:
  - Remaining: test the built-in SSH terminal in Electron/MAS and check `spawn('open', [folder, '-a', 'Terminal.app'])` for local repos under MAS App Sandbox.

---

### 🐛 Open Bugs & Blockers
* **MAS `git-credential-osxkeychain` bundling (uncommitted)**:
  - Updated `make_binaries/build-electron` (`ensure_mas_git_for_arch`) to build and install `contrib/credential/osxkeychain/git-credential-osxkeychain` into `libexec/git-core/` using the same `git_make_flags` (`NO_GETTEXT=1`, `NO_HOMEBREW=1`, etc.) as the main git build, check `otool -L` on both binaries, and require `git-credential-osxkeychain` before skipping a cached git build.
  - Updated `app.js` `multiPlatformExecSync()` on macOS to inject `resolveBundledGitToolchain()` (`PATH`, `GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`) and `configFilePath()` to write `pragma-git-config-mas` with `credential.helper = osxkeychain` when `process.mas` is true.
  - Logged errors in `lib/pragma-credentials-lib.js` `getCredential()` catch block.
  - Next step: re-run `./make_binaries/build-electron --mas-dev --arm64` (with network access) and test credentials in System Info.
