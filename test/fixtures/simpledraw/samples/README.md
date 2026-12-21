# SimpleDraw sample files

> **In this repo:** copied on 2026-12-15 from the OpenFloorPlan project's SimpleDraw samples, unchanged apart from this note and the removal of references to the project's private working files. The tests read this copy. `38-l-stair-parts` was written by an agent, not exported by SimpleDraw (see its row below).

Sample drawings for the SimpleDraw ↔ OpenFloorPlan converter.
The format is described in `../format-reference.md`.

- **App version:** `simple-draw` commit `ede2549c` (dev, 2026-12-13), run locally.
- **Account:** the shared Supporter test account. That level has every paid feature,
  including colour, images and the electrical symbol pack.
- **Date made:** 2026-12-14.

## How the files were made

Every `.json` here was written by SimpleDraw itself, except `38-l-stair-parts`, which an
agent wrote (route **agent**, below). There are six routes, named in the "Made" column
below:

| Route | How the file was produced |
|---|---|
| **app** | Drawn in the app's own UI, then saved with **Download Drawing**. |
| **gen+resave** | A script wrote the drawing; the app loaded and re-saved it (details below). |
| **app+gen+resave** | Started in the UI (image uploads), edited by script, then loaded and re-saved. |
| **opened** | A drawing in the public gallery, opened in the app and saved with **Download Drawing**. |
| **stored** | The cloud copy as stored, written with the app's own file-writer function (details below). Not opened or re-saved. |
| **agent** | Written by an agent, not by SimpleDraw: a copy of another sample with one element changed by hand. Not yet loaded in the app; until Diarmid loads it, it shows only what the format reference says the app reads. |

- **Download Drawing** writes the same file as Save → "To your Computer"
  (both go through the same file-writing code in the app). It was used because a
  signed-in paid account's Save goes to the cloud.
- **gen+resave**, step by step:
  1. A script wrote the drawing in the shape the app's tools write. The defaults for
     every item type were captured first, by placing each one with the UI and saving.
     Those two saves are `../item-defaults-catalogue-1.json` and `-2.json` (together they
     cover all types but `shower` and `tumbleDryer`). They are evidence for the defaults
     tables, not samples: the items sit in an unordered grid.
  2. The app loaded the file with its own load function, `loadFile` (what "Load from
     Your Computer" runs).
  3. The app saved it with Download Drawing.

  The comparison of each loaded file with its saved file is under "What the app
  changed".
- **stored** (36, 37), step by step:
  1. The cloud copy was fetched from the drawing's public view address.
  2. It was passed through the app's own `drawingFileJson`. That is the function behind
     Download and "Download all my data", so the result is the file the drawing's owner
     would get.
  3. Nobody pressed a button for them: only the owner can download a stored copy.

**PNGs** are the app's own Export (image, Pixels mode, 2000 px wide, logo on, other
settings default). They are taken from the same drawing straight after its save. There
are none for 34–37.

**Coordinates in the descriptions below** are what the app shows: metres from the top-left
of the canvas, y down. The files hold centre-origin, y-up values (format reference §4).

## Files

### Floor plan mode

