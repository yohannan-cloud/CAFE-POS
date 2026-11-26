# JES Cafe

A complete cafe management and point-of-sale app: three separate role screens
(owner, service staff, kitchen), table and takeaway ordering, kitchen tickets,
billing with cash/UPI and thermal receipts, plus an admin panel with daily,
monthly and expense reports.

Built as a Progressive Web App (React + TypeScript + Tailwind) on Supabase
(PostgreSQL, Auth, Realtime, Storage). Anything that can be done on a phone in
the dining room can be done from the counter.

---

## 1. What you get

**Service staff**
- New order: 15 tables + Takeaway, category tabs, menu search, item photos,
  cart with +/− and remove, and a special-instruction field per item
  ("Tea without sugar").
- Active orders: see every open order and edit it — change quantities, remove
  an item, add items, edit notes.
- **Change table**: move a party to another table in one tap. The order,
  kitchen ticket and bill move with it; the old table is freed and the new one
  marked busy on every device.
- **Mode switch**: a strip at the top jumps straight to the kitchen board, and
  back, without signing out. Orders, alerts and live sync keep working.
- **Admin panel password**: the same password as the owner login is asked
  **every time** the panel is opened. Leaving the panel clears the unlock, so
  there is no 30-minute window.

**Kitchen**
- Three columns only: **New orders → Confirmed (cooking) → Ready to serve**.
- Only two actions: **Confirm order** and **Mark as ready**. Optional
  per-item "ready" ticks.
- Optional new-order chime (🔔 toggle, remembered per device).
- **Mode switch**: a strip at the top opens the full service screen so the
  kitchen can take an order itself, and the same strip brings it back to the
  board. Service staff can open the kitchen board the same way, and the owner
  can jump to either screen from the dashboard.

**Owner**
- First screen is just **Active orders** and **Billing**.
- Active orders: view details and kitchen status, edit/add/remove items, change
  table, view notes, generate bill, cancel with a reason (the order is kept in
  history, never deleted, and the kitchen sees it leave the board).
- Billing: subtotal → discount → tax → total; **Cash** (enter amount received,
  balance to return shown in large type) or **UPI / GPay** (amount + transaction
  reference + explicit owner confirmation). Saving the payment completes the
  order, numbers the bill, frees the table and updates daily sales.
- Every print (bill, reprint, KOT, admin report) is laid out for a **60 mm**
  thermal roll. There is no width choice anywhere in the app.

**Admin panel** (owner only)
- Daily sales: sales, bill count, cash, UPI, discounts, tax, expenses, profit,
  today's bills and cancelled orders.
- Monthly sales: last 6 months, revenue/cash/UPI/expenses/profit, growth vs last
  month.
- Payments: this month's collections by method with references.
- Order history: all/paid/cancelled/edited orders with items and reasons.
- Expenses & profit: add/delete expenses (ingredients, electricity, rent,
  salary, other) and see monthly profit.
- Menu: categories, items, prices, photos, availability, sold-out, delete.
- Tables: bus/free any of the 15 tables.
- Settings: cafe name, address, phone, default tax %, bill prefix, receipt
  footer; staff role management.
- Every report exports **CSV for Excel** and prints / saves as PDF from the
  browser.

---

## 2. Set up Supabase (10 minutes)

1. Create a free project at [supabase.com](https://supabase.com).
2. Copy two values from the project's **Connect** dialog (or
   **Settings → API Keys**):
   - Project URL → `VITE_SUPABASE_URL`
   - **Publishable** key (`sb_publishable_…`) → `VITE_SUPABASE_ANON_KEY`
     (older projects call this the `anon` / public key — either works in the
     same variable)
   > Never use the secret / `service_role` key in this app. The publishable key
   > is safe: every table is guarded by Row Level Security.
