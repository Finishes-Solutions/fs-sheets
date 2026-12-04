# Changelog

Notable changes to Sheets, newest first.

## 2026-12-04 — UI/UX review 4: all remaining recommended fixes

The rest of the recommended fixes from UI/UX review 4: 54 findings beyond the critical and grid fixes above. Where the review left a choice open, the recommended option was taken, or the safer one; those choices are noted below.

### Navigation and pages
- **One sidebar tree (NAV-01).** Every workspace and folder is in one tree. Each can be collapsed, the open/closed state is remembered on the device, and a filter box sits on top. Every item has a ··· and right-click menu that offers only what your role allows. The four planning tools fold into one "Planning & data" row. Test lab, Activity, Trash and Admin moved to the account menu.
- **Clickable page path (NAV-02, TBX-07).** On a sheet the path is Workspace / Folder / Sheet, and every part is a link. Company-wide pages show just their name.
- **Company-wide Dashboards and Reports (NAV-03).** Each list shows everything you can open, with a "Saved in" filter that defaults to All workspaces. Counts match the lists. The Create menu says where new items go ("Create in Harbor View Residences · Change").
- **Who can create (NAV-04).** System admins and anyone who is editor or above on a workspace can create workspaces; the server refuses everyone else. People who can't edit a workspace see "What you can add" (their forms) and who grants access.
- **Account menu (NAV-06)** opens upward, stays inside the window and no longer scrolls the page.
- **Move to another workspace (NAV-07).** Sheets and folders can move to another workspace and keep their rows, history, forms and automations. Sheet names stay unique company-wide. A clash now names where the other sheet is.
- **Page not found (NAV-08).** Mistyped links show an in-app page with Go to Home, Search and Check Trash, with status 404 and no server paths. A link to a sheet in Trash says so. A dashboard or report you can't open names the item and offers Request access.

### Grid, rows and cells
- **Selection bar (GRD-01).** Ticking rows shows "N rows selected" with Indent, Outdent, Lock, Copy to sheet…, Move to sheet…, Clear selection and Delete N rows. Shift-click selects a range, and Delete/Backspace asks to delete the ticked rows.
- **Menus fit the role (GRD-03, CEL-02).** Viewers and commenters get only Add a comment, Comments/files/history and Copy link to row, with a line saying who can grant edit access. Their row panel shows values as text, without Save, uploads or Remove. For editors, removing a file sends it to Trash, with Undo.
- **More row actions (CEL-08).** Open row (⌘E or the new icon by the row number), Duplicate row, Copy to another sheet… and Move to another sheet…. Move keeps comments, files and history; copy takes files only. When tabs don't fit, they turn into icons, so History is always reachable.
- **Forgiving input (CEL-03).** Number and currency cells accept "$1,234.50", "1,200" and "(1,200)". Durations accept "2 days". Date-times accept "12/25/2026 2:30 PM", and dates accept "next tuesday" or "Oct 5, 2026". A bad value keeps its text and shows a short message on the field instead of being wiped. The row panel lists the fields that need fixing. Pasting a value that isn't a dropdown option is refused.
- **Automatic values on one line (CEL-07).** Times read "Dec 3 · 6:00 PM" and mentions "@Greg Hanley". Long values end in "…". The calendar button shows only on a hovered or selected date cell. Approval cells show a pill and a short name ("Approved · M. Bell").
- **Choice colours (GRD-07).** The column editor has a colour menu for each choice. The automatic guess matches whole words, so "Backordered" is amber and "Critical" is stronger than "High". View-only and locked cells show pills too, and so do phone cards and reports.
- **Selection and headers (GRD-08).** Ticked rows get a gray wash over any fill and a charcoal bar on the left. Headers are title case on one line. Numbers, currency and numeric formulas are right-aligned.
- **Frozen first column (FLD-05).** The primary column, and an ID column right after it, stay in place when you scroll sideways, with a shadow edge. On narrow screens they take at most about 45% of the width. Owners can unfreeze.

### Toolbar and sheet menu
- **Phone toolbar (TBX-01).** On phones the bar shows Grid, Undo, Redo, Search, Filter and More. More opens a sheet from the bottom with Sort, Columns, Comments, History, Share, Export, Summary and Format rules.
- **Your own undo (TBX-02).** Undo reverts your own newest change on the sheet on screen, even if others have edited since. Cells someone changed after you are skipped, and Undo says so by name. The "testing session" message is gone.
- **Visible filter and sort (TBX-03).** Filter shows a count and Sort shows the column ("ETA ↑"). A bar reads "Showing 22 of 40 rows · Status is Delivered × · Clear all". Toolbar sorts and filters are personal unless you choose "Save for everyone". Dropdown, contact and checkbox columns filter with a tick list. Duplicate filter names are refused.
- **Viewer toolbar (TBX-05).** Viewers and commenters no longer see Undo, Redo, Format rules or More tools. Columns becomes a personal show/hide, Summary opens read-only and Print appears instead. One line says who to ask for edit access.
- **Duplicate sheet (TBX-06).** A dialog asks for the name, where to put the copy, and what to include: rows, links and rollups, attachments, comments, automations and forms, and sharing. Rollups and links inside the sheet point at the copy, so PO sheets now copy correctly. You can undo the copy.
- **Sheet menu (TBX-07).** ··· is now a menu: Rename, favourites, Copy link, Duplicate…, Save as template…, Move to…, Print, Versions, Properties, and Delete sheet… last. More tools keeps only what isn't elsewhere.
- **Column setup (TBX-08).** Right-click a header for its menu; double-click to rename. Connected columns show which sheet they link to, which column to show, whether several rows are allowed, and which rollups use them. Format has $, %, thousands separators, decimals and date formats.
- **Dashboard is no longer a sheet view (TBX-04).** Use "Add this sheet to a dashboard…" instead.

