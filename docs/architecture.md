# SolidShape Architecture

## Overview

```text
Browser (this computer, a laptop, a tablet)
  └── web/        React, TypeScript, three.js: the page, the 3D view, picking and sketching
            │  HTTP and WebSocket, on localhost or over Tailscale
            ▼
Host (the computer SolidShape is installed on)
  └── server/     Node.js
        ├── server.mjs   one process: accounts, library, settings, other hosts
        └── studio.mjs   one process for each open document
              └── two SolidCraft engines: one holds the document, the other makes previews and files
```

- **Files** stay in SolidCraft's own `.sc` format. One file holds one design, so the studio that is open goes into the file itself and the others into a folder beside it, `<name> studios/`. Move or copy the two together. What SolidCraft has no field for is stored as document metadata: `app.solidshape.ui` holds dialog values, hidden items, colours and dimension text positions; `app.solidshape.studios` lists the studios in tab order. The engine accepts only an object under a reverse-DNS key, at most 64 KiB each; larger studio data is deflated.
- **The 3D view runs in the browser.** The server sends triangles, edges and faces, never pictures, so turning, hovering and selecting do not wait for the network.
- **Network.** The server listens on the computer itself only. Remote access goes through Tailscale (Host settings, Remote access). The engine's own port is never reachable.
- **Colors** are semantic CSS variables (`--ss-*`). `web/src/themes.ts` sets them; most themes are made by `make()` from seven or eight colors, and it darkens or lightens a color until it can be read. A new theme is one line in `THEMES`. With `ink` its buttons and chosen rows are bright and have dark letters (`--ss-on-accent`); `data-ink` on the page turns on the rules for them at the end of `index.css`. A new kind of chosen row belongs in the list there.
- **Colors of new parts** are given by the server (`colorSteps` in `server/src/studio/build.mjs`, the list in `server/src/colors.mjs`) in the same step to undo as the feature that makes them. What the engine colors already, like copies and files with colors, stays as it is.
- **Install and update:** `install.ps1` and `install.sh` get Node.js if it is missing and the newest version of the program, then `setup.mjs` gets the engine, builds the page and starts the server in the background (`--start`).

## Where things are

| | |
| --- | --- |
| `server/src/studio/` | The process of a document by topic: `build` (features), `previews`, `state` and `shapes` (what the page gets), `tabs`, `saving`, `windows` (who is connected), `routes` (the requests) |
| `web/src/App.tsx` | The window of a document: its state, and what stands where |
| `web/src/app/` | What the window does: `usePicking` (selecting), `useCommands` (menus, toolbars, shortcuts), `useShown` (what the view gets), `Panels`, `Windows` and `banners` |
| `web/src/features/` | The features and their dialog |
| `web/src/viewer/` | The 3D view and sketching |
| `server/src/mcp.mjs`, `mcp-worker.mjs`, `web/src/mcp/` | What AI assistants use, see [mcp.md](mcp.md) |
| `server/src/engine.mjs` | Which SolidCraft it is, where it is, and getting it |
| `desktop/` | The app |

## The desktop app

`desktop/main.mjs` (Electron) is a window for the page and looks after the server, which is the same as without the app.

- **One server for each computer.** If SolidShape answers on port 4040 already, the app only shows it and leaves it running. Otherwise it starts `server.mjs` with its own Node.js (`ELECTRON_RUN_AS_NODE`), or on the next free port if another program has 4040.
- **The engine** is not in the installer. `getEngine` puts it into `bin` in the data folder at the first start, and again when a new version of the app needs another one.
- **Ending.** The server saves and ends when the channel to the app closes, so also when the app crashes. When it is restarted from Host settings it ends with code 75 and the app starts it again.
- **Starting with the computer** opens no window (`--hidden`). The app then stays when its windows are closed, with an icon in the tray.
- **Links** of the page open in a window of their own, all others in the browser.
- **Checks.** `desktop/test.mjs` uses an installed app with mouse and keyboard. The `Apps` workflow does that for every installer except the `.rpm` for ARM.

## Features

