# PLAN.md — Mini Accounting & Voucher System

> Written before any code. This is the build plan for the Aurify Technology MERN assignment (48 hours).
> Levels: **L1** = must do · **L2** = expected · **L3** = bonus.

---

## 0. Goal and definition of done

A working, deployed, multi-branch accounting app where every voucher posts balanced double-entry ledger rows, numbering is gap-free under concurrency, every change is audited, and reports are computed on the server.

**Done means all of these:**

- [ ] Live frontend (Vercel) + live API (Render) + MongoDB Atlas M0, all up for 14+ days
- [ ] Test logins for Admin / Accountant / Clerk / Viewer work on the live site
- [ ] The worked example gives exactly **1,492.22 / 74.61 / 1,566.83**, and after a receipt of 1,000.00 the customer balance is **566.83 Dr**
- [ ] The 8 required tests pass (and run on screen in the video)
- [ ] README.md, PLAN.md, PROMPTS.md, CLAUDE.md, AI-REVIEW.md and the Postman collection are in the repo
- [ ] A 15–20 min Unlisted YouTube video is uploaded
- [ ] Submission email sent before the deadline

**Priority rule:** finish all of L1, then the L2 items that touch correctness (numbering, edit/cancel, permissions, audit), then L2 UI, then L3. Anything not done goes in README → "What is missing".

---

## 1. Stack and why

| Layer | Choice | Why | Alternative |
|---|---|---|---|
| DB | MongoDB Atlas M0 (replica set) | Required; multi-document transactions | Local `mongodb-memory-server` replset for tests |
| ODM | Mongoose 8 | Schemas, sessions, `.lean()` | Native driver |
| API | Node 20, Express 4 | Required | Fastify |
| Validation | Zod | Shared types between FE and BE, good error paths | Joi |
| Money | `decimal.js` for maths, **integer cents** for storage | No float errors; integer sums are exact in aggregation | `big.js`, `dinero.js` |
| Auth | `jsonwebtoken`, `bcryptjs` | Access token 15 min + refresh token 7 days (httpOnly cookie, rotated) | Passport |
| Security | `helmet`, `cors`, `express-rate-limit` | Basic hardening; rate limit on login | — |
| Logging | `pino` | Fast JSON logs | winston |
| Docs | `swagger-ui-express` + Postman collection | Required (one of them); doing both is cheap | — |
| Tests | Vitest (or Jest) + Supertest + `mongodb-memory-server` (replSet) | Real transactions in tests | — |
| FE | React 18 + Vite + TypeScript | Required | — |
| Data | TanStack Query | Server cache, retries, invalidation | RTK Query |
| State | Zustand (auth + current branch) | Small | Redux Toolkit |
| Forms | React Hook Form + Zod resolver + `useFieldArray` | Line grid, per-field errors | Formik |
| UI | Tailwind + shadcn/ui | Fast, clean | MUI |
| Tables | TanStack Table | Server-side pagination | AG Grid |
| Export | `exceljs` (server) / CSV | Excel export from server totals | SheetJS |
| PDF (L3) | Browser print stylesheet | No extra dependency | `pdfkit` |

---

## 2. Architecture

```
React (Vercel)
  │  Authorization: Bearer <access>     refresh cookie (httpOnly, Secure, SameSite=None)
  │  X-Branch-Id: <branchId>            ← only a *selection*; server verifies the user has a role there
  ▼
Express API (Render)
  routes → middleware (auth → tenant → permission → validate) → controllers → services → models
                                                                     │
                                                                     ▼
                                                     MongoDB Atlas (replica set, transactions)
```

**Rules that hold everywhere**

1. `companyId` always comes from the JWT; `branchId` comes from the `X-Branch-Id` header **and is checked against the user's branch roles**. Neither is ever read from the request body.
2. Business logic lives only in `services/`. Controllers only parse the request, call a service and shape the response.
3. All money is stored as integer cents (`Number`, safe up to 9×10¹⁵).
4. Every voucher write runs inside `session.withTransaction()`.
5. One error format: `{ error: { code, message, fields } }`.

### Folder structure