| File | Shows | Made | Notes |
|---|---|---|---|
| `01-single-wall` | One external wall, drawn left to right | gen+resave | 0.3 m thick, all on the outside (left of travel), which is above the line on screen. |
| `02-rectangular-room` | Closed room of 4 external walls sharing 4 points, drawn clockwise on screen | gen+resave | Walls' bodies fall outside the room. |
| `03-wall-junctions` | L (2 walls share a point), T (a wall ends on the middle of another, which is **not** split), X (4 walls from one shared point) | gen+resave | Internal walls, 0.05 + 0.05. |
| `04-wall-thicknesses` | 0.3 external walls, with 0.1, 0.2 and 0.05 internal walls meeting them and each other | gen+resave | |
| `05-wall-widths-and-separators` | Width on one side only, either side, uneven; centred internal; zero-width internal wall; plain dashed line as a separator; the same external wall drawn in each direction | gen+resave | The direction of drawing decides which side `outsideWidth` is on. |
| `06-door-kinds` | One door of each of the 8 kinds | gen+resave | |
| `07-door-leaf-counts` | Hinged single and double; pocket and barn double; sliding panels ×2 and ×3 (max); bifold ×2 and ×8 (max) | gen+resave | |
| `08-door-glazing-and-opening` | Hinged at 0/25/50/100% open; glazed hinged, pocket and bifold; barn with arrows off | gen+resave | Glazing shows only in 3D. |
| `09-door-hinge-swing-offset` | Hinge left/right × inward/outward; offset 0.1 and 0.26 into the wall; own height 2.1 m; arch with height; a door stored from the wall's **end** point; a door in an internal wall | gen+resave | Compare the PNG with the hinge table in format reference §10.3. |
| `10-windows` | 1, 2, 3 and 0 panes; offset 0 and 0.25; sill 1.0 + height 1.0; frame colour | gen+resave | Sill, height and colour show only in 3D. |
| `11-room-labels` | A flat with room names as text, and a filled rectangle with an `{a}` area label | gen+resave | SimpleDraw has no room element; this is how people name rooms. |
| `12-staircases` | Straight flights: default, rotated 180° with 14 treads, rotated 90°; an "L stair" made of 2 flights and a rectangle as landing | gen+resave | No L/U stairs, landings or winders exist. The 2D symbol does not show which way is up; it rises toward the item's local +y. |
| `13-furniture` | Every bathroom, bedroom and living-area item at its defaults, each labelled | gen+resave | |
| `14-rotated-and-mirrored-items` | Bed at 0°, 90° and 30°; cupboard hinged left and right; sink at 180°; trapezoid with an offset top | gen+resave | No mirror flag exists; this is as close as the app gets. |
| `15-kitchen` | Base run (drawer unit, door units, sink, dishwasher, hob, oven, fridge), wall cabinets and hood, island cabinet, washer and dryer; 3D colours per item (`colors3d`) and drawing-wide (`drawingStyle3d`) | gen+resave | Wall cabinets overlap the base units in plan, as they do in real drawings. No worktop element exists. |
| `16-electrical` | All 19 electrical and lighting symbols; wall-mounted ones against a wall; identifiers incl. `labelSide: left`; CO alarm along the left wall | gen+resave | Paid item pack. |
| `17-3d-heights-and-colours` | Item heights, shelf boards, drawer count, item colours; floor, sanitaryware, door-leaf and window colours in `drawingStyle3d`; a door with its own leaf colour | gen+resave | Visible only in 3D, so the PNG shows little. |
| `24-images` | A background (traced) image, imported with "Draw over a PDF or Image", traced with walls; and a placed image | app+gen+resave | Images in `images/` (3aa3d408 = background sketch, 529bf518 = placed tile); both made for these samples. **Surprise:** the placed image is 4:3 but the app saved `aspectRatio: 1`, so it draws squashed. The same image id came back when the same file was uploaded in two runs. |
| `25-compass-scale-origin` | Compass roses (default, −30° with label "North", 90° with no label); scale bars (2 m and 3 m with `scaleSize` 1.5); the drawing origin moved to bottom-left, y up, offset (1, 0.5) | gen+resave | The origin changes only the rulers, not stored values. |

### Both modes

| File | Mode | Shows | Made | Notes |
|---|---|---|---|---|
| `18-lines-styles` | basic | All 8 dash styles; dash length ×5; widths; colours; the 5 line endings incl. a resized arrowhead; lines in front of and behind a filled shape | gen+resave | |
| `19-polylines` | basic | An open chain and a closed chain of lines sharing points (what the Multiline tool makes) | gen+resave | No polyline element exists. |
| `20-curves` | basic | Default curve; fully round (`smoothing` 0) and coloured; straight segments (`smoothing` 1) and dashed; a closed curve; a curve with an arrowhead | gen+resave | |
| `21-shapes-and-fills` | basic | Rectangles (plain, rounded, filled and coloured, dashed); circle, ellipse, quarter arc, filled 45°–315° arc, centred thick outline; grids with plain and different inner lines; trapezoid, triangle and parallelogram; a rotated filled triangle; a "hole" | gen+resave | No shape with a hole exists: the "hole" is a white circle on top. |
| `22-text-and-placeholders` | floorplan | Plain, large, coloured, rotated, multi-line and vertical text; item labels attached to and referencing an item; all item tokens `{w} {l} {h} {a} {p}`; trapezoid tokens; door and window tokens; an escaped `\{w}`; a token with no reference | gen+resave | |
| `23-measurements` | floorplan | Wall length and interval labels on, off and at the edges; an offset and text size; centre-line length on an internal wall; item dimensions always shown; gap measurements to walls; a plain line used as a dimension; a line with `measureToLine: false`; drawing-wide settings with units omitted | gen+resave | The labels are computed, never stored: only settings are in the file. Save added the older measurement fields (format reference §7.4). |
| `26-drawing-order` | basic | Overlapping filled shapes; lines in front of and behind them | gen+resave | No layers, groups or locking exist. |

### Basic mode

| File | Shows | Made | Notes |
|---|---|---|---|
| `27-basic-garden` | Garden: fence, lawn, patio grid, pond, trees, shed, curved path, labels, compass, scale bar | gen+resave | |
| `28-basic-shed-base-imperial` | 8 ft × 6 ft shed base with joist lines and measurements, on a drawing in feet | gen+resave | `units: "ft"`, but every stored value is in metres. |

### Whole plans

