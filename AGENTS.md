<!-- 
Detta är en AI-guide (AGENTS.md) genererad för Pragma-git.
Den innehåller instruktioner för arkitektur, byggkommandon, tester och regler för AI-assistenter.
-->

## Agent Rules / AI Context
- AT THE START OF A SESSION (or after a chat clear), your very first action MUST be to read `.agents/context_checkpoint.md` to load the current workspace state. Do not make assumptions before reading this file.
- You MUST automatically update the context checkpoint file at `.agents/context_checkpoint.md` in the workspace at the end of each response, eller närhelst koden ändras, för att upprätthålla en källa till sanning för kodbasens kontext.
- **Keep Checkpoint Active-Only & Pruned:**
  - **No duplication of architecture:** Long-term architecture lives exclusively in `## Arkitektur` in `AGENTS.md` (no hard line cap — keep one concise bullet per subsystem as the repo grows). Do NOT duplicate architecture descriptions in `.agents/context_checkpoint.md`.
  - **Hard rule on staleness:** `.agents/context_checkpoint.md` must ONLY contain active/uncommitted work, open bugs/blockers, and next steps. Once a task or bug fix is completed and committed to Git, **delete** its entry instead of keeping a summary (`git log` is the history). Never keep historical bug logs, resolved investigations, or CI run IDs in the checkpoint.
  - **Soft size target:** Aim for `≤ 60 lines / < 4 KB` in `.agents/context_checkpoint.md`. If genuinely active work-in-progress exceeds this, keep the active context intact rather than silently truncating it, and flag it to be pruned once committed.
  - Actively prune stale entries during `/compact` or when switching tasks.
- **Architecture Updates in AGENTS.md:** Närhelst en större komponent, subsystem eller arkitekturmönster läggs till, refaktoreras eller avvecklas (t.ex. byte från WSL till `ssh2`-pool, nya testramverk eller centrala moduler), MÅSTE agenten i samma tur uppdatera avsnittet `## Arkitektur` i `AGENTS.md` så att arkitekturbeskrivningen alltid förblir uppdaterad och fullständig.
- **Git Commits:** The agent MUST NEVER run `git commit` on its own. Always prepare, edit, and test changes in the working tree, and wait for the user to explicitly request a commit or ask for a commit message.
- **Atomic Commits with Documentation:** When modifying code or tests together with `.agents/context_checkpoint.md` or any other documentation, ALWAYS stage both the code/test changes and the documentation together for the commit. Never make separate standalone commits for context checkpoint/documentation updates unless only documentation was changed.

Checkpoint-filen `.agents/context_checkpoint.md` måste följa denna slimmade mall:

```markdown
### 📋 Active Work & Uncommitted Changes
* **Task Description**: Current state, modified files, next concrete step.

---

### 🐛 Open Bugs & Blockers
* **Bug**: Active issue and current status. (Delete once fixed and committed.)
```
Se till att redigera/uppdatera `.agents/context_checkpoint.md` med filredigeringsverktygen närhelst ändringar görs under sessionen.

---