```
/server
  src/
    app.js, server.js
    config/          env.js (zod-validated env), db.js
    routes/          auth, masters, vouchers, reports, audit, admin
    middleware/      auth.js, tenant.js, permit.js, validate.js, error.js, audit-context.js
    controllers/
    services/
      money.js            decimal maths → cents, half-up rounding
      posting.js          voucher → ledger rows (one builder per type)
      numbering.js        counter increment inside the session
      voucher.service.js  create / post / edit / cancel / delete / copy
      audit.service.js    write-only audit log + diff
      report.service.js   aggregation pipelines
      permission.service.js
    models/
    validators/      zod schemas
    utils/           errors.js (AppError), pagination.js
  seed/seed.js
  tests/
  .env.example
/client
  src/
    api/          axios instance + refresh interceptor
    app/          router, providers, layout, ProtectedRoute
    features/     auth, masters, vouchers, reports, audit, admin
    components/   AmountInput, DataTable, BranchSwitcher, DrCrBadge, ConfirmDialog
    hooks/        usePermission, useDebounce, useUrlFilters, useHotkeys
    lib/          money.ts (same rules as server), format.ts
```

---

## 3. Data models

Money fields are integer **cents**. Every voucher-side collection has `companyId` + `branchId`.

| Model | Key fields | Notes |
|---|---|---|
| **Company** | name, code, baseCurrency (AED) | One for the demo |
| **Branch** | companyId, code (`DXB`, `AUH`, `SHJ`), name | `code` goes into the voucher number |
| **FinancialYear** | companyId, label (`2026`), start, end, lockDate, isActive | L2: no posting/editing on or before `lockDate` |
| **Role** | companyId, name, permissions: [String] | Admin, Accountant, Clerk, Viewer; edited from the tick grid |
| **User** | companyId, name, email, passwordHash, branchRoles: [{ branchId, roleId }], isActive | Different role per branch (L2) |
| **RefreshToken** | userId, tokenHash, expiresAt, revokedAt | Rotation + logout |
| **Account** | companyId, code, name, group (Asset/Liability/Equity/Income/Expense), isSystem, systemKey | Seeded system accounts are not deletable |
| **Party** | companyId, type (customer/supplier), name, creditLimit, currency (L3), controlAccountId | Ledger rows hit the control account + `partyId` |
| **Tax** | companyId, name, rate (5, 0) | |
| **Item** | companyId, name, price (cents), taxId | |
| **Counter** | companyId, branchId, type, fyId, seq | **Unique index** on all four |
| **Voucher** | companyId, branchId, fyId, type, number (null for drafts), date, status (draft/posted/cancelled), partyId, lines[], totals {gross, discount, net, vat, roundOff, total}, narration, version, allocations[], createdBy, postedBy, approvedBy, cancelReason, cancelledAt | |
| **LedgerEntry** | companyId, branchId, voucherId, voucherNo, voucherType, date, accountId, partyId, debit, credit, reversalOf | Never updated in place: replaced (edit) or reversed (cancel) |
| **AuditLog** | companyId, branchId, userId, action, entity, entityId, before, after, diff[], ip, userAgent, at | Insert-only; update/delete hooks throw |

**Voucher line:** `{ itemId?, accountId?, description, qty, rate, discountPct, vatPct, amount, discount, net, vat, total }` (or, for a Journal, `{ accountId, partyId?, debit, credit }`).

### Indexes (explained in README)

| Collection | Index | Why |
|---|---|---|
| counters | `{companyId, branchId, type, fyId}` unique | One counter per scope; stops duplicate counters during upsert races |
| vouchers | `{companyId, branchId, type, fyId, number}` unique, partial (`number` exists) | Hard guarantee: no duplicate numbers; drafts are excluded |
| vouchers | `{companyId, branchId, date: -1, _id: -1}` | Console list, sorted |
| vouchers | `{companyId, branchId, status, type}` | Console filters |
| vouchers | text index on `number`, `narration` (or regex on number prefix) | Search |
| ledgerentries | `{companyId, branchId, accountId, date}` | Statement, trial balance |
| ledgerentries | `{companyId, branchId, partyId, date}` | Party statement, ageing |
| ledgerentries | `{voucherId}` | Replace/reverse a voucher's rows |
| auditlogs | `{companyId, entityId, at: -1}` | Voucher History tab |
| auditlogs | `{companyId, branchId, at: -1}` | Audit report |
| users | `{email}` unique | Login |