3. Open **SQL Editor** and run each file in `supabase/migrations/` **in order**:
   1. `0001_schema.sql` — tables, enums, constraints, indexes, triggers
   2. `0002_functions.sql` — transactional RPC functions (orders, billing…)
   3. `0003_rls.sql` — row-level security, realtime publication, image bucket
   4. `0004_seed.sql` — starter menu categories/items and cafe settings
      (the 15 dining tables are created by `0001_schema.sql`)
   5. `0005_day_reset.sql` — manual “Reset day”, discard test orders, JES Cafe
   6. `0006_cancel_and_push.sql` — staff cancellation + phone notification
      subscriptions
   7. `0007_push_reliability.sql` — per-device alert targeting, ordered items in
      the pop-up, dead-phone cleanup and a test alert button (safe to run again)
       8. `0008_server_push.sql` — the database itself pushes the alert through
       `pg_net`, so phones ring even when every app is closed (safe to run again)
    9. `0009_push_targeting.sql` — each alert goes only to the other role (new
       order → kitchen phones, ready → service phones) and never to the phone
       that did the action (safe to run again)
    10. `0010_table_transfer_and_kitchen_service.sql` — **Change table** for
        service staff and owner, plus permission for kitchen staff to take an
        order from the service screen (safe to run again)
    11. `0011_mode_switching.sql` — service staff can work the kitchen board
        (confirm, tick items ready, mark ready) when they switch modes (safe to
        run again)
    12. `0012_order_edit_push.sql` — an edited order rings the **kitchen** phones
        again with the new lines (safe to run again)
    13. `0013_high_priority_alerts.sql` — the **owner** phone rings too, every
        alert is marked high priority (banner + sound), and old phone
        subscriptions are cleaned up (safe to run again)
    14. `0014_order_edit_changes.sql` — an edited order saves **what changed**
        (added items, extra plates, items taken off), so the kitchen card and
        its pop-up show `+1× Normal Coffee (now 2×)` instead of only `Edited`
        (safe to run again)
    15. `0015_owner_controls.sql` — the **Staff controls** switches in Admin panel →
        Tables & staff: mute a role's phone alerts, or pause their access to the app
        (safe to run again)
4. Create your login: **Authentication → Users → Add user** (email + password,
   confirm the email if your project requires it). Every new user automatically
   gets a profile — the **first** user is the owner, everyone after that starts
   as service staff until you change their role.

   > Already created a login *before* running the migrations? Its profile is
   > service. Promote it once in the **SQL Editor**:
   >
   > ```sql
   > update public.profiles set role = 'owner'
   > where id = (select id from auth.users where email = 'you@example.com');
   > ```
5. Copy `.env.example` to `.env` and fill in the two values:

```bash
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-public-key
```

6. Install and run:

```bash
npm install
npm run dev
```

Open http://localhost:3000, sign in as the owner, and go to
**Admin panel → Settings** to set your cafe name, tax and receipt details.

### Adding staff

Create each staff login in **Authentication → Users**. Open
**Admin panel → Tables & staff** and set the role:

| Role | Opens |
| --- | --- |
| `owner` | `/owner` dashboard + admin panel |
| `service` | `/staff` — new order and active orders |
| `kitchen` | `/kitchen` — the ticket board |

Roles are enforced in the database, not just the interface: the RPC functions
re-check the caller's role with `security definer`, and RLS hides money tables
from non-owners.

### Owner login name and password

The owner login is a normal Supabase Auth account — there is no owner name or
password stored inside the app, so nothing in the interface can change it. It
is set in exactly one place:

**Supabase dashboard → Authentication → Users** (email = the login name), or
with the helper file `files/jes-cafe-owner-login.sql`: open it, put the real
email, password and display name in the three marked lines at the top, and run
it in the SQL editor. It creates the account if needed, confirms the email,
sets the name and makes the role `owner`.

**Forgot the password?** On the sign-in screen tap **Forgot password?** and
enter the owner email — Supabase mails a one-time link that opens the
**Set a new password** screen. For the link to come back to this app, add
`https://cafe-pos-u2nvjj.freebuff.site/reset-password` under **Authentication →
URL Configuration → Redirect URLs**. Without email set up, use Supabase →
Authentication → Users → *Reset password*, or run the same
`files/jes-cafe-owner-login.sql` with a new password.

