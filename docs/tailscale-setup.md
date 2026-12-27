# Running SolidShape Locally & Over Tailscale

## 1. Build the Web Frontend

```powershell
cd C:\Users\reski\.t3\projects\solidshape
npm --prefix web run build
```

## 2. Start the Compute Host Server (this Windows PC)

```powershell
npm --prefix server start
```

By default `solidshape-server` binds strictly to **`http://127.0.0.1:4040`** and spawns the headless SolidCraft `v0.75.0` B-rep engine (`bin/solidcraft-cli-0.75.0-windows-x64/solidcraft-cli.exe`).

Optional environment variables:
- `PORT=4040` — HTTP/WebSocket port
- `HOST=127.0.0.1` — bind address (keep loopback when using `tailscale serve`)
- `SOLIDSHAPE_PROJECTS_DIR=C:\path\to\folder` — override default `.sc` save folder (defaults to `projects/`)
- `SOLIDSHAPE_SAMPLE=1` — start with a sample 60×40×12 mm extruded block

## 3. Remote Laptop Access via Tailscale (HTTPS, no port forwarding)

With Tailscale installed and logged in on both your desktop and laptop:

```powershell
tailscale serve --bg 4040
```

Then open the `https://<your-desktop>.<tailnet>.ts.net` URL printed by Tailscale from your laptop browser (or install it as a PWA from Chrome/Edge → **Install solidshape**).

- **Stop sharing:** `tailscale serve --https=443 off`
- **Security:** `solidshape-server` remains bound to `127.0.0.1:4040` — never exposed to your LAN or the public internet.

## 4. Controls (Mouse & Laptop Trackpad)

- **Orbit:** Right-drag, or `Alt` + Left-drag (laptop)
- **Pan:** Middle-drag, `Shift` + Left-drag, or two-finger horizontal scroll (trackpad)
- **Zoom:** Mouse wheel or trackpad pinch
- **Shortcuts:** `Alt+C` / `Ctrl+K` Search tools · `F` Fit · `N` Normal to · `E` Extrude · `Shift+F` Fillet · `Ctrl+Z` / `Ctrl+Y` Undo/Redo · `Ctrl+S` Save
- **Sketch mode:** `L` Line · `G` Corner rect · `R` Center rect · `C` Circle · `A` 3-pt arc · `Q` Construction toggle · `D` Dimension