Every tool is a `FeatureDef` in `web/src/features`: its fields, and a `build` that turns what was typed and picked into engine commands. One dialog, preview and edit path (`useFeature.ts`, `FeatureDialog.tsx`) serves them all. Fill pattern, Advanced thread (`lab.ts`), Belt (`beltDialog.ts`, its geometry in `belt.ts`), Spur gear (`spurGear.ts`, its geometry in `gear.ts`) and Auto layout (`layout.ts`; `nest.ts` finds the places) are such definitions too; they only show when they are turned on in the settings. Copies, sheets and sketches they need are hidden steps of the feature. Auto constrain is a sketch tool (`viewer/autoConstrain.ts`) around the engine's `sketch.auto_constrain`; slots get their sizes first, because the engine would lock them without any.

### Simplified patterns

The engine needs seconds for a pattern with thousands of instances. With Simplified on, a linear, circular or fill pattern of features is only drawn:

- **In the engine** the feature is a `solid.move` by nothing, which holds its place in the timeline and changes when the pattern does. `full` keeps the command that builds it, `copies` where the instances go (`features/simple.ts`).
- **On the screen** `viewer/copies.ts` takes the faces of the first instance and the flat face they stand on, copies the triangles and cuts the outlines into the face. It works out what they add to volume, area and center of mass, too. An instance that crosses an edge of the face or another one is refused in the dialog.
- **Where the real thing counts** the server builds the full pattern in the copy of the document (`makeWhole` in `studio/build.mjs`): exports, drawings, assemblies, derived parts and exact mass properties. The studio itself keeps the light one.
- **Moved, mirrored and copied parts.** `at` notes where some faces of the part lay when the pattern was made. From where they are now follows how the part was moved since, and the instances go along (`motionOf`). In a copy of the part the engine adds an ending to the names of faces, such as `@F6.1` (`endings`).
- **Limits.** One whole hole, pocket or boss on a flat face, at most 10,000 instances. Drawn instances cannot be picked (only where a dialog asks for a feature do they stand for the pattern), so later features cannot use their edges. A later feature that changes the first instance, such as a fillet on its edge, leaves the others without a pattern to follow; the row in the feature list then turns red and says so. SolidCraft itself shows only the first instance.

## Autosave and version history

`server/src/history.mjs` keeps what a document was like after every change, in a folder for each document in the data folder (`%LOCALAPPDATA%\SolidShape`, on Mac and Linux `~/.local/share/SolidShape`, or `SOLIDSHAPE_HISTORY_DIR`):

| File | What it is |
| --- | --- |
| `now.json` | The last state. It is loaded after a restart of the server or a crash of the CAD engine. |
| `log.jsonl` | One line for each change ("Part Studio 1 :: Insert feature : Extrude 1"), only added to. |
| `<mark>.sc` | The Part Studios themselves without the engine's cache, 1–3 KB each. A studio that did not change is not written again. |

- **What it costs.** A state is noted one second after things go quiet, ten seconds at the latest. The engine writes one working copy (about 35 ms for a plate with 240 holes), which the next feature preview needs anyway. Everything after that happens outside of the engine's queue.
- **How much stays.** Every change of the last day, one per 10 minutes for a week, one per hour for 60 days, then one per day. Named versions always stay.
- **The document's own file** is brought up to date six seconds after the last change (Settings → Save files automatically). If another program changed or moved the file, it is left alone and a message says so.
- **Looking back.** Opening an older state loads it as the document; until "Return to Main" or "Restore to Main…" the server refuses every change to it. Restoring adds a line to the history and takes nothing away.
- **Shapes are borrowed.** The files of the history have no solved shapes, and building everything again took 13 to 22 seconds for a design with 82 features. But the features two states begin with have the same shapes. So before an older state is opened, `server/src/solved.mjs` puts the shapes of a state close to it into a copy of its file: the present one, or one that was looked at before (`studio/lending.mjs`; up to 12 for each studio are kept in the folder `warm`). Only what differs is built then. The engine checks a fingerprint of each feature and everything before it and builds the whole design if one does not fit, so a wrong guess costs time, never a wrong part. The last feature both have in common is built again as well, as the engine has to work out the fingerprint after it itself. With the engine in [engine](../engine/README.md) this also works where features differ in the middle: it remembers what it built for the states opened before.
- **States of the last hour** are mostly still in the second engine of the studio, which went through every change. It writes such a state with its shapes, and then takes up the present one again (`solveBeside`). What a version was made of is kept with its shapes at once (`keepVersion`). When the panel is opened, an engine for older states is started (`readyDesk`).
- **The engine's own copies are off** (`reuse_import: false`). For a design that is opened without shapes the engine would measure every part after every feature to keep a copy, which took all cores for 80 seconds.
- **Only new parts are sent.** A feature with borrowed shapes gets a build time that no real one has (`tagOf` in `cache.mjs`), by which it is known to be the same build. Its parts keep the number the window already has them under.
- **Unsaved work.** New and Open no longer ask. A document with work that is in no file is listed under Open and save → Not saved, for 30 days if it never had a file.
- **Engine crash.** The engine is started again with the last noted state.
- **Undo goes on through it.** The engine forgets its steps when another tab, or the document, is opened. Then undo loads the state before from the history (`travel`), about a quarter of a second for a small part, and redo the one after. Each line tells in `undo` how many steps the engine had and which line an undo went back to, so `trail` can leave out what was undone. Only the open tab goes back; what it takes from others is as it is there now. Changes within the same second are one step then, and what was thinned out is gone.

