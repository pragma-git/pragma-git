### 📋 Active Work & Uncommitted Changes
* **Shared Cross-Platform CSS Theme (`color_styles.css`, `style.css`, `settings.css`, `slider_switch.css`, `settings.html`, `masOnboarding.html`)**:
  - Added `--font-family` (`system-ui` stack), `color-scheme: light` / `dark`, and shared `--accent`, `--button-*`, `--card-*`, `--input-border`, and `--focus-ring` tokens in `color_styles.css`.
  - Added shared rounded `button`, `button.primary`, `.card`, and accent focus-ring styles; replaced `Arial` in `color_styles.css` and `style.css`.
  - Fixed missing `px` units in `settings.css` and `slider_switch.css`, removed stray `background-color: #444;` in `settings.html`, and scoped `settings.css` tab hover to `.tab-button:not(.active):hover` / `.tab-button-small:not(.active):hover`.
  - Cleaned up `.remoteURL textarea` in `settings.html` (kept `resize: vertical`, set `height: 31px` to peek the top of wrapped row 2, `min-height: 26px`, `line-height: 18px`, `scrollbar-width: none`, and subtle `::-webkit-resizer` diagonal grip), capped `.repoGroupCol` width from `17%` to `135px` so extra window width goes to `.remoteURL`, restored `line-height: 1` on `textarea` in `color_styles.css`, and removed global `scrollbar-width: thin;` on `textarea` in favor of rounded transparent-track `#message::-webkit-scrollbar*` rules in `app.html` so vertical scrolling doesn't clip `#message`'s `border-radius: 6px`.
  - Aligned `masOnboarding.html` with shared `color_styles.css` tokens (`--body-background`, `--body-text`, `--card-*`, `button.primary`) instead of hardcoded hex / undefined variables.
  - Added selectable dark and light color scheme presets in `color_styles.css` (dark: `pragma-dark` `#454442`, `slate` `#2a2a2c`, `apple` `#1e1e1e`; light: `pragma-light` `#F5F5F5`, `paper` `#F6F3EC`, `apple-light` `#FFFFFF`). Unified `--middle-background`, `--titlebar-background`, and `--titlebar-unfocused-background` to `var(--body-background)` across all schemes. Wired `state.darkScheme` and `state.lightScheme` through `applyThemeClasses()` in `app.js` and added inline scheme dropdowns right after the Light mode and Dark mode radio buttons in `settings.html` / `settings.js`.
  - Added `display: none;` to `.top-titlebar-divider` and `.bottom-titlebar-divider` in `style.css`, set `--titlebar-unfocused-background: var(--body-background)` across all schemes in `color_styles.css`, and toggled `body.window-unfocused` in `app.js` `focusTitlebars()` with uniform `filter: brightness(0.90)` (dark) / `brightness(0.96)` (light) across titlebars and `#content` so unfocused dimming keeps header, middle, and footer seamless.
* **Electron / MAS Testing**:
  - Remaining: test the built-in SSH terminal in Electron/MAS and check `spawn('open', [folder, '-a', 'Terminal.app'])` for local repos under MAS App Sandbox.

---

### 🐛 Open Bugs & Blockers
* **MAS `git-credential-osxkeychain` bundling (uncommitted)**:
  - Updated `make_binaries/build-electron` (`ensure_mas_git_for_arch`) to build and install `contrib/credential/osxkeychain/git-credential-osxkeychain` into `libexec/git-core/` using the same `git_make_flags` (`NO_GETTEXT=1`, `NO_HOMEBREW=1`, etc.) as the main git build, check `otool -L` on both binaries, and require `git-credential-osxkeychain` before skipping a cached git build.
  - Updated `app.js` `multiPlatformExecSync()` on macOS to inject `resolveBundledGitToolchain()` (`PATH`, `GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`) and `configFilePath()` to write `pragma-git-config-mas` with `credential.helper = osxkeychain` when `process.mas` is true.
  - Logged errors in `lib/pragma-credentials-lib.js` `getCredential()` catch block.
  - Next step: re-run `./make_binaries/build-electron --mas-dev --arm64` (with network access) and test credentials in System Info.