## Arkitektur
* **Runtime**: NW.js (`0.100.1`) som kombinerar Chromium och Node.js för skrivbordsmiljö, med parallell Electron-kompatibilitet via delad entrypoint (`main.js`) och isolerat kompatibilitetslager i `electron/` (`electron/electron-main.js`, `electron/nw-compat.js`).
* **Huvudfönster**: `app.html` och `app.js` utgör appens huvudgränssnitt och orkestrerar Git-operationer, dialoger och vyer.
* **Git Wrapper & Proxy (`lib/simpleGitWithRetry.js`)**: Central proxywrapper för `simple-git` som hanterar retry-logik vid fillås, normaliserar CommonJS-anrop för v4, injicerar säkerhetsflaggor (`allowEnvironment`, `unsafe.*`), och kopplar `ssh://`-repon direkt in-process till `ssh_folder/ssh-connection-pool.js` utan externa barnprocesser.
* **Filurval & Modifierade filer**: `listChanged.html` och `listChanged.js` hanterar presentation och val av ändrade/uncommitted filer för commits.
* **Inställningsfönster**: `settings.html` och `settings.js` tillhandahåller konfiguration för Repository, Branch, Software, System Info, SSH-inställningar och Kloning.
* **Diff & Merge Engine**: `merge/pragma-merge.js`, `merge/pragma-merge_iframe.html` och `pragma-merge` sköter 2-vägs/3-vägs interaktiv diff och merge mot lokala och virtuella remote SSH-filer.
* **SSH Connection Pool & Folder Integration**: `ssh_folder/ssh-connection-pool.js` tillhandahåller en plattformsoberoende, persistent `ssh2`-anslutningspool (SSH + SFTP-multiplexing samt interaktiva PTY-shell via `openShell()` på macOS, Linux och Windows utan WSL-beroende, med `~/.ssh/config`-stöd via `ssh-config`, ren JS ED25519-nyckelgenerering och nyckeldistribution). `ssh_folder/ssh-folder-lib.js` exponerar fil-/mappoperationer (`fs_existsSync`, `fs_mkdir`, `sshGet`, `sshPut`, `sshPutSimple`, `sshLs`, `sshTestLogin`) samt Git Bash-upplösning på Windows.
* **Built-in SSH Terminal**: `sshTerminal.html` och `sshTerminal.js` tillhandahåller en inbyggd, macOS Terminal-inspirerad SSH-terminal (ren JS via `@xterm/xterm` + `@xterm/addon-fit` kopplad till `ssh-connection-pool.js` `openShell()`, med ANSI-färger, ljust/mörkt tema och automatisk `cd` till repo-mappen) som fungerar i både Electron/MAS-sandlådan och NW.js utan `osascript` eller `node-pty`.
* **MAS Onboarding & Security-Scoped Bookmarks**: `masOnboarding.html` och `masOnboarding.js` samt IPC-hanterare i `electron/electron-main.js` hanterar ihållande macOS App Sandbox-mappbehörigheter (`securityScopedBookmarks` i `userData/mas-sandbox.json`) och valfri import av befintlig `settings.json` för `mas`/`mas-dev`-byggen.
* **Git Provider APIs**: `apis_github_and_others/` tillhandahåller abstraktionslager mot GitHub, GitLab och Bitbucket REST APIs med commit CI-statusfrågor och persistent 2-stegs cache.
* **Automatiserade tester (Headless/CLI)**: `automated-tests/` innehåller master-testkörningssviten `_run_tests` med 7 icke-GUI-kategorier (SSH, Utils, Git Client, Credentials, Git Configs, APIs, App Function Calls) samt efemära SSH-testservrar (`ssh_test_server.sh` med OpenSSH på macOS/Linux och `ssh_test_server.js` med `ssh2.Server` + Git Bash på Windows).
* **UI Test Framework**: `automated-tests/ui/` orkestrerar end-to-end och interaktiva UI-tester via Chrome DevTools Protocol (CDP), isolerade testmiljöer (`ui_fixtures.js`), deklarativa scenarier (`scenarios/`) och steg-för-steg körning (`run_ui_tests.js`).
* **Byggsystem (`make_binaries/`)**:
  - `make_binaries/build`: Master-skript för att bygga och paketera binärer för macOS (Intel x64 och Apple Silicon arm64), Linux och Windows.
  - `make_binaries/scripts/sign_app.sh`: Inside-out kodsignering av NW.js `.app`-bunt, inklusive dynamiska bibliotek (`.dylib`), infödda Node-moduler (`.node`), hjälparappar (`Helper.app` utan föräldra-entitlements) och slutligen `nwjs Framework` och huvudexekverbara filen med entitlements.
  - `make_binaries/scripts/build_dmg.sh`: Skapar anpassade macOS DMG-installationsfiler via `create-dmg` och loggar processen.
  - `make_binaries/scripts/notarize_app.sh`: Hanterar Apple-notarisering via `xcrun notarytool` och häftning (`stapler`).

---

## Byggkommandon
- **Utvecklingsläge (Starta lokalt):** `npm start`
- **Bygg Mac-installationsfiler:**
  ```bash
  cd make_binaries && ./build
  ```
  *(Eller kör selektivt för Intel/ARM enligt menyvalen i `build`).*

---

## UI Test Framework Architecture & Guidelines
All UI tests live in `automated-tests/ui/` (CDP against live NW.js). Before creating or editing UI test scenarios, read [`automated-tests/ui/README.md`](automated-tests/ui/README.md) for directory roles, YAML schema, supported actions, template variables, and mandatory `assert_git_tree_match` rules.

---

## Agent Tool & Sandbox Rules (CRITICAL)
- **Use Native Tools First:** Använd ALDRIG `run_command` med bash-verktyg som `cat`, `grep`, `ls`, eller `sed` för att läsa/söka i filer. Använd ALLTID de inbyggda verktygen `view_file`, `grep_search` och `list_dir`.
- **Sandbox Default:** När `run_command` måste användas (t.ex. för `git`), sätt ALLTID `BypassSandbox: false`. Sandlådan har redan full läs/skriv-åtkomst till arbetsytan.
- **När BypassSandbox behövs:** Endast kommandon som kräver macOS Keychain-åtkomst (t.ex. kodsignering med `codesign`) eller Apple-notarisering (`xcrun notarytool`) ska köras med `BypassSandbox: true`. Målet är att minimera antalet säkerhetsprompter för användaren.
- **Skapa inte temporära filer i `/tmp`:** Använd agentens interna scratch-kataloger vid behov.
