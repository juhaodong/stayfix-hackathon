# StayFix design rules

These rules apply to every front end: the ops console, the guest app, the owner portal and
`packages/ui`. They follow from three words: **transparent, clear, easy to use**.

- **Transparent**: guest, owner, manager (console and its teams) and platform (Fixie and the rules)
  see the same facts about a case, each through their own view. Two exceptions, stated as such:
  personal data protected by law (owners never see a guest's name or contact; first names only
  across parties; no door code before check-in day) and what belongs to the team alone (team notes,
  team names, the Work view, job keys, staff tips, amounts and reasons). For the team
  those are *marked* "Team only", not hidden; guests and owners never see them.
- **Clear**: each screen shows its structure; every value says what it is; what can be clicked
  looks clickable.
- **Easy to use**: the next step is obvious; one main action per panel; nothing to learn.

## 1. Product shape

- A guest's problem is a **case**, and everything about it happens in **one group**: the guest,
  Fixie, colleagues and technicians. The owner is not in the group; they see what they must decide in
  the owner portal, and their decision appears as an event line in the group.
- **Cases** is the main screen: the list of groups on the left, one group on the right. Every other
  page (Board, Apartments, Playbooks, Teams) is one full-width panel; opening a case from one goes to
  Cases.
- The team's own views (Work, team notes) are internal and marked as such.
- A decision is a card in the timeline with its buttons on it, never a separate page.

## 2. Principles

1. **Visible structure.** Related things go into a titled section or one container; lists look like
   lists; pages have a clear header.
2. **Every value says what it is**: a label, or a column with a header. One kind of thing per column.
3. **Only four clickable shapes** (§3.6). Nothing that cannot be clicked looks like one of them.
4. **One main action per panel**: one filled button.
5. **One grid, even density, no large empty areas.** When a panel is wider than its content, place
   related content beside it or widen the table instead of floating a narrow column.
6. **A few named status styles** (§3.7). The accent is only for what needs the viewer.
7. **Internal is marked, not hidden**: a lock and "Team only" on a light grey ground.
8. **Say a thing once, in plain English.** No slogans, no exclamation marks, no blame.

## 3. Patterns

### 3.1 Group list
- One row per group: avatar (the guest, or a building icon), the case's title, the time; second
  line the place and the last message with its sender.
- What needs the viewer comes first, its time replaced by a status ("waiting 3 min"); the rest by
  last activity; closed groups muted.
- The whole row is a button; the open group keeps its background.

### 3.2 Group timeline
- The group panel is the chat, without tabs. One top row: title (place · case number), what
  happened, the guest's stay, the status word, the members as an avatar stack, and the button that
  opens the team panel.
- The timeline fills the panel's width; only bubbles have a maximum width (680px). Others' messages
  on the left with the sender's avatar, one's own on the right.
- Events are compact centred lines in the secondary colour with a time, never bubbles or cards.
- Decisions are cards with a title, one sentence of why, and their buttons. The one that needs the
  viewer is pinned under the header as a slim bar.
- While Fixie works, the timeline ends with "Fixie is thinking…".

### 3.3 Internal views
- The team panel (Work, Stay, Apartment) starts with "Only your team sees this." and uses
  one light grey ground. It has no filled button: the panel's one stays in the chat.
- A guest's group has two audiences: **Everyone** (the guest too) and **Only you** (a private
  question to Fixie). Team-to-team lines live in Work's "Team notes".
- It docks beside the chat at 1180px and wider, and overlays it when narrower (Escape or × closes it).
- The mark goes on the section's title row, not on every element. No dashed borders, no lock icons
  on tabs.

### 3.4 Composer
- One container: 1px solid border, the panel's radius. The text area on top; a bar below with the
  audience on the left (small outlined button) and send on the right (small filled button).
- The audience is always visible. The send button names who gets it: "Send to Anna", "Ask Fixie
  privately". "Only you" turns the container light grey.
- Default audience: Everyone for whoever answers the guest or works on the case, Only you for anyone
  else.

### 3.5 Pages
- Header: an 18px bold title, filters and the main action on its right, on one centre line.
- Sections have 16px/600 titles, 32px apart.
- Values of more than one kind go in a `Table` (`apps/ops/src/components/shell/table.tsx`) with a
  header per column; below 768px of content it becomes labelled rows.
