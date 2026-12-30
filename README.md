<img src="assets/icon.svg" width="64" height="64" alt="">

# SolidShape

Parametric CAD as a desktop app or in the browser, laid out and working like Onshape's Part Studio, on the open-source [SolidCraft](https://github.com/tangency-labs/solidcraft) engine (0.76.0). It runs on your own computer. Use it there, or from any other device over Tailscale.

SolidShape is not made by or connected to Onshape or SolidCraft, and uses none of their logos or icons.

## Install the app

Download the file for your computer from [Releases](https://github.com/1stMidnight1/solidshape/releases/latest) and open it:

| | |
| --- | --- |
| Windows | `SolidShape-win-x64.exe`, or `-arm64` for Windows on ARM |
| Mac | `SolidShape-mac-arm64.dmg` for Apple silicon, `-x64` for Intel. Drag SolidShape to Applications. |
| Ubuntu, Debian | `SolidShape-linux-amd64.deb`, or `-arm64`: `sudo apt install ./SolidShape-linux-amd64.deb` |
| Fedora | `SolidShape-linux-x86_64.rpm`, or `-aarch64`: `sudo dnf install ./SolidShape-linux-x86_64.rpm` |

The apps are not signed yet, so the first time the system asks whether you trust them:

- **Windows:** select **More info**, then **Run anyway**.
- **Mac:** open SolidShape once and close the message. Then go to System Settings, Privacy & Security, and select **Open Anyway**.

At its first start the app downloads the CAD engine (about 180 MB). Closing the last window saves everything and ends SolidShape; on a Mac, quit it. To keep it available for other devices, turn on **Start automatically** in Host settings, General.

**To update**, install the new version over the old one. If you use more than one host, update them together. **To remove it**, uninstall it like any other app. Your documents stay.

## Install without the app

This runs SolidShape in the background and opens it in your browser, which also suits a computer without a screen. If it is there already, the app uses it, with the same documents and accounts.

**Windows**, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/1stMidnight1/solidshape/master/install.ps1 | iex
```

**Mac or Linux**, in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/1stMidnight1/solidshape/master/install.sh | sh
```

This downloads everything it needs (about 250 MB) into `solidshape` in your home folder, starts SolidShape in the background and opens **http://localhost:4040**. From then on it starts when you sign in to the computer; turn that off in Host settings, General. Set `SOLIDSHAPE_HOME` first to use another folder.

**To update**, run the same line again. Open documents are saved before it restarts. If you use more than one host, update them together.

**To remove it**, turn off **Start automatically**, stop SolidShape and delete the folder. Your documents are not in it.

## What it can do

- **Part Studios:** sketches with constraints, dimensions, patterns, text and imported DXF, SVG and images; solid, surface, sheet metal and frame features; curves; variables and configurations; derived parts; composite parts. The feature list, dialogs, live preview, rollback bar and shortcuts work as in Onshape.
- **Assemblies** with joints, relations, rigid groups, a bill of materials and interference detection.
- **Drawings** with views, dimensions, tolerances, balloons and parts lists, as PDF, DXF, SVG and PNG.
- **Files:** STEP, IGES, Rhino, STL, 3MF, OBJ, GLB and USD out; STEP and meshes in.
- **Autosave and version history**, sharing, and several people in one document at the same time.
- **37 themes**, your own colors, toolbars and keyboard shortcuts, mouse schemes, and a layout that fits laptops and trackpads.
- **AI assistants** can design with you through a built-in MCP server.
- **Experimental features**, off until you turn them on in the settings: Fill pattern, Advanced thread, Belt, Spur gear, Auto layout, which nests flat parts onto sheets for cutting, and Auto constrain, which finishes the constraints and dimensions of a sketch.

What Onshape has and SolidShape leaves out is listed in [`docs/left-out.md`](docs/left-out.md).

## How it is built

- `server/src/server.mjs` is what everybody connects to: the page, the library of documents, and the way to the open ones.
- `server/src/studio.mjs` runs one open document in a process of its own, with two headless SolidCraft engines: one holds the document, the other makes previews and files.
- `web/` is the page: the list of documents at `/`, a document at `/d/<id>`.
- `desktop/` is the app: a window for that page, with the server inside.

## Accounts

The first time, SolidShape asks for an owner account; this works on the host computer, or on a device signed in to the same Tailscale account. The owner and admins invite others with one-time links (Host settings, Users). Documents belong to accounts and are shared with other accounts, who can then edit them. Accounts, hashed passwords and sign-ins are only on the host, in `accounts.json` of the data folder. If the owner forgets the password: open SolidShape on the host at `http://localhost:4040` and choose "Forgot password?".

## Working together

Several people can have a document open, each at a tab of their own or together at the same one. Pictures in the top bar and on the tabs show who is where; a click goes there. Changes show up for everyone at once, assemblies and drawings follow the parts others change, and undo is shared. A tab has one open sketch at a time: others can join in or go on with other features meanwhile.

## AI assistants

SolidShape is an MCP server too, so Claude Code and other assistants can build in your documents: sketches, features, assemblies, drawings and exports, with the same tools and dialogs you have. You see every step live and can go on with it, edit it or undo it.

In **Settings**, Account, select **Connect app…** and give it a name. For Claude Code, run the command shown there in a terminal. Other apps need the address, such as `http://localhost:4040/mcp`, and the token, sent as `Authorization: Bearer <token>`. Then ask for something like “Open Bracket in SolidShape and add four M4 holes”.

A connected app can open and change the documents you can. It can’t share or permanently delete them, or reach accounts, settings and other files of the host. Its changes show up under your name with the name of the app. **Disconnect** ends its access at once.

Apps that run on other computers reach SolidShape over Tailscale. Assistants in the cloud, such as claude.ai in the browser, can’t.

## Host settings

Click the host name at the top right, then **Host settings…** (owner and admins): start with the computer, keep it awake, folders, how many documents stay open, Tailscale access with a QR code, users, performance, daily backups and recent activity. Members see the performance page.

A backup is a folder `SolidShape backup <date>` with `Documents` (every file as it is) and `Data` (version histories, accounts and settings). Everybody can restore their own documents from the Trash page. To restore a whole host, stop SolidShape and copy both folders back.

## More than one host

Other computers can work for the same accounts: on their first page, select **Connect to an existing host**, or use Host settings, Hosts. The main host keeps the accounts and says who may open what. A linked host belongs to one account and keeps synced copies of its documents, with their history. A document runs on one host at a time; whoever opens it elsewhere is passed on to that one. If the main host is off, a linked host goes on with its copies and sends the changes later: different tabs are combined, and of a tab that was changed twice both versions stay until one is chosen. A host can also be lent to other accounts, whose documents then run there without leaving anything behind. See [`docs/add-a-host.md`](docs/add-a-host.md).

Only the main host has to be reachable; linked hosts open all connections themselves. All hosts need the same version of SolidShape and SolidCraft.

## Files

Documents are ordinary `.sc` files that SolidCraft opens too. New ones go to `Documents\SolidShape`, those of other accounts to a folder of theirs in it; the history, settings and the list itself are in the data folder (`%LOCALAPPDATA%\SolidShape`, or `projects/.history` where that exists).

## Working on it

With [Node.js](https://nodejs.org) 22 or newer and a clone of this repository:

```sh
node setup.mjs                  # gets the engine, installs and builds
npm --prefix server start       # http://localhost:4040
npm --prefix web run build      # after changes in web/
npm --prefix server test

npm --prefix desktop install
npm --prefix desktop start      # the app, from this folder
npm --prefix desktop run build  # an installer for this system, in desktop/dist
```

GitHub runs the same setup and tests on Windows, macOS and Linux for every pull request. It also makes the installers and uses each app on its system. For a release, set the version in `desktop/package.json` and `server/package.json` and push a tag such as `v0.1.0`; the installers are then in a draft under Releases.

## Docs

- [`docs/mcp.md`](docs/mcp.md) — the tools assistants have, and how they work
- [`docs/architecture.md`](docs/architecture.md) — how the server, the engine and the page work together
- [`docs/design-tokens.md`](docs/design-tokens.md) — colors, sizes and type of the page
- [`docs/onshape-part-studio-audit.md`](docs/onshape-part-studio-audit.md) — what Onshape’s Part Studio looks like, measured
- [`docs/command-mapping.md`](docs/command-mapping.md) — which SolidCraft command is behind each tool
- [`docs/left-out.md`](docs/left-out.md) — what Onshape has and SolidShape does not
- [`docs/five-parts-comparison.md`](docs/five-parts-comparison.md) — five parts built by hand in Onshape and SolidShape, step by step, and what still differs
- [`docs/add-a-host.md`](docs/add-a-host.md) — another computer (Mac or PC) as a host with synced copies
- [`docs/tailscale-setup.md`](docs/tailscale-setup.md) — using it from another device

## License

MIT OR Apache-2.0, at your option, the same as SolidCraft ([LICENSE-MIT](LICENSE-MIT), [LICENSE-APACHE](LICENSE-APACHE)).