---

## 4. Roles and permissions

Permission = `module.action`, stored on the Role document, checked by `permit('voucher.post')` on every route. The frontend loads `GET /me/permissions?branch=` and builds the menu and buttons from it.

| Permission | Admin | Accountant | Clerk | Viewer |
|---|:-:|:-:|:-:|:-:|
| master.view | ✔ | ✔ | ✔ | ✔ |
| master.manage | ✔ | ✔ | | |
| voucher.view | ✔ | ✔ | ✔ | ✔ |
| voucher.create | ✔ | ✔ | ✔ | |
| voucher.post | ✔ | ✔ | | |
| voucher.edit | ✔ | ✔ | | |
| voucher.cancel | ✔ | ✔ | | |
| voucher.delete | ✔ | ✔ | ✔ (own drafts) | |
| voucher.approve (L3) | ✔ | ✔ | | |
| report.view | ✔ | ✔ | | ✔ |
| report.allBranches | ✔ | | | |
| audit.view | ✔ | ✔ | | |
| admin.users / admin.roles | ✔ | | | |
| admin.period | ✔ | | | |

**Demo users (seeded, also in README):**

| Email | Password | Roles |
|---|---|---|
| admin@demo.test | Admin@123 | Admin in all branches |
| accountant@demo.test | Account@123 | Accountant in DXB, Viewer in AUH (shows a different role per branch) |
| clerk@demo.test | Clerk@123 | Clerk in DXB |
| viewer@demo.test | Viewer@123 | Viewer in DXB |

L3 maker–checker: a voucher created by user X cannot be posted/approved by X (`createdBy !== req.user.id`, else 403 `SELF_APPROVAL`).

---

## 5. Voucher numbering

**Format:** `{BRANCH}-{TYPE}-{FY}-{seq padded to 5}` → `DXB-SI-2026-00001`.
**Scope:** one counter per company + branch + type + financial year.

**How "no duplicates and no gaps" is guaranteed:**

1. The counter increment and the voucher + ledger inserts run in the **same transaction**:
   ```js
   await session.withTransaction(async () => {
     const c = await Counter.findOneAndUpdate(
       { companyId, branchId, type, fyId },
       { $inc: { seq: 1 } },
       { new: true, upsert: true, session }
     );
     voucher.number = format(branch.code, type, fy.label, c.seq);
     await Voucher.create([voucher], { session });
     await LedgerEntry.insertMany(rows, { session });
     await AuditLog.create([audit], { session });
   });
   ```
2. If anything throws (unbalanced, validation, lock date), the transaction aborts and the `$inc` is rolled back → **no gap**.
3. Concurrent saves on the same counter get a `WriteConflict` (TransientTransactionError); `withTransaction` retries them automatically, so each gets the next number in turn → **no duplicate**.
4. The unique partial index on `vouchers.number` is a second line of defence.
5. Counters are pre-created in the seed (and for every new branch/FY) so the upsert race at seq 0 doesn't happen; the unique index on the counter covers it anyway.

**Rules:**

- `GET /vouchers/next-number?type=SI` reads `seq + 1` **without incrementing** (shown as "Next number (tentative)").
- `POST /vouchers/preview` computes totals and ledger rows and uses no number.
- Cancelling a new form makes no server call, so it uses no number.
- Edit keeps `number`; validators strip `number` from every body (`.strict()` → 400 if sent).
- L3: drafts have `number: null`; the number is taken at **post**, not at save.

**Flow (goes into the README as a diagram):**

```
Open form ──► Preview (POST /preview: totals + ledger rows, no number)
     │
     ▼
Save/Post (POST /vouchers) ─► start transaction
     ├─ validate + period lock + permission
     ├─ build ledger rows, check Σdebit = Σcredit
     ├─ $inc counter → number
     ├─ insert voucher, ledger rows, audit row
     └─ commit ──► 201 { number }
         │
         └─ any error ─► abort: counter, voucher, ledger, audit all rolled back
                         → 4xx/5xx, the form keeps its data, the number was never used
```

