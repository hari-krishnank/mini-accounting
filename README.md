# Mini Accounting & Voucher System

A multi-branch accounting app. Sales, purchases, receipts, payments, journals, credit notes and debit notes post double-entry ledger rows. Vouchers get gap-free numbers, every change is audited, and reports are computed on the server. MERN stack.

> L1, L2 and L3 are complete: the API, its tests and the React app. Deployment links and screenshots come next.

## Run locally

Needs Node 20 (`nvm use 20`).

```bash
cd server && npm ci && cp .env.example .env && npm run dev   # API on http://localhost:4000
cd client && npm ci && cp .env.example .env && npm run dev   # app on http://localhost:5173
cd server && npm test                                         # API tests (in-memory MongoDB)
cd client && npm test                                         # client unit tests
cd server && npm run seed                                     # wipe MONGO_URI's database and load demo data
```

**Database:** set `MONGO_URI` in `server/.env` to a MongoDB **replica set**, for example MongoDB Atlas, because saving a voucher uses a transaction. If `MONGO_URI` is empty, the API starts an in-memory replica set with the demo data loaded. Its data is lost when the API stops.

**Atlas:** add your IP under *Network Access*, or `0.0.0.0/0` for a host without a fixed IP such as Render. The database user's password still protects it.

## Demo logins

| Email | Password | Roles |
|---|---|---|
| admin@demo.test | Admin@123 | Admin in DXB, AUH and SHJ |
| accountant@demo.test | Account@123 | Accountant in DXB, Viewer in AUH |
| clerk@demo.test | Clerk@123 | Clerk in DXB |
| viewer@demo.test | Viewer@123 | Viewer in DXB |

Roles are per branch: the accountant can post in DXB but only read in AUH, and has no access to SHJ.

The seed creates the company "Demo Trading LLC", 3 branches, financial year 2026, 16 accounts, VAT 5% and zero-rated taxes, 3 items, 4 parties and sample vouchers:
- 11 in DXB: every voucher type, the worked example from the brief, one cancelled invoice, one clerk draft, and receipts and payments linked to invoices;
- 2 in AUH.

## API

- Swagger UI: `http://localhost:4000/api/docs`
- Postman: import [docs/postman_collection.json](docs/postman_collection.json) and, optionally, [docs/postman_environment.json](docs/postman_environment.json). Run it from top to bottom:
  - **Log in** stores the token;
  - **Me** picks the DXB branch;
  - the master lists store the ids that the voucher requests use.
- Every request except login and health needs `Authorization: Bearer <token>`. Branch data also needs `X-Branch-Id: <branch id>`.
- Money is always a decimal string such as `"1566.83"`, never a JSON number. The server computes every amount. A client that sends totals, VAT rates or line amounts gets a 400.
- Errors always have this shape: `{ "error": { "code", "message", "fields" } }`.

## How it works

### Money

Amounts are stored as whole cents (integers) and computed with `decimal.js`. Each line is rounded half-up to the cent, and the voucher totals are the sums of the rounded lines. The worked example from the brief gives net 1,492.22, VAT 74.61 and total 1,566.83. After a receipt of 1,000.00 the customer owes 566.83 Dr. Tests assert every one of these numbers.

### Multi-currency

Each party has an ISO currency code (default: the company base currency, AED). For a foreign party, a voucher requires an exchange rate expressed as AED per one foreign unit. Item values are calculated and rounded in the foreign currency first; every component is then converted and rounded separately to local cents. The ledger therefore always stays in AED, while the foreign values and rate are retained on the party-control ledger row. Exchange gain/loss on settlement remains out of scope.

### Maker–checker

An administrator can enable **Require maker–checker approval** in Settings. When it is on, a voucher creator cannot post their own voucher, including through `post: true`; a different user with both `voucher.post` and `voucher.approve` must post the draft. The setting is off by default, preserving the normal single-user posting flow.

### Voucher numbering

The format is `DXB-SI-2026-00001`: branch, type, financial year, then a sequence. There is one counter per company, branch, type and financial year. The counter is incremented inside the same transaction that writes the voucher, its ledger rows, the invoice link and the audit row. If any step fails, everything rolls back, including the counter, so a number is never skipped or used twice.

```
Open form ─► GET next-number (peek, tentative) ─► user edits lines
   │                                                  │
   │ Esc / Cancel → nothing sent, no number used       ▼
   │                                   POST /preview → totals + Dr/Cr rows (no number)
   ▼
Save draft ─► voucher(status=draft, number=null)   ← no counter touched
Post / Save&Post ─► validate, lock date, permission, build rows, assert Dr = Cr
                   └─► BEGIN TRANSACTION
                         $inc counter → DXB-SI-2026-00043
                         write voucher (posted, number)
                         insert ledger rows
                         update linked invoices
                         insert audit row
                       COMMIT → 201 { number }
                       any error → ABORT → counter, voucher, ledger, audit all rolled back;
                                   error returned; form keeps its data; number never used
```

