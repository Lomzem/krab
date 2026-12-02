---
name: Krab
description: Pacific Coast Topo, a warm, glare-ready coastal field log for dropping, finding and collecting crab gear one-handed.
colors:
  background: '#f5f3ee'
  foreground: '#1f2e28'
  card: '#fcfaf6'
  action: '#bc421f'
  action-foreground: '#ffffff'
  primary: '#1b4d3e'
  primary-foreground: '#ffffff'
  primary-ink: '#1b4d3e'
  inverse: '#1b4d3e'
  inverse-foreground: '#ffffff'
  inverse-action: '#ffb08f'
  secondary: '#e6eae6'
  secondary-foreground: '#1f2e28'
  muted: '#e6eae6'
  muted-foreground: '#4d6058'
  accent: '#e3ede8'
  accent-foreground: '#1b4d3e'
  border: '#cfd7d2'
  input: '#7e8f87'
  ring: '#1d4ed8'
  destructive: '#b3261e'
  mark: '#a3256f'
  scrim: '#000000'
  warning: '#945600'
  position: '#1d4ed8'
  ring-map: '#0b3a8f'
  ring-map-separator: '#ffffff'
  map-ink: '#1f2e28'
  map-muted: '#5a6b63'
  map-paper: '#ffffff'
  map-sea: '#c7dee3'
  map-land: '#efece4'
  map-alert: '#b3261e'
  map-selected: '#a3256f'
  map-gear: '#bc421f'
  map-stone: '#f5f3ee'
  map-evergreen: '#1b4d3e'
  shell: '#1b4d3e'
  shell-foreground: '#ffffff'
  shell-muted: '#b8d2c8'
  shell-indicator: '#f08a65'
  shell-press: '#24604e'
  seam: '#1b4d3e'
  selection: '#f6c9b6'
  scrollbar: '#a9b7b0'
  background-dark: '#0f1915'
  foreground-dark: '#f0efea'
  card-dark: '#16241f'
  action-dark: '#eb744c'
  action-foreground-dark: '#140b08'
  primary-dark: '#2f6b57'
  primary-foreground-dark: '#f0efea'
  primary-ink-dark: '#b8d6c8'
  inverse-dark: '#24453a'
  inverse-foreground-dark: '#f0efea'
  secondary-dark: '#1e302a'
  secondary-foreground-dark: '#f0efea'
  muted-dark: '#1e302a'
  muted-foreground-dark: '#9eb3a9'
  accent-dark: '#13342a'
  accent-foreground-dark: '#d4e7dd'
  border-dark: '#2d443b'
  input-dark: '#62786e'
  ring-dark: '#7fb0ff'
  destructive-dark: '#ff8f84'
  mark-dark: '#f08ccb'
  warning-dark: '#ffd166'
  map-sea-dark: '#162926'
  map-land-dark: '#34413a'
  shell-dark: '#122b23'
  shell-foreground-dark: '#f0efea'
  shell-muted-dark: '#9eb3a9'
  shell-press-dark: '#1a3a30'
  seam-dark: '#2f6b57'
  selection-dark: '#5a3324'
  scrollbar-dark: '#3e584e'
typography:
  title:
    fontFamily: 'Atkinson Hyperlegible Next, ui-sans-serif, system-ui, sans-serif'
    fontSize: '1.25rem'
    fontWeight: 600
    lineHeight: '1.5rem'
    fontFeature: 'tnum'
  control:
    fontFamily: 'Atkinson Hyperlegible Next, ui-sans-serif, system-ui, sans-serif'
    fontSize: '1.0625rem'
    fontWeight: 600
    lineHeight: '1.375rem'
    fontFeature: 'tnum'
  body:
    fontFamily: 'Atkinson Hyperlegible Next, ui-sans-serif, system-ui, sans-serif'
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: '1.375rem'
    fontFeature: 'tnum'
  label:
    fontFamily: 'Atkinson Hyperlegible Next, ui-sans-serif, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 500
    lineHeight: '1.25rem'
    fontFeature: 'tnum'
  micro:
    fontFamily: 'Atkinson Hyperlegible Next, ui-sans-serif, system-ui, sans-serif'
    fontSize: '0.75rem'
    fontWeight: 600
    lineHeight: '1rem'
    fontFeature: 'tnum'