---

## 6. Money maths and posting

### Line maths (in `services/money.js`, mirrored in `client/lib/money.ts`)

```
amount   = qty × rate
discount = round2(amount × discountPct ÷ 100)
net      = round2(amount − discount)
vat      = round2(net × vatPct ÷ 100)
total    = net + vat
```
`round2` = `Decimal.toDecimalPlaces(2, ROUND_HALF_UP)`, then convert to integer cents. The invoice totals are the **sum of rounded line values**.

**Worked example (unit test, must match exactly):**

| Line | Qty × Rate | Discount | Net | VAT 5% | Total |
|---|---|---|---|---|---|
| Item A | 10 × 125.50 = 1,255.00 | 5% = 62.75 | 1,192.25 | 59.61 (59.6125) | 1,251.86 |
| Item B | 3 × 99.99 = 299.97 | 0 | 299.97 | 15.00 (14.9985 → half-up) | 314.97 |
| **Invoice** | | | **1,492.22** | **74.61** | **1,566.83** |

**Round Off:** because line totals are built from rounded values, the debit and credit sides already match. Round Off is only used when the invoice total is rounded (optional company setting, e.g. to the nearest 0.05 or 1.00); the difference is posted to the Round Off account. Any other imbalance is rejected with 422 `UNBALANCED`, so bugs are never hidden.

### Posting rules (`services/posting.js`)

| Voucher | Debit | Credit |
|---|---|---|
| Sales Invoice (SI) | Customer (total) | Sales (net), VAT Output (vat) |
| Purchase Invoice (PI) | Purchases (net), VAT Input (vat) | Supplier (total) |
| Receipt (RV) | Cash / Bank | Customer |
| Payment (PV) | Supplier | Cash / Bank |
| Journal (JV) | User rows | User rows (must balance) |
| **Credit Note (CN)** — sales return / allowance to a customer | Sales Returns (net), VAT Output (vat) | Customer (total) |
| **Debit Note (DN)** — purchase return to a supplier | Supplier (total) | Purchase Returns (net), VAT Input (vat) |
| Round Off (if any) | Round Off when the total is rounded down | Round Off when the total is rounded up |

**Why CN/DN work this way:** a Credit Note undoes part of a sale, so it reduces what the customer owes (Cr Customer) and reverses the output VAT we charged (Dr VAT Output). Sales Returns is a contra-income account, so gross sales stay visible in the P&L. A Debit Note is the mirror on the purchase side: we owe the supplier less (Dr Supplier) and we reclaim less input VAT (Cr VAT Input).

**Discount Allowed:** in this design line discounts reduce net sales directly. Discount Allowed is used on a **Receipt** when a customer is let off part of the balance (settlement discount): Dr Cash/Bank + Dr Discount Allowed / Cr Customer.

**Balance check (in one place):** `assertBalanced(rows)` → Σdebit === Σcredit (integer compare), at least 2 rows, no row with both debit and credit, no negative amounts. Called on preview, create, post and edit.

**After a receipt of 1,000.00:** Dr Cash 1,000.00 / Cr Customer 1,000.00 → customer balance = 1,566.83 − 1,000.00 = **566.83 Dr** (test).

---

## 7. Voucher lifecycle

```
Draft ──post──► Posted ──cancel(reason)──► Cancelled
  │               │
  └─delete        └─edit (version+1, same number)
```

| Action | Allowed when | What happens (all in one transaction) |
|---|---|---|
| Save as draft | `voucher.create` | Voucher with `status: draft`, no ledger rows, no number (L3) |
| Post | `voucher.post`, date > lockDate, balanced, not own voucher (L3 maker–checker) | Number taken, ledger rows inserted, audit |
| Edit posted | `voucher.edit`, old **and** new date > lockDate, not cancelled | Delete old ledger rows by `voucherId`, insert new ones, `version += 1`, number unchanged, audit with before/after |
| Cancel | `voucher.cancel`, reason required, no linked receipt allocations, date > lockDate | Insert reversal rows (`reversalOf`), status → cancelled, number kept, audit |
| Delete | `voucher.delete`, **draft only** | Hard delete (audit row keeps the before snapshot) |
| Copy (L3) | `voucher.create` | New draft with the same lines, no number |
| Bulk post (L3) | `voucher.post` | Each voucher in its own transaction; returns per-id results |

