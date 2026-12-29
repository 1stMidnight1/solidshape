# Add another computer as a host

Your documents can run on more than one computer. The first one you set up is the main host: it has the accounts and decides who can open what. Other computers connect to it. Your own hosts keep a synced copy of all your documents, so you can keep working on them when the main host is off.

Both computers need the same version of SolidShape.

## Before you start

On the main host:

1. Create your account, if you haven't yet: open `http://localhost:4040`.
2. Click the host name at the top right, then **Host settings… → Remote access**, and turn on **Remote access**. The address shown there is the one you'll need, for example `http://my-pc.tail1234.ts.net:4040`.

On the new computer, install [Tailscale](https://tailscale.com/download) and sign in to the same Tailscale account.

## Install

Use the line for your system from the [README](../README.md#install). It installs SolidShape, starts it in the background and sets it to start when you sign in.

Then open `http://localhost:4040`, select **Connect to an existing host**, enter the address of the main host, and sign in with your account.

## Using it

- **Open documents at `http://localhost:4040`** on the computer you're working at. A document runs where it's opened, unless it's already open on another host.
- **Choose a host:** right-click a document and select **Open on**, or click the host name while the document is open. **Host settings… → Hosts → Default host** sets where documents run when you open them from the main host's page.
- **When the main host is off,** keep working at `http://localhost:4040` on your other host. Changes sync when it's back. Creating, editing, importing and duplicating work offline. Sharing, renaming, folders, the trash and signing in on a new browser need the main host.
- **When a document was changed in two places,** changes to different tabs are combined. If the same tab was changed twice, both versions are kept side by side and you choose which one to keep.
- **Share a host:** **Host settings… → Hosts → Share…** lets another account run its documents on your computer. They can't see your documents, and copies of theirs are removed when they're closed.

## Friends

Friends don't need your Tailscale account. In the Tailscale admin console, open the menu of the main host and select **Share…** to give them access to that one computer. Then create an invite in **Host settings… → Users**. They can connect a computer of their own as a host the same way.

## Update

Update all hosts together: run the install line again on each one.
