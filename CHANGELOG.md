# Changelog

Notable changes to Sheets, newest first.

## 2026-12-04 — UI/UX review 4: critical fixes and grid fixes

Fixes for the three critical findings in UI/UX review 4 (`Sheets-UI-UX-Review-4-2026-12-03.pdf`) and the problems it found in the new grid style.

### Fixed
- **Nobody can post into someone else's Inbox (FRM-01).** A save from someone who isn't an admin may only mark their own notifications read. It can't add, change or remove anyone else's. The one exception is requests: the person who sends a request may notify the people it was sent to, and those people may notify its sender when they respond. Every notification a save adds, and every new request, must carry the signed-in person's own name. Mentions, assignments, row watching, workflows, forms and approvals are still created by the server. Forged items are refused with a 403.
- **Edits made offline are kept (FLD-01).** A save that can't reach the server is no longer thrown away. It stays on screen and waits in the queue. A banner on every screen size reads "Offline · N changes waiting to send", and so does the save status. Waiting edits are sent in order as soon as the connection returns (checked every 5 s). The message "Failed to fetch" is replaced with plain words. In the row panel and the phone row form, an edit made offline counts as kept, so closing the form doesn't lose it. A photo or file added offline stays in the upload list as "Offline · will upload when the connection returns" and is uploaded on reconnecting.
- **The path bar no longer moves the grid (CEL-01, NAV-02, GRD-05).** The bar is one line of fixed height and never wraps, so a double-click on a deep row edits that row. Long paths show the first level, "… N levels" and the last three levels. "… N levels" shows the whole path, which scrolls sideways within the same line. The bar has **Expand all** and **Collapse all** buttons.
- **Wrap text works again (GRD-02).** With Wrap text on, rows grow with their text (up to 240 px) instead of being cut at one line.
- **Printing (GRD-02).** The grid prints at small type. Columns share the page width, rows wrap, and checkboxes, row icons and chevrons are left out.
- **Empty dropdowns are blank (GRD-06)** until you hover the row or select the cell. A more specific rule had kept "— ▾" visible.
- **Deep outlines stay readable (GRD-04).** Indenting stops after level 13. Deeper rows line up with level 13 and show their level number, so names keep their room.
- **Touch screens (FLD-06).** Phones and tablets get:
  - 44 px rows, 32 px pills and 22 px checkboxes;
  - chevrons you can tap anywhere in a 36 px square;
  - row icons shown at full strength without hovering;
  - a 44 px path bar with 36 px crumbs;
  - "Tap" in place of "Click" and "Right-click" in the hints.

## 2026-12-03 — Softer grid and deep outlines

### Changed
- **New grid style.** The sheet grid sits on a soft card with no column lines, faint lines between rows, white headers with small capital labels, and 34 px rows (was 28). Hovered rows tint lightly, and selected rows turn pale blue. Empty date cells and the row icons stay faint until you hover the row. The style is in `public/grid-style.css`.
- **Dropdown values are pills**, coloured by meaning: complete or approved (green), in progress (blue), review, pending or changes requested (amber), high, blocked or overdue (red), and anything else (grey). "Not started" and drafts are grey. Empty dropdowns stay blank until you hover the row.
- **Outlines at any depth.** The first six indent levels step 20 px, and deeper levels step 10 px. A thin guide line marks each level, and rows past level 6 show their level number. Top-level parent rows get a light band in semibold, and deeper parents are medium weight. A collapsed parent shows how many rows are inside it. Depth is no longer capped at 20 for display.
- **Path bar** above an outlined sheet. It shows where the focused row sits (Building › Level › Unit › …), and you can click any part to jump to that row.

### Added
- `scripts/seed-samples.mjs` adds 8 sample workspaces (5 projects, Estimating & Bids, Operations, and an Outline test lab) with 22 folders, 61 sheets and about 4,300 indented rows. The test lab includes an 18-level outline and a 1,500-row takeoff. Stop the app before running it. Running it again does nothing, and `--remove` takes the samples out.

## 2026-12-03 — UI/UX review 3: critical fixes

Fixes for the nine critical findings in UI/UX review 3 (`Sheets-UI-UX-Review-3-2026-12-03.pdf`).

### Fixed
- **Bulk row actions (GRID-01).** Right-clicking a cell no longer drops the ticked rows. With several rows ticked, or a cell range that spans several rows, the row menu says "N rows selected" and Indent, Lock, Unlock and Delete act on all of them. The delete dialog says the rows go to Trash.
- **Undo stays on the sheet you're looking at (TOOL-01).** Undo and Redo on a sheet only reverse changes made on that sheet. If your last change was somewhere else, Sheets says which sheet it was on and changes nothing.
- **Notifications are private (FLOW-01).** People who aren't admins now receive only the notifications addressed to them, for sheets they can open. Saving still keeps everyone else's.
- **An expired session no longer loses edits (ADMIN-01).** When the server signs you out, waiting edits stay on screen and the save status reads "Not saved · signed out (N)". Sign-in opens on top of the page. If you sign back in as the same person, the waiting edits are saved; if someone else signs in, the page reloads.
- **Percent cells (ROW-01).** Typing `25` or `25%` stores 25%, and `0.25` still means 25%. Editing an existing value shows it as `25%`, so saving without changes leaves it as it was. Paste uses the same rule.
- **Row panel and phone row form keep what you type (ROW-02, FIELD-01).** Closing the row panel (×, Esc), stepping to another row or switching tabs saves your edits first. The panel stays open if that save fails. The save status shows "Unsaved changes in row panel" while you type. On the phone, closing a row form you changed saves it.
- **First item on Planning and Data pages (VIEW-01).** The first portfolio, scenario, DataTable or Dynamic View saved in a collection the server never stored is no longer refused as a conflict with another user. Messages now show above an open dialog, not behind it.
- **Reports keep their sources (VIEW-02).** Configure lists sheets from every workspace, grouped by workspace. Sources you can't open are kept when you save, and a saved report keeps its workspace.
- **Deletes go to Trash (SHELL-01).** Deleting a dashboard, report, folder, portfolio, scenario, DataTable or Dynamic View asks "Move to Trash" and can be restored from Trash. A restored folder gets its sheets back. Trash has filters for the new kinds.

### Tests
- New `test/review3-critical.test.mjs` covers ROW-01, VIEW-01, SHELL-01, FLOW-01 and ADMIN-01.

### Known limitations
- Admins still receive every notification.
- The row panel saves when you leave it, not on every field blur.