**Optimistic locking on edit:** the client sends `version`; the server updates with `{ _id, version }` and returns 409 `VERSION_CONFLICT` if someone else changed it first.

**Invoice ↔ receipt link (L2 rule):** a receipt stores `allocations: [{ invoiceId, amount }]`. Cancel on an invoice checks `Voucher.exists({ 'allocations.invoiceId': id, status: 'posted' })` → 409 `HAS_LINKED_RECEIPT`.
**L3 allocation:** the invoice status (Unpaid / Partly paid / Paid) is computed from the sum of its posted allocations.

---

## 8. Audit trail

- `audit.service.log({ action, entity, before, after, req, session })` is called inside the same transaction as the change, so there is never a change without an audit row, or an audit row without a change.
- `diff` = a list of `{ path, old, new }` built from `before` and `after` (flattened; lines compared by index). The History tab renders it as old → new.
- **Immutability:** the AuditLog schema has `pre('updateOne' | 'updateMany' | 'findOneAndUpdate' | 'deleteOne' | 'deleteMany' | 'findOneAndDelete' | 'replaceOne')` hooks that throw, and there are **no** PUT/PATCH/DELETE audit routes. A test checks both.
- L3: login success/failure is written to the same collection (`action: 'auth.login' | 'auth.login_failed'`), plus an audit report with filters and CSV export.

---

## 9. Reports (all computed with aggregation on the server)

| Report | Level | Pipeline idea |
|---|---|---|
| Account / party statement | L1 | Opening = `$match date < from` → `$group` sum(debit − credit); rows = `$match from..to` sorted by date, `_id`; running balance with `$setWindowFields` (`$sum` over `documents: [unbounded, current]`); closing = opening + Σrows |
| Trial Balance | L1 | `$match` branch + `date ≤ asOf` → `$group by accountId` → `$lookup` accounts → net into the Dr or Cr column; footer totals must be equal |
| Day Book | L2 | Posted vouchers for one date range, with their ledger rows |
| Profit & Loss | L2 | Income − Expense groups for a period (Sales − Sales Returns, Purchases − Purchase Returns, …) |
| Balance Sheet | L2 | Asset = Liability + Equity + current-year profit, as of a date |
| All branches | L2 | Admin only: same pipeline without the branch filter, `$group by branchId` + a combined total |
| Party ageing | L3 | Open invoice balances bucketed by `$dateDiff` into 0–30, 31–60, 61–90, 90+ |
| VAT report | L3 | VAT Output − VAT Input per period |

All reports: totals from the server (not the visible page), CSV and Excel export endpoints (`?format=csv|xlsx`).

---

## 10. API list

All routes are under `/api/v1`. Every route except auth needs `auth`; every branch route needs `tenant` + `permit(...)`.

**Auth**

| Method | Path | Permission |
|---|---|---|
| POST | /auth/login | public (rate-limited) |
| POST | /auth/refresh | refresh cookie |
| POST | /auth/logout | auth |
| GET | /me | auth: user, branches with role, permissions per branch |

**Masters (company-wide)**

| Method | Path | Permission |
|---|---|---|
| GET/POST | /branches | master.view / admin.users |
| GET/POST/PATCH | /accounts | master.view / master.manage |
| GET/POST/PATCH | /parties | master.view / master.manage |
| GET/POST/PATCH | /items | master.view / master.manage |
| GET/POST | /taxes | master.view / master.manage |
| GET/POST/PATCH | /financial-years, /financial-years/:id/lock | admin.period |

**Vouchers (branch-scoped)**

