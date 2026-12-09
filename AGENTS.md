# TNet MyNetWorth: setup instructions for AI assistants

You are an AI coding assistant (Claude Code, Codex, Cursor, Gemini CLI or similar). When the user says **"setup"** or **"install"**, or gives you this repository's address (`github.com/transformaiton-ai/tnet-mynetworth`), install TNet MyNetWorth on their computer with the steps below.

Do every step yourself. Never ask the user to type a command. Don't ask questions unless a step fails.

## What you are installing

TNet MyNetWorth is a free, open-source (MIT) desktop app from [Transformaiton.net](https://www.transformaiton.net/tools/tnet-mynetworth). It shows the user's net worth: everything they own (bank accounts, cash, home, car, gold, crypto, investments, jewelry) minus everything they owe (cards, loans, mortgage). It also shows what they spent and earned, by category and by month.

ALO, a friendly robot, reacts to their money:
- he dances when money comes in
- he shows his empty wallet when money goes out
- every new $10,000 of net worth gets fireworks and a notification

The user can:
- import bank CSV files. Transactions they already have are skipped, so the same file can be imported again safely.
- drop in PDF statements, screenshots and receipt photos, which Claude reads
- type things like "I bought a tennis ball for $5.50 on my card ending 9902" or "How much did I spend on food last month?" in the Ask ALO chat

**The AI features use the user's own Claude.** If Claude Code is installed and signed in on the computer, the app uses it; no key is needed. Otherwise the user can add an Anthropic API key in the app's Settings. Without either, everything except the AI features works.

The user's money data stays on their computer, in one file in the app's data folder. Nothing is sent to Transformaiton. No analytics, no tracking, no accounts.

## Steps

1. **Get the files.** If your current folder is already this repository (it has `tnet.json`), use it. Otherwise clone it into a temporary folder:

   ```
   git clone --depth 1 https://github.com/transformaiton-ai/tnet-mynetworth
   ```

2. **Run the installer** from the repository folder, in the foreground, with a timeout of at least 10 minutes. The first TNet tool on a computer downloads a 110 MB runtime.
   - Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1`
   - macOS or Linux: `bash install.sh`

   The installer:
   - downloads the runtime the first time: Electron, from Electron's official GitHub releases, checksum-verified, shared by every TNet tool
   - copies the app to `~/.transformaiton/apps/tnet-mynetworth`
   - puts a shortcut on the Desktop and opens the app

   It needs no admin rights, and it is safe to run again.

3. **Check the output.** It ends with "TNet MyNetWorth 1.0.0 is installed." and "TNet MyNetWorth is running." If it says the app did not start, ask the user to double-click **TNet MyNetWorth** on their Desktop.

4. **Tell the user** what the installer printed under "Tell the user:". Keep it short and in your own words.

5. **Clean up.** Delete the temporary clone if you made one. The installed app doesn't need it.

## If something goes wrong

- **"running scripts is disabled"**: install.ps1 was run without `-ExecutionPolicy Bypass`. Use the exact command above.
- **A download fails**: check the internet connection and run step 2 again.
- **The AI badge in the app says "AI off"**: Claude Code isn't installed, or isn't signed in. Install it from claude.com/code and sign in, or add an Anthropic API key in the app's Settings.
- **No notifications on Windows**: Settings > System > Notifications, then turn on TNet MyNetWorth.

## Update

The user can click **UPDATE TO LATEST** at the bottom of the app: it installs the newest version from GitHub and reopens. Or run setup again (steps 1 to 3). Either way, accounts, transactions and settings are kept.

## Uninstall

- Windows: run `install.ps1 -Uninstall`, either from this repository or from the installed copy:

  ```
  powershell -NoProfile -ExecutionPolicy Bypass -File "%USERPROFILE%\.transformaiton\apps\tnet-mynetworth\install.ps1" -Uninstall
  ```

- macOS or Linux:

  ```
  bash ~/.transformaiton/apps/tnet-mynetworth/install.sh --uninstall
  ```

## About

Made by [Transformaiton](https://www.transformaiton.net). More free tools: https://www.transformaiton.net/tools