rounded:
  tag: '4px'
  chip: '6px'
  control: '8px'
  card: '12px'
  sheet: '16px'
  full: '9999px'
spacing:
  gap: '8px'
  edge: '12px'
  section: '16px'
components:
  button-drop:
    backgroundColor: '{colors.action}'
    textColor: '{colors.action-foreground}'
    typography: '{typography.title}'
    rounded: '{rounded.card}'
    padding: '8px 12px'
    height: '64px'
  button-action:
    backgroundColor: '{colors.action}'
    textColor: '{colors.action-foreground}'
    typography: '{typography.control}'
    rounded: '{rounded.control}'
    padding: '0 16px'
    height: '48px'
  button-solid:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-foreground}'
    typography: '{typography.control}'
    rounded: '{rounded.control}'
    padding: '0 16px'
    height: '48px'
  button-quiet:
    backgroundColor: '{colors.card}'
    textColor: '{colors.foreground}'
    typography: '{typography.control}'
    rounded: '{rounded.control}'
    padding: '0 16px'
    height: '48px'
  button-quiet-pressed:
    backgroundColor: '{colors.muted}'
  button-primary-outline:
    backgroundColor: '{colors.card}'
    textColor: '{colors.primary-ink}'
    typography: '{typography.control}'
    rounded: '{rounded.control}'
    padding: '0 16px'
    height: '48px'
  button-destructive-text:
    textColor: '{colors.destructive}'
    typography: '{typography.control}'
    rounded: '{rounded.control}'
    padding: '0 16px'
    height: '48px'
  kind-switch:
    backgroundColor: '{colors.muted}'
    rounded: '{rounded.card}'
    padding: '4px'
    height: '64px'
  kind-switch-option:
    textColor: '{colors.muted-foreground}'
    typography: '{typography.body}'
    rounded: '{rounded.control}'
    padding: '0 8px'
    height: '56px'
  kind-switch-option-selected:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-foreground}'
  tab-bar:
    backgroundColor: '{colors.shell}'
    textColor: '{colors.shell-muted}'
    typography: '{typography.control}'
    height: '48px'
  tab-bar-active:
    textColor: '{colors.shell-foreground}'
  tab-bar-pressed:
    backgroundColor: '{colors.shell-press}'
  gear-card:
    backgroundColor: '{colors.card}'
    textColor: '{colors.foreground}'
    rounded: '{rounded.card}'
  gear-row:
    typography: '{typography.control}'
    padding: '8px 12px'
    height: '64px'
  gear-badge-in-water:
    backgroundColor: '{colors.action}'
    textColor: '{colors.action-foreground}'
    rounded: '{rounded.control}'
    size: '40px'
  gear-badge-collected:
    backgroundColor: '{colors.accent}'
    textColor: '{colors.accent-foreground}'
    rounded: '{rounded.control}'
    size: '40px'
  pin-in-water:
    backgroundColor: '{colors.map-gear}'
    textColor: '{colors.map-paper}'
    typography: '{typography.label}'
    rounded: '{rounded.chip}'
    padding: '4px'
  pin-collected:
    backgroundColor: '{colors.map-stone}'
    textColor: '{colors.map-evergreen}'
    typography: '{typography.label}'
    rounded: '{rounded.chip}'
    padding: '2px 4px 2px 2px'
  pin-past:
    backgroundColor: '{colors.map-stone}'
    textColor: '{colors.map-muted}'
    typography: '{typography.label}'
    rounded: '{rounded.chip}'
    padding: '2px 4px 2px 2px'
  soak-chip:
    backgroundColor: '{colors.map-ink}'
    textColor: '{colors.map-stone}'
    typography: '{typography.micro}'
    rounded: '{rounded.tag}'
    padding: '0 4px'
  map-control:
    backgroundColor: '{colors.card}'
    textColor: '{colors.foreground}'
    rounded: '{rounded.card}'
    width: '44px'
  sheet:
    backgroundColor: '{colors.card}'
    textColor: '{colors.foreground}'
    rounded: '{rounded.sheet}'
  dock:
    backgroundColor: '{colors.card}'
    padding: '8px 12px'
    height: '80px'
  dock-status:
    backgroundColor: '{colors.secondary}'
    textColor: '{colors.foreground}'
    height: '56px'
  toast:
    backgroundColor: '{colors.inverse}'
    textColor: '{colors.inverse-foreground}'
    typography: '{typography.body}'
    height: '56px'
  input:
    backgroundColor: '{colors.card}'
    textColor: '{colors.foreground}'
    typography: '{typography.body}'
    rounded: '{rounded.control}'
    padding: '0 12px'
    height: '48px'