## Features made of several steps

Some Onshape options have no single SolidCraft command. The dialog's `build` then returns more than one:

- `before`: steps that run first, such as a plane or a sketch drawn for the feature (`draw`). The server notes them in `parts`, leaves them out of the feature list and deletes, moves and edits them along with the feature. Sketches the engine itself makes for a picked face are hidden the same way (`faceSketches`).
- `iso`: how many isocurves to show. The preview worker computes them and the viewport draws them over the preview only.

A feature whose values were measured from other geometry (`follow.ts`, `isWorkedOut`) is built again when something above it changes. The windows do this, also after a change of variables or configurations. When a Variable Studio or another Part Studio changed while the studio was closed, the server brings it up to date alone, and such features keep their old values until something in the studio changes.

**Sizes in the configuration table** (`server/src/studio/configs.mjs`, `web/src/features/configure.ts`). The engine names every size `d1`, `d2` and so on. `sizesIn` finds the field of the dialog that belongs to each, and `configured` in the tab's metadata remembers it. A size changed in a dialog or sketch is written to the row on screen (`matchSizes`), and when another row is shown, the dialog gets its value (`keepDialogsUp`).

**Large patterns in a sketch** (`server/src/studio/grid.mjs`). Round a center, a large pattern is made of two or three equal arcs, each copied as a whole, and single copies for what is left over; a new count makes all of it again. The engine takes 500 copies in one pattern. A linear one with more becomes a row and a pattern of that row, which windows and MCP see as one under the name of the row. A change to the row's count makes the second again, as the engine would let go of it. The solver takes about 1,300 connected circles.

**Slow ones are set aside.** A pattern with many holes takes the engine a while (the released one about 3 ms for each hole), and building it with its old values first would be for nothing. Features that take longer than 250 ms (`SOLIDSHAPE_HOLD`) and follow a change are therefore suppressed together with it, and come back with their new values in one build (`server/src/studio/held.mjs`). Windows and files never see them as suppressed: `held` marks them in the state, whatever saves the tab brings them back first, and if the window that works them out goes away the server does so after 20 seconds. All of it is one step to undo.

**What comes after them waits.** Where building everything after the first feature that follows a change takes more than a second (`SOLIDSHAPE_PARK`), the model is rolled back to right before that feature along with the change, moves on to the next one as each is worked out, and is built to the end once. The state says `parked` meanwhile, and windows keep showing the parts as they were. Undo, saving and a window that goes away are dealt with as above.

## Studios that use each other

SolidCraft links a component to a file, so a studio that others take parts from gets a file of its own in
`links` in the data folder, named after the tab's key and written when it is needed (`server/src/links.mjs`). Each tab notes the
state it is in (`rev`) and the states of the tabs it takes from (`from`). When a tab is opened and one of these has
moved on, the linked parts and inserted variables are brought up to date first, going back through every studio in
between. That is part of opening the tab, so it is no step that undo would take back.

Whoever wants only some parts of a studio, or one of its configurations, gets a file of just that, a pick
(`<key>-<pick>.sc`). The preview engine makes it by taking the other parts out of a copy. The tab that wants it keeps
in `picks` what it is, so it can be made again, and a part that is renamed is renamed there too.

