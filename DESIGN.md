---
name: Brand Folio
description: A calm editorial workspace for brands, credentials, channels and content.
colors:
  canvas: "#f5f5ef"
  surface: "#fffefb"
  subtle: "#edf2e8"
  text: "#20352d"
  muted: "#526358"
  border: "#d8dfd4"
  control: "#81917f"
  primary: "#234d42"
  primary-hover: "#193d34"
  danger: "#922f29"
  danger-surface: "#fff0ed"
  warning: "#66501d"
  warning-surface: "#fff7e5"
typography:
  headline:
    fontFamily: '"Segoe UI", ui-sans-serif, system-ui, sans-serif'
    fontSize: "30px"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  title:
    fontFamily: '"Segoe UI", ui-sans-serif, system-ui, sans-serif'
    fontSize: "21px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  body:
    fontFamily: '"Segoe UI", ui-sans-serif, system-ui, sans-serif'
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: '"Segoe UI", ui-sans-serif, system-ui, sans-serif'
    fontSize: "14px"
    fontWeight: 600
  compact-heading:
    fontFamily: '"Segoe UI", ui-sans-serif, system-ui, sans-serif'
    fontSize: "24px"
    fontWeight: 650
  input:
    fontFamily: '"Segoe UI", ui-sans-serif, system-ui, sans-serif'
    fontSize: "16px"
    fontWeight: 400
  metadata:
    fontFamily: '"Segoe UI", ui-sans-serif, system-ui, sans-serif'
    fontSize: "12px"
    fontWeight: 400
rounded:
  control: "8px"
  surface: "14px"
  mobile-dialog: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  compact: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  section: "40px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    padding: "11px 16px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.control}"
  surface:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.surface}"
    padding: "24px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
  nav-selected:
    backgroundColor: "{colors.subtle}"
    textColor: "{colors.primary}"
    rounded: "{rounded.control}"
---

# Design System: Brand Folio

## Overview

**Creative North Star: "Workspace editoriale"**

Brand Folio is a working environment for people maintaining several brands. Its
personality is composed, concrete and approachable. The existing green and warm
light surfaces remain recognizable; hierarchy, legibility and repeatable controls
carry the identity. This direction was selected by the agent under the user's
explicit delegation of stylistic and UX decisions.

Screens present actual accounts, materials and tasks before explanations. Marketing
compositions belong outside the authenticated workspace. Product naming and the
final logo remain open product decisions; this system does not rename the product.

**Key Characteristics:**
- Light, warm surfaces with dark green actions and selections.
- Moderate density with clear groups and generous separation between tasks.
- Familiar controls, visible states and direct Italian labels.
- Brand artwork is content, separate from application chrome.

## Colors

The palette combines forest green with warm paper neutrals. Values in the
frontmatter map to `--color-*` tokens in `deploy/railway/hub/public/system.css`.

### Primary
- **Forest:** primary actions, active navigation, links and focus indicators.
- **Deep forest:** hover feedback on primary actions.

### Neutral
- **Paper:** canvas; **Warm white:** editable surfaces and containers.
- **Sage wash:** selected navigation and informative panels.
- **Ink:** headings and primary text; **Muted ink:** supporting text, never a
  substitute for disabled semantics.
- **Divider:** structural separation; **Control stroke:** interactive boundaries.
  These have distinct roles: a subtle divider is not a sufficient input boundary.

### Semantic
- **Brick:** errors, paired with an explanation and recovery action.
- **Ochre:** warnings that need attention but do not block the whole workspace.

**The Brand Boundary Rule.** A brand's saved colors affect its avatar and artwork,
not application navigation, button priority or status meanings.

## Typography

One platform sans stack serves headings, labels and content. Segoe UI is used
where available; other operating systems use their own system sans. No external
font request is required, and the system does not promise identical glyph metrics
on every OS. Inter was previously declared but not supplied as a font asset; it
is no longer part of the active stack.

Page headings use the headline token; section titles use the title token.
Subheadings use 17px. Buttons, form labels and body helper UI use 14px; metadata
uses 12–13px. Inputs use 16px, including on mobile. Body prose stays within 72ch.
Mobile page headings use 27px. Balanced heading wrapping is progressive enhancement.

**The Task Label Rule.** Name the destination or action: “I tuoi brand”,
“Collegamenti”, “Aggiorna canali”. Avoid promotional slogans and decorative kickers.

## Layout

Desktop uses a persistent 224px sidebar, a 68px breadcrumb header and a content
container up to 1320px including gutters. Main gutters are 40px, or 48px above
1500px. At 1100px the sidebar becomes 208px, main gutters become 32px, and secondary
columns stack. Below 700px navigation becomes an in-flow labeled row, the header
becomes 52px and content gutters become 20px. All global destinations remain
reachable. Brand tabs wrap on small screens rather than hiding destinations.

Brand summaries use a responsive three/two/one-column collection. Credentials use
platform sections, credential identities and channel rows, not a generic KPI
dashboard. Credential refresh belongs to the identity it operates on. Brand
assignment belongs to the channel row. These product relationships must survive
visual changes.