---

# Design System: Krab

## Overview

**Creative North Star: "The Evergreen Field Log"**

Krab is a coastal field tool held in one wet hand on a moving boat. The system frames a full-bleed coastal map between a committed Pacific evergreen header and an evergreen-ruled bottom dock, lays warm stone and paper surfaces inside that frame, and spends its one loud color, a sunbaked cedar-terracotta, on gear that is in the water and on the action that puts it there. Everything else stays quiet so the buoys read first in bright glare and at dusk.

Density is low and targets are large: primary controls sit at 48 to 64 px, nothing interactive drops below 44 px, and every number is tabular so soak times and distances do not jitter as they tick. Type is a single hyperlegible sans in three weights. Depth is mostly tonal; soft shadows appear only on what floats over the map or slides over the app.

The world rejects the clinical pale-mint chart utility it replaced: no hospital-teal chrome, no sterile edge-to-edge gray lists. Gear is grouped into rounded paper cards on stone, and the dark theme shifts the same structure into deep coastal spruce with birch-ivory ink and a luminous terracotta.

**Key Characteristics:**

- Committed evergreen shell on top and an evergreen seam on the dock frame the map.
- Cedar-terracotta marks gear in the water and the Drop action, nothing else.
- Warm stone ground with warm paper cards; grouped, rounded lists.
- One typeface, Atkinson Hyperlegible Next, at 400, 500 and 600, with tabular numbers everywhere.
- Pin borders carry state: solid in the water, dashed collected, dotted past.
- Large single-tap targets: 44 px floor, 48 px controls, 64 px Drop and gear rows.

## Colors

A warm coastal palette: evergreen frame, stone and paper surfaces, spruce ink, and a single terracotta signal.

### Primary