---

## 3. Try the full flow (the acceptance test)

1. **Admin → Menu** already contains Coffee ₹60, Pasta ₹120 and Noodles ₹80.
2. Service → **New order** → Table 04 → add Coffee, Pasta and Noodles → put
   `Tea without sugar` (or any note) on an item → **Submit order**.
   Total preview: **₹260** (default tax is 0).
3. Kitchen board shows the ticket under *New orders* → **Confirm order** →
   **Mark as ready**.
4. Owner → **Active orders** → the order shows *Ready* → **Bill**.
   - Cash → enter `500` → balance shows **₹240** → **Save payment**.
   - The receipt appears: bill number, items, notes, total ₹260, cash ₹500,
     balance ₹240 → **Print receipt** (always 60 mm).
5. Table 04 turns **available**, the order leaves Active orders, and
   **Admin → Today** shows ₹260 sales with a ₹260 cash payment.
6. **Owner → Billing** lists today's bills; **Receipt** reopens any of them.
   **Admin → Order history** keeps the paid order (and any cancelled ones with
   their reason).

---

## 4. How the data works

```
menu_categories ─┐
menu_items ──────┼─> order_items ──> orders ──> bills ──> payments
cafe_tables ─────┘        │             │
                          │             └─> order_status_history
                          └─> item_status_history

expenses        audit_logs        profiles(role)        settings
```

- **Prices are snapshotted.** `order_items` copies the item name and price, and
  `bills.items_snapshot` stores the billed lines. Changing a menu price never
  changes an existing order or bill.
- **Bills and payments are immutable.** There is no update/delete path for them;
  a cancelled order never becomes a bill.
- **Writes go through RPCs**: `create_order`, `update_order`,
  `set_order_status`, `set_item_status`, `cancel_order`, `create_bill`,
  `set_table_status`. Each validates the role, uses server-side prices, and
  writes its audit-log entry.
- **No duplicate orders.** Each submit carries a `client_token` that is unique
  in the database, so a retried or double-tapped submit returns the original
  order instead of creating a second one.
- **Edits are safe.** `orders.version` + `expected_version` gives optimistic
  locking: if another device changed the same order, the save is rejected with a
  friendly "reopen and try again" message instead of overwriting it.
- **Payments are transactional.** `create_bill` locks the order, rejects a
  second bill for it, rejects cash less than the total, inserts the bill and
  payment, completes the order and frees the table in one transaction.
- **Realtime everywhere.** Every screen subscribes to one Supabase Realtime
  channel and refetches on change; a "Live / Reconnecting" badge shows the
  socket state and the app refetches on reconnect.
- **No localStorage as a database.** The only local value is the kitchen sound
  preference. Navigate-away and reload always show database truth.

---

## 5. Printing

Everything prints on a **60 mm** roll: bills, reprints, the print-before-payment
slip and the admin reports. That width is set once, in `src/index.css`
(`@page { size: 60mm auto; margin: 0 }` plus a 60 mm container and word-wrap
rules), so no screen can fall back to 58 mm, 80 mm or A4.

In the print dialog pick your thermal printer, paper **60 mm**, margins **none**
and scale **100 %**. Reports print the same way, or to PDF.

The bill carries the emblem (`public/icons/logo.png`), the cafe name, the order
number and date, the items, one **TOTAL** line, how it was paid and the footer.
**Print** on an active order prints that bill before payment, and the order
stays open until a payment is saved.

---

## 6. Install as an app (PWA)

`vite-plugin-pwa` generates a service worker and a manifest named **JES Cafe**
(`display: standalone`), so the site installs as its own window with its own
icon. Serve the app over HTTPS (or localhost), then:

- **Windows / Mac (Chrome, Edge):** click the install icon in the address bar,
  or ⋮ menu → *Install JES Cafe*. The **Install app** button in the app opens
  the same dialog.
- **Android Chrome:** ⋮ menu → *Install app*.
- **iPhone / iPad (Safari):** Share → *Add to Home Screen*.

