# Changelog

Notable changes to Sheets, newest first.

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
