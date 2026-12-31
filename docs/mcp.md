# The MCP server

`/mcp` serves AI assistants by the [Model Context Protocol](https://modelcontextprotocol.io) over HTTP. How to connect one is in the [README](../README.md#ai-assistants).

## Why not SolidCraft's own

SolidCraft has an MCP server for its engine commands. It knows nothing of what SolidShape adds: many tools here are several engine commands kept together as one feature with one dialog, and tabs, versions, linked parts and colors are kept outside of the engine. A part built past SolidShape would show as loose steps that nobody can edit in a dialog.

So an assistant fills in the same dialogs as a person. The tools run the code of the page itself (`web/src/mcp/`, built by `vite.mcp.config.ts` into `web/dist/mcp`), and a new `FeatureDef` is there for assistants without any further work.

## Tools

| | |
| --- | --- |
| Documents | `list_documents`, `open_document`, `create_document`, `manage_documents`, `send_file` |
| Looking | `get_overview`, `view_model`, `find_geometry`, `measure`, `mass_properties` |
| Part Studios | `describe_features`, `add_feature`, `get_feature`, `edit_feature`, `change_features`, `create_sketch`, `edit_sketch`, `get_sketch`, `variables`, `configurations`, `change_parts` |
| Assemblies | `edit_assembly`, `bill_of_materials`, `interference`; joints are features |
| Drawings | `create_drawing`, `edit_drawing` |
| Everywhere | `tabs`, `undo`, `history`, `export`, `search_commands`, `run_command` |

- **`document`** goes with every call that works in one, as clients do not say which chat a request comes from.
- **Units** are millimetres and degrees, whatever the document shows.
- **Picks** are names such as `Top`, `Part 1`, `region:Sketch 1@5,5` or `edge:Part 1/…`, or a description such as `{"kind": "edge", "part": "Part 1", "direction": "z"}`, which stands for everything it fits.
- **Answers** say what changed: new and gone features, volumes and sizes of the parts, and errors. `get_overview` has the options and sizes of all features and sketches, and which way each joint moves.
- **One call is one step** for undo. A sketch is drawn completely or not at all.
- `interference` with a `joint` moves it on a copy, position by position, and tells where parts overlap, how far the other joints go with it and where it is held.
- `run_command` reaches single engine commands, with the same limits as in the browser.

## How it works

- `server/src/mcp.mjs` answers the requests. It speaks the protocol versions 2025-03-26 to 2025-11-25 and 2026-07-28, always with plain JSON.
- For each document an assistant works in, a thread (`mcp-worker.mjs`) connects like a browser window. It gets the same state and sends the same requests to the same addresses, so sharing, linked hosts, locks and history work without a second set of rules. After ten minutes without a request it closes.
- When a client stops waiting and nobody else waits for the document, what it asked for is stopped once the engine has been at it for two minutes, and the document is put back.
- `picture.ts` draws the views without a graphics chip.
- `web/src/mcp/`: `refs.ts` names and finds geometry, `features.ts` fills in dialogs, `sketch.ts` draws, `describe.ts` puts states and changes into words, `tools.ts` is what assistants are told. That says what a tool takes and does, and holds no recipes for certain parts.

## Access

- Each connection has a token of its own. Only its hash is kept, in `accounts.json`; it ends after 90 days without use, with a new password, or when it is disconnected.
- With it one can use `/mcp`, documents and the list of documents. Everything else is refused (`forApps` in `server.mjs`).
- Files come and go by links of their own (`/mcp/file/…`) that anybody who has one can use for an hour. Commands can only read files that were sent to the document. Exports go to a link, or to the folders of the host that are open to the account.