| Method | Path | Permission |
|---|---|---|
| GET | /vouchers?type&status&party&from&to&q&page&limit | voucher.view |
| GET | /vouchers/next-number?type= | voucher.create |
| POST | /vouchers/preview | voucher.create |
| POST | /vouchers (body `status: draft|posted`) | voucher.create (+ voucher.post if posted) |
| GET | /vouchers/:id (with ledger rows) | voucher.view |
| PUT | /vouchers/:id (draft edit or posted edit) | voucher.create (draft) / voucher.edit (posted) |
| POST | /vouchers/:id/post | voucher.post |
| POST | /vouchers/:id/cancel `{ reason }` | voucher.cancel |
| DELETE | /vouchers/:id | voucher.delete |
| POST | /vouchers/:id/copy (L3) | voucher.create |
| POST | /vouchers/bulk-post (L3) | voucher.post |
| GET | /vouchers/:id/history | audit.view |
| GET | /parties/:id/open-invoices (L3) | voucher.view |

**Reports**

| Method | Path | Permission |
|---|---|---|
| GET | /reports/statement?accountId|partyId&from&to | report.view |
| GET | /reports/trial-balance?asOf&allBranches | report.view (+ report.allBranches) |
| GET | /reports/day-book?from&to | report.view |
| GET | /reports/profit-loss?from&to | report.view |
| GET | /reports/balance-sheet?asOf | report.view |
| GET | /reports/ageing?type&asOf (L3) | report.view |
| GET | /reports/vat?from&to (L3) | report.view |

All report routes accept `format=csv|xlsx`.

**Admin and audit**

| Method | Path | Permission |
|---|---|---|
| GET/POST/PATCH | /users | admin.users |
| GET | /roles, PUT /roles/:id/permissions | admin.roles |
| GET | /permissions (master list for the tick grid) | admin.roles |
| GET | /audit?user&action&from&to&format (L3) | audit.view |

**Error codes:** `VALIDATION_ERROR` 400 · `UNAUTHENTICATED` 401 · `TOKEN_EXPIRED` 401 · `FORBIDDEN` 403 · `BRANCH_FORBIDDEN` 403 · `SELF_APPROVAL` 403 · `NOT_FOUND` 404 · `VERSION_CONFLICT` 409 · `HAS_LINKED_RECEIPT` 409 · `INVALID_STATE` 409 · `PERIOD_LOCKED` 422 · `UNBALANCED` 422 · `CREDIT_LIMIT` 422 (warning or block, decided in the README) · `INTERNAL` 500.

---

## 11. Frontend screens

| Screen | Level | Key points |
|---|---|---|
| Login | L1 | Field errors; L3: after a 401 on refresh, save `location`, log in again, return to it |
| App shell | L1 | Top bar: branch switcher (only branches with a role), user menu; side menu from permissions |
| Masters | L1 | Accounts, parties, items, taxes: list + drawer form |
| Voucher form | L1/L2 | Header (type, date, party, narration), editable line grid (`useFieldArray`), live totals from the shared `money.ts`, Dr/Cr preview panel, next-number preview, Save draft / Post |
| Voucher console | L1/L2 | Server-paginated table, filters in the URL (`useSearchParams`), search debounced 300 ms, loading/empty/error states |
| Voucher view | L1/L2 | Header, lines, ledger rows (Dr/Cr columns, right-aligned), actions by permission, History tab with old → new |
| Reports | L1/L2 | Statement, TB, Day Book, P&L, BS, branch picker for Admin, Export button |
| Admin | L2 | Users with per-branch roles, role × permission tick grid, financial year + lock date |
| Audit report | L3 | Filters + export |

**UI rules:**

- **No double save:** the button is disabled while `isPending`, and a ref guard covers Ctrl+S.
- **AmountInput:** shows `1,234,567.89` while typing and on blur, stores the raw number.
- **Keyboard:** Enter = next field, Insert = new line, Ctrl+S = save, Esc = close with "Discard changes?" if dirty (`formState.isDirty`). `beforeunload` covers the browser tab too.
- **Errors:** server `fields` are mapped onto RHF `setError` so they show under each field.
- **Layout:** tested at 1366 px and 768 px (L3).

---

## 12. Tests (written before the code for the risky parts)

Setup: `mongodb-memory-server` **replica set**, fresh DB per file, seed helper.