- A container is 1px border, 20px radius, 24px padding; at most one level inside a panel.

### 3.6 What can be clicked
Four shapes, in `apps/ops/src/components/shell/`:
- **Filled button** (`PrimaryButton`): one per panel. Disabled is neutral grey, not a faded accent.
- **Outlined button** (`QuietButton`): every other action; 44px/16px, or 36px/14px (`size="sm"`) in
  lists and bars. No bare-text actions.
- **Link** (`LINK`): underlined foreground text, only to go to another object or page.
- **Opening row** (`Row`, `ROW_OPENS`, `RowChevron`): the whole row is a button with hover and a
  chevron; the open row keeps its background. The Cases list's rows and the Board's job and case
  rows go without the chevron (`data-row-opens`) so the names get the width; their background says
  which one is open.

Accent-coloured text is a status and never clickable. Every control has hover and a visible focus
ring. Conventional controls (tabs, sidebar, menus, inputs, the split handle) keep their own look.
Actions are visible by default; only a secondary convenience ("Clear", "@Fixie") may appear on hover or
focus, and never as the only way to do the thing. Multi-level menus have an open delay, a close delay
and a safe triangle.

### 3.7 Status
A small mark with a word (24px high, 14px text, 8px radius, no border), `Status` in
`components/shell/status.tsx`:
- `attention`: light accent ground, accent text, a dot. Only for what is the viewer's to do now.
- `open`: light grey ground: "To do", "In progress", "Waiting for the owner".
- `hold`: dark ground, white text: "On hold", "Late".
- `done`: no ground, secondary text, a check: "Done", "Sent".

Priority is a value under a "Priority" label, not a status. No wordless coloured dots.

### 3.8 Progress
Steps are a timeline: done is a small secondary check, current a filled accent dot with a 600
label, blocked an accent pause sign, later steps hollow dots, joined by thin lines.

### 3.9 Grid and density
- All spacing on a 4px grid: 8/12 inside elements, 12–16 in rows, 32 between sections, 40 (24 when
  narrow) panel sides.
- One content column per panel: conversation bubbles up to 680px, page content up to 1200px
  (`PAGE_COLUMN`), the playbook swimlane view up to 1288px (`WIDE_PAGE_COLUMN`).
- A panel's first row: title, its controls and the expand button on one centre line.

### 3.10 Forms, dialogs, empty states
- Every input has a visible label. A dialog has one filled button that says what it does; close is
  outlined.
- Empty, loading and error states say what is going on in one sentence; errors offer "Try again".

## 4. Tokens

- **Font**: Geist (`@fontsource-variable/geist`).
- **Sizes**: titles 18px at 600/700; body 16px or 14px at 400/500; section titles and a list's
  current item 16px/600. No other size or weight.
- **Colour**: text `#181818` (`foreground`), secondary `#6A6A6A` (`muted-foreground`). About 90%
  black, white and grey; one accent (`primary`, light ground `tint`). `destructive` red only for a
  failed action's error text and destructive confirmations. No gradients, no shadows on cards (one
  soft shadow on menus and dialogs).
- **Tokens and dark mode**: colours only from `packages/ui/src/styles/globals.css`; dark mode uses
  the same tokens. Tailwind's default palettes are off.
- **Spacing**: the 4px grid, no `*-0.5`, `*-1.5`, `*-2.5`, `*-3.5`.
- **Radius**: status marks 8px (`rounded-md`), small buttons 12px (`rounded-lg`), buttons and inputs
  16px (`rounded-xl`), panels, cards and the composer 20px (`rounded-2xl`), dialogs 24px
  (`rounded-3xl`).
- **Icons**: Reicon only, through `@stayfix/ui/compound/icon` (18px glyph, 1.5px line, 24px box).

## 5. Acceptance

- The real rendering in a browser decides. Check the console at 2000×1100, 1440×900 and 1100×760,
  and the guest app and owner portal at 390×844: alignment, wrapping, spacing, overlap.
- `pnpm audit:clickable` checks that every control is one of the four shapes and has hover and focus.