- **Sunbaked Cedar Terracotta** (#bc421f; dark #eb744c): the `action` token. Fills the Drop button, the in-water gear badge on Gear list rows and the nearest-gear tray, and the in-water map pin (`map-gear`). In dark mode it brightens to a luminous terracotta and its text turns to near-black ember (#140b08).
- **Pacific Evergreen** (#1b4d3e; dark #2f6b57): the `primary` token. Fills the selected Pot/Net option, solid buttons such as Done and Collect, and checked filter boxes. The same hue is the `shell` (#1b4d3e; dark #122b23), the `seam` rule over the dock (#1b4d3e; dark #2f6b57), the `inverse` toast (#1b4d3e; dark #24453a), and the collected-pin stroke (`map-evergreen`).
- **Evergreen Ink** (#1b4d3e; dark #b8d6c8): the `primary-ink` token. Text and border for outline buttons and text links such as Show steps, so evergreen text stays legible on dark cards.

### Secondary

- **Ember Indicator** (#f08a65): the `shell-indicator` token. The 3 px underline under the active tab. It is a lighter terracotta tuned to read on the evergreen shell in both themes.
- **Pale Kelp** (#e3ede8; dark #13342a): the `accent` token with Evergreen text (#1b4d3e; dark #d4e7dd). The collected gear badge and checked day choices.
- **Salmon Light** (#ffb08f): the `inverse-action` token. Undo, Retry and the countdown bar on the evergreen toast.

### Tertiary

- **Signal Blue** (#1d4ed8; dark #7fb0ff): the `ring` focus outline and the `position` marker for my boat. **Chart Navy** (#0b3a8f) is the outer focus ring on map pins (`ring-map`), with a white separator (#ffffff).
- **Kelp Magenta** (#a3256f; dark #f08ccb): the `mark` token and `map-selected`. The ring around gear chosen through Show on map.
- **Brine Red** (#b3261e; dark #ff8f84): the `destructive` token and `map-alert`. Delete drop, field errors and problem banners.
- **Dusk Amber** (#945600; dark #ffd166): the `warning` token. The dot for Rough position and Location is off.

### Neutral

- **Coastal Stone** (#f5f3ee; dark #0f1915 Deep Spruce): the `background` ground behind lists and screens, and `map-stone`, the fill of collected and past pins.
- **Warm Paper** (#fcfaf6; dark #16241f): the `card` token. Gear cards, the dock, sheets, inputs and floating map controls.
- **Spruce Ink** (#1f2e28; dark #f0efea Birch Ivory): the `foreground` token and `map-ink`, which fills the soak-time chip.
- **Lichen Gray** (#e6eae6; dark #1e302a): `secondary` and `muted`. The dock status strip, the Pot/Net track and pressed quiet buttons.
- **Moss Slate** (#4d6058; dark #9eb3a9): `muted-foreground`. Secondary lines, field labels and unselected Pot/Net text.
- **Driftwood Line** (#cfd7d2; dark #2d443b): the `border` token between rows and under sheet headers.
- **Wet Rock** (#7e8f87; dark #62786e): the `input` token. Strokes on fields, quiet buttons and map controls, and the sheet handle.
- **Shell Sage** (#b8d2c8; dark #9eb3a9): `shell-muted`, inactive tab text. **Shell Press** (#24604e; dark #1a3a30) is the pressed tab.
- **Chart Sea** (#c7dee3; dark #162926) and **Chart Land** (#efece4; dark #34413a): `map-sea` and the Street map land fill in `base-style.ts`. The map canvas uses the same stone family as the chrome so land and water read as one world.
- **Chart Muted** (#5a6b63): `map-muted`, the stroke and text of past-trip pins. **Map Paper** (#ffffff) keylines in-water pins and separates focus rings.

### Named Rules

**The Terracotta Means In-Water Rule.** Cedar-terracotta marks gear that is in the water and the action that puts gear there. Collected gear turns to evergreen on stone or pale kelp; destructive actions use Brine Red, never terracotta.

**The Evergreen Frame Rule.** Evergreen holds the frame (shell, seam, toast) and confirms selection (Pot/Net, solid buttons, checked boxes). It never signals an alert or an error.

**The Day-Lit Pins Rule.** Map markers keep their light palette in both themes: `map-gear`, `map-paper`, `map-stone`, `map-ink`, `map-evergreen` and `map-muted` do not change in dark mode. Only the sea and land change, so a pin looks the same at noon and at dusk.

## Typography

**Display Font:** Atkinson Hyperlegible Next (with ui-sans-serif, system-ui, sans-serif)
**Body Font:** Atkinson Hyperlegible Next (with ui-sans-serif, system-ui, sans-serif)

**Character:** One hyperlegible sans, self-hosted at 400, 500 and 600, with distinct letterforms that survive glare, spray and a quick glance. Weight, not a second family, carries hierarchy.

### Hierarchy

- **Title** (600, 1.25rem, 1.5rem line): screen headings (Gear, Past trips), sheet titles, the Drop button label, and distances on gear rows and the nearest-gear tray.
- **Control** (600 or 500, 1.0625rem, 1.375rem line): button labels, tab labels (500 inactive, 600 active), gear names in rows (500), and the first line of the dock status.
- **Body** (400 to 600, 1rem, 1.375rem line): field values, drop labels, toast text (500), section headings in lists (600) and Pot/Net options (600).
- **Label** (500, 0.875rem, 1.25rem line): field labels, soak time and catch lines under gear names, pin numbers (600), and map status pills.
- **Micro** (600, 0.75rem, 1rem line): the soak-time chip under map pins only.

### Named Rules

**The One Family Rule.** Atkinson Hyperlegible Next is the only face, at 400, 500 and 600. Hierarchy comes from the five sizes and these weights; there is no 700 and no second family.

**The Tabular Truth Rule.** Numbers are tabular everywhere (`font-variant-numeric: tabular-nums` on the root), so soak times, distances, depths and counts hold their width while they change.

## Layout

The app is a single full-height column (`100dvh`) in three bands. The top band is the evergreen shell: a three-column tab bar (Map, Gear, Past trips) 48 px tall (44 px on short screens) under the top safe-area inset. The middle band scrolls and holds the screen; on Map it is the full-bleed coastal map. The bottom band is the dock: a 2 px seam rule, then a 56 px status strip on Lichen Gray, then an 80 px action panel on Warm Paper with the Pot/Net switch and the Drop button, padded by the bottom safe-area inset. The dock content is capped at 42rem and centered.

Spacing follows three tokens: `gap` (8px) between sibling controls, `edge` (12px) for map-control margins and row padding, and `section` (16px) for screen gutters and sheet padding. Gear cards sit 16 px in from each side on the stone ground; section headings sit 20 px in, aligned with the row content.

Responsive behavior is height-first and container-first, not width-first. A `compact` variant applies at a viewport height of 26rem or less and shortens the tab bar, dock and Drop button. The map is a size container: at a map height of 26rem or less (`short-map`) the map controls turn horizontal, and at 13rem or less (`tiny-map`) they reflow again. Gear rows wrap their distance column under the name when the row is narrower than 22rem (18rem when a direction shows). The Pot/Net switch, the 44 px `Next drop` edit button and the Drop button share one row so the Drop button takes the remaining width at 320 px; a dot on `Next drop` shows prepared details.

### Named Rules

**The Shell-and-Dock Rule.** The evergreen shell sits on top and the seam-ruled dock sits at the bottom; the map fills the space between and never sits under either. A status strip appearing in the dock never resizes the map view.

**The 44 Floor Rule.** No interactive target is smaller than 44 by 44 px. Primary buttons and fields are 48 px tall; Drop, the Pot/Net switch and gear rows are 64 px tall.

## Elevation & Depth

Krab is tonal first. Screens layer Warm Paper cards on Coastal Stone and separate rows with Driftwood Line borders, with no shadow. Soft, neutral shadows appear only on things that float over the map or slide over the app: map controls and pins, the Drop button, and sheets. The backdrop behind a sheet is the scrim at 40%.

### Shadow Vocabulary

- **Float Low** (`box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`): the Drop button, the selected Pot/Net option, map status pills and the attribution pill.
- **Float Mid** (`box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)`): the floating map control stack, in-water pins and group pins.
- **Sheet Lift** (`box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)`): bottom sheets.
- **Footer Edge** (`box-shadow: 0 -4px 12px -8px var(--color-scrim)`): the sticky footer of a sheet, to separate it from scrolled content.

### Named Rules

**The Float-Only-Over-Map Rule.** A shadow means the element floats over the map or over the app. Gear cards, list rows, the dock and the shell stay flat; they use borders and tone.

## Shapes

Corners are gently rounded and nested: an outer container uses a larger radius than the controls inside it. Gear cards, the Pot/Net track, the Drop button and the floating map controls use 12px; buttons, fields, gear badges and Pot/Net options use 8px (the `--radius` control radius); map pins use 6px; the soak-time chip uses 4px; sheets round only their top corners at 16px. Status dots and the sheet handle are fully round.

Borders carry meaning. Cards and rows use a 1 px Driftwood Line; fields and quiet buttons use a 1 px Wet Rock stroke, which becomes a 2 px Brine Red stroke when invalid. Map pins use a 2 px border whose style shows state: solid white keyline in the water, dashed evergreen when collected, dotted Chart Muted on past trips. The active tab shows a 3 px Ember Indicator bar with rounded top corners, inset 16 px from each side of the tab.

### Named Rules

**The Border Speaks State Rule.** On the map, border style alone separates in-water (solid), collected (dashed) and past (dotted) gear, so state reads without color.

## Components

### Buttons

Tactile, wide and plain: a solid fill or a crisp stroke, no gradients, and a quick darken on press.

- **Shape:** gently rounded (8px), at least 48 px tall, 16 px side padding, Control type at 600.
- **Drop (signature primary):** Sunbaked Cedar Terracotta fill with white text, 12px corners, 64 px tall (56 px compact), Title type, a 22 px pot or net icon before the label, and Float Low. A second line in Label type shows Finding position or without position.
- **Solid:** Pacific Evergreen fill with white text. Used for Done and for Collect when it leads.
- **Action:** terracotta fill, for the leading gear-sheet action when gear is in the water.
- **Quiet:** Warm Paper fill, 1 px Wet Rock stroke, Spruce Ink text. Used for End trip and secondary sheet actions.
- **Primary outline:** Warm Paper fill, 1 px Evergreen Ink stroke and text.
- **Destructive text:** no fill, Brine Red text, for Delete drop.
- **Press / Focus:** filled buttons drop to 95% brightness on press (90% for Drop) and stroked buttons fill with Lichen Gray, over 90 ms with ease-out. Keyboard focus shows a 3 px Signal Blue outline 3 px outside the button. A disabled button keeps its place at 60% opacity.

### Chips

- **Map pins:** 2 px border, 6px corners, Label type at 600, gear icon then number. In-water pins are terracotta with a white keyline and Float Mid. Collected pins are stone with a dashed evergreen border and a 2 px white outline. Past pins are stone at 85% with a dotted Chart Muted border.
- **Soak-time chip:** Spruce Ink fill, Coastal Stone text, Micro type, 4px corners, a 1 px white outline, centered under the pin.
- **Selected and focus rings:** gear chosen through Show on map gets a 3 px Kelp Magenta ring 2 px out on white. A focused pin shows a 3 px white ring, then a 3 px Chart Navy ring, outside any magenta ring.

### Cards / Containers

- **Corner Style:** 12px.
- **Background:** Warm Paper on Coastal Stone.
- **Shadow Strategy:** flat (see Elevation & Depth).
- **Border:** 1 px Driftwood Line around the card and between rows; the last row has no divider.
- **Internal Padding:** rows are 64 px tall with 8 px by 12 px padding and a 12 px gap. Each row leads with a 40 px gear badge (terracotta in the water, pale kelp when collected), then name, label and soak time, then the distance in Title type with a bearing arrow.

### Inputs / Fields

- **Style:** Warm Paper fill, 1 px Wet Rock stroke, 8px corners, 48 px tall, 12 px side padding, Body type. Labels sit above in Label type and Moss Slate.
- **Focus:** a 3 px Signal Blue outline 3 px outside the field. The caret is terracotta.
- **Error / Disabled:** the stroke becomes 2 px Brine Red, and the message shows below on a 10% Brine Red banner.

### Navigation

- **Tab bar:** the evergreen shell holds three equal tabs in Control type. Inactive tabs use Shell Sage at 500; the active tab uses white at 600 with the 3 px Ember Indicator underline. A pressed tab fills with Shell Press. Keyboard focus shows a 3 px outline in the shell foreground color, 6 px inside the tab edge.

### Pot/Net Switch

A segmented radio group: a Lichen Gray track with 12px corners and 4 px padding, 64 px tall. Each option is 56 px tall with 8px corners, in Body type at 600 and Moss Slate. The selected option fills with Pacific Evergreen, shows white text, a check mark and Float Low.

### Dock Status and Toast

The status strip is 56 px tall on Lichen Gray. With a fix it is one button: a 40 px terracotta gear badge, the nearest gear name, the soak time in tabular Spruce Ink, then the distance in Title type and a bearing arrow. A toast covers the strip in place: an evergreen `inverse` band with white text, Salmon Light Undo or Retry links, and a 3 px Salmon Light countdown bar along the bottom. It rises 4 px as it fades in over 180 ms and leaves at once.

### Bottom Sheet

Warm Paper, top corners at 16px, Sheet Lift, at most 88% of the viewport height. A 40 by 4 px Wet Rock handle tops a header with the title in Title type and a 44 px Close button, divided from the body by a Driftwood Line. The footer holds the actions on Warm Paper with the Footer Edge shadow over the bottom safe-area inset. Sheets slide up as they open, appear at once under reduced motion, and close at once.

### Floating Map Controls

A single Warm Paper column with 12px corners, a 1 px Wet Rock stroke and Float Mid, 12 px in from the top-right of the map. Each control is 44 px square, separated by a 1 px Driftwood Line inset 8 px. Focus shows a 3 px Signal Blue ring 6 px inside the control edge. The attribution pill uses the same paper, stroke and corners at the bottom-left, 44 px tall, in Label type with Float Low. It shows `© OpenMapTiles © OpenStreetMap` as the map opens, then folds at once into a 44 px square `Map credits` info button after 5 seconds or on the first touch of the map, and stays folded until the map opens again. Either form opens the Map credits popover with the OpenFreeMap, OpenMapTiles and OpenStreetMap links.

## Do's and Don'ts

### Do:

- **Do** frame every screen with the evergreen shell (#1b4d3e) on top and the 2 px evergreen seam above the dock.
- **Do** keep Sunbaked Cedar Terracotta (#bc421f) for gear in the water and the Drop action only.
- **Do** group lists into Warm Paper cards (#fcfaf6) with 12px corners and 1 px Driftwood Line dividers, inset 16 px on Coastal Stone (#f5f3ee).
- **Do** keep every target at least 44 px, controls at 48 px, and Drop and gear rows at 64 px.
- **Do** use the three spacing tokens (`gap` 8px, `edge` 12px, `section` 16px) and the type tokens in `src/app.css`; add a token there before using a new value.
- **Do** show keyboard focus as one 3 px Signal Blue ring 3 px out on chrome, and a white then Chart Navy ring on map pins.
- **Do** keep entry motion short (180 ms receipt, 90 ms press, ease-out) and drop it to 0 ms under reduced motion.

### Don't:

- **Don't** use clinical pale-mint or hospital-teal chrome, or sterile edge-to-edge gray lists.
- **Don't** put terracotta (#bc421f) text or marks on the evergreen shell; use the Ember Indicator (#f08a65) there.
- **Don't** use terracotta for destructive or error states; use Brine Red (#b3261e).
- **Don't** add a second typeface or a 700 weight.
- **Don't** add shadows to gear cards, list rows, the dock or the shell.
- **Don't** change map pin colors for dark mode; only the sea and land change.
- **Don't** use raw colors, off-scale text sizes or arbitrary spacing in chrome; only the MapLibre style, SVG paint and safe-area insets may hold raw values.