Icons are in `public/icons/`. To update the name or colour later, change the
`VitePWA` manifest in `vite.config.ts` and rebuild.

### Day reset

A day starts at local midnight, so today's bills and counters empty by
themselves every night — no action needed. **Reset day** on the owner screen
starts a fresh day immediately (e.g. after testing); it only moves the start
line, every older bill and order stays saved for the reports. **Discard** in an
order's detail window deletes a test order, and its bill/payment if it was
already billed.

### Phone notifications

Service staff, kitchen staff and the owner can press the 🔔 button in the top
bar to allow pop-up alerts on that phone or computer. The kitchen hears a new
order (and an edited one), service hears when a dish is marked ready, and the
owner hears all three. The phone that did the action never rings itself.

An edited order is different: the kitchen card shows the full order as always,
plus an **Edited — what changed** box with the new items and the extra plates
(`+1× Normal Coffee (now 2×)`), and anything taken off is listed smaller
underneath. The kitchen pop-up repeats those added/increased lines, so the cook
does not have to compare the whole ticket. The comparison is made by the
database when the edit is saved (0014), so it is identical on every phone.

Every alert is sent high priority (`silent` is never true), so it comes up as a
banner over whatever is on the screen, makes a sound and stays until it is
read. When the app is open and on screen the alert is shown immediately inside
the app (beep + banner at the top); when the app is in the background or closed
the phone pop-up is shown instead, so the same order never alerts twice.

The open app does not wait for the push: it watches the order table itself and
rings for a new order, an edited order and "ready" on the kitchen, service and
owner screens. Phones only allow sound after a real tap, so the first tap (and
every screen wake) unlocks the sound; if the phone still holds it locked, the
small `public/beep.wav` plays instead. The kitchen's own **Sound off** button
still silences that device.

**Admin panel → Tables & staff → Staff controls** (0015) can mute a role's alerts or pause a role's
access. When alerts are muted the database stops selecting that role's phones,
so nothing is sent even with every app closed; when access is paused that role
sees a "Access paused by the owner" screen and their phones stop ringing. The
owner's own access and alerts cannot be switched off there. Pushes keep arriving with the
app closed because the database sends them (`pg_net` → `/api/push/send` in the
hosted worker), the service worker takes over at once (`skipWaiting` +
`clients.claim`), and each phone re-saves its subscription whenever it is
opened, after the browser rebuilds it, and every 6 hours while the app stays
open. Subscriptions that a push service reports as gone (404/410) are deleted,
and phones that have not refreshed for 45 days are cleaned up.

The private notification key lives in the host's `VAPID_PRIVATE_JWK` secret;
the matching public key is in `src/lib/push.ts` and `public/push-sw.js`.

**Admin panel** asks for the password used to sign in before it opens, and
stays unlocked for 30 minutes on that device.

---

## 7. Deploy

Any static host works (Vercel, Netlify, Cloudflare Pages, GitHub Pages):

```bash
npm run build     # outputs dist/
```

- Build command: `npm run build`
- Output directory: `dist`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
  (public values — never a service_role key)
- SPA routing: rewrite all paths to `/index.html`.

In Supabase, add your production URL to **Authentication → URL Configuration**.
There is no server component to run; the browser talks to Supabase directly.

---

## 8. Useful commands

```bash
npm run dev        # local dev server on :3000
npm run typecheck  # TypeScript check
npm run build      # typecheck + production build
npm run preview    # preview the production build
```

## 9. Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Connect your database" screen | `.env` missing or dev server not restarted after editing it |
| Login says invalid credentials | User not created/confirmed in Supabase Authentication |
| "Profile not found" | Re-run `0001_schema.sql` (it installs the profile trigger) |
| Nothing updates live | Check the Live badge; ensure Realtime is enabled for the project and `0003_rls.sql` ran (it adds the tables to the publication) |
| Bill button says order already billed | Two devices billed the same order — reload; only the first bill exists |
| Receipt prints blank page | Print from the receipt screen itself, margins none, and don't use "background graphics off" |