Drafts have no number until they are posted. That keeps the sequence free of gaps when a draft is deleted. A test fires 20 parallel saves and gets exactly 00001–00020. Another test makes a save fail half-way and checks that the counter is unchanged.

### Posting rules

| Type | Debit | Credit |
|---|---|---|
| **SI** Sales Invoice | Customers + party (total) | Sales (net), VAT Output (VAT) |
| **PI** Purchase Invoice | Purchases (net), VAT Input (VAT) | Suppliers + party (total) |
| **RV** Receipt | Cash/Bank (amount); Discount Allowed (if any) | Customers + party (amount + discount) |
| **PV** Payment | Suppliers + party (amount) | Cash/Bank (amount) |
| **JV** Journal | the user's lines | the user's lines |
| **CN** Credit Note | Sales Returns (net), VAT Output (VAT) | Customers + party (total) |
| **DN** Debit Note | Suppliers + party (total) | Purchase Returns (net), VAT Input (VAT) |

**Credit Note (CN):** a customer returns goods, or you give them a price reduction. It reverses part of a sale. Sales Returns is debited, so net sales go down. VAT Output is debited, so the VAT you owe goes down. The customer is credited, so they owe you less.

**Debit Note (DN):** you return goods to a supplier. It reverses part of a purchase. The supplier is debited, so you owe them less. Purchase Returns and VAT Input are credited, so net purchases and reclaimable VAT go down.

On both notes the VAT moves in the opposite direction to the original invoice, so the VAT position stays correct. Rows of zero, such as VAT on zero-rated lines, are skipped. Every voucher must balance (Σ debit = Σ credit) or it is rejected with `422 UNBALANCED`. If a company rounds totals to 0.05 or 1.00, the difference goes to a Round Off account.

### Lifecycle

`draft → posted → cancelled`. A draft can also be deleted.

- **Edit a posted voucher:** needs `voucher.edit` and an `If-Match: <version>` header. Without the header the API returns 428; with an old version it returns 409, so two people can't overwrite each other's changes.
  - The number and the financial year stay the same.
  - The old ledger rows are replaced in the same transaction, so the ledger never holds both versions.
- **Cancel:** needs a reason.
  - Reversal rows are added with the same dates as the originals, so the voucher nets to zero in every report period. Nothing is deleted, and the number stays used.
  - An invoice with a linked receipt cannot be cancelled until the link is removed (`409 HAS_LINKED_RECEIPT`).
- **Copy** (`POST /vouchers/:id/copy`, needs `voucher.create`): makes a new draft with the same party, lines and amounts, dated today, with no number and no allocations. The draft remembers `copiedFrom`.
- **Bulk post** (`POST /vouchers/bulk-post`, needs `voucher.post`, up to 100 ids): posts each draft in its own transaction, in order. One failure does not stop the others; the response lists `ok` or the error for each id and a `{posted, failed}` summary.
- **Print / PDF:** `/vouchers/:id/print` in the app is an A4 layout. The browser's *Save as PDF* makes the PDF.
- **Lock date:** per financial year. Nothing dated on or before it can be posted, edited, moved into the locked period or cancelled.

### Tenancy and permissions

- The company comes from the token. The branch comes from the `X-Branch-Id` header and is checked against the user's roles for that branch.
- `companyId`, `branchId`, `number`, `version` and `status` in a request body are ignored.
- Masters (accounts, parties, items, taxes) are shared by the whole company. Vouchers and ledger rows belong to one branch. Asking for another branch's voucher returns 404.
- Permissions have the form `module.action` (for example `voucher.post`), are stored on roles and are edited in a tick grid. A role is assigned per branch.

### Audit

Every voucher action (create, update, post, cancel, delete) and every change to masters, users, roles, the lock date and settings writes an audit row in the same transaction. Each row stores before, after and a field-level diff (for example `totals.total: 1566.83 → 1817.21`). Audit rows cannot be changed: the model throws on any update or delete, and there is no route that changes them. `GET /vouchers/:id/history` returns a voucher's history.

Logins (`auth.login`), failed logins (`auth.login_failed`, with the reason: wrong password or inactive user) and logouts are audited too, with IP and user agent. An unknown email is only written to the server log, so the audit table can't be filled with junk.

`GET /audit` (needs `audit.view`) is the audit report: filters on user, action, entity, date range and free text, server-side paging, and CSV/Excel export (at most 10,000 rows; the response says when it was cut).

### Allocations and payment status