| # | Test | Required by |
|---|---|---|
| T1 | 20 parallel `POST /vouchers` → 20 unique numbers, `00001…00020`, no gaps | Required |
| T2 | A save that fails (unbalanced JV) does not use a number: the next save gets the next number | L2 rule |
| T3 | For every voucher type, Σdebit = Σcredit; trial balance totals are equal after a mixed batch | Required |
| T4 | Worked example → 1,492.22 / 74.61 / 1,566.83 and posting rows; receipt 1,000 → 566.83 Dr | Required |
| T5 | Edit a posted voucher → same number, version 2, ledger row count unchanged (not doubled) | Required |
| T6 | Cancel → reversal rows, net effect 0, number kept; cancel without a reason → 400 | Required |
| T7 | Delete posted → 409; delete draft → 200 | L2 |
| T8 | Branch A user cannot read a Branch B voucher (403/404); both see the same masters | Required |
| T9 | Each role on 3 routes (e.g. create / post / report); accountant is Accountant in DXB and Viewer in AUH | Required |
| T10 | Audit row with before/after written on edit; no route can change it; model update/delete throws | Required |
| T11 | Statement: opening + Σrows = closing | Required |
| T12 | Posting before the lock date → 422 `PERIOD_LOCKED` | L2 |
| T13 | Body with `number`, `companyId` or `branchId` → ignored/rejected | L2 |
| T14 | Invoice with a linked receipt cannot be cancelled | L2 |
| T15 | `money.js` unit tests: half-up edge cases (x.xx5), large values | Mine |

Frontend (if time): Vitest + Testing Library for AmountInput formatting and form totals.

---

## 13. Deployment

| Part | Platform | Notes |
|---|---|---|
| DB | MongoDB Atlas M0 | Network access 0.0.0.0/0 (Render has no fixed IP on free); a DB user with a strong password |
| API | Render (free web service) | Build `npm ci`, start `node src/server.js`; env vars in the Render dashboard; **sleeps after 15 min idle → first load ~30–50 s** (README note); health check `/api/v1/health` |
| FE | Vercel | `VITE_API_URL` env; SPA rewrite to `index.html` |
| Cookies | Cross-site refresh cookie | `SameSite=None; Secure`; CORS `origin = FRONTEND_URL`, `credentials: true` |
| Seed | `npm run seed` once against Atlas | Creates company, 3 branches, FY 2026, roles, 4 users, accounts, parties, items, taxes, sample vouchers |

`.env.example`: `MONGO_URI, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, ACCESS_TTL=15m, REFRESH_TTL=7d, FRONTEND_URL, PORT, NODE_ENV`.

**Deploy early:** first deploy at about hour 14 with auth + one voucher type working, so platform problems appear on day 1, not at hour 46.

Bonus: `docker-compose.yml` (mongo replset + api + client), ESLint + Prettier, Husky optional.

---

## 14. AI workflow deliverables

| File | Level | Plan |
|---|---|---|
| PLAN.md | L1 | This file, committed first |
| PROMPTS.md | L1 | Append each main prompt as I go: `## n. <goal>` + prompt + "Why:" line |
| CLAUDE.md | L2 | Stack, folder structure, money rules (cents, decimal.js, half-up per line), branch rules (never from body), numbering rules, error format, a "never do" list |
| AI-REVIEW.md | L2 | Keep a running log while building; at least 5 entries: what AI wrote / why wrong / fix / test that guards it |
| Tests first | L2 | T1, T3–T6 written before `voucher.service.js` |
| Custom commands | L3 | `.claude/commands/new-voucher-type.md` and `new-report.md`; use `new-voucher-type` for CN and DN (= used twice) |

**AI mistakes to watch for (likely AI-REVIEW.md material):**

