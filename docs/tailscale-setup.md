# Using SolidShape from another device

SolidShape listens only on the computer it is installed on. To open it from a laptop, tablet or another PC, use [Tailscale](https://tailscale.com/download), a private network between your own devices. No port of your router has to be opened.

1. Install Tailscale on both devices and sign in to the same account.
2. On the host, open **http://localhost:4040**, click the host name at the top right and select **Host settings… → Remote access**. Turn on **Remote access**.
3. Open the address shown there on the other device, or scan the QR code, and sign in with your SolidShape account.

In Chrome and Edge you can install the page as an app from the address bar.

To stop sharing, turn **Remote access** off. To work on the other device while the host is off, make it a host of its own: [add-a-host.md](add-a-host.md).

## Mouse and trackpad

The Onshape scheme is the default; others are in the settings, Mouse and touchpad.

- **Rotate:** right-drag, or Alt + left-drag
- **Pan:** middle-drag, Shift + left-drag, or scroll sideways with two fingers
- **Zoom:** mouse wheel or pinch

## Settings of the server

Set these as environment variables before it starts:

| Variable | What it does |
|---|---|
| `PORT` | Port of the page, 4040 if not set |
| `HOST` | Address to listen on, 127.0.0.1 if not set |
| `SOLIDSHAPE_PROJECTS_DIR` | Folder for documents |
| `SOLIDSHAPE_HISTORY_DIR` | Folder for accounts, settings and version histories |