Spacing uses the frontmatter scale. A heading sits close to its supporting text;
separate tasks receive larger gaps. Forms use a 24px field rhythm. Related columns
stack on mobile; the identity form's paired fields become a single column.

## Elevation & Depth

Default surfaces are flat, separated by borders and tonal changes. Brand cards
change border and background on hover without moving. Shadows are reserved for
dialogs and transient notifications: `0 12px 36px #20352d24`. Dialog scrims use
`#20352d66`, without decorative blur.

State feedback uses 150ms `cubic-bezier(.2,.8,.2,1)` transitions on color and border.
No page-load choreography or hidden-until-animated content. Reduced-motion mode
removes transitions and animations. Layout remains stable during hover and press.

## Shapes

Controls have softly squared corners; containers have a slightly larger radius.
Use the control and surface radius tokens. Do not nest bordered cards to represent
simple counts: overview statistics are plain links with a divider. Status labels
are compact rounded rectangles with text, not decorative pills or color-only dots.

## Components

### Buttons

Primary buttons are forest on warm light surfaces; secondary buttons are outlined;
ghost buttons are text-led. Minimum height is 44px. Hover and pressed states change
color, not position. Focus is a 3px outline with 3px offset. Disabled controls use
the actual disabled attribute and reduced emphasis. A control making a request must
show progress and prevent duplicate submission. Keep one dominant action per task.

### Inputs and feedback

Visible labels precede controls. Input boundaries use the control stroke token,
and focused fields gain a clear green outline. Explanations remain outside the
placeholder. Association errors appear next to the row being edited. A new-brand
field appears only after selecting “Crea nuovo brand”. Global notifications confirm
brief outcomes without taking focus. Destructive, public or consequential changes
must retain the product's existing confirmation semantics.

### Navigation

Sidebar entries combine authored line SVG icons with labels. The selected route
uses the sage surface, stronger text and `aria-current="page"`. Brand tabs keep
the current section visible. A skip link reaches main content; route changes focus
main content without forcing scroll. Internal link navigation respects the current
form's unsaved-change guard. Calendar and Analytics use the Hub shell and the
shared sidebar. The full composer returns to the original calendar view.

### Analytics

The overview groups saved sources by brand. Social, organic search, website
traffic and app stores have distinct destinations. Show source-specific dates,
coverage and filters next to the report. Keep single values separate from time
series. Charts must also offer the exact readings. Give unavailable sources an
explicit status, without sample data or inactive connection controls.

### Calendar and publishing composer

The Hub grid starts on Monday. Week and month share a day selection, brand
markers and an agenda. Show the grouped count and the first scheduled time
and title in a populated month cell. Small screens keep the count and rely on
the agenda for titles and times.

Use the same warm canvas, forest actions, platform font and visible focus as Hub.
Calendar headings use the compact-heading token. Internal dark/light preferences
both resolve to the supported light workspace; the redundant switch is hidden.
Keep provider logos and realistic social previews distinct from application chrome.
The current-time badge uses light text on forest, never black text on forest.

Channel-panel close and collapse controls are labeled native buttons with 44px
minimum hit areas. Publishing destinations show account and platform names
beside avatars on desktop and mobile, are keyboard-operable buttons, and expose `aria-pressed`; selected
destinations use both a border and a tonal change. A caption names the selection
task and the disabled action explains the missing channel prerequisite.

The composer preserves the original editor, validation, scheduling, preview and save
handlers.
Some upstream English labels, date conventions, small secondary controls and
modal semantics remain; the shared visual style is not an accessibility
certification or complete localization. See the calendar critique for evidence.

### Brand collection

Each brand summary shows its saved avatar, name, short description and associated
channel count. The whole summary is a link. No promotional hero precedes the user's
brands. Empty states offer the two real starting points: connect an access or create
a brand. Never invent clients, channels or business metrics to fill the layout.

### Credential inventory

Platform section → credential identity → channel rows → brand assignment. Identity
includes a name/email, provider ID, channel count and last successful refresh.
“Aggiorna canali” refreshes that credential; additional authorization is a separate
action. Missing channels and failed retrieval have different explanations. Existing
brand assignments remain visible when a provider fails. See the connections brief
for the detailed route contract.

### Materials and content

Show real uploaded artwork at its natural proportions within a stable image area.
Distinguish originals, derived exports and the official logo. Content variants are
editable drafts; copy must not imply they have been scheduled or published when
that integration is absent.

## Do's and Don'ts

### Do
- Put the user's brands, channels and tasks before promotional explanation.
- Use shared tokens and existing component vocabulary for new screens.
- Keep credential, channel and brand relationships explicit.
- Preserve visible labels, keyboard focus and mobile navigation.
- Test real content at desktop, tablet and small-phone widths.

### Don't
- Privilege a social platform in general-purpose screens.
- Use a connected status as an invitation to connect the same account again.
- Use emoji or font glyphs as structural navigation icons.
- Use brand artwork colors as application state colors.
- Introduce an unimplemented dark mode or claim complete upstream accessibility.