| File | Shows | Made | Notes |
|---|---|---|---|
| `29-gallery-small-ground-floor-plan` | Public gallery drawing "Small Floor Plan" (simpledraw.app/draw/view/13d355d6-e763-4000-b0d9-518d6453ac98) | opened | Diarmid's; cleared for use 2026-12-14. Carries `data.saved: true` from an old release. |
| `30-gallery-large-ground-floor-plan` | Public gallery drawing "Large Floor Plan" (…/99b922fc-1506-4fed-a0bc-a27f92e3f5e1), traced over a background image at 40% opacity | opened | Diarmid's; cleared for use 2026-12-14. Image below. Carries `data.saved: true`. |
| `31-one-bedroom-flat` | One-bedroom flat: living/kitchen, bedroom, bathroom, hall, store; doors incl. a pocket door; windows; furniture | gen+resave | |
| `32-two-storey-house` | Two-storey house, furnished, with stairs. Both floors side by side on one canvas | gen+resave | SimpleDraw has no levels; this is how people draw it. |
| `33-basic-allotment` | Basic-mode allotment plot: beds, greenhouse, shed, compost, path, dimensions on the boundary | gen+resave | |

### Written by an agent

| File | Shows | Made | Notes |
|---|---|---|---|
| `38-l-stair-parts` | Sample 12 with its rectangle landing `i-UQv08ZGIXk` replaced by a flat staircase part (`treads: 1`, `height: 0`, `base: 1.2`), the same 0.9 × 0.9 footprint at (3.35, −2), turned as flight A (`angle` −1.570796): an L-stair built from parts | agent | Written 2026-12-15 as the converter's implementation notes (§4.2) construct it. Everything else is sample 12 unchanged, the text "L stair: 2 flights + a rectangle as landing" included. No PNG. **Not exported by SimpleDraw:** it has not been loaded in the app yet. |

### Empty drawings and older formats

| File | Shows | Made | Notes |
|---|---|---|---|
| `34-empty-floorplan` | New drawing, Floor Plan chosen | app | `data` is `{}`, and there is no `versionDescription`. |
| `35-empty-basic` | New drawing, Basic chosen | app | As above. |
| `36-old-format-v0-small-ground-floor-plan` | Drawing 29 as stored, last saved 2026-03-11 by the production app of the time. **No `formatVersion`** (version 0) | stored | Lacks every top-level key added since. Has `precision: 1`, and `selected`/`highlighted` on most elements. |
| `37-old-format-v2-large-ground-floor-plan` | Drawing 30 as stored, last saved 2026-11-21 at **format version 2** | stored | Identical to 30 apart from `formatVersion`. |

The comparison of 36/37 with 29/30 is in format reference §17.4.

### Images (`images/`)

Named `{imageId}.{ext}`, the layout "Download all my data" uses. Each was fetched from
`https://services.simpledraw.app/images/{imageId}`.

| File | Used by | Source |
|---|---|---|
| `54309ee9-9c22-45b1-9668-32501e1cc8b9.jpg` | 30, 37 (background) | Wikimedia Commons `File:Sample_Floorplan.jpg`, released into the public domain by its author, Boereck. Diarmid checked the Commons page on 2026-12-14. |
| `3aa3d408-37a7-48a0-8316-ff98478dd06d.png` | 24 (background) | Made by script for these samples (a simple plan sketch). Free to publish. |
| `529bf518-907a-433e-80b5-3fd88cd43ca1.png` | 24 (placed image) | Made by script for these samples (a coloured tile). Free to publish. |

## What the app changed when it re-saved the generated files

Comparing each loaded file with the saved file:

- **No elements were added, dropped or moved.**
- **All:** `exportSettings` was added, filled from the account's preferences.
- **23, 28, 33:** the older measurement fields (`showPrimaryMeasurement`,
  `showSecondaryMeasurementAt` and so on) were added to lines that use the current ones.
- **25, 27:** scale-bar `length` was recomputed (only floating-point noise).

## Coverage left out, and why

| Asked for | What happened |
|---|---|
| Rooms with area display (4) | No room element. Names are text; an area is `{a}` on a shape (11). |
| L-shaped stair, winders (5) | Not supported. Approximated with 2 flights and a landing (12). |
| Levels, two-storey (6) | Not supported. Drawn side by side on one canvas (32). |
| Wall heights, finishes, colours per wall or side (8) | Not stored. All walls are 2.4 m and grey in 3D. A wall's 2D `color` exists; no sample changes it. |
| Invisible / non-wall separators (1) | No such type. Shown with a zero-width wall and a dashed plain line (05). |
| Mirrored item (7) | No mirror flag. Hinge side and rotation shown instead (14). |
| Polylines, arcs (9) | Polylines are chained lines (19). Arcs are partial circles, an item (21). There is no arc line. |
| Filled shape with a hole (9) | Not possible. A white shape on top, labelled as such (21). |
| Text "attached to an element" (10) | Only items can be attachment targets; doors, windows and lines cannot. Shown (22). |
| Dimensions "of each kind" (11) | Dimensions are display settings on lines and items, not elements. All the kinds of setting are shown (23). |
| Layers, grouping, locking (14) | Not supported. Only front/back for lines and the background image (26, 24). |
| Older format files | 36 (version 0) and 37 (version 2) are genuine stored copies. No file at version 1 or 3 was found. |
