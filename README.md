# TNet MyNetWorth

**Everything you own, minus everything you owe. ALO keeps the score.**

A free net worth and spending tracker with ALO, a robot who dances when money comes in and shows you his empty wallet when it goes out. Claude does the boring parts: it reads bank statements, screenshots and receipts, and sorts every purchase into the right category. From [Transformaiton.net](https://www.transformaiton.net/tools/tnet-mynetworth).

![TNet MyNetWorth with ALO](docs/screenshot.png)

## Install

Paste this into Claude Code, Codex, Cursor, Gemini CLI or another AI coding assistant:

```
Setup github.com/transformaiton-ai/tnet-mynetworth
```

Your assistant follows [AGENTS.md](AGENTS.md): it downloads the app, puts a shortcut on your Desktop and opens it.

Or install it yourself:

- **Windows** (PowerShell):

  ```
  irm https://raw.githubusercontent.com/transformaiton-ai/tnet-mynetworth/main/install.ps1 | iex
  ```

- **macOS / Linux** (Terminal):

  ```
  curl -fsSL https://raw.githubusercontent.com/transformaiton-ai/tnet-mynetworth/main/install.sh | bash
  ```

## What it does

- **Your real net worth.** Add everything you own and owe:
  - bank accounts, cash and gift cards
  - credit cards, loans and your mortgage
  - your home and car
  - gold and silver, jewelry, collectibles
  - stocks, retirement accounts and crypto, with live prices

  The big number on the dashboard is what you're worth today, with a chart of how it has grown.
- **Where your money goes.** Spending this month, last month and this year, by category (food, rent, fun, video games…) and by store. Income too, and how much you saved.
- **Import without duplicates.** Drop the CSV file from your bank's website onto the window, or paste the rows. ALO adds only the transactions you don't have yet, so you can import the same file every week and nothing is counted twice. It also matches the expenses you typed in by hand with the bank's version of them.

  ![Importing a card's CSV file: four new transactions sorted into categories, two it already had skipped](docs/import.gif)
- **Statements, screenshots and receipts.** Drop in a PDF statement or a screenshot from your banking app. Claude reads it, finds the right account and sorts each transaction into a category. Snap a receipt and it goes straight onto the card you paid with.
- **Just tell ALO.** In the chat, type things like:
  - "I bought a tennis ball for $5.50 and used the card ending at 9902"
  - "How much did I spend on food last month?"
  - "What did I spend on video games this year?"
  - "Add my car, a Toyota Camry worth $18,000"

  ![Telling ALO about a $5.50 tennis ball, then asking how much went on food last month](docs/chat.gif)
- **Smart categories.** Walmart and Target count as groceries, GameFly and Steam as video games, Netflix as streaming. Change a category once and ALO offers to remember it for that store.
- **A party every $10,000.** Each time your net worth reaches a new $10,000 high: fireworks, a cha-ching and a notification. You can change the amount in Settings.

  ![A $10,000 bonus comes in: ALO cheers and the new $400,000 record sets off fireworks](docs/party.gif)
- **Bank connection (optional).** Connect your bank through Plaid with your own free Plaid keys, and transactions arrive on their own.
- **Undo everything.** Every change can be undone (`Ctrl+Z`), every import can be removed, and a backup is saved every day.
- **Always up to date.** Click **UPDATE TO LATEST** at the bottom of the window. The button lights up when a newer version is out. The app closes, installs the new version from this repository and opens again, with your data as it was.

Shortcuts:

| Key | Action |
|---|---|
| `E` | add an expense |
| `I` | add money in |
| `/` | ask ALO |
| `Ctrl+Z` | undo |
| `1`–`5` | dashboard, accounts, transactions, reports, import |

## The AI

ALO's brain is Claude, on your own account:

- **Claude Code**: if it's installed and signed in on your computer, the app uses it. No key needed, and it counts toward your Claude plan.
- **Or an Anthropic API key**: paste one in Settings. It's stored encrypted on your computer.

Without either, everything except reading documents, sorting unknown stores and answering questions still works. Bank CSV imports, categories for well-known stores, reports and simple chat entries ("spent $12 at Chipotle with card 9902") run without AI.

## Privacy

- Your money data stays on your computer, in one file in the app's data folder. Nothing goes to Transformaiton.
- No analytics, no tracking, no accounts.
- The app only connects to the internet for things you use:
  - **Claude**, when you use an AI feature. It sees:
    - the message, file or receipt you gave it
    - your account names and balances, so ALO can answer
    - the store names and amounts of imported transactions it sorts into categories

    It goes through your own Claude Code or API key.
  - **Plaid**, only if you add your own Plaid keys.
  - **Price lookups** (CoinGecko and Yahoo Finance), only for the symbols you hold, like BTC or VOO. Nothing else is sent.
- **Updates**: once a day, and when you click UPDATE TO LATEST, the app reads this repository's `tnet.json` from GitHub to see the newest version number. Nothing is sent. It downloads a new version only when you say yes.
- The links at the bottom of the window (by Transformaiton, More free tools, Try our AI Marketing Team, Help) open our websites in your browser, and only when you click them.
- Open source (MIT).

## Requirements

Windows 10 or 11. macOS 12+ and Linux should work, but haven't been tested yet. For the AI features: [Claude Code](https://claude.com/product/claude-code) or an Anthropic API key.

## Uninstall

- Windows:

  ```
  powershell -NoProfile -ExecutionPolicy Bypass -File "%USERPROFILE%\.transformaiton\apps\tnet-mynetworth\install.ps1" -Uninstall
  ```

- macOS / Linux:

  ```
  bash ~/.transformaiton/apps/tnet-mynetworth/install.sh --uninstall
  ```

Or ask your AI assistant to "uninstall TNet MyNetWorth". Your data is kept in case you come back; the uninstaller says where it is, so you can delete it yourself.

## For developers

- `app/`: the Electron app. It has no npm dependencies.
  - `main.js` and `preload.js`: the window and the bridge to the page
  - `lib/`: the parts that run outside the page:
    - `backend.js`: saving, backups and secrets
    - `ai.js`: Claude Code or the API
    - `plaid.js`: the bank connection
    - `prices.js`: live prices
  - `web/`: the app itself, a plain web page:
    - `core.js`: money math, file reading, duplicate detection, categories and prompts
    - `app.js`: the screens
    - `flows.js`: adding, importing, receipts, Plaid and settings
    - `chat.js`: ALO chat
    - `alo.js`: ALO himself
- `app/tnet.js`: shared by every TNet tool. It handles the app's name and identity, the Start Menu entry, start at login, links to our websites and the UPDATE TO LATEST button.
- `app/web/tnet-footer.css` and `tnet-footer.js`: the footer every TNet tool shows (by Transformaiton, More free tools, Try our AI Marketing Team, UPDATE TO LATEST, Help).
- `install.ps1` / `install.sh`: the shared TNet installer. It reads `tnet.json`.
- `tools/dev-server.js <data-folder> [port]`: runs the page in a normal browser with the same backend, for development.
- `tools/build-artifact.js`: builds the version that runs inside Claude (a Claude artifact) into `dist/artifact`. It is the same page, with `web/claude-host.js` in place of the Electron bridge:
  - data is saved privately in the viewer's Claude account
  - ALO uses the viewer's Claude
  - "Install app" turns it into a desktop app

  Plaid and live prices need internet access, so they are desktop-only. Publish every file in `dist/artifact` as one artifact, then declare its capabilities: `{db: {}, user: {}, sample: {images: true}, downloads: true, desktop: {}}`.
- `tools/thumbnail.js`: renders `docs/thumbnail.png` (1200×630, sample data), the picture Claude shows for the artifact. Run it with the TNet runtime, like `tools/screenshot.js`.
- `tools/make_icon.py`: draws the app icon.
- `tools/screenshot.js`: renders the pictures in `docs/` from the real app, with made-up sample data and no network. Run it with the TNet runtime: `electron tools/screenshot.js`.
- `tools/record-gifs.js`: records the GIFs in `docs/` the same way (needs ffmpeg).
- `tools/site-page.js`: builds the tool's page for transformaiton.net/tools as a zip, for Admin → Tools → Import a zip.

## About

TNet MyNetWorth is one of the free AI tools from [Transformaiton](https://www.transformaiton.net). See them all at [transformaiton.net/tools](https://www.transformaiton.net/tools).

Transformaiton also makes [AdvertiseRobot.com](https://advertiserobot.com): an AI marketing team that never sleeps.
