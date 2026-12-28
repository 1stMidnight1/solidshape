# SolidShape Design Tokens (Onshape Dark Mode Audit)

Measured directly from the live logged-in Onshape Part Studio (`1440×900`, dark mode) on `2026-12-27`.

> **Theme-editor ready:** Every component in SolidShape MUST reference semantic `--ss-*` tokens (never raw hex literals). v1 ships with the **Dark (Default)** preset below; post-v1 Settings can expose live color pickers / presets simply by overriding `--ss-*` on `:root` and persisting overrides.

## Surface & Chrome Colors (exact measured values)

| Semantic Token | Default Value (Dark) | Measured Source / Role |
|---|---|---|
| `--ss-bg-topbar` | `#1c1c1c` | Top document bar (`rgb(28, 28, 28)`), inactive bottom tabs, deepest chrome |
| `--ss-bg-rail` | `#2c2c2c` | Far-left vertical rail, right-edge rail, secondary panels (`rgb(44, 44, 44)`) |
| `--ss-bg-panel` | `#2c2c2c` | Left feature tree & parts panel background |
| `--ss-bg-canvas` | `#333333` | 3D viewport background & body (`rgb(51, 51, 51)`), active tab, dialog body |
| `--ss-bg-toolbar` | `#333333` | Feature toolbar / sketch toolbar strip (separated by crisp borders) |
| `--ss-bg-elevated` | `#3b3b3b` | Dropdowns, popovers, active inputs, menus |
| `--ss-bg-control` | `#555555` | Search tools pill, bottom tab bar strip (`rgb(85, 85, 85)`) |
| `--ss-bg-control-hover` | `#666666` | Hovered toolbar buttons, hover chips (`rgb(102, 102, 102)`) |
| `--ss-bg-tint-primary` | `#142434` | Subtle blue tint backgrounds |
| `--ss-bg-tint-active` | `#094174` | Deep active blue container |

## Borders & Dividers

| Semantic Token | Default Value | Role |
|---|---|---|
| `--ss-border-subtle` | `#444444` | Panel internal row/section dividers, feature toolbar separators |
| `--ss-border` | `#555555` | Panel edge borders, floating dialog outlines, dropdown borders |
| `--ss-border-strong` | `#6f6f6f` | Filter input outline, button borders (`#888888` on focused filter box) |
| `--ss-border-input` | `#d7d7d7` | Numeric input bottom underline inside feature dialogs |
| `--ss-border-dialog-header` | `#4a4a4a` | Divider between dialog title bar and body |

## Brand Accent, Selection & Status

| Semantic Token | Default Value | Measured Role |
|---|---|---|
| `--ss-accent` | `#3e94ff` | Active focus ring, active selection box border, active tab underline, active checkbox, toggle highlight |
| `--ss-accent-solid` | `#1651b0` | Primary solid action button (e.g., Export / Share) |
| `--ss-accent-select` | `#134e96` | Selected feature list row, selected part row |
| `--ss-accent-hover` | `#0a4780` | Blue-tinted hover state on selectable items |
| `--ss-success` | `#009400` | Feature dialog confirm button fill (green square checkmark) |
| `--ss-success-hover` | `#35bc35` | Confirm button hover |
| `--ss-error` | `#bd3039` | Feature dialog cancel X icon, validation error border/text |
| `--ss-error-bg` | `#683232` | Error state background tint |
| `--ss-preview-highlight` | `#f5a623` | Active selected sketch profile/edge highlight in 3D viewport (observed orange) |
| `--ss-part-default` | `#7aa3c4` | Default shaded part face color (blue-steel CAD default) |
| `--ss-edge-color` | `#1b1f24` | Crisp B-rep edge line overlay color |
| `--ss-plane-border` | `#9a9a9a` | Default Top/Front/Right plane border & label |
| `--ss-plane-active` | `#5aa7ff` | Selected/active sketch plane border |

## Text

| Semantic Token | Default Value | Role |
|---|---|---|
| `--ss-text-primary` | `#ffffff` | Titles, active labels, feature names, inputs |
| `--ss-text-secondary` | `#cccccc` | Inactive tabs, secondary labels, tooltips |
| `--ss-text-muted` | `#999999` | Disabled/grayed features, hidden items, suppressed rows, section hints |

## Elevation, Radius & Typography

| Token | Value |
|---|---|
| `--ss-font-ui` | `Roboto` (bundled), `"Open Sans", "Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif` |
| `--ss-font-mono` | `"JetBrains Mono", "Cascadia Code", Consolas, monospace` |
| `--ss-font-size-base` | `13px` (dialogs/tree/menus), `14px` (topbar/tabs) |
| `--ss-font-size-sm` | `12px` (labels, hints, badges) |
| `--ss-radius-sm` | `3px` (inputs, search pill, toolbar buttons, chips) |
| `--ss-radius-md` | `5px` (primary buttons, context menus) |
| `--ss-shadow-dialog` | `0 5px 10px 0 rgba(0, 0, 0, 0.4)` |
| `--ss-shadow-menu` | `0 4px 12px rgba(0, 0, 0, 0.45)` |

## Exact Shell Geometry (measured at `1440×900`)

| Region | Measurement |
|---|---|
| Top document bar | `height: 40px`, full width |
| Far-left vertical icon strip | `width: 40px`, full height below topbar |
| Feature / Sketch toolbar | `height: 36px`, starts at `x=40px`, icon buttons `32×32px` (split arrows `18×32px`), icons `20×20px` |
| Left panel (Features + Parts) | `default width: 200px` (resizable), row height `26px`, top filter row `30px` |
| Left panel collapse handle | Floating tab centered vertically on panel right edge (`33×34px`) |
| Floating feature dialog | `width: 220px`, anchored by default at `(leftPanelWidth + 6px, 79px)`, draggable |
| Right-edge vertical tool rail | `width: 32px`, buttons `32×32px` |
| Bottom tab bar | `height: 30px`, tabs `~200px` wide (active tab has `#3e94ff` bottom accent bar) |
| Bottom-right inspect pills | Three `30×30px` icon buttons (`Measure`, `Diagnostics`, `Mass properties`) |
| View cube | Top-right overlay with 3D cube, curved rotation arrows, 4 cardinal arrows, RGB `X/Y/Z` triad, and display menu dropdown button directly below |