Derived uses `component.insert_design`, and changing it `component.relink`, which keeps the faces that later features use.

## Assemblies

An assembly is a tab of its own type whose file holds linked components. The state gets one extra slot, `assembly`: instances, joints and relations. Each entry of `bodies` is one part of one instance, with `place`, the matrix that puts it there; instances of the same studio share one `Shape`, so only the matrix is sent when something moves.

- **Two spaces.** `model.mesh` answers where the part was drawn, `model.faces` and `model.edges` where its first instance stands. `unplace` (`geometry.mjs`) brings the latter back, so a shape does not depend on its instance.
- **Names.** The engine gives the parts of a first instance plain names and numbers the others, and names them anew when one goes. `followInstances` carries colors, hidden parts and labels along.
- **Joints** use the same dialog as features (`features/joints.ts`) and are previewed the same way.
- **Dragging** shows every step in the preview engine; letting go makes it one step in the document.
- **An inserted assembly** comes in without its structure, as one rigid component.

## Drawings

A drawing is a tab of its own type with one SolidCraft drawing in its file (`server/src/drawing.mjs`). That of a Part Studio is in a copy of the studio, since the engine takes dimensions only from the design a drawing belongs to; when the studio changes, the drawing is put into a new copy (`writeWithDrawings`, `meta.drawn`). That of an assembly holds it as a linked component. The state gets the slot `drawing`: the sheets, what is on the open one with its place on paper, and the sheet as SVG.

- **The engine draws, the browser shows.** `SheetView` puts the SVG on the page as it is. Nothing is laid out twice, so the screen, the PDF and the DXF agree. An unseen copy with wide lines takes the clicks.
- **Names.** The engine names things in base 32 letters and writes the same number in digits into the SVG.
- **A click on a line** is answered by `drawing.scene.line`, which gives the edge of the model behind it. `measure` turns one or two such clicks into a dimension and asks for it with `dry_run`, which is also the preview.
- **Model dimensions** (`server/src/model-dimensions.mjs`) come from the engine. For those it cannot place, say because a fillet took the corner, the same distance is looked for between other faces, edges and centers. Then they are laid out in rows beside the views.
- **Open and closed.** The model waits while its drawing is open. `showTab` closes the drawing before it brings the linked part up to date and then opens it again. The preview engine rests in the meantime.

## What is read and sent

After a change only what is new is read from the engine and sent to the browser (`server/src/cache.mjs`):

- **Marks.** The engine's timeline notes how long each feature took to build. That number is new when the feature is built again and comes back with undo. Marks of the features behind a part, along with its place among the parts those features made, tell whether the part still is the one read before. A file does not keep the times, so the marks are remembered per file.
- **Shapes.** The triangles, edges and faces of a part are a `Shape`: written to JSON once, and in a state only a number. Details of sketches work the same way. Up to 150 million characters are kept, those not used longest go first.
- **Browsers.** Each window has an id (`X-Browser`, or `?browser=` on the WebSocket). An answer adds `shapes` with only the ones that window lacks; `unpack` in `web/src/api.ts` puts them back, and asks `/api/shapes` for any it is missing. The window that made a change gets the state in its answer, the others over the WebSocket. `seq` keeps an older state from replacing a newer one.
- **Large parts.** `model.mesh` refuses more than 16,384 triangles; those parts are read from an STL file instead. The first one goes by the size of the part and is quick, but shows small holes with eight sides. `readCloser` takes it again with a closer tolerance, up to about 700,000 triangles, and shows that before the faces are read.
- **Remote clients** get answers and app files compressed. The computer itself gets them as they are, which is faster there. `x-forwarded-for` tells clients behind `tailscale serve` from local ones.
- **New version.** The server names the app's script when a window connects. A window running another one reloads itself, once.
- **In the viewport** a part that did not change keeps its geometry on the graphics card, and picking tests boxes of 64 triangles before the triangles themselves. Materials, compiled shaders and label pictures are shared and kept (`scene.ts`). The panels around it are drawn again only when what they show is different (`steady.tsx`).

## Keeping it quick