### Comments, approvals and signatures
- **People picker (CEL-04, FRM-05).** Typing "@" suggests active people who can open the sheet, filtered as you type, and inserts "@Marcus Bell". The same picker is used for Contact and People cells, approvers, proof reviewers, request recipients and form Contact questions. A form's Contact question saves the person, not an email.
- **Comment threads (CEL-04).** Each comment has Reply, Edit (your own), Resolve and Delete. The server enforces who can do which.
- **One approval record (CEL-05).** Only the Approval column's named approvers can approve or request changes, whatever their role on the sheet. The Approvals tab shows the status, the approvers and every decision. History reads "Pending → Approved by Nora Kim".
- **Real signers (CEL-06).** A signature always carries the signed-in person and the server time. An optional "signed for" name shows as "Greg Hanley, entered by Ray Delgado". Proof reviewers are picked from people with access, are notified, and are the only ones who can decide.

### Forms, workflows and Inbox
- **Reminders go to the right people (FRM-02).** "Send to" can be the people in a column of the row (such as Assigned to) and/or accounts picked from a list. Messages can include the row's values. Unknown recipients are refused. Reminders fire on the day only, for now.
- **Requests keep their fields (FRM-03).** The fields you ask for are kept, shown and required. Answers go to the workflow's owner or a chosen person. Approval requests start with no decision.
- **Inbox (FRM-04).** An unread count on the rail and the phone tab bar. Filters with counts: Unread, Requests, Mentions, Reminders, Assigned. Every item names its sheet and row. You're no longer notified about your own form submissions.
- **Workflow checks (FRM-06).** Trigger values come from a list of the column's choices. Saving warns about rules that can't work. Each workflow shows its recent runs and a "Needs attention" line.
- **"Fill in here" (FRM-07)** opens the real form page, with required marks, help text, conditions and photos.
- **Form permissions (FRM-08).** Viewers see only Open page and Copy link on form cards.

### Dashboards and reports
- **Company-wide dashboards (VEW-01, VEW-03).** Dashboards, reports, portfolios and scenarios can use sheets, whole workspaces (new sheets join automatically) and reports from any workspace. A chart can read a report. Each item shows the workspace it's saved in.
- **Edit layout (VEW-02).** Move charts by dragging and resize them from the corner, then Save or Cancel. Built-in tiles move and hide like charts. Removing a chart offers Undo.
- **View-only dashboards (VEW-04).** People who can't edit see "View only" and Request edit access instead of the builder buttons, also on the Gantt.
- **Reports match the sheet style (VEW-05)**, with tone pills and each item's outline path.
- **Correct totals (VEW-06).** Completed and Overdue use the report's own Status and Due columns, and a chip shows which columns.
- **DataTables (VEW-07)** show what the sheet shows: vendor names, approval status, file counts, units and currency to the cent. There's a "Leaf rows only" option.
- **Project from template (VEW-08)** creates its own workspace by default, says where before you press Create, and offers Share after.

### Admin and sharing
- **Complete share lists (ADM-01).** Share and Admin include everyone who has access through a workspace, folder or group, shown with how they get it, plus who shared it. Viewers see the list read-only.
- **Access table (ADM-02).** Collapsed cells read "Comment · 3 sheets". The columns are narrower, a workspace filter is added, and the expanded view keeps the workspace name in a two-row header.
- **Audit log (ADM-04).** Sign-ins are hidden by default and actions are named in words. The Action filter is built from what's logged, and the Sheet filter is grouped by workspace. CSV is in local time.
- **Admin navigation (ADM-05).** Admin pages have their own sidebar and an "Admin / …" breadcrumb.
- **Users list (ADM-06).** Shows "Locked · 15 min" with Unlock sign-in now and Sign out everywhere. Adds checkboxes with Add to group, Deactivate and Export for several people, and sortable columns.
- **Share items on their own (ADM-07).** Dashboards, reports, forms and folders can be shared on their own; a folder share covers its sheets. Someone given a dashboard or report without its source sheets sees only rows from sheets they can open, with a note that some sources are hidden.
- **Access requests (ADM-08).** Requests also go to system admins, and a new Admin › Access requests tab has Approve and Decline. After asking, the requester sees "Request sent to … on Dec 4" with Withdraw.
- **Workspace settings (ADM-03).** People who aren't owners or admins of a workspace see "About this workspace", read-only, with who can change it.

### Phone
- **Phone row panel (FLD-02).** Read-only for people who can't edit. Header buttons are 44 px, dates use the phone's own date input, and Modified reads like "Dec 4, 2:25 PM".
- **Cards (FLD-04).** Cards lead with Status and Severity pills, then Due and Assigned to. Editors can pick a sheet's card fields. Each card has 44 px Mark closed and Comment buttons. Add row opens a form, so no blank rows are created.
- **Deep outlines on phones (FLD-07).** Cards show their level and parent ("L15 · in Note 1.14"). Parent cards have a 44 px chevron with a row count. "Top level only" and "Expand all" sit above the list.
- **Phone Home, drawer and search (FLD-08).** Home leads with "Assigned to me" and recent sheets. The drawer lists the workspace's sheets first. Search shows each result's workspace › folder, with templates last.

### Database
- Two additive migrations: `011_history_person.sql` (undo steps record who made them) and `020_item_shares.sql` (shares for folders, reports, dashboards and forms).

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
