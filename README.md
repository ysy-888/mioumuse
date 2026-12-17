# Mioumuse

Central planner for an apparel brand's design and marketing work — trade
shows first, with e-commerce banners and social media to follow. Started
from the frame of an accounting CRM: same header/tab shell, toolbar, table,
and calendar.

## Current project relationship

This repository contains the original apparel campaign planner. The N41-informed ERP and the standalone MIOU MUSE webstore now live in the [mioumuse-erp workspace](https://github.com/ysy-888/mioumuse-erp). They share the ERP Supabase schema. This planner has its own setup below. See the [ERP workspace documentation](https://github.com/ysy-888/mioumuse-erp/blob/main/docs/README.md) for the successor architecture.

## Running it

Static site, no build step. Serve the folder and open it:

```bash
npx http-server -c-1 .
```

## Backend setup (one time)

Data lives in Supabase (Postgres + auth), gated behind a login — see
`supabase-schema.sql` for the full walkthrough. Short version:

1. Create a free project at [supabase.com](https://supabase.com).
2. Project → SQL Editor → paste `supabase-schema.sql` → Run.
3. Authentication → Users → Add user (check "Auto Confirm User").
4. Project Settings → API → copy the **Project URL** and **anon public key**
   into `SUPABASE_URL` / `SUPABASE_ANON_KEY` at the top of `js/config.js`.

Until those two values are filled in, the app shows a "Supabase isn't
configured" message instead of the login screen.

## Before committing js/ or crm.css changes

```bash
node scripts/stamp-assets.js
```

GitHub Pages serves assets with `Cache-Control: max-age=600` and no content
hash in the filename, so without this a browser happily runs cached old JS
against new HTML. The script rewrites the `?v=` on every local asset
reference in index.html so the URLs change on every deploy.

## Layout

| Path | What it is |
|---|---|
| `index.html` | Page shell — header nav, toolbars, campaign and trade show tables, side pane, calendar, forms |
| `crm.css` | Design system, plus the campaign / trade show sections at the bottom |
| `js/config.js` | Supabase keys, trade show list, email schedule, campaign types and task categories |
| `js/util.js` | Display, sort-compare, search-highlight, and status-message helpers |
| `js/dates.js` | Date primitives and formatting |
| `js/auth.js` | Supabase client + the login screen |
| `js/store.js` | Data layer (Supabase) |
| `js/tasks.js` | Campaigns and trade shows as one "schedule item" shape; tasks, status buckets, shared task checkbox and card |
| `js/app-shell.js` | View switching, header menu, CSV export |
| `js/record-list.js` | The Campaigns and Trade Shows tables — timing filter, search, sort |
| `js/item-pane.js` | Right-hand side pane for a campaign or show: summary, tasks, notes, edit/delete menu |
| `js/campaign-form.js` | Add / edit campaign modal, with the task builder |
| `js/trade-show-form.js` | Add / edit trade show modal |
| `js/banners.js` | Platforms tab — banners table (platform filter, search, sort) and the banner side pane |
| `js/banner-form.js` | Add / edit banner modal — image upload, pixel size, up to 4 Style # / Color rows |
| `js/mailchimp.js` | Mailchimp links on Email tasks — create / edit / schedule / delete, link picker, sync and auto-complete |
| `supabase/functions/mailchimp/` | Edge Function the app calls for Mailchimp; holds the API key (secret `MAILCHIMP_API_KEY`) |
| `js/styles.js` | Styles tab — the style database table, Category / Season / N41 Status / IHD header filters, No photos button, search |
| `js/n41-import.js` | Import N41 Data — one window with drop boxes for the Style Master, PO detail and ATS report; saves them in that order |
| `js/style-import.js` | The Style Master (from Import N41 Data) — reads the N41 style export in the browser, lists every change under Update / New Styles / New Colors tabs, saves, and records it for Update history |
| `js/style-images.js` | Style photos from a linked network folder — matched by file name, thumbnails, gallery |
| `js/sample-photos.js` | Sample photos: a second linked folder, written to when an image file is dropped on a style with no model photos |
| `js/style-pane.js` | The style pane — a style's details, POs and photos, opened from Styles, Need to Shoot and POs |
| `js/photoshoots.js` | The Photoshoots and Need to Shoot pages — the shoots list, the Need to Shoot list, the shoot side pane, shoot status badges |
| `js/complete.js` | The Complete page — the history of styles shot (photoshoot) or made in CG, filtered by how |
| `js/production-sync.js` | Reads the Google production sheet by itself and sets each colour's PP and TOP samples (and so its sample status) |
| `js/google.js` | Connect Google (header menu) and reading Google Sheets through the `google-oauth` function |
| `js/ats-import.js` | The ATS report (from Import N41 Data) — N41's ATS report → each Style # + Color's OH / WIP / OO / ATS / Inv Qty |
| `js/purchase-orders.js` | The POs page — importing N41's PO export, New / Recut / New Color, the month list (counts of styles without photos, auto-archiving), a box per PO by ETA month with each colour and its shoot buttons |
| `js/po-detail.js` | The PO detail page (whole window) — a PO's colours with their samples (Show, PP1–PP3, TOP), and fit comments by round (PP 1… TOP 1…) with pictures |
| `js/photoshoot-form.js` | Create / edit photoshoot modal |
| `js/magento-sales.js` | Magento → Orders and Customers (read-only): lists with Status / Group filters, date quick filters, search, sort, paging; the order / customer pane |
| `js/n41-orders.js` | N41 Orders — reads N41's Sales Orders export (a row per line), a table of SOs (the by-customer list kept behind SO_LIST_LAYOUT), an SO's full page with comments |
| `js/magento-n41.js` | Magento → Orders against N41: Import N41 Sales Orders, N41 Status, the Closed on N41 filter, tick orders and cancel them on Magento |
| `js/magento-groups.js` | ⋮ menu on Magento Products → Import Groups: reads a Magento product export's `associated_skus` and saves the exact group links; the "Not in group" flag |
| `js/magento.js` | Magento tab — live products (filters, sort, paging, status switch, bulk changes, edit pane) and categories (rename, active, jump to products) |
| `js/magento-photos.js` | Simple product pane photos (Grouped products have none of their own): every gallery photo; add (upload or drop), make main, hide / show, delete, drag to reorder — each saved to Magento at once |
| `js/magento-group-order.js` | A group's order in the product pane — a Grouped product's Simple items as a numbered, draggable list (each SKU opens its pane), a Simple item's "2 of 3" place; saved with Save to Magento (Magento's group positions, then the imported groups) |
| `supabase/functions/magento/` | Edge Function the app calls for Magento; holds the store address and token (secrets `MAGENTO_BASE_URL`, `MAGENTO_ACCESS_TOKEN`) |
| `js/column-filter.js` | Header filters (the PO app's design): click a column's funnel to tick which values show — used for IHD by month and the Magento products table |
| `js/shortcuts.js` | Keyboard shortcuts on table pages: ← / → turn pages, Space jumps to search |
| `js/row-quick-select.js` | Quick select: click / Ctrl / Shift / drag to pick rows on tables with tick boxes, Space ticks them |
| `js/pane-dismiss.js` | Side panes app-wide: a click outside closes the open one; closing slides it out |
| `js/copy-menu.js` | Right-click copies immediately: style numbers (Styles, Need to Shoot, the shoot pane) and Magento product names |
| `js/table-view.js` | Header menu → Table view: show / hide and reorder any table's columns, saved as that table's default to your account (`table_views`) |
| `js/table-pager.js` | Paging for tables drawn in the browser (Styles, Need to Shoot, Photoshoots, Complete, N41 Orders): "1–100 of 2,345", First / Prev / Next / Last and rows per page (remembered per table) |
| `js/header-search.js` | Moves each page's search box into the app header and shows the one for the page you're on |
| `js/notifications.js` | The corner messages (`showIndicator`) and the notifications bell |
| `js/chat.js` | Messages: direct and group chats with the team, unread counts |
| `js/email.js` | Marketing → E-Mail: the email templates (`email-templates/`), a live preview and an edit panel for links and products |
| `js/holidays.js` | Holidays (a name and a run of days) on the calendars, added from the ⋮ menu |
| `js/trade-show-import.js` | Trade Shows → Import CSV: trade shows from the Magento events export |
| `js/magento-events.js` | Magento → Events: the store's events, each one a trade show (hidden for now) |
| `js/magento-availability.js` | Whether a product actually shows on the webstore (the Available column) |
| `js/exports.js` | CSV downloads and printable (Save as PDF) reports — each photoshoot, Need to Shoot, the banners, and the header menu's Export CSV / PDF |
| `js/calendar.js` | The Calendar page: every campaign, show, shoot and task, with the upcoming rail |
| `js/home.js` | Home dashboard: greeting, Tasks (upcoming / overdue / completed), a mini calendar with a day's agenda, and the Inbox (latest chats) |
| `js/sales.js` | Sales Dashboard: open orders in six lists (FAIRE / FG / MAGENTO / INHOUSE / SHOW / OTHER), then the customers and the SO Manager (a table on Open / Allocated / Pick Tickets tabs, with OH / OO / WIP / ATS / AA and Available) |
| `js/main.js` | Boot |

## Keyboard shortcuts

On the table pages (`js/shortcuts.js`):

| Key | Does |
|---|---|
| ← / → | Previous / next page — Magento Products, Orders, Customers, Styles and Need to Shoot. Tables that fit on one page ignore them. |
| Space | Jumps to the page's search box; text already there is selected, to type over or edit. |

They stand aside while you're typing (a text box, dropdown or checkbox),
while a window, filter or menu is open, and when Ctrl / Alt / Shift / Cmd is
held. Space on a button reached with Tab still presses it.

**Quick select** (`js/row-quick-select.js`, from the PO app) — on any table
with tick boxes (Styles, Need to Shoot, Magento Products and Orders), pick
rows like a spreadsheet, then press Space to tick them:

| Do | Picks |
|---|---|
| Click | That row (it still opens the side pane) |
| Ctrl-click (Cmd on a Mac) | Adds or takes out one row |
| Shift-click | Every row from the last one clicked; Ctrl+Shift adds the range |
| Drag over rows | The rows dragged over |
| ↑ / ↓ | Moves a single picked row |
| Space | Ticks the picked rows, or unticks them if they're all ticked (mixed: whichever most of them are) |
| Esc, or a click outside the table | Drops the picks |

Picked rows are light blue and ticked rows light green. While rows are
picked, Space ticks instead of jumping to search. Ctrl-, Shift-clicks and
drags don't open the side pane.

## Activity

**Activity** in the left menu lists every add, change and removal in the
team's data, newest first: who made it, when, and for a change each field's
old → new value. Filter by person (once there's more than one), area, and
period; search by Style # or name. Many like changes made together (an
import, a bulk edit) fold into one line, "changed 512 styles", with
**Show all**. Clicking a style, shoot, campaign or show opens it.

Each style's pane has a **History** section with its latest changes from
every page (Styles, Need to Shoot, Complete, sample photos, fit comments);
**See all** opens Activity searching for that Style #.

The database writes the log itself (triggers, `js/activity.js` only reads
it), so nothing can be edited without being logged, and nobody can change the
log from the app. Not logged: bookkeeping columns, the N41 stock numbers each
N41 import refreshes, tables that are straight copies of an import (N41 PO
lines, orders, PO sheets, Magento groups — imports keep their own record),
chat, and column layouts. A new table gets logged by adding its trigger (see
the top of `supabase/migrations/20261117170000_activity_log.sql`).

## Left menu

The pages are in a menu down the left: **Home**, **Calendar**, **Messages**
(with its unread count) and **Activity**, then grouped under headings —
**Marketing** (Campaigns, Trade Shows, Platforms, E-Mail), **Photoshoots**
(Styles, POs, Need to Shoot, Photoshoots, Complete), **Sales** (Sales
Dashboard), **N41** (N41 Orders) and **Magento** (Products, Categories,
Orders, Customers; Events is hidden). The page you're on is highlighted. The
menu collapses to icons and opens on hover when collapsed. The header's back
arrow leaves a full-page detail (a PO, an SO) and goes back to the page it was
opened from.

**Right-click to copy immediately**: a style number in the Styles and Need to Shoot
tables (the Style # cell) or in a shoot's pane copies that number; a
Magento product name copies the style number (a Simple item's colour suffix
dropped — `ET6157-BLACK` copies `ET6157`).

Right-click a **SET** pill to copy all its style numbers, top first, joined
with ` & ` (for example `T2488 & P2438`). No menu opens. This also works on
Style # cells in the POs and Complete tables and the style pane title.

## Table view

Header menu (⋮) → **Table view** sets which columns a table shows and in
what order. It opens on the table of the page you're on; the **Table** list
switches to any other (Campaigns, Trade Shows, Banners, Styles, Need to
Shoot, POs, Shoots, Magento Products, and a shoot's styles on the
Photoshoots page — Style # · Color, Available, Sample, Type, Description, Notes;
the number, photo and Photocard columns always stay visible).

- **Show columns**: tick or untick. The tick-box column (and on POs, the PO
  column) always stays first, and at least one other column has to.
- **Column order**: drag a column up or down (or focus it and press Alt+↑ /
  Alt+↓).
- **Save as default** applies it and remembers it for that table. A column
  you hide loses its header filter, if it had one.
- **Reset to original** puts back every column in the original order (Save
  to keep it).

Views are saved to your account (the `table_views` table — see
`supabase-schema.sql`), so they follow your login to any computer; Refresh
picks up a view saved on another computer since. The browser also keeps a
copy, so the columns are right from the first moment. A view saved on a
computer before the table existed is uploaded the first time you sign in
there. Until the table is added, views are saved on that computer only (the
app says so). Columns added to a table later show up in their original spot.

## Campaigns

A campaign has a type (`CAMPAIGN_TYPES` — Sale by default), an optional name
("Black Friday"), a start and end date, and whatever tasks it needs. Tasks
are added one at a time from three categories — Email, Banner, Social Media
(`CAMPAIGN_TASK_CATEGORIES`) — as many of each as you like.

**Only on specific days** limits a campaign to chosen weekdays between its
dates — a sale from 11/7 to 12/19 on Fri, Sat and Sun only, say
(`campaigns.weekdays`, 0 = Sunday … 6 = Saturday; empty = every day). The
calendar, day counts and Starts / Ends labels all follow the chosen days.
Tasks keep their own due dates either way.

A new task is due on the campaign's start date. In the form, a task keeps
following the start date until you give it a date of its own; after that,
moving the start date leaves it alone.

Tasks are stored on the campaign (`campaigns.tasks`), each with its own id,
so a task's checkmark (`cp|<campaign id>|<task id>`) survives date changes.
Removing a task in the edit form deletes its checkmark too.

## Home

The dashboard (`js/home.js`): a greeting with today's date; **Tasks** — the
calendar's task cards with Upcoming / Overdue / Completed tabs (tick tasks off
right there; a card opens its pane); a **mini calendar** — a month with a
coloured dot per thing on each day (‹ Today ›; pick a day for its agenda
underneath, a row opens its pane; **Calendar ›** opens the full calendar);
and the **Inbox** — the latest chats with unread counts (a chat opens in a
mini window; **Messages ›** for the page).

## Sales

Built on the N41 Sales Orders import (`js/sales.js`).

**Sales Dashboard** — one page. The app header shows Open SOs, Allocated
(units not on a ticket yet) and open Pick Tickets. At the top, the open SOs
in six lists side by side — FAIRE, FG, MAGENTO, INHOUSE, SHOW (every type
starting with a year, e.g. "2026 NY 09", each row tagged with its show) and
OTHER (Phone, Email and anything else, each row tagged) — each with its open
count on the right: SO #, customer, date, open units (no amount for now).
When the six don't fit, the row scrolls sideways. An SO opens its page; a
customer opens them in the panel below.

**Customers and the SO Manager** (below the lists; the page fits the window,
no footer — the tables scroll inside). On the left, the customers with open
lines, allocated lines or open pick tickets — one row each, SO count on the
right (search above; newest order first). Pick one for the **SO Manager**:
three tables side by side — Open, Allocated, Pick Tickets — each scrolling inside its panel (sideways too), with its count, what's selected and its buttons in the panel's header (no footer). Columns —

| Column | |
|---|---|
| Order Date, Type, SO #, Customer PO # (no "FR:" prefix) | from the SO |
| Style # / Color | opens the style pane |
| Order Qty | the line's open units (allocated units on the other tabs); sizes on hover |
| OH / OO / WIP / ATS | the style's figures |
| AA | available to allocate: OH less everything allocated or on a pick ticket, any customer |
| Available | N41's Available month, with the IHD beside it once confirmed |

- **Open** — every open line on their SOs. Select (tick box, or click a row;
  the header box selects all) → **Allocate →**.
- **Allocated** — lines allocated, not on a ticket yet. Select → **Create pick
  ticket →**, or **← Unallocate** back to Open.
- **Pick Tickets** — adds the **Pick Ticket #** first; Open / Picked filter.
  Selecting a row selects its ticket → **Mark picked** / **Reopen** / **Void**
  (its lines go back to Allocated).

A line is allocated whole — all its open units by size at the time. This is
kept in the app (`so_allocations`, `pick_tickets`), shared with the team and
live; N41 isn't written to. A style opens its style pane; an SO opens its page,
and the header's back arrow returns to the Sales Dashboard. Allocating and pick tickets
show in Activity.

## Replacing N41 — the roadmap

Where the app stands (audit, Nov 17 2026) and what's left before N41 can be
switched off. N41 has no API, so until the cutover everything from it arrives
as CSV imports and nothing goes back.

### Today

| Area | Owned by the app | Imported from N41 (read-only) |
|---|---|---|
| Styles | photos, samples (Show / PP / TOP), notes, shoots, Magento links | style, colour, description, category, season, prices, Available month, OH / WIP / OO / ATS / Received / Invoiced (`styles`, `style_imports`) |
| POs | fit comments, PP samples, archive, IHD rules | PO lines, ETAs (`po_lines`, `po_colors`) |
| Sales orders | comments, allocation, pick tickets (`n41_so_comments`, `so_allocations`, `pick_tickets`) | SO lines with sizes, open / shipped / invoiced / canceled (`n41_so_lines`) |
| Magento | live products, categories, photos, groups; orders and customers read; cancel | N41 status of web orders (`n41_orders`) |
| Marketing | campaigns, trade shows, banners, emails / Mailchimp, photoshoots, calendar, tasks | — |
| Team | workspace, chat, notifications, activity log, table views | — |

Nothing in the app moves stock or money yet. OH and ATS are N41's numbers as
of the last import.

### What's left, in build order

**1. Foundations**
- [ ] **Customers** — a customer table of its own: bill-to, several ship-to
      locations, contacts and emails, terms (Net 30, CC, Prepaid…), price
      level, credit limit and hold, default ship method, sales rep, notes,
      saved cards (gateway tokens only). Import N41's customer list once.
- [ ] **Product master owned here** — create and edit styles, colours, size
      scales (S-M-L, 1X-3X…), prices per level, cost, SKU per size and UPC;
      prepacks if used.
- [ ] **Roles and permissions** — who can enter orders, allocate, ship,
      invoice, take payments, refund, edit prices. Today everyone on the team
      can do everything (`team_members` only gates access).
- [ ] **Numbering** — SO, pick ticket, invoice and credit memo numbers that
      carry on from N41's last numbers. Pick tickets already number from 1
      (`pick_tickets.ticket_no`); restart it at N41's next number before going live.

**2. Inventory ledger** (everything below depends on it)
- [ ] Stock by style / colour / size as a log of movements: receipts, shipments,
      adjustments, returns, transfers and counts. On hand is added up from the
      log, not imported.
- [ ] Allocated, picked, AA and ATS worked out from the ledger and open
      orders, the same numbers on every page.
- [ ] WIP / OO from open POs.
- [ ] Physical count / cycle count screen and an adjustment reason list.
- [ ] Inventory valuation (cost × on hand) for the accountant.

**3. Purchasing**
- [ ] Vendors (factories) with contacts and terms.
- [ ] Create and edit POs by size, cost, ETA; cost sheets.
- [ ] Receive POs (partial, by size, by scan), which adds stock to the
      ledger and moves WIP / OO.

**4. Order entry**
- [ ] Create and edit SOs: customer, ship-to, a size grid per style, price
      from the customer's price level, start / cancel dates, PO #, terms,
      ship via, notes; hold / approve; cancel lines.
- [ ] Order types as today (FAIRE, FG, MAGENTO, INHOUSE, shows, PHONE,
      EMAIL…); trade show order entry on a tablet.
- [ ] Order confirmation email / PDF.

**5. Allocation and pick tickets** (started — Sales Dashboard)
- [ ] Allocate by size and partial quantities (today a whole line at a time).
- [ ] Auto-allocate by priority (start date, customer, type) when stock arrives.
- [ ] Printable pick ticket with barcodes, bin / location, and picked
      quantities entered or scanned.
- [ ] Make allocating and ticketing single database transactions (a
      Postgres function); today creating a ticket is two writes from the
      browser.

**6. Shipping — UPS**
- [ ] Saved box sizes; on a pick ticket choose boxes, enter weights.
- [ ] UPS API (Edge Function holds the keys): rate, buy label, tracking
      number, void; multi-box shipments; 4×6 thermal or paper labels.
- [ ] Packing slip; ship-confirmation email with tracking.
- [ ] Shipping deducts stock (ledger) and creates the invoice.
- **Needs:** UPS account number and a developer app (client ID / secret);
  label printer type.

**7. Invoices**
- [ ] Invoice from a shipment: shipped qty × price, freight, discounts, due
      date from terms; PDF and email; void / reissue.
- [ ] Customer statements.

**8. Payments and AR — payment gateway**
- [ ] Gateway hosted card fields (no card numbers in the app or database);
      saved cards as gateway tokens; charge on invoice for CC customers;
      refunds.
- [ ] Record checks / wires / ACH; apply payments to invoices; open balance,
      AR aging, credit hold when over limit or past due.
- **Needs:** which gateway (Stripe, Authorize.net, Square…), and whether
  existing saved cards can be carried over.

**9. Credit memos and returns**
- [ ] Return authorizations; returned stock back into the ledger (or to a
      damaged location); allowances / markdowns; apply to an invoice or refund
      through the gateway.

**10. Barcodes and scanning**
- [ ] Code 128 (or UPC) per SKU-size; item / carton labels.
- [ ] Scan to pick, scan to verify before shipping, scan to receive — a USB
      or Bluetooth scanner works as a keyboard, no special hardware.
- **Needs:** UPCs or style-colour-size only; label printer.

**11. QuickBooks**
- [ ] QuickBooks Online API: customers, invoices, payments, credit memos
      synced daily (or as they happen), mapped to the right accounts.
- **Needs:** QuickBooks Online or Desktop (Desktop has no web API — only
  Intuit's Web Connector on a PC).

**12. Sales channels**
- [ ] **Magento** — web orders come in as SOs automatically (today they're
      read and matched to N41); stock pushed to Magento from the ledger.
- [ ] **Faire** — Faire's External API (v2) lets a brand pull orders and push
      products, prices and inventory; access has to be requested from Faire
      and approved, then a token goes in an Edge Function. Orders accepted /
      shipped / tracking sent back to Faire.
- [ ] **FashionGo** — no public vendor API found. Some apparel ERPs
      (e.g. AIMS360) advertise a FashionGo connection, so ask FashionGo vendor
      support whether a partner API or a file feed exists. Fallback: import
      FashionGo's order export (CSV) as SOs, and export an inventory /
      product sheet for its bulk upload — a manual step each day.

**13. Reports**
- [ ] Sales by customer / style / type / rep / period; open orders; shipped;
      bookings vs shipments; AR aging; inventory and valuation; sell-through.
- [ ] CSV / PDF export of each.

**14. Cutover from N41**
- [ ] Import customers, products / SKUs, open POs, open SOs (with
      allocations), on-hand by size, open invoices and balances.
- [ ] Pick the date; run a week in parallel and check stock and AR against
      N41; then stop entering in N41.

### Engineering items (from the audit)
- [ ] **Transactions in the database.** Anything that moves stock or money
      (allocate, ticket, ship, invoice, pay, credit) goes through Postgres
      functions so it can't half-save.
- [ ] **Tests** for those functions: partial ship, invoice, credit, refund —
      stock and balances must tie out. There are no automated tests today.
- [ ] **Permissions in the database** (RLS by role), not just hidden buttons.
- [ ] **Backups** — Supabase point-in-time recovery on the plan before money
      lives here.
- [ ] **Integration safety** — UPS / gateway / QuickBooks / Faire calls
      retried safely (no double labels or charges), and failures shown in the
      app.
- [ ] **Imports during the transition** — allocations point at N41 line ids
      (`sod_id`); when a re-import closes or drops a line, its allocation is
      left behind. Flag or clear those. AA ignores N41's own picks (`pick_qty`
      in the export, not saved yet).

### Audit — Nov 17, 2026

What was checked: the database (tables, RLS, triggers, sizes), the Edge
Functions, the JS and CSS, this README, and every page loaded signed in.

**Healthy**
- RLS is on for all 33 tables; every policy goes through
  `current_workspace()` / `team_members`. One auth user, nobody outside the
  team.
- The database is 29 MB — far from any limit.
- Every page (Home, Calendar, Messages, Sales, Activity, N41 Orders,
  Campaigns, Trade Shows, Platforms, Styles, Photoshoots, Need to Shoot,
  Complete, POs, Magento, E-Mail) loads with no script errors and no page
  scroll. (Only the harmless browser notice "ResizeObserver loop completed"
  shows.)
- Data shown in HTML goes through the escape helpers; no user text is put in
  the page raw.

**To fix before go-live**
- [ ] **Edge Functions trust any signed-in user.** `magento` and `mailchimp`
      check only that the caller is signed in, not that they're in
      `team_members`, and allow any origin (CORS `*`). Add the team check and
      limit the origin to the app's site. Also confirm **public sign-ups are
      off** in Supabase → Authentication → Sign In / Providers. While they
      are on, anyone can make an account and use those functions, which hold
      the Magento and Mailchimp keys. RLS still blocks the data.
- [ ] **SO re-import leaves old lines behind.** `saveN41SoLines` only
      upserts. A line removed or closed in N41 stays open here, which inflates
      the Sales Dashboard and the SO Manager. Delete lines of the re-imported
      SOs that aren't in the new export, or mark them closed.
- [ ] **Pick tickets aren't atomic.** `createPickTicket` inserts the ticket,
      then updates the allocations, and deletes the ticket if that fails. Two
      people ticketing the same lines at once, or a dropped connection, can
      leave it half-done. Move allocate / unallocate / ticket / void into
      Postgres functions (see Transactions above).
- [ ] **Reset test numbering.** Pick tickets 1–3 were used in testing (since
      deleted) and the Activity log still lists them. Restart the
      `ticket_no` sequence and clear those log rows before real use.
- [ ] **Legacy tables.** `po_lines` and `po_colors` (~1.5 MB) aren't read or
      written by the app any more. Export them once, then drop them in a
      migration.
- [ ] **Dead CSS.** About 40 classes in `crm.css` are no longer used: the old
      customer column UI (`cust-*`), `som-card` / `som-foot` / `som-tabs` /
      `som-title` from the SO Manager's earlier designs, `so-toolbar`,
      `so-type-pill`. Remove them. The old by-customer SO list in
      `n41-orders.js` stays (kept behind `SO_LIST_LAYOUT`).
- [ ] **No automated tests.** Start with the stock and money functions as
      they're built (see Tests above).
- [ ] **Backups.** Turn on point-in-time recovery before invoices and
      payments live here; check which backups the current plan includes.
- [ ] **Tooling.** The Supabase CLI in `~/bin` is behind the latest release;
      update it.

**Fixed in this pass (README only)**
- The "Header menus" section described hover menus; it's now "Left menu".
- The file table was missing eight files (`chat.js`, `email.js`,
  `header-search.js`, `holidays.js`, `magento-availability.js`,
  `magento-events.js`, `notifications.js`, `trade-show-import.js`).
- "Home calendar" wording now says Calendar (the calendar has its own page).
- The `table-pager.js` row lists every table that uses it.

## Calendar and task rail

Campaigns and trade shows share one pipeline (`js/tasks.js` turns each into
a "schedule item"). Each appears on every day it runs, in its own colour —
one per trade show, one per campaign type — and each task appears on its due
date. The filter bar narrows by Campaigns / Trade Shows / Emails / Banners /
Social Media.

The rail beside the calendar buckets each card by its tasks, and a card can
be in more than one tab:

| Tab | Card shows when | Rows shown |
|---|---|---|
| Upcoming | any task still to come | all its tasks, missed dates in red |
| Overdue | any task past due and not done | only the missed tasks |
| Completed | every task done | all its tasks |

## Trade shows

Add a show by picking it from the list — Atlanta Apparel, Dallas Market,
Magic New York, Magic Las Vegas, Magic Nashville, Flair (`TRADE_SHOWS` in
`js/config.js`) — and setting its start date (Day 1) and end date.

Each show creates three email tasks, counted back from Day 1
(`TRADE_SHOW_EMAIL_TASKS`):

| Task | Due |
|---|---|
| Email · 3 weeks out | 21 days before Day 1 |
| Email · 1 week out | 7 days before Day 1 |
| Email · Day before | 1 day before Day 1 |

Dates are exact — an email that lands on a weekend stays on the weekend.

Only completion is stored (`completed_tasks`). Task ids are
`ts|<show id>|<email key>` with no date in them, so moving a show's dates
moves its emails and keeps their checkmarks. Deleting a show deletes its
checkmarks with it.

On the Calendar each show appears on every day it runs (Day 1, Day 2,
…) and each email on its due date, both in the show's own colour. Clicking
a show or its card highlights the whole thing — show days and all three
emails. Once every email for a show is done, its email chips are hidden
unless **Show completed** is on.

## Magento

The **Magento** tab is the store's catalog (Magento 2 / Adobe Commerce),
read and edited live — nothing is copied into Supabase, so what you see is
what the store has right now, and a save goes straight to the store.

**Products** lists one page at a time (25–200 per page); Magento does the
filtering and sorting, so it stays quick on a big catalog.

- Filter from the **Type**, **Visibility**, **Status** and **Categories**
  column headers: click the funnel side of the header and tick the values to
  show — any of them match (Tops and Dresses shows products in either).
  Each filter lists only values some product has, with how many (counted
  in Magento when the tab loads, and again after bulk enable / disable);
  categories with no products are left out. A filtered header turns dark;
  Select all removes the filter. The toolbar's quick filters are shortcuts
  for the header ones: All / Enabled / Disabled for Status, All / Grouped /
  Simple for Type. Search matches SKU or name.
- Products open sorted by **Name**, A–Z. Click a column's header for its
  menu: **SORT ↓ ↑** (clicking the lit one again goes back to Name A–Z). Categories, color, image and qty don't sort. Products with
  the same name put the Grouped item first, then go by SKU.
- **Qty**: Magento's product list doesn't carry stock, so the helper asks
  Magento's inventory for each page's SKUs in one call — a SKU's qty is the
  total across its sources, in stock if any source is — falling back to
  each product's stock record. Grouped items hold no stock and show "–".
- **Enabled / Disabled switch** also saves stock: Simple items become In Stock
  with Qty 99 when enabled, or Out of Stock with Qty 0 when disabled. Grouped
  parents only change status and Stock Status; their children are unchanged.
- **N41 ATS import** uses complete packs plus the measured difference between
  source and salable quantities after two stable positive reads. For restocks
  and zero balances it uses open order packs. Zero target packs force Out of
  Stock. After delayed verification, a persistent zero with no open packs
  or recent order changes can be corrected one pack at a time, up to ten
  extra source packs. The sync checks salable Qty twice at each step and
  restores unverified adjustments if the source still matches its last write.
  Releasing an old hold can change availability again. Reconcile against the
  latest N41 report after any Magento reservation cleanup.
- **ATS mismatches** also flags In Stock items with zero target packs. It compares N41 ATS in garment units with Magento ATS in
  prepacks: expected packs = max(0, floor(N41 ATS / pack size)). The pack size
  is the sum of Magento's `prepack` ratio (for example `3,2,1` = 6); the
  corresponding sizes are in `prepack_code` (`S,M,L`). These usually live on
  the **grouped parent**. Direct ratios on Simple items take precedence;
  otherwise the app uses its linked parent's ratio. No default of six is
  assumed. Mismatches make the **ATS value red** (including a literal 0);
  there is no mismatch badge beside the product name. Missing or conflicting
  ratios show **Check pack**; unknown ATS is
  not treated as zero. Hover over ATS or its flag for the calculation.
  The comparison uses total units, so size-level availability can further
  limit complete packs. N41 live/nightly inventory sync may overwrite manual
  Magento quantities. Refresh the catalog after deploying the updated helper.
- **N41 availability mismatch** selects Simple products with N41 ATS ≤ 0
  but Available, OR N41 ATS ≥ 6 garment units but Not available. The threshold
  is exactly six units, independent of prepack size. Unknown data is excluded.
- **Available, no picture** filters available Simple items without an assigned
  image (or with an image that failed to load). Their Image cell shows **?**.
  Unknown image/availability data and Grouped parents are excluded. The catalog
  carries assigned image paths so the filter covers the whole catalog, not
  only the current page. Thumbnail `no_selection` falls back to Small Image
  or Base Image when present.
- **Stock Status** (In Stock / Out of Stock) is Magento's own setting, kept
  apart from the qty — so an item can have stock and still be Out of Stock.
  Simple items' comes with the qty; Grouped items have their own, read from
  each one's stock record.
- **Available** — is it showing on the webstore? Grouped styles are
  visible (Catalog, Search) and their Simple items (colours) are "Not
  Visible Individually", so:
  - a **Simple item** is available when it's Enabled, Salable Qty is above
    0 and Stock Status is In Stock,
    *and* its group is Enabled and In Stock — an item in no group, or in an
    unavailable group, doesn't show;
  - a **Grouped style** is available when it's Enabled and In Stock (it has
    no qty), *and* at least one of its items is available.
  Missing Salable Qty stays unknown unless another condition rules out availability.
  The column says Available / Not available and why not ("Salable Qty 0", "Group
  T2846 is Disabled", "No available items", "Not in a group"). It's worked
  out from a brief index of the whole catalog (every product's status,
  visibility, qty and Stock Status — loaded with the tab and on Refresh,
  its pages fetched side by side) and the imported groups, and updates
  straight away after an edit in the app. The browser keeps the last index,
  so availability shows the moment the tab opens while a fresh one loads.
  With the index in hand, a page of products is a single call to Magento:
  Qty and Stock Status are filled in from the index rather than asked for
  page by page (which took a call per Grouped item). They're as fresh as
  the index — Refresh gets new ones.
- **Speed check**: hover over the product count for where the last page's
  time went — the whole wait, Magento's share and how many calls it took,
  and the sign-in check. The helper also reports its version; if the copy
  in Supabase is older than the app expects, the app says so. (Bump
  `HELPER_VERSION` in the Edge Function and `MG_HELPER_VERSION` in
  `js/magento.js` together whenever the function changes.)
  **Available / Not available** (toolbar) filter by it, and **Flagged**
  shows Simple items whose SKU matches a group they aren't in. Magento
  can't filter by these, so with one on the app does the rest itself, from
  the catalog index (which also carries each product's name, price, date
  and categories): it applies the other filters and the search, sorts the
  way Magento does, keeps the products that pass, and asks Magento only for
  the page shown (10 SKUs per call, side by side) — paging, sorting and
  Export CSV all follow. Export adds Available and Why Not
  Available columns.
- **Color** comes from Magento's Color attribute. It's a dropdown there, so
  each product stores an option number and the app looks up the names:
  through the admin API when the integration may read attributes (Stores →
  Attributes → Product — the reliable way), otherwise from the store's
  public GraphQL. If neither works, Color shows the numbers and the app
  says why. It can be changed in the pane.
- **Grouped items**: each shows how many Simple items it has (the number
  beside its name — hover for their SKUs). While Type
  isn't filtered, a Grouped item's Simple items on the same page are moved
  right under it, and the group is set apart — a light grey tint, a bar
  down the left, a line above the Grouped item and below its last Simple
  item, the Simple items indented. With a Type filter on, the list is
  shown just as sorted. A Grouped item's pane lists its Simple items' SKUs;
  a Simple item's pane shows its group.
- **Groups come from a Magento export.** Magento's API lists only a group's
  *enabled* items and can't say which group a product is in, so the exact
  links come from a product export instead. **Import Groups** (⋮ menu on
  Products) reads the file in the browser — it's never uploaded — and saves only the
  group links (`magento_groups`); nothing else in the app or in Magento
  changes. A preview shows the counts and what changed since the last
  import before **Update groups** saves. To get the file: Magento admin →
  System → Data Transfer → Export → Entity Type: Products, format CSV.
  Import a fresh one after changing groups in Magento; the toolbar shows
  the date of the one in use. Until the first import (or for a group added
  since), a group shows only its enabled items.
- **Not in group** flag: a Simple item whose SKU is a group's SKU plus
  "-…" (`T4339-WHITE/BLACK` → `T4339`) but which isn't in that group on
  Magento is flagged "Not in T4339".
- **Shared SKUs**: Magento doesn't strictly stop two products sharing a
  SKU. The import lists any it finds (fix them in Magento), and combines a
  shared Grouped SKU's items.
- **Export CSV** (header menu ⋮) downloads the products as
  the app reads them from Magento's API — every product matching the
  filters — with the imported groups. It isn't Magento's own export format:
  Magento's API can't produce that, so the file for Import groups has to
  come from the Magento admin.
- The **Status** switch in each row enables or disables the product
  straight away.
- Tick rows (they stay ticked across pages) to **Enable**, **Disable**,
  **Add to category…** or **Remove from category…** all at once. Anything
  that fails stays ticked, with the reason shown.
- Click a row to edit it in the side pane: status, visibility, name, price,
  special price (blank clears it), weight, URL key, categories, short
  description, description (HTML), meta title and meta description. Only
  the fields you changed are sent. **Save to Magento** (or Ctrl+S) saves,
  and **Revert** throws the edit away.

**Categories** shows the tree with each category's product count. Click a
name to rename it (Enter or click away saves, Esc undoes), switch it active
or inactive, or **View products** to see the products in it.

**Orders** lists the store's orders, newest first: order #,
placed (your local time), customer (Guest when they didn't sign in), email,
status, items, total, ship-to, payment and shipping. Filter by **Status**
(the header funnel — only statuses in use, with counts) and when placed
(All / Today / 7 / 30 days); search order #, name, email or company; sort by a
column; page through. Click an order for its items (shipped, canceled,
refunded), totals, billing and shipping addresses, shipments with tracking
numbers, and its comment history. Each item shows a thumbnail (its group's
if it has none of its own); click it to open the product in Products.

**Orders against N41.** Canceling on N41 doesn't reach Magento, so those
orders stay Pending or Processing there. **Import N41 Sales Orders** (⋮ menu
on Orders or N41 Orders) reads N41's Sales Orders export in the browser — the
.csv with a row per order line (division, orderdate, … customer, customerPo,
status, style, color, … orderno, sod_id, unit1–15, Bal_unit1–15, Size1–15 …;
Windows or UTF-8 text). Every line is saved for the **N41 Orders** page
(`n41_so_lines`, one row per `sod_id`). For this page, only
`Web:00000061`-style Customer POs count; each is matched to the Magento order number,
leading zeros aside. Detail-line status is not used to determine master SO
status. The same import accepts **SO Summary** (`Orderno`, `Status`,
`CustomerPo`, `so_qty`, `Balance_qty`), saved separately in `n41_so_headers`.
N41 Orders uses the header status directly. Magento's N41 Status is Closed
only when every matching summary header is Closed; an order without an
imported header has unknown status and is excluded from bulk processing.
Detail imports never overwrite header status. A preview identifies which
report was selected before saving. Each export covers a date range: records
outside it keep their previous imported values.

**N41 Orders** (left menu, N41) is a table of SOs, newest first: SO #,
Customer, Order Date, Type (a colour per type — each channel, and each trade
show whatever its year), Customer PO (without N41's "FR:" / "FG:" prefix; the
full PO on hover), Status (Open, in green, while any line is open, then Hold,
else Closed), Total Qty, Styles, then Style # /
Color with that style's OH / WIP / ATS. An SO with several styles shows ▸ —
it opens a row per style with its qty on the SO and its OH / WIP / ATS
(Picked / Allocated / AA to come). A style opens its style pane. Filter by
status (toolbar) and Type (header), sort by any column, search customer,
SO #, PO, email or style; paged like the other tables, filling the page edge to edge, with Table View (⋮) to pick and order its columns. The earlier list by
customer is still in `js/n41-orders.js` — set `SO_LIST_LAYOUT = "customers"`
to bring it back. Click an SO for its full page: the customer (contact, email, phone, address,
terms, payment, ship via, their other SOs), every line (photo, style and
colour, description, sizes with quantities, units, price, amount, invoiced,
canceled, open, status) with totals, and the memo. A line opens its style
pane. **Comments** are on the right: Enter posts (Shift+Enter for a new
line); teammates' comments appear as they're posted; you can edit or delete
your own (`n41_so_comments`, in the Activity log). Back or Esc returns to the
list.

Orders then shows **N41 Status**, **N41 Customer** and **N41 Order #**, and
an order that's Closed on N41 but
Pending or Processing on Magento is flagged in red. **Closed on N41 (n)**
filters to those. Tick orders (Pending and Processing ones have a box; ticks
stay across pages) and **Cancel orders** cancels them on Magento, after a
confirmation — this can't be undone. Magento cancels everything not invoiced
yet: with nothing invoiced the order becomes Canceled; with invoiced items
it becomes Complete, or stays Processing while invoiced items are still to
ship. An order with every item invoiced has nothing to cancel and is
reported as such. Import a fresh report after N41's invoices have reached
Magento: an invoice that hasn't arrived yet looks uninvoiced, and those
items would be canceled. Needs the integration's **Sales → Operations →
Orders → Actions → Cancel** permission.

**Cancel & ship Closed on N41** processes every flagged order across all
pages, regardless of the current search or filters. After confirmation, the
helper rechecks the imported N41 status, cancels uninvoiced quantities, and
creates a Magento shipment for invoiced physical quantities that remain
unshipped (excluding refunded quantities). Shipment emails are off. Magento
adjusts inventory when recording the shipment; this records fulfillment
already completed in N41. Closed statuses include consolidated orders and
are only as current as the imported export. Bundle products require manual
review. The result reports canceled units, created shipments, final order
statuses, and failures, including partial success. Retries use fresh Magento
quantities. This needs the integration's Ship action and Shipments permissions
as well as Cancel. The selected-orders **Cancel orders** action remains
cancel-only.

The bulk run is nonblocking: other app pages remain usable, the action button
shows progress, and completion/failures are saved under Orders in Notifications.
Keep the browser tab open until completion; closing or refreshing it interrupts
the client-side batch loop. Shipment requests include the single inventory
source assigned to all shipped SKUs. Multiple possible sources require manual
selection in Magento. A shipment failure includes source quantities/statuses
for diagnosis. Before any shipment, the app uses the existing Enable behavior
on only the Simple SKUs needing changes: Enabled, In Stock, Qty 99. A Simple
already Available in the app (which includes its Grouped parent's condition)
and verified enabled/In Stock with sufficient source quantity skips preparation
entirely, including parent discovery. Ready stock is never reset to 99. Other
items check linked Grouped parents and update only parents needing changes
(without changing Grouped Qty). Parent links are briefly cached; enabling a
previously disabled child refreshes them. Simple product reads run concurrently
and source quantities are read in SKU batches. The app refreshes order quantities and creates
the shipment. Product changes remain even when a later step fails.

The Magento order detail pane has a **Ship** button using this same preparation
and shipping flow, with a confirmation listing the eligible items and product
changes. It ships invoiced-but-unshipped physical quantities only, excludes
refunded quantities, never cancels uninvoiced items, and does not require an
N41 header status. The bulk action still requires Closed SO Summary headers.
Customer shipment emails remain off. Product preparation and shipment tests
use mocks; no live orders are changed by test runs.

Validate this flow without touching live orders with
`node scripts/test-magento-reconcile.cjs` (Node 22.13+).

**Customers** lists accounts: name, email, group, company, Is Activated,
orders, location, phone, joined. Orders counts what each placed with their
account (guest checkouts aren't tied to one), worked out for the page shown
— 10 customers per call to Magento, side by side. Filter by **Group** (only groups with customers),
by **Is Activated** (the column's funnel, or the toolbar's All / Activated /
Not activated — for a choice field, Activated is the approved / active /
yes options and Not activated the rest) and by when they joined; search
name or email.

Company and Is Activated aren't Magento's own customer fields, so the app
finds them in the store's customer fields by their labels: Company prefers
the account's Company field and falls back to the address's company; Is
Activated shows as a switch (a yes / no field) or a dropdown (a choice like
Pending / Approved), headed with whatever the store calls it. **Changing it
saves straight to Magento** — from the table or the customer's pane;
deactivating asks first. **Company** can be edited in the customer's pane
(Enter or clicking away saves, Esc undoes): it changes the main address's
company, which is what Magento's Customers table shows, and the account's
Company field if the store has one. Existing orders keep their own copy.
Both edits need the **Customers → All Customers → Actions → Edit** permission. If
no such field is found, the app lists the store's customer fields so the
right one can be picked. Click one for their details,
saved addresses, and orders (newest 100) with what they've spent; click an
order there to open it — and from an order, its customer's name opens
them. Back returns.

**Business License**: a file field in the customer's Account Information
(found by its label), required at sign-up — the pane gives the file's name.
Magento's API can't hand over the file itself (customer uploads are served
only to the signed-in admin), so it's viewed in the Magento admin: the
open-in-new-window icon beside each customer's name (and beside the
license's name in the pane), and **Open in Magento** on customer and order
panes, go straight to that customer's or order's admin page.
For those links, add the **`MAGENTO_ADMIN_URL`** secret in Supabase — the
admin panel's address, e.g. `https://www.mioumuse.com/admin_x7k2` — and in
Magento set Stores → Configuration → Advanced → Admin → Security → **Add
Secret Key to URLs** to **No** (otherwise links land on the Dashboard).

Right-click an order # or email to copy it. Export CSV and Table view work
on both. These need the integration's **Sales → Operations → Orders**
(and **Shipments**, for tracking) and **Customers → All Customers**
permissions (plus **Customers → Customer Groups** for group names); a
missing one is named in the table.

**Events** (Magento menu → Events) are the store's events — from its events
extension, not Magento itself — and each one is a trade show. Add, edit and
delete them here: Title, Content, Start, End and Status save straight to
Magento. The extension's routes and field names aren't known ahead, so the
helper reads them from the store's own API map (`eventsApi` shows what it
found). Each event's **Trade show** comes from the app's trade show on the
same dates, or else from its name ("MAGIC Las Vegas Feb 2027" → Magic Las
Vegas); saving an event adds or moves that trade show in the app, and
**Add to Trade Shows** does it for an existing one. Deleting an event
leaves the app's trade show alone.

Dates: the extension keeps a date and time in UTC and the admin shows it in
the store's time zone, so an event saved at UTC midnight shows the evening
before (Oct 19 → "Oct 18, 5:00 PM"). The app saves the store's midnight
instead, and **Fix dates** re-saves the events saved the old way — the days
don't change. The time zone is the store's (Stores permission), else the
`MAGENTO_TIMEZONE` secret, else America/Los_Angeles. Needs the
integration's **Events** and **Manage Events** permissions.

Saves are made at the "All Store Views" scope — the default values, as in
the Magento admin with no store view chosen. A store view that overrides a
value (a translated name, say) keeps its own.

### Setup (one time)

1. Magento admin → System → Extensions → **Integrations** → Add New
   Integration. Name it (e.g. "Mioumuse"), and under API give it
   **Catalog → Inventory → Products** and **Categories**. Save, then
   **Activate** → Allow, and copy the **Access Token**.
2. Magento 2.4.4 and later: Stores → Configuration → Services → OAuth →
   Consumer Settings → **Allow OAuth Access Tokens to be used as standalone
   Bearer tokens** → Yes.
3. Add the secrets in Supabase (Project → Edge Functions → Secrets):
   `MAGENTO_BASE_URL` (the store's address, e.g. `https://shop.example.com`)
   and `MAGENTO_ACCESS_TOKEN`.
4. Deploy the function:

```bash
supabase functions deploy magento --project-ref anzrcautqhbxdyobdyxp --use-api
```

Until then the tab shows "Not connected" with the reason.

## Not built yet

- Social Media
- Everything under **Replacing N41 — the roadmap** above


## Mailchimp

Email tasks (campaign emails and trade show emails) can be linked to a
Mailchimp campaign from the side pane: **Create in Mailchimp** makes a draft
already linked to the task; **Link existing** picks one you started in
Mailchimp. A linked task shows the campaign's status and subject, and can be
edited (name, subject, preview text, send time), opened in Mailchimp to
design, unlinked, or deleted — drafts and scheduled campaigns only; sent ones
are never deleted from the app, since their reports would go with them.

When a linked campaign has been sent, the task ticks itself off — checked on
load, on Refresh, every 5 minutes while the app is open, and when its tab
comes back into view. That happens once per link: untick it by hand and it
stays unticked. Setting a send time on a campaign task moves its due date to
the send date.

The app never holds the Mailchimp key. It calls the `mailchimp` Edge
Function, which reads the key from the `MAILCHIMP_API_KEY` secret and only
answers signed-in users. Deploy it with:

```bash
supabase functions deploy mailchimp --project-ref anzrcautqhbxdyobdyxp --use-api
```

Links live in the `task_links` table (see `supabase-schema.sql`).

## Google Sheets

The app reads Google Sheets (read-only) as one connected Google account —
view access to a sheet is enough. Header menu → **Connect Google** signs in
once for the whole team; the item then reads **Disconnect Google**.

The app never holds the Google token. The `google-oauth` Edge Function keeps
it in `google_connections` (row level security, no policies — only the
function can read it) and answers signed-in team members:
`readGoogleSheet(link)` (js/google.js) gives the tab the link names, as rows
of cells. Secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (an OAuth
"Web application" client in Google Cloud, with the Sheets API on, the
`spreadsheets.readonly` scope, the app published "In production", and
`https://anzrcautqhbxdyobdyxp.supabase.co/functions/v1/google-oauth` as its
redirect URI). Google's sign-in comes back to the function with no Supabase
session, so it deploys without the JWT check (POSTs check it themselves):

```bash
supabase functions deploy google-oauth --no-verify-jwt --project-ref anzrcautqhbxdyobdyxp --use-api
```

**The production sheets sync themselves.** With Google connected, the app reads
the 2026 and 2027 production sheets (`PRODUCTION_SHEET_URLS`, js/config.js) when it loads and every 15 minutes while it's open and in view
(js/production-sync.js). They're taken together: a colour on both has what
either has, and if one can't be read the run fails rather than clearing what
only that one had. Only the month tabs are read, not the "… COMPANY"
ones. For each colour on the sheet it sets PP1–PP3 and TOP from the dates in
the PP and TOP columns — the sheet overrides hand ticks — and the sample
status follows. Colours not on the sheet are left alone. Each colour that changes
goes to the bell under **Samples** ("J8042 GREY: PP1–PP2 in (was PP1), TOP
in · status TOP (was PP)"; more than 15 in one go as one summary). The header menu's
**Sync Production Sheet** (Styles, POs, Need to Shoot) runs it now. A problem
reading the sheet is posted once, not every run. Notifications are kept per
browser, so they show in the browser whose tab made the change.

## Styles database

The **Styles** tab holds every Style # + Color from N41's Style Master.
**Import N41 Data** (header menu ⋮ on Styles, POs and Magento → Products)
is one window with three boxes — Style Master, PO Detail, ATS Report — each
taking a .csv or Excel file by drop or click to browse. Any of them can be
given; Import saves them in that order (the Style Master after its changes
are reviewed, below; cancelling that review goes back to the window with the
files kept), so styles it adds get their POs and stock. The PO detail and
ATS report are read as soon as they're picked, so a wrong file shows in its
box. Files are read in the browser (SheetJS, loaded only when importing) —
never uploaded. The Style Master
(.csv or .xlsx, headings in row 1: style, color, status, availableDate…).
It's the source of **style information** only — the stock figures come from
the ATS report and the POs from the PO detail. Columns are found by their headings, so N41 can add or
move columns:

| Heading | Field |
|---|---|
| style | Style # |
| color | Color |
| status | N41 Status |
| availableDate | Available — the month only, shown as a JUL 26 pill |
| season | Season |
| descript | Description |
| category | Category |
| memo | Memo — the "updated by Mass Update" notes N41 adds are dropped |
| receivedQty | Received qty |
| user2 | Show — 1, 2 or blank; its own column (with a filter) in the Styles table |
| id | N41's record id — matches a style even after N41 renames it (below) |

A heading that isn't in the file leaves that field as each style has it (new
ones get none) — an older export without `category` keeps the categories.
Available shows as a column in the Styles table, and the figures share one
**Qty** column in the style pane's order — OH / WIP / OO / ATS / Received /
Invoiced (Inv Qty), formatted the same way; each figure's sub-header sorts
and filters it (above 0 / 0 or blank / below 0). The style pane reads, top to bottom: Available (the
month pill, with the IHD beside it once its ETA is confirmed — typed in here
for a colour on no PO) and Category; Memo on its own row; a box of OH / WIP /
OO / ATS / Received / Invoiced (Inv Qty), each key over its figure — 0 or
blank is a light dash, except ATS, which reads 0 and is green above 0, red at
or below; then Notes; then the POs. They need columns on the styles table — run the
`available_date` / `memo` / `received_qty` / `inv_qty` lines in
`supabase-schema.sql` first.

**Magento Status** (Styles table, sits left so the style pane fits beside it;
also in the style pane): is the colour showing on the webstore? Its Magento
item is the SKU `STYLE#-COLOR` (or `STYLE#ST-COLOR`), checked by the same
rules as the Magento tab's Available column — *Available*, *Not available*
(why not in the tooltip) or *Not on Magento*. Last time's Magento catalog
shows at once; a fresh check runs once per visit.

The Style Master box reads only the Style Master (the ATS report has its own box).
Any row without a Style # is skipped. Before anything is saved, every
change is listed under three tabs — the count boxes across the top (the file and a search box sit in the window's header):

- **Update** — a Style # + Color already there whose fields changed, each
  change side by side (Status ACTIVE → SOLDOUT).
- **New Styles** — a Style # seen for the first time (every color of it).
- **New Colors** — a new color of a Style # that's already there in another
  color; the row lists the colors it already has.

Confirming saves only new and changed styles. Styles missing from a newer file are left as they are.

**N41 id.** N41's `id` is fixed for a record, so an import matches on it
first, then on Style # + Color. A style whose id is already in the database
under another name was **renamed in N41**: it shows under **Update** as
*Renamed P8501 BEIGE/OLIVE → P8501ST BEIGE/OLIVE*, and confirming moves it,
with its IHD, notes, Need to Shoot entry, photoshoots, banners, Complete
history and sample photo link, to the new name (the `rename_style` function
in `supabase-schema.sql`). If the new name already has a row, the old one is
folded into it. Styles that only gain their id are saved without being
listed (the line under the title counts them; with nothing else to import
the button reads **Save N41 ids**). The first import with the `id` column
links every style; renames can only be caught after that. A colour N41
replaced with a *new* record (a new id) still comes in as new, and the old
one stays.
Style Master updates N41 fields for matching deleted styles. The preview counts
these updates, and the styles stay in Deleted.

**Deleting styles:** tick them in the Styles table and click **Delete**. A
deleted Style # + Color stays in the database, marked with `deleted_at`, but
it's left out everywhere in the app (Styles, Need to Shoot, POs, banners),
and Style Master imports preserve its deleted flag. Any still waiting on Need to Shoot come
off it. The trash button in the toolbar (there once something's deleted)
shows the deleted styles instead; tick some and **Restore** brings them
back. Needs the `deleted_at` SQL in `supabase-schema.sql`.

Each import that saves anything is recorded in full. **Update History**
(header menu ⋮, on the Styles tab) lists them newest first — when, which
file, and how many updated / new / unchanged — and opening one shows its
Update, New Styles and New Colors tabs again — click a row for the style's detail window. Each row has the Styles table's shoot buttons, and the two New tabs have **Add all to Need to Shoot** (everything on the tab, as searched; ones already waiting are skipped). Records live in the `style_imports` table (see
`supabase-schema.sql`); imports made before it was added aren't recorded.

**Notes** on each Style # + Color are typed right in the Notes column of
the Styles, Need to Shoot or POs table, or in the style pane's bigger box.
They save when you leave the box (or press Enter in the table); Esc undoes.
The Styles search covers them, and importing never touches them. Needs
the `notes` SQL in `supabase-schema.sql`.

**IHD** (in-house date) is edited right in the Styles table. It shows as
MM/DD/YY, and the first click selects the whole date, so it can be copied
or pasted over. A typed or pasted date (10/28/26, 10/28/2026, 2026-10-28,
10/28 for this year, or bare digits: 1028, 102826, 10282026) saves on Enter or when you leave the cell, and Esc
undoes it. The calendar button picks a date, and ✕ (on hover) clears it.
It isn't part of the Style Master, and re-importing never touches it.

The table filters from its **Category**, **Season**, **N41 Status** and
**IHD** headers (COMPANY, CANCEL and INACTIVE start unticked under N41 Status). The
**No photos** button (crossed-out picture) shows only colours with no photos
that aren't COMPANY, CANCEL or INACTIVE; it needs the image folder linked.

**PP and TOP** come from the Google production sheet, synced by itself
(see **Google Sheets** above): a date in a colour's PP1–PP4 columns ticks
PP1–PP3 (PP4 counts as PP3), a date in any TOP column ticks TOP, and the sheet
overrides ticks made by hand. **SHOW** stays N41's (Import N41 Data).

**Samples** — which samples a colour has, on one line under the style pane's
**Samples** key (above PO) and on a PO's detail page:
- **SHOW n** — the Style Master's user2 (Import N41 Data); read-only.
- **PP1 / PP2 / PP3** — tick boxes in order (`pp_samples`, a count 0–3): PP2
  shows once PP1 is ticked, PP3 once PP2 is, and only the last one ticked can
  be cleared.
- **TOP** — a tick box (`top_sample`).

**Sample status** — the sample taken to the shoot: TOP, SHOW or PP
(`sample_status`, blank for none) — is picked from a dropdown on Need to Shoot
(its Sample Status column, which sorts and filters), in a shoot's style list
(its Sample column), in the style pane beside its photoshoot (under Photos);
It's always the best sample the colour has — TOP, then SHOW, then PP — and
blank only when it has none, so the dropdown's only choice is that one (the
others are greyed out). Ticking or clearing a sample moves it with them. Elsewhere (Styles, POs) it
shows as a plain read-only pill.

A TOP pill shows the TOP 1 date and PO on hover.

Banner Style # fields look styles up as you type: suggestions, the style's
colours, and its description and status under the row and in the banner pane.

Styles live in the `styles` table (see `supabase-schema.sql`), keyed by
user + Style # + Color, and are loaded 1,000 rows at a time.

### Style photos

Photos come straight from a folder on the network — nothing is uploaded.
In Chrome or Edge, open **Styles**, choose **Link Image Folder** from the
header menu (⋮), and select `Z:\E-COMM PHOTOS\STYLES`. Browsers require you
to choose the folder once. If you previously linked the old location,
choose **Link Image Folder** again to grant access to the new one.

Use **Link Second Model Photo Folder** in the same menu to add another
location. The app shows photos from both folders together. The second
folder can use Style # subfolders or store photos at the top level.
Each folder has its own reconnect, rescan, and unlink actions.

In the primary folder, each first-level folder is a Style #. Its photos start with that same
Style #, followed by the colour and optional photo number. The app also
looks inside subfolders of a Style # folder. It skips `00 SHOOTS`,
`01 EDITORIAL SHOOTS`, `EDITORIAL edits`, `STYLE NOT IN DATABASE` and
`DUPLICATES`.

```text
STYLES\D1898\D1898 WHITE.BROWN 4.jpg
```

Separated by spaces; a `/` in the colour is written `.` (so `WHITE.BROWN`
is `WHITE/BROWN`); colours can contain spaces; the number is optional and
orders a style's photos. jpg, jpeg, png, webp and gif are read; anything
else is ignored.

**Reshoots:** a photo with RESHOOT in its name (`D2927 BLACK 1 - RESHOOT.jpg`,
`P3791 BLACK 1 - RESHOOT (3).jpg`, `… (RESHOOT) 2.jpg`, `… 2 (RESHOOT).jpg`)
replaces the original shoot: once a colour has any RESHOOT photos, only
those show, thumbnail included, in number order (a `(3)` copy number after
the tag orders copies of one number).

Photos show as thumbnails in the Styles, Need to Shoot and POs tables, beside each Style # in the banner form, and in the banner pane. The
folder and its list of file names are remembered in the browser; after a
restart the browser may ask for permission again (**Reconnect image
folder** in the header menu, one click — or choose "Allow on every visit"). **Rescan image folder** picks up
new or renamed files straight away; a rescan also runs in the background on
each visit. Only computers that can reach the server see the photos.

### Sample photos

Styles whose studio / CG pictures aren't in the model photo folder yet can
have a **sample photo** standing in. Make a separate folder for them on the
server (e.g. SAMPLE PHOTOS — not inside the model photo folder, or they'd
be read as model photos), then Styles → menu ⋮ → **Link Sample Photo
Folder** (or the button in the style pane) and allow editing when Chrome
asks. Reconnect, Rescan and Unlink work like the model photo folder.

**Linking by hand** — the photos can be called anything (IMG_4412.JPG).
Click a style's empty photo box (in any table or a shoot's style list), or
open its pane and, under Photos, click **Browse sample photos…**. The browser shows the image files directly
in the folder (subfolders are skipped), and it opens already searching file names for the style number
(clear the search box to see every photo). **Hide linked** leaves out photos already used. Click a photo
to see it larger, then **Use for STYLE · COLOR** (or double-click it).
Photos already linked say which style they're for. **Change…** /
**Unlink** in the pane swap or remove a link; the file itself is never
touched. Links are saved in Supabase (the `sample_photo_links` table, in
`supabase-schema.sql`), so they show on any computer with the folder linked.

**Dropping a file** — drag an image file from Explorer onto a style's empty
photo box (Styles, Need to Shoot, POs, Complete, a shoot's style list) or
onto the box under Photos in the style pane. It's saved into the folder as
`STYLE COLOR.jpg` and linked. A photo named `STYLE COLOR.jpg` is also used
without linking. Samples show
with a gold "Sample" tag, open in the gallery and style pane, and print in
the PDF reports. Once the style has model photos those show instead — the
sample file stays in its folder. A sample doesn't count as a photo for
"no photos" checks (POs, Need to Shoot).

## Photoshoots

The workflow is **POs → Need to Shoot → Photoshoots**:

1. Every PO line is worked out as New Style, New Color or Recut (POs, below).
2. Colours with no model photos go on **Need to Shoot** (POs → **Add
   suggested to Need to Shoot**, or tick styles on Styles → **Add to Need to
   Shoot**).
3. On Need to Shoot each style gets one choice: **Photoshoot** or **CG**.
   Photoshoot puts it in the next studio photoshoot; CG keeps it out of
   shoots until it's marked complete.

Need to Shoot's counts (as filtered) sit after the filter buttons: a
**Total** box, then one box per Available month (undated rows under "No
date", so the months add up to the total; with just one month there is only the Total). Each reads **Styles · Outfits ·
Colors** on the same shaded strip as a shoot's: styles counts each Style #
once whatever its colours, and a set's pieces once together; outfits counts a
set's pieces in one colour once (as a shoot's Outfits does); colors is one
per row. Under each, small chips say how many are Photoshoot (a camera) and
CG (not-yet-chosen ones aren't shown). J7541 in three colours plus the J3716ST / P3717ST set
in two colours is 2 styles · 5 outfits · 7 colors. Only a Style # with ST is
a set piece. The PDF export has the same boxes in its header, right of the title; its columns are Style #, Color (with the colour count), Available, Type, Shoot, Sample, then Notes (the widest). A
shoot's pane and PDF read Styles · Outfits · Colors too.

**Type** (New Style / New Color / Recut) is never chosen: it's the kind of
the style's PO — the PO its IHD comes from, else its newest — and shows as
the POs page's pill on Need to Shoot, in a shoot and in the reports. A style
on no PO keeps the type it was saved with (older entries may say Reshoot),
or shows a dash. One exception, because these lists are for scheduling: a
**New Style turns New Color once another colour of the Style # has model
photos** (J8888 BLACK and WHITE come in new together; BLACK is shot and its
photos land in the image folder, so WHITE is now a New Color). The POs page
still shows the PO's own type. This needs the image folder linked; without
it, the PO's type shows.

The **Shoot** cell (Styles, Need to Shoot, POs, the style pane) is a single
**+ Need to Shoot** button while a style isn't waiting (dashed on the POs
page when it's suggested), and **Photoshoot | CG** once it is. The lit one is
what was picked: click it again to undo, the other to switch.
- **Photoshoot** adds the style to the next planned **Studio** shoot (the
  soonest from today). With none planned it waits, and the next studio shoot
  you create starts with every waiting one (drop any in the form).
- **CG** takes it out of any planned shoot (it asks first).
- Ticking rows on Need to Shoot gives **Photoshoot** / **CG** for all of
  them, plus **Add to shoot…** (a particular shoot — an editorial one, say),
  **Create photoshoot** and **Remove from list**.
Need to Shoot filters by **To decide / Photoshoot / CG** and by type (the
T-shirt, paint bucket and scissors icons).

**Sets** stay together. A set's pieces name each other in the Style Master
memo (`J4267ST, P4268ST - SET`; a piece is matched with or without the
trailing ST). Pieces in the same colour sit next to each other on Need to
Shoot with a **SET** tag, take Photoshoot / CG together, go into a shoot
together, and in a shoot move with their style group and are removed as one.

**Style groups are boxed in neutral grey**: neighbouring rows of the same Style #
(on Need to Shoot, in the same Available month) are tinted and boxed together
— J2644 BLUE, GREEN and YELLOW. A set's pieces are one group across all their
colours (J4833ST + P4824ST in BLUE and in GREEN), and **a thin rounded light
grey [ bracket in front of the Style #s joins each colour's pieces** (with the
rose SET pill). In a shoot a group is always together, in a grey box with
the same bracket. Styles of a group
that had been split up in a shoot are pulled back together where the first
one stood. The Need to Shoot and shoot PDFs show both the same way and
keep each group on one page. A single style in one colour gets no box. If a
column sort splits a group up, only rows that are next to each other are
boxed.

**Notes** are the style's own (one per Style # + Color), so the same note
shows and can be edited on POs, Need to Shoot, Styles, the style pane and in
a shoot's style list — and prints in every style report.

The months down the left of Need to Shoot filter the list: **Show
all**, **No month**, then each month some style on the list arrives in, in a
folder per year (click a year to open or close it), with its count. No month
and each month have a tick box — tick several to see them together; a year's
box ticks (or clears) all its months, and shows part-ticked when only some
are. **Show all** clears the ticks (nothing ticked shows everything).
A style's month is its **Available** month (N41 keeps an ETA at 1/1 of the
year until the real in-house date is set), or its IHD's month when it has
no Available. Available belongs to the colour, not the PO, so a recut can
carry an old one: an Available month before the PO's own date doesn't
count, and the ETA's month is used.

After the buttons, a scheduled or shot date shows with a camera — click it to open that photoshoot on
the Photoshoots page. The sample status (TOP / SHOW / PP) has its
own narrow space after that — a dropdown on Need to Shoot and in a shoot's
style list, a pill elsewhere — so the buttons and dates line up whether a
style has one or not.

The **⋮** after the shoot buttons (Styles, Need to Shoot, POs, the style
pane) has **Add to Photoshoot** — a particular planned shoot, or a new one —
**Mark as Complete**, for pictures made in Photoshop or with AI: the style is
done and logged as CG today — and, for a waiting style, **Remove from Need
to Shoot**.

**Complete** (Photoshoots → Complete) is the history of every style that got
its pictures from now on: one row each time, newest first, with how —
**Photoshoot** (when its shoot is marked complete; reopening the shoot takes
those rows back out) or **CG** — its type, the shoot and the date. Filter
by Photoshoot or CG, search, sort by any column. A CG row has **Undo**, which
puts the style back on Need to Shoot. Needs the `style_completions` SQL in
`supabase-schema.sql`.

**Style pane**: click a style on Styles, Need to Shoot or POs and it opens on
the right — description, category, season, N41 status, IHD (editable unless
it comes from POs), the shoot buttons and the colour's POs (folded to a
count — click to see each PO with its PO date and ETA), then every photo of it, one under
the other (click one for full size). Esc or ✕ closes it.

### POs

The **POs** page (under Photoshoots) shows N41's PO lines a month at a time.
How the dates fit together:

- A style colour's **Available** month (Style Master) is its tentative IHD.
- A PO's **ETA** is 1/1 of a year until it's confirmed (shown as "–");
  confirmed, it should fall in the Available month.
- **Closed** means the PO was received.

A PO is filed under **one month**, all of its styles and colours together:

- a confirmed ETA → that ETA's month;
- a **Closed** PO still on a 1/1 ETA → the date it was received
  (`first_rcv_date`), shown as its ETA;
- an Open PO still on 1/1 → the Available month most of its colours share
  (an Available from before the PO date belongs to an older cut and doesn't
  count), else the 1/1's month.

A small amber **flag** by the ETA (hover for why) marks a Closed PO whose
N41 ETA was never updated from 1/1, and a Closed PO whose ETA is still in
the future. An Open PO on a 1/1 ETA is just waiting and isn't flagged.

A colour's **Available** pill turns **amber** (POs, Styles, the style pane)
when its newest PO is still **Open** and filed under another month — hover
for the PO and its ETA. Once the PO is received, it goes back to grey.

A flagged PO has a **delete** (bin) button at the end of its line. Deleting
a PO # for a style hides it from the POs page, its month counts, the IHDs and
New / Recut / New Color; it's kept in its own table (`n41_po_deleted`), so
importing N41's POs again doesn't bring it back. Tick **Show deleted POs** to
list them (every month) and restore one.

Each PO has a box of its own: a row with its Style # and description, then
just that PO's colours (photo, Available pill, shoot buttons, N41 status),
with the PO in the first column: **PO #** and a **New** / **Recut** /
**New Color** pill (**Recut + NC** when a PO has both; hover for the PO date
and colours). A style on two POs shows twice, once per PO. Click the PO
(here, or a PO in the style pane) for its **PO detail** page:

- It's a full page in the main area — the menu, header and footer stay;
  Back, Esc or picking another page leaves it: PO #, kind, Open / Closed, the
  style and description, PO date, ETA, and any other styles on the same PO #.
- **Colors** — each colour on the PO with its **Samples**: **Show** (the
  Style Master's user2, a count from N41), the **PP1–PP3 / TOP** tick boxes
  (the colour's own — the same as in its style pane). Which sample goes to
  the shoot is picked on Need to Shoot or in the shoot.
- **Fit comments** by round — **+ PP n** / **+ TOP n** add the next one, and
  they list PP 1, PP 2 … then TOP 1, TOP 2 …; only rounds added show. Each
  has a date, the comment (saved as you type) and pictures (click **+
  Pictures**, or drop / paste them on the round). Saved in `po_fit_comments`;
  pictures go in the private `fit-photos` bucket and show through
  hour-long signed links. Filter by **New** / **Recut** /
**New Color**, by **All** / **Has photos** / **No photos** (needs the image
folder linked). **No photos** lists every colour without a model photo; tick **Show same
style** to also list the colours of those styles that already have one. **Export PDF**
(menu ⋮) prints the month as it's showing — one row per colour with its
photo, PO # · ETA and status, type, Available, N41 status and shoot status.
Colours with N41 status COMPANY — and POs with only those — are
hidden unless **Show Company POs** is ticked.

**Search** looks through every month's POs (Style #, PO #, colour,
description, status), each style with all of its POs; the menu beside the
search box switches to **This month** to search just the month picked.

**Importing:** menu ⋮ → **Import N41 Data**, PO Detail box: N41's PO export
(`po.xls`, headings in row 1). It's the only layout read; these columns are
used, found by their headings (the letters if a heading moves):

| Column | Heading | Field |
|---|---|---|
| A | dstatus | Status — Open / Closed (received) |
| B | pono | PO # |
| D | eta | ETA |
| E | style | Style # |
| F | color | Color |
| — | po_date | PO date (orders the POs for New / Recut / New Color) |
| — | first_rcv_date | Received date — the ETA of a Closed PO never updated from 1/1 |

An ETA typed with a wrong year (4021 for 2021) gets the year nearest its PO
date. Each PO shows its status (**Open**, **Closed**, or **Part closed** when
its colours differ) beside its ETA. The POs in the file replace the
saved ones and every other PO is kept, in the `n41_po_lines` table (see
`supabase-schema.sql`). The cost sheet and the old N41 PO report
(`po_lines`, `po_colors`) aren't used any more.

**New / Recut / New Color** is worked out per style, from its POs in PO-date
order: everything on the style's first PO is **New**; on a later PO, a colour
that was on an earlier one is a **Recut**, and one that wasn't is a **New
Color**.

**IHD comes from the ETAs.** A style + colour on any PO shows the next ETA
from today as its IHD, or the latest if they've all passed (shown grey). It
moves on by itself the day after an ETA passes. It's shown, not typed in —
hover it for every PO and its ETA. A colour of a Style # that's on a PO, but
not on the PO itself, has no IHD (and can't be typed in). A Style # on no PO
keeps the IHD typed in for it.

The months are listed down the left of the page, oldest first, in a folder per
year (click a year to open or close it); click one to show it. Each month's
count is its styles that still have a colour **without model photos** —
skipped are COMPANY, CANCEL and INACTIVE colours, Style #s made for another
company (a name after a hyphen, like MMP469-VESTIQUE — but not a single
letter or number, like MMT1290-1), and colours not in the Styles database.
Those are never suggested for Need to Shoot either. A month where every colour has model photos is **archived on its
own** (shown with a ✓): it moves to the **Archived** group at the bottom of
the list (click it to open), still viewable, and comes back if a colour there
needs photos again. Without the image folder linked, photos aren't known: the
count is all of the month's styles and nothing is archived. (The old
`po_month_archive` table isn't used any more.)

Suggestions (a dashed **+ Need to Shoot** button) are only for colours with no photos. Colours already
waiting or with N41 status CANCEL or INACTIVE aren't suggested, and nothing is without the image folder linked.
A note under the toolbar counts the month's colours with no photos that aren't
on Need to Shoot; **Show them** (or **Suggested**) filters the page to just
those, and then **Add suggested to Need to Shoot** appears to add them all —
each with its PO's type. **Need to Shoot** filters the page to the colours already
waiting on Need to Shoot (not yet shot).

A cost-sheet style is matched to the Styles database by its base Style #
(`T6941-RE4` → `T6941`, `J5937(B)` → `J5937`, and `P5674ST` falls back to
`P5674`). One that doesn't match shows **Not in the Styles database**.

Styles with N41 status **COMPANY** never need a shoot (`NO_SHOOT_STATUSES`
in `js/config.js`). They show "No shoot needed", every add skips them, and
they can't go into a photoshoot. One that was on the list before is hidden.

The Photoshoots tab lists them with where each stands:

| Status | Meaning |
|---|---|
| To decide | On the list, not yet Photoshoot or CG |
| Photoshoot · not scheduled | Photoshoot, with no studio shoot planned yet |
| CG | To be done in CG — not in any shoot |
| Scheduled · date | In a planned shoot — the earliest one's (tentative) date |
| Shot · date | In a shoot that was marked complete — off the list, on **Complete** |
| CG · date | Marked complete by hand (made in Photoshop or with AI) — off the list, on **Complete** |

From the list, ticked styles can be set to **Photoshoot** or **CG**, go
into a **new photoshoot** (date, studio or editorial, model, optional name,
notes), be **added to a particular** planned shoot, or be **removed from the
list** (which also takes them out of planned shoots).

The **Photoshoots** page lists the shoots down the left (date as M/D, name,
type and how many styles) under All (the default) / Planned / Complete and the search. The
one picked fills the rest of the page; the first one listed is picked when
you open the page. Its date, type, model (and when it was completed) are on
the line under its name. Beside them, on the same row: its Planned / Complete
status and ⋮ menu, then one shaded strip with how many Colors, Outfits and Styles it
has (a set's pieces in one colour are one outfit; each Style # is one style whatever its colours, a set one) and how many are TOP / SHOW
/ PP / None — wrapping under when the pane is narrow (Calendar). Its notes
are below. Its styles
are numbered. The columns include photo, Style #, Color, Photocard, Available
(with IHD when present), Sample Status, Type and Notes. Use **Table view** to
arrange or hide the configurable columns.
Click the **Available** heading to sort the shoot by Available month, then
IHD (soonest first; click again for latest first), as Need to Shoot sorts.
Groups stay whole — each goes by its soonest Available and IHD, and its
colours are sorted the same way inside it. No Available goes last; in a
month, no IHD goes below the dated ones. The **Style**, **Sample** and
**Type** headings sort the same way (click again for the other way round):
Style # then colour (A–Z); TOP, SHOW, PP, then none; New Style, New Color,
Recut, Reshoot, then none — a group by its best, ties by Style #. The sort is the shoot's new order (saved, and
followed by the CSV and PDF); a ▲ / ▼ by the heading shows while the shoot is
in that order. Clicking a style's row opens its
style pane on the right (the shoot moves over to make room, dropping
Available, then Description, then Notes, when it gets narrow). The new order is saved with the shoot (the CSV and
PDF follow it). The ✕ takes a style (or its set) out of the shoot: it stays on
Need to Shoot, undecided again. On a **complete** shoot the ✕ is there too
(after a confirm): the style is no longer recorded as shot by it — out of its
Complete history — and goes back on Need to Shoot, undecided. To add styles
to a complete shoot, pick it under **Complete — recorded as shot** in Need to
Shoot's **Add to shoot…** (ticked styles) or a style's **Add to Photoshoot ›**
menu (the five latest complete shoots are offered): after a confirm, they're
recorded as shot on the shoot's completion date and leave Need to Shoot and
any planned shoot.
When a style comes in other colours, its Color (beside the Style #) is a
dropdown: picking another colour swaps it in, in the same place — a set's
pieces in that colour swap together. Colours already in the shoot can't be
picked. The new colour leaves any other planned shoot; the old one is released
as if removed with ✕. On a complete shoot (after a confirm) the new colour is
recorded as shot instead and the old one goes back on Need to Shoot.
Beside the Color — in a shoot's list, on Need to Shoot and in the style pane's
header — a small number pill says how many colours the style comes in, not
counting ones Cancelled on N41 (the tooltip says how many were left out). It
isn't shown when that's just one.
Styles that weren't shot can be taken out before **Mark shoot complete** (in
the shoot's ⋮ menu), which records every style left in it as shot. **Reopen
shoot** (same menu) undoes that and
puts them back on the list; deleting a completed shoot does the same. Adding
a shot style to the list again flags it to be shot again. Opened from the
Calendar page, a shoot still shows in a side pane.

On Need to Shoot, Styles, POs, a shoot's style list and its PDF, the IHD
shows under the Available pill, read-only — on Need to Shoot and Styles only
once it's confirmed (not N41's 1/1 placeholder). A colour on no PO has its
IHD typed in the style pane.

IHD also filters by month: click the funnel at
the right of the header and tick the months to show. **No IHD** covers
styles without one. A filtered header turns dark; tick everything (Select
all) to remove the filter. 

Every table sorts from its header menu (click the header): **SORT ↓ ↑** at
the top, then the column's filter if it has one. Clicking the lit arrow
again goes back to the default order. Blank values sort last — except
IHD: soonest first puts the ones with no IHD at
the top.
Need to Shoot's default order is by **Available month** (oldest first, none
last); within a month each **Style #**'s colours sit together, the Style #s
by their soonest **IHD** (no IHD on top), and a Style #'s colours by IHD.
A set's pieces are still pulled together after that.

### Exports

- **Need to Shoot**: the header menu's **Export CSV** or **Export PDF** covers
  the list as it's showing, with the filters and search applied.
- **Platforms**: the header menu's **Export PDF** lists the banners showing,
  with their images.
- **A shoot's ⋯ menu**: **Export CSV** (every style in the shoot) or **PDF
  report**. The report is headed "Photoshoot" and the shoot's name, has the
  shoot details and notes, plus a ☐ Shot column to tick on set, and lists the
  styles in the shoot's order: Style #, Color, Available (the IHD under the
  pill when there is one), Sample status (TOP / SHOW / PP),
  Description, Type and Notes. Its header ends with a shaded box of quantities,
  each label over its number like the rest of the header: Colors, Outfits and Styles
  (a set's pieces in one colour count as one outfit) larger, then TOP, SHOW,
  PP and None — the same counts as the shaded strip in the shoot's
  header in the app (which updates as a status is picked).
  Under **PDF report**, the same report in another order (the shoot's own
  order doesn't change; the header says "Sorted by …"). A set's pieces in one
  colour always stay together:
  - **By Available** sorts by available month, confirmed ETA, category and
    style number. Missing dates come last within their group.
  - **By Sample** sorts by TOP, SHOW, PP, then none, followed by available
    month, category and style number. ETA does not affect this order.
    Sets use the highest sample status, earliest dates and first style number.
    Both orders put sets, dresses and tops first within each category sort.
  - **By Style**: sets first, then everything else, each by Style # (D850
    before D1200) and colour.
- **Photocard** tracks printing for each Style # and Color, including extra
  PO colors shown by **Show All Sets**. The **TRUE** and **FALSE** buttons
  filter the list to checked and unchecked rows. Extra rows are marked **PO**
  and stay separate from the shoot's scheduled styles.
- **A shoot's ⋯ menu → Print photocards** prints the displayed list.
  **Print photocards PDF · Unchecked styles** prints its unchecked rows.
  Both print two copies per row with a model photo, using photo #4, then the
  fourth photo, then the first available photo. Opening the PDF print dialog
  checks the rows included in the export. The browser does not tell the app
  whether the PDF was saved or the dialog was canceled.
- Photocards are 3⅓″ × 5″ (2:3), four per portrait Letter page. They meet at
  the center cut line. Backs show the logo, the pieces and the color. Print
  at **actual size**, double-sided with **flip on long edge**.
- **A shoot's PDF report → photo pages**: after the list, every style's
  sample photo, big, in the list's order (whichever order was picked). Letter
  landscape, eight to a page in four columns of two, read down each column.
  Each photo is labelled with its # in the list, Style #, Sample (TOP / SHOW
  / PP) and colour. A set's pieces fill one column, top over bottom, in one
  outline with one SET pill, and never split across pages. Needs the sample
  photo folder linked; without it the PDF is just the list.
- PDF reports open the print window: choose **Save as PDF**. Style photos are
  included when the image folder is linked. The three style reports (Need to
  Shoot, a photoshoot, POs) are landscape and share their columns: photo,
  Style #, Color, Description, Type, Available, Shoot (Photoshoot — with its
  shoot's date — or CG) and Notes. A set's pieces are boxed together.
  Reports print on Letter paper with dates as MM/DD/YY.
- The header menu ⋮ follows the page you're on (Sign Out is always there,
  and pages with a table also get **Table View**):
  - Home, Photoshoots, Magento → Categories: nothing else.
  - Campaigns, Trade Shows: **Export CSV**, that page's records and tasks.
  - Platforms: **Export PDF**.
  - Need to Shoot: **Export CSV** and **Export PDF**, the list.
  - POs: **Import N41 Data**, **Sync Production Sheet** and **Export PDF**.
  - Styles, POs and Magento → Products: **Import N41 Data** (Style Master,
    PO detail, ATS report). The ATS report (.xls):
    F style + G color find the Style # + Color; K onhand, L wip, M onorder,
    N ats and total_inv_qty are saved as OH / WIP / OO / ATS / Inv Qty
    (styles not in the report keep theirs). Products shows them as **OH**, **WIP**, **OO** and **N41 ATS**
    beside **N41 Available** (the Style Master's month); Grouped items leave
    them blank, plus **Inv Qty** (the ATS report's total_inv_qty). N41 Available,
    Inv Qty, OH, WIP, OO, N41 ATS, Qty, ATS, Stock Status
    and Pre-Order Date sort and filter in the app, from the catalog index
    (Pre-Order Date needs the magento function redeployed); sorted by one of
    them, items aren't pulled under their groups, and blanks go last.
  - Styles: **Import N41 Data**, **Sync Production Sheet**, **Export CSV** (the filtered styles), **Update
    History**, and the image folder's Link / Reconnect / Rescan and Unlink.
  - Magento → Products, Orders, Customers: **Export CSV**. Products: every
    product matching the filters, search and sort (all pages, fetched from
    Magento 200 at a time), with color, each Grouped item's simple-item
    count and SKUs, category paths, prices, stock and image URLs.

Data: `shoot_list` (the flag, its saved type (`reason`), Photoshoot / CG (`method`), plus which shoot it was shot in),
`photoshoots` and `n41_po_lines` (see `supabase-schema.sql`).
