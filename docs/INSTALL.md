# Install guide (from a ZIP)

This guide installs Business Manager from the ZIP download. You do not need Git, and there is nothing to
`npm install`: the app has no dependencies.

## 1. Requirements

**Node.js 22.13 or newer** (the current LTS is fine). Check what you have:

```powershell
node -v
```

If the command isn't found, or the version is lower than `v22.13.0`, install the LTS version from
https://nodejs.org, then close and reopen your terminal.

## 2. Download the ZIP

This repository is **private**, so you must be signed in to GitHub with an account that has been given access
(accept the invitation emailed to you first).

1. Open the repository page on GitHub.
2. Click the green **Code** button.
3. Click **Download ZIP**. You get a file named like `business-manager-main.zip`.

## 3. Extract it

Don't run the app from inside the ZIP. Extract it first.

- **Windows:** right-click the ZIP → **Extract All…** → choose a folder, e.g. `C:\Apps`.
- **macOS:** double-click the ZIP.
- **Linux:** `unzip business-manager-main.zip`

You now have a folder such as `business-manager-main` containing `server.js`, `package.json` and `public`.

## 4. Start the app

Open a terminal **in that folder**.
On Windows, open the folder in File Explorer, click the address bar, type `powershell` and press Enter.

```powershell
npm start
```

You should see `Business Manager running at http://127.0.0.1:3000`. Leave this window open while you use the app.
Press `Ctrl+C` to stop it.

## 5. Create your account

Open http://localhost:3000 in your browser. The first time, you'll be asked to create the **owner account**
(choose a username and a password of at least 8 characters). After that, you sign in with it each time.

Want to look around first? Click **Settings → Load sample data**. You can wipe it later with
**Settings → Delete all data…**.

## Optional settings

Set these environment variables before `npm start`.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to use |
| `HOST` | `127.0.0.1` | `0.0.0.0` lets other devices on your network connect |
| `DB_FILE` | `data/business.db` | Where the database is stored |
| `COOKIE_SECURE` | off | Set to `1` if you serve it over HTTPS |
| `ALLOW_REMOTE_SETUP` | off | Set to `1` to create the first account from another device |

Windows PowerShell example (run on port 4000):

```powershell
$env:PORT = "4000"
npm start
```

macOS / Linux example:

```bash
PORT=4000 npm start
```

> If you expose the app beyond your own computer, put it behind HTTPS and set `COOKIE_SECURE=1`.

## Updating to a new version

1. Stop the app (`Ctrl+C`).
2. Download and extract the new ZIP into a **new** folder.
3. Copy the **`data`** folder from your old folder into the new one. That folder holds all your business data and accounts.
4. Run `npm start` in the new folder.

## Backing up your data

Stop the app, then copy the whole `data` folder somewhere safe. To restore, put it back in the app folder.

## Troubleshooting

| Problem | Fix |
|---|---|
| `'npm' is not recognized` / `node: command not found` | Install Node.js (step 1) and reopen the terminal |
| `Cannot find module 'node:sqlite'` | Your Node.js is too old. Install 22.13 or newer |
| `EADDRINUSE` / port already in use | Another program uses port 3000. Start with a different `PORT` |
| A warning mentioning `SQLite` is experimental | Harmless on Node 22. It does not affect the app |
| Forgot the owner password | See "Login and users" in the [README](../README.md) |
| Can't open the page from another device | Start with `HOST=0.0.0.0` and use `http://<your-computer-ip>:3000` |