A receipt (RV) or payment (PV) can be split across up to 100 open invoices of its party, each invoice at most once. Each allocation must be > 0 and no more than the invoice's outstanding amount, and the sum must not exceed the receipt amount + discount (`422 OVER_ALLOCATED`). What is left stays on account. `GET /parties/:id/open-invoices` lists posted invoices with an outstanding balance, oldest first. Pass `excludeVoucherId` when editing, so the receipt's own allocations count as still open.

Invoices store `paidCents`, the sum of posted allocations. It is changed with a guarded `$inc` in the same transaction as the receipt, so two receipts cannot over-pay one invoice. Editing or cancelling a receipt moves its allocations back. A posted SI/PI shows **Unpaid** (paid = 0), **Partly paid** or **Paid** (paid ≥ total). The console can filter on it (`paymentStatus=unpaid|partly_paid|paid`).

### Reports

Reports are computed by MongoDB aggregation over the ledger rows. Reversals are included, so cancelled vouchers net to zero. Totals never come from a page of rows.

- **Statement** for an account or a party: opening balance, rows with a running balance marked Dr/Cr, and closing balance. The running balance is computed with `$setWindowFields` before paging, so page 2 continues from page 1.
- **Trial balance** with `balanced: true` when debits equal credits.
- **Day book** with rows grouped by voucher.
- **Profit & loss:** net sales, net purchases, gross profit, other income and expenses, net profit.
- **Balance sheet:** this year's profit is shown under equity. The response includes `balanced` and `difference`, which must be 0.
- **All branches** (`allBranches=true`): needs `report.allBranches` (Admin only). Adds a per-branch breakdown; the main figures are the combined total.
- **Party ageing** (`/reports/ageing?type=customer|supplier&asOf=`): each invoice's outstanding amount on the as-of date (total − allocations of receipts dated on or before it), put in 0–30, 31–60, 61–90 and 90+ day buckets by invoice date. Credit notes, receipts not linked to an invoice and journals are shown as *Unallocated credits*, so the Balance column always equals the party's ledger balance.
- **VAT report** (`/reports/vat?from=&to=`): by month, Output VAT (credits − debits on VAT Output) and Input VAT (debits − credits on VAT Input) from the ledger, taxable sales (SI − CN net) and taxable purchases (PI − DN net), and net payable = output − input.
- **Export:** `format=csv` or `format=xlsx` on any report. Excel amounts are numeric cells. Text that a spreadsheet would run as a formula is neutralised.

## Indexes

| Collection | Index | Why |
|---|---|---|
| counters | `{companyId, branchId, type, fyId}` unique | one number sequence per scope; the upsert can't create two |
| vouchers | `{companyId, branchId, type, fyId, number}` unique, partial on `number` being a string | a second guard against duplicate numbers; drafts (`number: null`) are excluded |
| vouchers | `{companyId, branchId, date: -1, _id: -1}` | console default sort (newest first) with a stable tie-break |
| vouchers | `{companyId, branchId, status, type, date: -1}` | console filters by status and type |
| vouchers | `{companyId, branchId, partyId, type, status}` | party filter, invoice picker for receipts |
| vouchers | `{allocations.invoiceId}` | "does this invoice have a linked receipt?" before a cancel |
| ledgerentries | `{companyId, branchId, accountId, date, _id}` | account statement, trial balance, P&L, balance sheet |
| ledgerentries | `{companyId, branchId, partyId, date, _id}` | party statement and credit-limit balance |
| ledgerentries | `{voucherId}` | replace rows on edit, add reversals on cancel |
| auditlogs | `{companyId, entity, entityId, createdAt: -1}` | voucher History tab |
| auditlogs | `{companyId, createdAt: -1}` | audit report (L3) |
| users | `{email}` unique | login |
| accounts | `{companyId, code}` unique; `{companyId, systemKey}` unique partial | chart of accounts; posting rules find system accounts by key |
| parties / items / taxes / roles / branches | `{companyId, …name or code}` unique | no duplicate masters |
| financialyears | `{companyId, label}` unique; one active year per company (partial unique) | |
| refreshtokens | `{family}`, `{userId}`, TTL on `expiresAt` | reuse detection revokes the family; MongoDB deletes expired tokens itself |

## Tests

`cd server && npm test` runs 227 tests on an in-memory MongoDB replica set with real transactions.

| Required test (brief) | What it proves | File |
|---|---|---|
| T1 numbering under load | 20 parallel posts give exactly 00001–00020, no gaps or duplicates | `tests/numbering.test.js` |
| T3 every type balances | all 7 types post Σdebit = Σcredit with the expected rows | `tests/posting.test.js` |
| T4 worked example | 1,492.22 / 74.61 / 1,566.83; after a 1,000.00 receipt the customer owes 566.83 Dr | `tests/posting.test.js`, `tests/allocation.test.js` |
| T5 edit posted | same number, version + 1, ledger replaced not doubled, stale version → 409 | `tests/lifecycle.test.js` |
| T6 cancel | reversal rows, number kept, every account nets to 0 | `tests/lifecycle.test.js` |
| T8 branch isolation | another branch's voucher is 404 on every route; reports, lists and numbering are per branch; masters are shared | `tests/isolation.test.js` |
| T9 roles | every protected route × the 4 demo roles; permissions follow the branch | `tests/roles.test.js` |
| T10 audit | before/after diff on an edit; audit rows cannot be updated or deleted | `tests/audit.test.js` |
| T11 statement | opening + movements = closing; page 2 continues page 1's balance | `tests/reports.test.js` |