1. Summing floats (`0.1 + 0.2`) or using `toFixed` (banker's/float rounding) instead of half-up decimal maths.
2. Taking `branchId` from `req.body`.
3. Incrementing the counter outside the transaction (leaves gaps on failure).
4. Edit adds new ledger rows without deleting the old ones (doubles balances).
5. Cancel deleting ledger rows instead of reversing them.
6. A running balance computed on the client from one page of results.
7. Missing `session` on one query inside the transaction (that write escapes the rollback).
8. Permission checks only in the UI.

---

## 15. 48-hour schedule

| Hours | Block | Output | Level |
|---|---|---|---|
| 0 – 1.5 | Plan + rules | PLAN.md, CLAUDE.md, repo, first commit | L1/L2 |
| 1.5 – 4 | Backend base | Express skeleton, env, error format, Zod middleware, auth (login/refresh/logout), tenant + permit middleware | L1 |
| 4 – 6.5 | Masters + seed | Models, CRUD, roles/permissions in DB, seed script, Swagger stub | L1/L2 |
| 6.5 – 11 | Voucher engine | Tests T1, T3, T4 first → money.js, posting.js, numbering.js, create/preview for all 7 types | L1/L2 |
| 11 – 13 | Lifecycle + audit | Post/edit/cancel/delete, lock date, audit with diff, tests T5–T7, T10, T12 | L2 |
| 13 – 14.5 | **First deploy** | Atlas + Render + Vercel hello-world login, seed Atlas | L1 |
| 14.5 – 20.5 | **Sleep** | — | — |
| 20.5 – 27 | Frontend core | Login, shell, branch switcher, permission menu, masters pages, voucher form + grid + totals, console | L1 |
| 27 – 31 | Reports | Statement, TB, then Day Book, P&L, BS, all-branches, CSV/XLSX; tests T11, T8, T9 | L1/L2 |
| 31 – 34 | L2 UI + admin | AmountInput, keyboard shortcuts, URL filters, debounce, states, permission tick grid, History tab | L2 |
| 34 – 35.5 | Rest | — | — |
| 35.5 – 39 | L3 picks | Drafts without numbers, maker–checker, receipt allocation, copy/print, login audit, ageing/VAT | L3 |
| 39 – 41 | Redeploy + verify | Production smoke test with all 4 roles, Postman collection | L1 |
| 41 – 42.5 | Docs | README (5 commands, numbering diagram, CN/DN, decisions, indexes, missing), AI-REVIEW.md, PROMPTS.md | L1/L2 |
| 42.5 – 45.5 | Video | Script, record 15–20 min, upload as **Unlisted** | L1 |
| 45.5 – 47 | Buffer | Fix anything found while recording | — |
| 47 – 48 | Submit | One email with the 6 items | L1 |

**Cut order if behind:** L3 items → All-branches view → Day Book/P&L/BS → keyboard shortcuts. **Never cut:** deployment, the video, numbering, balance check, the worked example, required tests.

---

## 16. Video outline (15–20 min)

| # | Topic | Min | Show |
|---|---|---|---|
| 1 | Demo | 5 | Live URL: log in as each role, SI (worked example), receipt 1,000, journal, edit, cancel, delete draft, history, reports |
| 2 | Architecture | 2 | Diagram: React → Express → Mongo; save flow |
| 3 | Code structure | 1.5 | Folder tour; logic in services |
| 4 | Dependencies | 2 | Both package.json files: why + alternative |
| 5 | Key logic | 3 | numbering.js + transaction, assertBalanced, tenant middleware, permit, audit diff |
| 6 | AI usage | 2 | Tools, 2–3 prompts, one caught mistake |
| 7 | Deployment | 1 | Platforms, env vars, problems |
| 8 | Tests | 1.5 | Run the suite on screen |
| 9 | Wrap-up | 1 | Hard problem, what's missing, 2 more days |

---

## 17. Risks

| Risk | Mitigation |
|---|---|
| Atlas M0 transaction limits/latency | Keep transactions small; `withTransaction` retries; test against Atlas once early |
| Render cold start during the review | README note; optional uptime ping every 10 min |
| Cross-site refresh cookie blocked | `SameSite=None; Secure`; fallback: refresh token in memory + rotate on login |
| Concurrency test flaky in memory server | Use a replSet with `storageEngine: wiredTiger`; retry budget in `withTransaction` |
| Running out of time | Cut order above; README "What is missing" |
| Secrets leaked | `.env` in `.gitignore` from the first commit; only `.env.example` committed |

---

## 18. Submission checklist

- [ ] Live frontend URL
- [ ] Live API URL / Swagger
- [ ] GitHub repo (public or shared)
- [ ] YouTube Unlisted link (15–20 min)
- [ ] Test logins (email + README)
- [ ] Repo files: README.md, PLAN.md, PROMPTS.md, CLAUDE.md, AI-REVIEW.md, Postman collection, .env.example