The engine needs about 1.5 ms for a message however small, and 3–15 ms for an ordinary change. Nearly everything else that can take time is arranged around it:

- **One message.** A change and all questions about the design after it go to the engine together (`lookAfter`, `run`). Answers are remembered until the next change (`memo`).
- **Two engines** (`server/src/twin.mjs`). Every change is made in both at the same time. Previews run in the second and are taken back with undo; history and files are written from it. Before use the two are compared, and if they ever differ the second loads the document again. It also does after it was lent out (`lend`), for example to export or to read another tab, which leaves something else in it. `SOLIDSHAPE_DEBUG=1` prints why.
- **Full speed on Windows** (`server/src/fast.mjs`). Windows takes programs without a window for background work and runs them on the slow cores of processors that have two kinds. Each engine is excepted from that when it starts; a rebuild takes about 40% less time then.
- **Previews come twice.** First as triangles, with faces and edges guessed from them (`guessGeometry`); once the values stay the same for 50 ms, with the real ones. When the dialog is accepted with the values on screen, those shapes are taken over and not read again.
- **Detailed parts are shown before they are read.** Real faces, edges and sizes cost 1–3 ms per face. Parts that would take more than 40 ms arrive as triangles marked `rough`, and `refine` has the second engine read the rest, in steps of 40 ms, so that it never holds up the next change. Until then a part marked `rough` cannot be selected.
- **Nothing waits on screen for the engine.** A shape just drawn stays until the sketch has it (`laid` in `SketchTools.ts`), an accepted dialog closes at once and only comes back if the engine refuses, a renamed row shows its new name. The viewport changes in layout effects, so in the same frame as the page around it.
- **Start-up.** Writing a part to a file for the first time takes the engine a second, so both do it once when the server starts (`warmUp`).

What is left for heavy parts is the engine's own time: cutting through a plate with 240 holes takes it about half a second.

## Host and client

The top bar shows the computer that runs the CAD engine (host) and the one with the browser (client), from `/api/devices`. The host's popup holds what is the same for every device, for now only automatic saving.

The client button (or Ctrl+,) opens the settings window (`web/src/components/Settings.tsx`): General, Appearance, 3D view, Mouse and touchpad, Toolbars, Keyboard shortcuts, Experimental features (`isOffered` in `keys.ts` says which tools show). Every change holds at once.

- **Kept in the browser:** everything but the shortcuts, in `localStorage` under `solidshape.settings`. `web/src/settings.ts` has the list, the defaults and a check for each value, used for stored settings and imported files alike.
- **Kept on the host:** the keyboard shortcuts (`/api/prefs`), so they are the same on every device.
- **View settings** are what a window opens with; the menu under the view cube changes them until the page is loaded again. Orient normal to sketch on edit is the exception, as in Onshape: it is remembered.
- **Edges in the 3D view:** `partOutline` in `web/src/viewer/bodyModel.ts` splits the outline of a part into sharp and tangent edges, by the exact normals of the faces on both sides. It only runs when tangent edges are not simply shown. Onshape's Named views, Previous view, Graphics preferences, View in high quality, Highlight boundary edges and Show default planes are left out of the menu on purpose.
- **Changing themes:** every theme can be changed by the seven colors of `ThemeColors`, but a built-in one is never replaced. Changes are a `draft` that is never stored and goes with the settings window or another theme; saving puts them in `saved`, listed under Custom Themes and named after the theme with a star. `build()` lays only the shades that a changed color touches over the theme it came from (`base`), so the rest looks exactly the same. Dark letters on a lighter panel make a light theme. What is drawn over the 3D view follows its background instead. A theme file holds one name, its seven colors and its base. Settings of older versions are turned into this by `older()` in `settings.ts`.
- **Toolbars:** `web/src/toolbars.ts` lists every tool once; the toolbars, their settings and the icons of the search all read it. A layout is only ids and `|` for dividers, per toolbar, and a toolbar that is missing is as it comes. Tools in a menu can also be buttons of their own; the button with the menu has a `+` behind its id. `Arrange.tsx` is the row to drag, in the toolbar (right-click, Rearrange toolbar) and in the settings.
- **Mouse schemes** are tables in `web/src/viewer/navigation.ts`, read by the 3D view. Drawing sheets take only the scroll settings from it.