Also covered:
- money edge cases (`money.test.js`);
- no number used up after a failed save (`numbering.test.js`);
- lock date, delete rules, receipt links and races (`lifecycle`, `allocation`);
- login, refresh-token reuse detection and rate limiting (`auth.test.js`);
- masters, admin and lockout rules (`masters`, `admin`);
- exports and the all-branches view (`reports.test.js`);
- the demo seed (`seed.test.js`).

L3 tests:
- one receipt split across 3 invoices gives Paid / Partly paid / Unpaid; over-allocation rolls back everything; edit and cancel move allocations; open-invoices list (`allocation.test.js`, T17);
- copy, bulk post with partial failure (`copy-bulk.test.js`);
- audit report filters, branch scope, export and login / failed-login rows (`audit-report.test.js`);
- ageing buckets as of a date, unallocated credits = balance, VAT by month (`ageing-vat.test.js`).

## Frontend

React 19 + Vite, TanStack Query, React Hook Form, Tailwind 4 with shadcn/ui components (Radix primitives, lucide icons). Lists and pickers keep native `<select>`s, so keyboard use and screen readers work without extra code. The voucher form uses the same money code as the server, so its live totals always match what is saved.

- **Sign-in:** the access token is kept in memory only. A reload signs you in again silently with the refresh cookie, and tabs take turns refreshing so a rotated cookie is never reused.
- **Branches:** the branch switcher sets `X-Branch-Id`. Menu items, buttons and routes follow your role in that branch (403 page otherwise).
- **Voucher console:** filters, search and paging are kept in the URL.
- **Voucher form:** one form for all 7 types. It has live totals, a Dr/Cr preview from the server, and receipt/payment allocations across invoices. A journal can't be posted until debit equals credit. A double click or Ctrl+S saves once. Server errors appear under the matching field.
- **Keyboard:**
  - Enter moves to the next field, and adds a line after the last cell.
  - Insert adds a line.
  - Ctrl/Cmd+S saves.
  - Esc closes the form, asking "Discard changes?" if anything is unsaved. Closing the tab also warns.
- **Amounts:** show `1,234,567.89` while you type. The form stores the raw string, never a float.
- **Voucher page:** post, cancel with a reason, delete a draft, and a History tab showing each change as old → new.
- **Reports:** statement, trial balance, day book, P&L and balance sheet. Export to CSV or Excel. Admins get an all-branches view with a per-branch breakdown.
- **Receipts and payments:** an allocation table of the party's open invoices with an amount per invoice, *Auto-allocate (oldest first)* and *Clear*. The footer shows the allocated total and what is left on account.
- **Console:** payment-status filter and badge; tick drafts and *Post selected* for bulk post, with a list of the ones that failed.
- **Voucher page:** *Copy* (opens the new draft) and *Print* (A4 view, Save as PDF).
- **Party ageing, VAT report and audit report** pages with filters and CSV/Excel export.
- **Session expiry:** when the refresh token is no longer valid, the app goes to the login page with a notice. After signing in, the user returns to the same page (path, filters and query string). An unsaved voucher form is kept in sessionStorage for the same user and restored, with a banner and a *Discard them* link. Logging out clears both.
- **Screen sizes:** checked at 1366 px and 768 px (no horizontal page scroll; wide tables scroll inside their card; the top menu collapses into a drawer on narrow screens).
- **Admin:** users with a branch × role grid, a roles tick grid, the period lock and settings.

`cd client && npm test` runs the money, form-model and amount-input unit tests. The screens were checked with a scripted browser walk-through of SPEC.md §18 (62 steps across P6 and P7).

## What is missing

Out of scope: exchange gain/loss, inventory and stock valuation, and year-end closing entries. The balance sheet shows earlier years' profit as retained earnings instead.

## Docs

- [PLAN.md](PLAN.md): plan, design and reasons
- [SPEC.md](SPEC.md): implementation specification
- [AGENTS.md](AGENTS.md): rules for AI coding agents
- [.claude/commands/](.claude/commands/): reusable prompt commands (`/new-report`, used for ageing and VAT; `/new-voucher-type`)
- [PROMPTS.md](PROMPTS.md) and [AI-REVIEW.md](AI-REVIEW.md): how AI was used, and the mistakes caught
