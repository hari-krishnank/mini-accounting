# SPEC.md: Implementation specification, Mini Accounting & Voucher System

This is the single source of truth for building the app. It is written for an AI coding agent (Codex, Cursor, Antigravity, Claude Code, …) and for the human reviewing its work.

- **PLAN.md** says *what* and *why*. **SPEC.md** says *exactly how*.
- If the code and this spec disagree, the spec wins, unless the human changes the spec.
- If something is not covered here, the agent must **ask**, not invent.

---

## Scope of this build: L1 + L2, then L3

> **Update:** L1 and L2 were built first, as described below. All L3 items have since been built too; their markers now read **[L3 · built]** and §20 records where each one lives. Where an L3 item's text below still says "for now" or "skip", that described the L2 stage; the L3 behaviour in §20 and the README is what the code does.

**Build now:** every L1 (must) and L2 (expected) requirement from the brief.
**Do not build now:** L3 (bonus). Every L3 item in this spec is marked **[L3 · built]** and listed in §20. The agent must skip those items, but must not design anything that would block adding them later (for example, keep `allocations` as an array).

### Requirement map: brief → spec

| Area | Level | Requirement (from the brief) | Spec |
|---|---|---|---|
| AI workflow | L1 | PLAN.md written before code | PLAN.md, §17 P0 |
| AI workflow | L1 | PROMPTS.md: main prompts in order, one line on why each | §17 P0 |
| AI workflow | L2 | Rules file (AGENTS.md / CLAUDE.md / .cursor/rules) with stack, folders, money, branch, numbering rules, never-do list | §0.1 |
| AI workflow | L2 | AI-REVIEW.md: at least 5 caught AI mistakes, each with the test that now guards it | §17 P8 |
| AI workflow | L2 | Tests for numbering, ledger balance, edit/cancel written before the code | §16, §17 |
| Masters | L1 | Company with branches; branch switcher in the top bar | §5, §15.3 |
| Masters | L1 | Chart of accounts in 5 groups, with the 13 seed accounts | §6 |
| Masters | L1 | Parties with a credit limit; items with price and VAT %; tax master 5% and 0% | §5, §6 |
| Masters | L2 | Masters company-wide; vouchers and ledgers per branch; company and branch only from the server | §8.3, §8.5 |
| Masters | L2 | Financial year and period lock date | §5, §10 |
| Users | L1 | JWT login, bcrypt; roles Admin, Accountant, Clerk, Viewer | §8.1, §8.2 |
| Users | L2 | Permission = module + action, stored in the DB, edited from a tick grid | §8.2, §15.10 |
| Users | L2 | Permission checked on every route; menu and buttons follow it; a different role per branch | §8.3, §8.4, §15.3 |
| Numbering | L1 | Voucher types SI, PI, RV, PV, JV, CN, DN | §7 |
| Numbering | L1 | Server-given number `DXB-SI-2026-00001`; one counter per company + branch + type + FY | §9.1, §9.2 |
| Numbering | L2 | Preview uses no number; the number is taken only on save | §9.5 |
| Numbering | L2 | 20 parallel saves → 20 different numbers, no gaps | §9.3, T1 |
| Numbering | L2 | Cancelling a new form uses no number; edit keeps the number; the client can never send or change it | §9.5, T13 |
| Numbering | L1 | README flow diagram | §9.6 |
| Transactions | L1 | Posting rules for SI, PI, RV, PV, JV; debit = credit or nothing saved | §7, §7.1 |
| Transactions | L2 | Credit Note and Debit Note postings, explained in the README | §7 |
| Transactions | L1 | Line maths, half-up per line, no floats; worked example exact | §4, T4 |
| Console | L1 | One list of all vouchers with filters, search, server-side pagination | §14, §15.7 |
| Console | L1 | View each voucher with its ledger rows; Draft → Posted → Cancelled | §10, §15.8 |
| Console | L2 | Edit posted only with permission and after the lock date; rows replaced in one transaction; number kept; version + 1 | §10.4, T5 |
| Console | L2 | Cancel reverses rows, keeps the number, needs a reason; delete drafts only | §10.5, §10.6, T6, T7 |
| Console | L2 | An invoice with a linked receipt cannot be cancelled until unlinked | §11, T14 |
| Audit | L1 | Every create / edit / post / cancel / delete logged: who, when, branch, action, voucher, IP | §12 |
| Audit | L2 | Before and after kept; UI shows old → new per field | §12, §15.8 |
| Audit | L2 | Audit rows can never be edited or deleted; History tab on every voucher | §5.2, §12, T10 |
| Reports | L1 | Account / party statement with opening, rows, running balance, closing | §13.1, T11 |
| Reports | L1 | Trial Balance: total debit = total credit | §13.2 |
| Reports | L2 | Day Book, Profit & Loss, Balance Sheet | §13.3–13.5 |
| Reports | L2 | All-branches view for Admin: each branch plus a combined total | §13.6 |
| Reports | L1 | Totals from server aggregation; export to Excel or CSV | §13 |
| UI | L1 | Login, branch switcher, menu from permissions, voucher form with editable grid and live totals | §15.2–15.4 |
| UI | L1 | Errors under each field; no double save | §15.4 |
| UI | L2 | Thousand separators while typing and on blur; raw value stored | §15.5 |
| UI | L2 | Next-number preview; Dr/Cr shown clearly; amounts right-aligned | §15.4, §15.8 |
| UI | L2 | 300 ms search debounce; filters in the URL; loading / empty / error states | §15.7 |
| UI | L2 | Enter, Insert, Ctrl+S, Esc; "Discard changes?" | §15.6 |
| Code | L1 | routes → middleware → controllers → services → models; Zod; one error format; `.lean()`/`.select()`; indexes | §3, §5.1, §14.1 |
| Code | L1 | `.env.example`, small commits, Postman or Swagger | §1, §14 |
| Tests | L1 | The 8 required tests | §16 (T1, T3, T4, T5, T6, T8, T9, T10, T11) |

**Drafts have no number** is listed under L3 in the brief, but this spec builds it now on purpose. L1 requires a Draft status and L2 allows deleting drafts. If drafts took a number, every deleted draft would leave a gap, which breaks the L2 "no gaps" rule. Keeping `number: null` until posting is also the simpler code.

---

## 0. How the agent must work

1. Build **phase by phase** in the order in §17. Do not start a phase until the previous one's tests pass.
2. For the risky parts (numbering, money, posting, edit/cancel, permissions, audit), **write the tests in §16 first**, run them (they fail), then write the code.
3. At the end of every phase **STOP** and print:
   - the files created or changed
   - the output of `npm test`
   - any place where you departed from this spec, and why
4. Never weaken or delete a test to make it pass. Fix the code.
5. Small commits, one per task, message format `feat(vouchers): edit posted voucher with version bump`.

### Rules for the AI rules file (copy §0.1 into AGENTS.md / CLAUDE.md / .cursor/rules)

#### 0.1 Never do

- Never use JavaScript floats for money. No `+`, `*`, `toFixed`, `Math.round` on amounts. Use `services/money.js` only.
- Never read `companyId`, `branchId`, `number`, `version`, `status`, `createdBy`, `postedBy` or any total from the request body.
- Never increment a counter outside the voucher's transaction.
- Never update or delete ledger rows outside `voucher.service.js`. Never update or delete an audit row, anywhere.
- Never write business logic in routes or controllers. Logic lives in `services/`.
- Never run a write inside a transaction without passing `{ session }`.
- Never compute report totals on the client or from one page of results.
- Never check a permission only in the UI.
- Never commit `.env` or secrets.
- Never return a Mongoose document from a read endpoint. Use `.lean()` and `.select()`.

---

## 1. Environment (this machine)

| Item | Value |
|---|---|
| Node | **20** via nvm: `nvm use 20` (the system default is v10 and will NOT work) |
| MongoDB for dev | Docker `mongo:7` single-node **replica set** on host port **27018** (port 27017 is taken by a standalone Mongo 5 that must not be touched) |
| MongoDB for tests | `mongodb-memory-server` → `MongoMemoryReplSet` (no Docker needed) |

`docker-compose.yml` (repo root):

```yaml
services:
  mongo:
    image: mongo:7
    container_name: mern-mongo
    command: ["--replSet", "rs0", "--bind_ip_all"]
    ports: ["27018:27017"]
    volumes: ["mongo-data:/data/db"]
    healthcheck:
      test: ["CMD", "mongosh", "--quiet", "--eval",
             "try{rs.status().ok}catch(e){rs.initiate({_id:'rs0',members:[{_id:0,host:'localhost:27017'}]}).ok}"]
      interval: 5s
      retries: 20
volumes:
  mongo-data:
```

`server/.env.example`:

```
NODE_ENV=development
PORT=4000
MONGO_URI=mongodb://localhost:27018/mini_accounting?replicaSet=rs0&directConnection=true
JWT_ACCESS_SECRET=change-me-access
JWT_REFRESH_SECRET=change-me-refresh
ACCESS_TTL=15m
REFRESH_TTL=7d
FRONTEND_URL=http://localhost:5173
COOKIE_SECURE=false
```

`client/.env.example`:

```
VITE_API_URL=http://localhost:4000/api/v1
```

Run locally (README "5 commands"):

```
docker compose up -d
cd server && npm ci && npm run seed && npm run dev
cd client && npm ci && npm run dev
```

---

## 2. Stack (fixed)

**Server:** express 4, mongoose 8, zod 3, jsonwebtoken, bcryptjs, decimal.js, cookie-parser, cors, helmet, express-rate-limit, pino + pino-http, exceljs, swagger-ui-express. Dev: vitest, supertest, mongodb-memory-server, nodemon, eslint, prettier. ES modules (`"type": "module"`).

**Client:** react 19 (the brief requires 18+), vite 8, typescript, react-router-dom 6, @tanstack/react-query 5, @tanstack/react-table 8, zustand, react-hook-form, @hookform/resolvers, zod, axios, tailwindcss 4 (`@tailwindcss/vite`), decimal.js (for `lib/money.ts`), clsx. Lint: oxlint (from the Vite template) + Prettier. shadcn/ui components are added when the UI is built (P6).

---

## 3. Folder structure (fixed)

```
/docker-compose.yml
/README.md  /PLAN.md  /SPEC.md  /PROMPTS.md  /AI-REVIEW.md  /AGENTS.md (or CLAUDE.md)
/.claude/commands/   [L3 · built] new-voucher-type.md, new-report.md
/docs/postman_collection.json
/server
  package.json  .env.example  vitest.config.js
  src/
    app.js                 express app (no listen), used by tests
    server.js              connects DB, listens
    config/env.js          zod-validated process.env
    config/db.js
    constants/             permissions.js, voucherTypes.js, systemAccounts.js, errorCodes.js
    routes/                index.js, auth.routes.js, master.routes.js, voucher.routes.js,
                           report.routes.js, admin.routes.js, audit.routes.js
    middleware/            auth.js, tenant.js, permit.js, validate.js, error.js, notFound.js
    controllers/           one per route file
    services/              money.js, posting.js, numbering.js, voucher.service.js,
                           allocation.service.js, audit.service.js, report.service.js,
                           export.service.js, auth.service.js, permission.service.js,
                           master.service.js, period.service.js
    models/                one file per model (§5)
    validators/            zod schemas per module
    utils/                 AppError.js, asyncHandler.js, pagination.js, diff.js, dates.js
    docs/swagger.js
  seed/seed.js
  tests/
    helpers/               setup.js (MongoMemoryReplSet), factory.js, auth.js
    money.test.js  numbering.test.js  posting.test.js  lifecycle.test.js
    isolation.test.js  roles.test.js  audit.test.js  reports.test.js  allocation.test.js
/client
  src/
    main.tsx  App.tsx  router.tsx
    api/client.ts          axios instance + interceptors
    api/*.ts               one file per module (queries + mutations)
    store/auth.ts          zustand: user, accessToken, branchId, permissions
    hooks/                 usePermission.ts, useDebounce.ts, useUrlState.ts, useHotkeys.ts,
                           useUnsavedChanges.ts
    lib/money.ts  lib/format.ts
    components/            AmountInput.tsx, DataTable.tsx, BranchSwitcher.tsx, DrCr.tsx,
                           ConfirmDialog.tsx, FieldError.tsx, PageState.tsx, ExportButton.tsx
    features/
      auth/  layout/  masters/  vouchers/  reports/  admin/  audit/
```

Request path on the server: `route → auth → tenant → permit(perm) → validate(schema) → controller → service → model`.

---

## 4. Money (exact rules)

### 4.1 Representation

| Where | Format |
|---|---|
| Database | Integer **cents** (`Number`, integer validated) in fields ending in `Cents` |
| API in and out | **Decimal strings** with up to 2 dp, e.g. `"1566.83"`. Never JSON numbers for money |
| Quantity | Decimal string, up to 3 dp, `> 0` |
| Percent (discount, VAT) | Decimal string, up to 2 dp, `0 ≤ x ≤ 100` |
| Exchange rate **[L3 · built]** | Decimal string, up to 6 dp, `> 0` = local currency per 1 foreign unit |
| UI display | `1,234,567.89` (en-US grouping, always 2 dp) |

### 4.2 `services/money.js` (server) and `lib/money.ts` (client): the same functions

```js
import Decimal from 'decimal.js';
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const toCents   = (s) => new Decimal(s).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
export const fromCents = (c) => new Decimal(c).dividedBy(100).toFixed(2);   // Decimal.toFixed is exact
export const roundCents = (d) => d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

// all inputs are strings except rateCents (integer)
export function lineCalc({ qty, rateCents, discountPct = '0', vatPct = '0' }) {
  const amountCents   = roundCents(new Decimal(qty).times(rateCents));
  const discountCents = roundCents(new Decimal(amountCents).times(discountPct).dividedBy(100));
  const netCents      = amountCents - discountCents;            // integers: exact
  const vatCents      = roundCents(new Decimal(netCents).times(vatPct).dividedBy(100));
  const totalCents    = netCents + vatCents;
  return { amountCents, discountCents, netCents, vatCents, totalCents };
}

export function sumLines(lines) {   // sum of ROUNDED line values
  return lines.reduce((t, l) => ({
    amountCents:   t.amountCents + l.amountCents,
    discountCents: t.discountCents + l.discountCents,
    netCents:      t.netCents + l.netCents,
    vatCents:      t.vatCents + l.vatCents,
    totalCents:    t.totalCents + l.totalCents,
  }), { amountCents: 0, discountCents: 0, netCents: 0, vatCents: 0, totalCents: 0 });
}
```

Integer addition of cents is exact up to 9×10¹⁵, so plain `+` on **integer cents** is allowed; nothing else is.

### 4.3 Worked example (test T4 must assert every number)

| Line | qty | rate | disc% | vat% | amount | discount | net | vat | total |
|---|---|---|---|---|---|---|---|---|---|
| Item A | 10 | 125.50 | 5 | 5 | 1255.00 | 62.75 | 1192.25 | 59.61 | 1251.86 |
| Item B | 3 | 99.99 | 0 | 5 | 299.97 | 0.00 | 299.97 | 15.00 | 314.97 |
| Total | | | | | 1554.97 | 62.75 | **1492.22** | **74.61** | **1566.83** |

Item A VAT = 59.6125 → 59.61. Item B VAT = 14.9985 → 15.00 (half-up at the cent: 1499.85 cents → 1500).

### 4.4 Round Off

- Company setting `totalRounding`: `"none"` (default) | `"0.05"` | `"1.00"`.
- If not `"none"`: `roundedTotal = round half-up(totalCents to the nearest step)`, `roundOffCents = roundedTotal − totalCents` (can be negative), and the party is posted at `roundedTotal`.
- `roundOffCents > 0` → **Cr** Round Off for SI/DN and **Dr** Round Off for PI/CN; `< 0` the opposite side. (Rule: Round Off goes on whichever side makes the voucher balance.)
- Any other imbalance → `422 UNBALANCED`. Never "fix" an imbalance with Round Off.

### 4.5 Multi-currency **[L3 · built]**

Skip this section for now. Every party and voucher is in the base currency `AED`; keep the `currency` field with its default so the feature can be added later.

- Party has `currency` (default company currency `AED`). If the party is foreign, the voucher carries `currency` and `exchangeRate` (string, local per 1 foreign).
- Lines are entered in the foreign currency. Compute foreign lines with `lineCalc`, then convert **each component per line**: `localNet = roundCents(foreignNet × rate)`, `localVat = roundCents(foreignVat × rate)`, `localTotal = localNet + localVat`. Sum local components as in §4.2, so the local voucher always balances.
- RV/PV: `localAmount = roundCents(foreignAmount × rate)`.
- Ledger rows are always in local currency. Rows on the party also store `fxCurrency`, `fxAmountCents`, `fxRate`.
- Exchange gain/loss on settlement is out of scope (list in README "What is missing").

---

## 5. Data models (Mongoose)

Every model has `timestamps: true`. Every branch-scoped model has `companyId` and `branchId` (ObjectId, required, indexed via the compound indexes below).

```js
Company      { name, code, baseCurrency: 'AED', settings: { totalRounding: 'none', creditLimitMode: 'block' } }
             // settings.makerChecker [L3 · built]: do not add now

Branch       { companyId, code /^[A-Z]{3}$/, name, isActive }

FinancialYear{ companyId, label: '2026', startDate, endDate, lockDate: Date|null, isActive }
             // exactly one active FY per company; lockDate within the FY or null

Role         { companyId, name, permissions: [String], isSystem }   // unique (companyId, name)

User         { companyId, name, email (lowercase, unique), passwordHash, isActive,
               branchRoles: [{ branchId, roleId }] }                 // at most one role per branch

RefreshToken { userId, tokenHash, family, expiresAt, revokedAt, replacedBy, ip, userAgent }

Account      { companyId, code, name, group: 'Asset'|'Liability'|'Equity'|'Income'|'Expense',
               systemKey: String|null, isSystem, isActive }          // unique (companyId, code)

Party        { companyId, type: 'customer'|'supplier', name, email, phone, trn,
               creditLimitCents (0 = no limit), currency: 'AED' /* always AED for now; FX is L3 */, isActive }

Tax          { companyId, name, ratePct: '5' | '0', isActive }

Item         { companyId, name, sku, priceCents, taxId, isActive }

Counter      { companyId, branchId, type, fyId, seq: Number }        // unique (companyId, branchId, type, fyId)

Voucher {
  companyId, branchId, fyId,
  type: 'SI'|'PI'|'RV'|'PV'|'JV'|'CN'|'DN',
  number: String|null,             // null for drafts
  date: Date,                      // date only, stored as UTC midnight
  status: 'draft'|'posted'|'cancelled',
  partyId: ObjectId|null,          // required for all types except JV
  currency, exchangeRate,          // [L3 · built] keep with defaults 'AED' / '1'; not editable now
  narration,
  reference,                       // free text, e.g. supplier invoice no.
  // item vouchers SI/PI/CN/DN
  lines: [{ itemId, description, qty, rateCents, discountPct, vatPct,
            amountCents, discountCents, netCents, vatCents, totalCents,
            /* fx: {...} [L3 · built] */ }],
  againstInvoiceId,                // optional for CN/DN (informational)
  // RV/PV
  cashBankAccountId, amountCents, discountAllowedCents,  // discountAllowed: RV only
  allocations: [{ invoiceId, amountCents }],
  // JV
  journalLines: [{ accountId, partyId, debitCents, creditCents, memo }],
  totals: { amountCents, discountCents, netCents, vatCents, roundOffCents, totalCents },
  // invoices only (SI/PI): kept in step inside the transaction
  paidCents: 0,                    // L2: needed for the linked-receipt rule
  /* paymentStatus: 'unpaid'|'partly_paid'|'paid'  [L3 · built] */
  version: 1,
  createdBy, updatedBy, postedBy, postedAt, cancelledBy, cancelledAt, cancelReason,
  copiedFrom
}

LedgerEntry {
  companyId, branchId, fyId, voucherId, voucherType, voucherNo, date,
  accountId, partyId|null, debitCents, creditCents,   // exactly one of them > 0
  narration, isReversal: Boolean, reversalOf: ObjectId|null,
  /* fxCurrency, fxAmountCents, fxRate  [L3 · built] */
  seq: Number                                          // order inside the voucher (0..n)
}

AuditLog {
  companyId, branchId|null, userId|null, userName, action, entity, entityId, entityLabel,
  before: Mixed|null, after: Mixed|null, diff: [{ path, old, new }],
  reason, ip, userAgent, at: Date
}
```

### 5.1 Indexes (create with `schema.index`; explain each in README)

| Model | Index | Why |
|---|---|---|
| Counter | `{companyId:1, branchId:1, type:1, fyId:1}` unique | one counter per scope |
| Voucher | `{companyId:1, branchId:1, type:1, fyId:1, number:1}` unique, `partialFilterExpression: { number: { $type: 'string' } }` | no duplicate numbers; drafts excluded |
| Voucher | `{companyId:1, branchId:1, date:-1, _id:-1}` | console default sort |
| Voucher | `{companyId:1, branchId:1, status:1, type:1, date:-1}` | console filters |
| Voucher | `{companyId:1, branchId:1, partyId:1, type:1, status:1}` | open invoices, party filter |
| Voucher | `{'allocations.invoiceId':1}` | linked-receipt check |
| LedgerEntry | `{companyId:1, branchId:1, accountId:1, date:1, _id:1}` | statement, TB |
| LedgerEntry | `{companyId:1, branchId:1, partyId:1, date:1, _id:1}` | party statement, ageing |
| LedgerEntry | `{voucherId:1}` | replace / reverse |
| AuditLog | `{companyId:1, entityId:1, at:-1}` | History tab |
| AuditLog | `{companyId:1, branchId:1, at:-1}` and `{companyId:1, action:1, at:-1}` | audit report |
| User | `{email:1}` unique | login |
| Account | `{companyId:1, code:1}` unique, `{companyId:1, systemKey:1}` unique partial | lookups by systemKey |

### 5.2 AuditLog immutability

```js
const blocked = ['updateOne','updateMany','findOneAndUpdate','replaceOne','findOneAndReplace',
                 'deleteOne','deleteMany','findOneAndDelete'];
blocked.forEach(op => schema.pre(op, function () { throw new AppError('AUDIT_IMMUTABLE', 403, 'Audit rows cannot be changed'); }));
schema.pre('save', function () { if (!this.isNew) throw new AppError('AUDIT_IMMUTABLE', 403, 'Audit rows cannot be changed'); });
```

No PUT/PATCH/DELETE route exists for audit.

---

## 6. Seed data (`npm run seed`, idempotent: drops and recreates the DB)

- **Company:** "Demo Trading LLC", code `DEMO`, base currency `AED`, settings `{ totalRounding: 'none', creditLimitMode: 'block' }`
- **Branches:** `DXB` Dubai, `AUH` Abu Dhabi, `SHJ` Sharjah
- **Financial year:** `2026`, 2026-01-01 → 2026-12-31, active, `lockDate: null`
- **System accounts** (`isSystem: true`, cannot be deleted or have their group changed):

| code | name | group | systemKey |
|---|---|---|---|
| 1000 | Cash | Asset | CASH |
| 1010 | Bank | Asset | BANK |
| 1100 | Customers | Asset | CUSTOMERS |
| 1200 | VAT Input | Asset | VAT_INPUT |
| 2000 | Suppliers | Liability | SUPPLIERS |
| 2100 | VAT Output | Liability | VAT_OUTPUT |
| 3000 | Capital | Equity | CAPITAL |
| 4000 | Sales | Income | SALES |
| 4010 | Sales Returns | Income (contra, debit balance) | SALES_RETURNS |
| 5000 | Purchases | Expense | PURCHASES |
| 5010 | Purchase Returns | Expense (contra, credit balance) | PURCHASE_RETURNS |
| 5100 | Discount Allowed | Expense | DISCOUNT_ALLOWED |
| 5900 | Round Off | Expense | ROUND_OFF |

- **Extra accounts** (not system): 5200 Rent, 5300 Salaries, 2200 Accrued Expenses
- **Taxes:** "VAT 5%" `ratePct '5'`, "Zero rated" `'0'`
- **Items:** Item A 125.50 (VAT 5%), Item B 99.99 (VAT 5%), Item C 50.00 (Zero rated)
- **Parties:** customers "Al Noor Trading" (AED, limit 50,000.00), "Gulf Star LLC" (AED, limit 0; switch to USD when L3 FX is built); suppliers "Emirates Supplies" (AED), "Desert Metals" (AED)
- **Roles and permissions:** exactly as §8.2
- **Users** (password hashed with bcrypt cost 10):

| name | email | password | branch roles |
|---|---|---|---|
| Admin | admin@demo.test | Admin@123 | Admin in DXB, AUH, SHJ |
| Accountant | accountant@demo.test | Account@123 | Accountant in DXB, **Viewer in AUH** |
| Clerk | clerk@demo.test | Clerk@123 | Clerk in DXB |
| Viewer | viewer@demo.test | Viewer@123 | Viewer in DXB |

- **Counters:** pre-create `seq: 0` for every branch × type × FY.
- **Sample vouchers** (DXB, created **through `voucher.service`**, never raw inserts, so numbers and ledger rows are real):
  1. JV 2026-01-01: Dr Bank 100,000.00 / Cr Capital 100,000.00 (opening capital)
  2. PI from Emirates Supplies: Item A × 50 at 100.00, VAT 5%
  3. SI to Al Noor Trading: the worked example (Item A 10 × 125.50 disc 5%, Item B 3 × 99.99)
  4. RV from Al Noor Trading: 1,000.00 to Bank, linked to invoice #3 (party balance 566.83 Dr)
  5. One draft SI (no number)
  6. One SI in AUH so the branch isolation demo has data

---

## 7. Voucher types and posting rules

All builders live in `services/posting.js` and return `[{ accountId, partyId, debitCents, creditCents }]`. Accounts are resolved by `systemKey`. The party's control account is `CUSTOMERS` for customers and `SUPPLIERS` for suppliers.

| Type | Party type | Debit | Credit |
|---|---|---|---|
| **SI** Sales Invoice | customer | Customers + party (total) | Sales (Σnet), VAT Output (Σvat) |
| **PI** Purchase Invoice | supplier | Purchases (Σnet), VAT Input (Σvat) | Suppliers + party (total) |
| **RV** Receipt | customer | Cash/Bank (amount); Discount Allowed (discountAllowed, if > 0) | Customers + party (amount + discountAllowed) |
| **PV** Payment | supplier | Suppliers + party (amount) | Cash/Bank (amount) |
| **JV** Journal | optional per line | user rows | user rows |
| **CN** Credit Note | customer | Sales Returns (Σnet), VAT Output (Σvat) | Customers + party (total) |
| **DN** Debit Note | supplier | Suppliers + party (total) | Purchase Returns (Σnet), VAT Input (Σvat) |

- Skip a row whose amount is 0 (e.g. VAT on zero-rated lines).
- Round Off row per §4.4.
- `cashBankAccountId` must be an account with systemKey `CASH` or `BANK` (or any active Asset account flagged later; for now only those two).
- JV: each line has exactly one of debit/credit > 0; at least 2 lines; if the line's account is `CUSTOMERS` or `SUPPLIERS`, `partyId` is required and must be the matching type.

### 7.1 `assertBalanced(rows)`

Throws `422 UNBALANCED` with `fields: { totals: 'Debit 1,566.83 ≠ Credit 1,566.82' }` unless all of these hold:

- `rows.length >= 2`
- every amount is a non-negative integer
- every row has exactly one side > 0
- `Σdebit === Σcredit`, and the sum is > 0

Called by preview, create (posted), post, and edit.

### 7.2 Server always recomputes

The server ignores any `amountCents`, `netCents`, `vatCents`, `totalCents`, `totals`, `number`, `status`-derived field sent by the client. It recomputes from `qty`, `rate`, `discountPct`, and the **tax of the item** (`vatPct` comes from the item's tax unless the line has no item, then from the body, validated 0–100).

---

## 8. Auth, tenancy and permissions

### 8.1 Auth

- `POST /auth/login {email, password}` → `200 { accessToken, user: { id, name, email }, branches: [{ id, code, name, role }] }` and sets the refresh cookie.
  - The cookie is `rt`, `httpOnly`, `sameSite: 'lax'` locally (`'none'` + `secure` in production), `path: '/api/v1/auth'`, maxAge = REFRESH_TTL.
  - Wrong email or password → `401 INVALID_CREDENTIALS`, with the same message for both. Rate limit: 10 requests / 15 min / IP.
  - **[L3 · built]** Logging logins and failed logins to the audit log. Skip for now.
- Access JWT payload: `{ sub: userId, cid: companyId }`, expires `ACCESS_TTL`. No roles in the token (roles can change).
- `POST /auth/refresh` (cookie) → new access token + **rotated** refresh token. The old one gets `revokedAt` and `replacedBy`. If a revoked token is used again (reuse) → revoke the whole `family` → 401.
- `POST /auth/logout` → revoke the current refresh token, clear the cookie, audit `auth.logout`.
- `GET /me` → `{ user, branches: [{ id, code, name, role, permissions: [...] }], company: { name, baseCurrency, settings }, activeFy }`.

### 8.2 Permissions (constants/permissions.js) and default roles

```
master.view  master.manage
voucher.view voucher.create voucher.post voucher.edit voucher.cancel voucher.delete voucher.approve
report.view  report.allBranches
audit.view
admin.users  admin.roles  admin.period  admin.settings
```

| Role | Permissions |
|---|---|
| Admin | all |
| Accountant | master.view, master.manage, voucher.view, voucher.create, voucher.post, voucher.edit, voucher.cancel, voucher.delete, voucher.approve, report.view, audit.view |
| Clerk | master.view, voucher.view, voucher.create, voucher.delete |
| Viewer | master.view, voucher.view, report.view |

- `voucher.delete` for a Clerk means **own drafts only**: the service checks `voucher.createdBy === user` unless the user also has `voucher.edit`.
- `voucher.approve` and maker–checker (nobody posts their own voucher, `403 SELF_APPROVAL`) are **[L3 · built]**. Seed the permission so the roles grid shows it, but do not enforce it. For now, anyone with `voucher.post` can post any voucher, including their own, and can create a voucher directly as posted.

### 8.3 `middleware/tenant.js`

```
companyId = token.cid
branchId  = header 'X-Branch-Id'
  - routes marked branchScoped: header required → 400 BRANCH_REQUIRED if missing
  - user must have a branchRoles entry for it → else 403 BRANCH_FORBIDDEN
role, permissions = load (cache per request) from Role
req.ctx = { userId, userName, companyId, branchId, branch: {id, code}, permissions:Set, ip, userAgent }
delete req.body.companyId, branchId, number, version (version is read from If-Match header, §10.4), status
```

Company-wide (masters) routes still need the header to decide the role, because permissions come from the role in the current branch.

### 8.4 `middleware/permit.js`

`permit('voucher.post')` → `403 FORBIDDEN { message: 'Missing permission voucher.post' }` if absent. **Every** route except `/auth/*`, `/health` and `/me` has `permit(...)`.

### 8.5 Branch-scoped queries

Every query on Voucher, LedgerEntry, Counter, or branch AuditLog includes `{ companyId: ctx.companyId, branchId: ctx.branchId }`. A voucher id from another branch → `404 NOT_FOUND` (never reveal it exists). Masters filter by `companyId` only.

---

## 9. Numbering

### 9.1 Format

`${branch.code}-${type}-${fy.label}-${String(seq).padStart(5,'0')}` → `DXB-SI-2026-00001`

### 9.2 Algorithm (inside the caller's transaction, `services/numbering.js`)

```js
export async function takeNumber({ companyId, branchId, branchCode, type, fy }, session) {
  const c = await Counter.findOneAndUpdate(
    { companyId, branchId, type, fyId: fy._id },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, session, lean: true }
  );
  return format(branchCode, type, fy.label, c.seq);
}

export async function peekNumber(scope) {  // no session, no write
  const c = await Counter.findOne({ ...scope }).lean();
  return format(scope.branchCode, scope.type, scope.fy.label, (c?.seq ?? 0) + 1);
}
```

### 9.3 The transaction wrapper (`voucher.service.js`)

```js
async function inTxn(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await fn(session); },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    return result;
  } finally { await session.endSession(); }
}
```

`withTransaction` retries the whole callback on `TransientTransactionError` (write conflicts when 20 saves hit the same counter). So the callback must be **safe to re-run**: no side effects outside the session, and no state carried between attempts (rebuild objects inside the callback).

### 9.4 Order inside the transaction (keeps the counter lock short)

1. All reads and validation **before** the transaction: party, items, accounts, FY, lock date, permissions, recompute lines, build rows, `assertBalanced`.
2. Inside the transaction:
   a. Re-check the voucher state and version (for edits and posts).
   b. `takeNumber` (only when the voucher becomes posted for the first time).
   c. Write the voucher.
   d. Write the ledger rows.
   e. Update invoice `paidCents` for allocations (§11).
   f. Write the audit row.
3. Return the DTO.

### 9.5 Rules

| Rule | How |
|---|---|
| Preview uses no number | `POST /vouchers/preview` never touches Counter |
| Next-number display | `GET /vouchers/next-number?type=SI` → `{ next: "DXB-SI-2026-00043", tentative: true }` |
| Cancel new form uses no number | client-only; no request |
| Draft has no number (built now; see Scope) | `number: null` until posted |
| Number on first post only | `takeNumber` only when `number === null` |
| Edit keeps number | posted edit never calls `takeNumber` |
| Cancel keeps number | the number stays on the cancelled voucher |
| Client cannot set number | stripped by tenant; zod `.strict()` on the body makes an unknown `number` key → 400 |
| No gaps | counter `$inc` rolls back with the transaction on any failure |
| Delete draft | drafts never had a number, so no gap |

### 9.6 README flow diagram (copy as is)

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

---

## 10. Voucher lifecycle (`voucher.service.js`)

Status machine: `draft → posted → cancelled`. `draft → (deleted)`. Nothing else.

Common checks, used by every write (`assertWritable`):

- `date` inside the active FY → else `422 DATE_OUTSIDE_FY`
- `lockDate` set and `date <= lockDate` → `422 PERIOD_LOCKED` (for an edit, check **both** the old and the new date)
- party exists, is active and matches the type (§7) → else `422 VALIDATION_ERROR` with `fields.partyId`
- items, accounts active

### 10.1 Create — `POST /vouchers`

Body: `{ type, date, partyId, narration, reference, lines|journalLines|{cashBankAccountId, amount, discountAllowed, allocations}, post: boolean }`

- `post: false` → save a draft. Light validation (type, date, party optional), no ledger rows, no number. Permission: `voucher.create`.
- `post: true` → requires `voucher.create` **and** `voucher.post`, full validation, then post as in §9.4.
- Credit limit (SI only, when `creditLimitCents > 0`): current party balance + this total > limit → `422 CREDIT_LIMIT_EXCEEDED` (mode `block`) or a `warnings[]` entry in the response (mode `warn`).
- Audit: `voucher.create` (after = DTO) and, if posted, `voucher.post`.
- Response `201` voucher DTO (§10.8).

### 10.2 Update draft — `PUT /vouchers/:id` when draft

- `voucher.create` + (owner **or** `voucher.edit`). Replace fields, recompute totals, `version += 1`. No ledger rows. Audit `voucher.update` with before/after.

### 10.3 Post — `POST /vouchers/:id/post`

- `voucher.post`. Draft only, else `409 INVALID_STATE`. Full validation, build rows, assert balanced, then the transaction from §9.4 with `takeNumber`. `postedBy`, `postedAt`. Audit `voucher.post`.

### 10.4 Edit posted — `PUT /vouchers/:id` when posted (L2)

- `voucher.edit`. Header `If-Match: <version>` is required → `428 VERSION_REQUIRED` if missing.
- Not cancelled (`409 INVALID_STATE`). `type`, `branch`, `number` and FY cannot change (new date must be in the same FY → `422 FY_CHANGE_NOT_ALLOWED`). Lock-date check on the old and new date.
- An invoice (SI/PI) cannot get a new total below its `paidCents` → `422 BELOW_ALLOCATED`.
- Transaction:
  1. `Voucher.findOneAndUpdate({ _id, companyId, branchId, version: ifMatch, status: 'posted' }, { $set: newFields, $inc: { version: 1 } }, { new: true, session })`; null → `409 VERSION_CONFLICT`.
  2. `LedgerEntry.deleteMany({ voucherId }, { session })`.
  3. `LedgerEntry.insertMany(newRows, { session })`.
  4. If it is a receipt/payment: reverse the old link's effect on the invoice's `paidCents`, apply the new one (§11).
  5. Audit `voucher.update` with before (old DTO incl. old ledger rows) and after.
- Result: same number, `version + 1`, the ledger has exactly the new rows (not doubled).

### 10.5 Cancel — `POST /vouchers/:id/cancel { reason }` (L2)

- `voucher.cancel`. `reason` 5–500 chars → else 400. Posted only (`409 INVALID_STATE`). Lock-date check on the voucher date.
- SI/PI: if any **posted** RV/PV has an allocation to it → `409 HAS_LINKED_RECEIPT` (message lists the receipt numbers).
- Transaction:
  1. Status `posted → cancelled` with a version check, set `cancelledBy/At/Reason`, `version + 1`.
  2. Insert reversal rows: for every original row, swap debit/credit, `isReversal: true`, `reversalOf: row._id`, **same date as the original** (so every report nets to zero for that voucher in any period).
  3. If RV/PV: subtract its linked amount from the invoice's `paidCents`.
  4. Audit `voucher.cancel` with the reason.
- The number stays used. The original ledger rows are **not** deleted.

### 10.6 Delete — `DELETE /vouchers/:id`

- `voucher.delete`. Draft only → else `409 INVALID_STATE`. Clerk: own drafts only (§8.2). Hard delete + audit `voucher.delete` with `before` = full DTO, `after: null`.

### 10.7 Copy, bulk post, print **[L3 · built]**

Skip this section for now.

- `POST /vouchers/:id/copy` → a new **draft** with the same header and lines, today's date, `copiedFrom`, no allocations. Audit `voucher.copy`.
- `POST /vouchers/bulk-post { ids: [] }` (max 100) → posts each one in **its own transaction**, returns `{ results: [{ id, ok, number?, error? }] }`. One failure does not stop the others.
- Print: `GET /vouchers/:id` + a client print view with `@media print` CSS (no server PDF).

### 10.8 Voucher DTO (all reads return this shape)

```json
{
  "id": "…", "type": "SI", "number": "DXB-SI-2026-00001", "status": "posted", "version": 1,
  "date": "2026-12-14", "branch": { "id": "…", "code": "DXB" },
  "party": { "id": "…", "name": "Al Noor Trading" },
  "currency": "AED", "exchangeRate": "1",
  "narration": "", "reference": "",
  "lines": [{ "itemId": "…", "description": "Item A", "qty": "10", "rate": "125.50",
              "discountPct": "5", "vatPct": "5", "amount": "1255.00", "discount": "62.75",
              "net": "1192.25", "vat": "59.61", "total": "1251.86" }],
  "totals": { "amount": "1554.97", "discount": "62.75", "net": "1492.22", "vat": "74.61",
              "roundOff": "0.00", "total": "1566.83" },
  "paid": "1000.00",
  "allocations": [],
  "ledger": [{ "account": { "id": "…", "code": "1100", "name": "Customers" },
               "party": { "id": "…", "name": "Al Noor Trading" },
               "debit": "1566.83", "credit": "0.00", "isReversal": false }],
  "createdBy": { "id": "…", "name": "Clerk" }, "postedBy": { "id": "…", "name": "Accountant" },
  "createdAt": "…", "postedAt": "…", "cancelReason": null
}
```

Dates in the API are `YYYY-MM-DD` strings. Store as `Date` at UTC midnight. Never use `new Date('2026-12-14')` on the client to display it; format the string.

---

## 11. Receipt ↔ invoice link (L2), multi-invoice allocation **[L3 · built]**

**L2 (build now):** a receipt (RV) or payment (PV) can be linked to **one** invoice. This is needed for the L2 rule "an invoice with a linked receipt cannot be cancelled until the receipt is unlinked". Store it in the `allocations` array with **at most 1 entry** (validator: `.max(1)`), so L3 can lift the limit without a schema change.

**L3 (deferred):** several invoices per receipt, the Unpaid / Partly paid / Paid status, the open-invoices endpoint and the auto-allocate UI.

Rules for the single link:

- RV/PV body `allocations: [{ invoiceId, amount }]`. Each invoice must be: same company and branch, `status: 'posted'`, type `SI` for RV / `PI` for PV, same party.
- `Σ allocations ≤ amount + discountAllowed` → else `422 OVER_ALLOCATED`.
- Each allocation ≤ the invoice's outstanding (`total − paidCents`, excluding this receipt's own previous allocation when editing).
- Applied **inside the transaction** with a guarded update, so two receipts racing on one invoice can't over-allocate:

```js
const r = await Voucher.updateOne(
  { _id: invoiceId, status: 'posted', $expr: { $lte: [{ $add: ['$paidCents', amt] }, '$totals.totalCents'] } },
  { $inc: { paidCents: amt } }, { session });
if (r.modifiedCount !== 1) throw new AppError('OVER_ALLOCATED', 422, …);
```

- **[L3 · built]** `paymentStatus` (`unpaid` / `partly_paid` / `paid`).
- **[L3 · built]** `GET /parties/:id/open-invoices`. For L2 the receipt form uses a plain invoice picker: `GET /vouchers?type=SI&status=posted&partyId=…`.
- Unlinking = editing the receipt to remove the allocation, or cancelling the receipt. After that the invoice can be cancelled.

---

## 12. Audit (`services/audit.service.js`)

```js
log({ ctx, action, entity, entityId, entityLabel, before = null, after = null, reason = null }, session)
```

- `diff = utils/diff.js(before, after)`: flatten both objects to dotted paths (`lines.0.qty`, `totals.total`), ignore `updatedAt`, `createdAt`, `__v`, `_id` inside arrays, `ledger.*.id`; return `[{ path, old, new }]` for changed, added and removed paths.
- Always written in the same session as the change.
- Actions: `voucher.create`, `voucher.update`, `voucher.post`, `voucher.cancel`, `voucher.delete`, `master.create`, `master.update`, `role.update`, `user.create`, `user.update`, `period.update`, `settings.update`.
- `GET /vouchers/:id/history` (`audit.view`) → audit rows for that voucher, newest first, with `diff`.
- **[L3 · built]** `GET /audit` audit report: filters `userId, action, entity, from, to, q`, server pagination, `format=csv|xlsx`.

---

## 13. Reports (`services/report.service.js`, aggregation only)

Shared rules:

- Only `LedgerEntry` rows (reversals included, so cancelled vouchers net to zero).
- Branch filter = `ctx.branchId`, unless `allBranches=true` **and** the user has `report.allBranches` → no branch filter, plus a per-branch breakdown.
- All money totals are computed in the pipeline (`$sum` of cents) and returned as decimal strings.
- `format=csv|xlsx` → same data through `export.service.js`, `Content-Disposition: attachment`.

### 13.1 Statement — `GET /reports/statement?accountId|partyId&from&to&page&limit`

- `opening` = Σ(debit − credit) where `date < from`.
- `rows`: `$match from ≤ date ≤ to`, `$sort { date:1, voucherNo:1, seq:1, _id:1 }`, `$setWindowFields { sortBy: same, output: { running: { $sum: { $subtract: ['$debitCents','$creditCents'] }, window: { documents: ['unbounded','current'] } } } }`, then `balance = opening + running`. Paginate **after** the window stage so page 2 balances are correct.
- `closing` = opening + Σ(debit − credit) of all rows in the range (not just the page).
- Balance shown with a Dr/Cr suffix: positive = Dr, negative = Cr.
- Response: `{ opening, rows: [{ date, voucherNo, voucherType, narration, debit, credit, balance, balanceSide }], totals: { debit, credit }, closing, closingSide, page, limit, total }`.

### 13.2 Trial Balance — `GET /reports/trial-balance?asOf`

`$match date ≤ asOf` → `$group by accountId { d: $sum debit, c: $sum credit }` → `$lookup` accounts → `net = d − c` → `debit = max(net, 0)`, `credit = max(−net, 0)` → sort by code. Footer `Σdebit` and `Σcredit` **must be equal**. Response includes `balanced: true`.

### 13.3 Day Book — `GET /reports/day-book?from&to`

Ledger rows in the range grouped by voucher (`$group` by voucherId with `$push` of the rows), sorted by date, voucherNo. Totals: Σdebit = Σcredit.

### 13.4 Profit & Loss — `GET /reports/profit-loss?from&to`

- Income accounts: balance = credit − debit. Expense accounts: balance = debit − credit.
- Sections: Sales, less Sales Returns = **Net sales**; Purchases, less Purchase Returns = **Net purchases**; other income; other expenses (Discount Allowed, Round Off, Rent…).
- `netProfit = Σincome − Σexpense`.

### 13.5 Balance Sheet — `GET /reports/balance-sheet?asOf`

- Assets (debit − credit), Liabilities (credit − debit), Equity (credit − debit).
- **Current-year profit** = P&L from FY start to asOf, shown under Equity.
- Must satisfy `Assets = Liabilities + Equity + current-year profit`; response includes `balanced: true` and the difference (must be 0).

### 13.6 All-branches view — any of the above with `allBranches=true`

Adds `byBranch: [{ branch: { id, code }, …same totals }]` and a `combined` total.

### 13.7 Party ageing **[L3 · built]** — `GET /reports/ageing?type=customer|supplier&asOf`

- Per party, open invoices (SI or PI, posted, `paidCents < total`, `date ≤ asOf`): `outstanding = total − paidCents`.
- `days = $dateDiff(invoice.date → asOf, 'day')`; buckets `0–30`, `31–60`, `61–90`, `90+`.
- Plus `unallocated` = posted RV/PV amount − its allocations, and CN/DN totals, shown as a credit column. `net = Σbuckets − unallocated`.

### 13.8 VAT report **[L3 · built]** — `GET /reports/vat?from&to`

- Output VAT = credit − debit on VAT_OUTPUT (CN reduces it). Input VAT = debit − credit on VAT_INPUT (DN reduces it).
- Group by month. `netPayable = output − input`.
- Also taxable sales (Σnet of SI − CN) and taxable purchases (Σnet of PI − DN) per month, from vouchers.

---

## 14. API reference

Base `/api/v1`. JSON. Every branch-scoped route needs the `X-Branch-Id` header. Lists use `?page=1&limit=20` (max 100) → `{ data, page, limit, total }`.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | /health | – | `{ ok: true }` |
| POST | /auth/login | – | §8.1 |
| POST | /auth/refresh | cookie | rotate |
| POST | /auth/logout | auth | |
| GET | /me | auth | §8.1 |
| GET | /branches | master.view | |
| GET/POST | /accounts, PATCH /accounts/:id | master.view / master.manage | system accounts: name only |
| GET/POST | /parties, PATCH /parties/:id | master.view / master.manage | `?type=&q=` |
| GET | /parties/:id/open-invoices | voucher.view | **[L3 · built]** |
| GET/POST | /items, PATCH /items/:id | master.view / master.manage | |
| GET/POST | /taxes, PATCH /taxes/:id | master.view / master.manage | |
| GET | /financial-years | master.view | |
| PATCH | /financial-years/:id | admin.period | `{ lockDate }` |
| GET/PATCH | /settings | admin.settings | totalRounding, creditLimitMode |
| GET | /vouchers | voucher.view | `?type&status&partyId&from&to&q&createdBy&page&limit&sort` → also `summary: { count, total }` from aggregation |
| GET | /vouchers/next-number | voucher.create | `?type=` |
| POST | /vouchers/preview | voucher.create | same body as create → `{ lines, totals, ledger, warnings }` |
| POST | /vouchers | voucher.create (+ voucher.post if `post:true`) | §10.1 |
| GET | /vouchers/:id | voucher.view | DTO with ledger |
| PUT | /vouchers/:id | voucher.create (draft) / voucher.edit (posted) | `If-Match` for posted |
| POST | /vouchers/:id/post | voucher.post | |
| POST | /vouchers/:id/cancel | voucher.cancel | `{ reason }` |
| DELETE | /vouchers/:id | voucher.delete | drafts only |
| POST | /vouchers/:id/copy | voucher.create | **[L3 · built]** |
| POST | /vouchers/bulk-post | voucher.post | **[L3 · built]** |
| GET | /vouchers/:id/history | audit.view | |
| GET | /reports/statement | report.view | |
| GET | /reports/trial-balance | report.view | `allBranches` needs report.allBranches |
| GET | /reports/day-book | report.view | |
| GET | /reports/profit-loss | report.view | |
| GET | /reports/balance-sheet | report.view | |
| GET | /reports/ageing | report.view | **[L3 · built]** |
| GET | /reports/vat | report.view | **[L3 · built]** |
| GET | /audit | audit.view | **[L3 · built]** |
| GET/POST | /users, PATCH /users/:id | admin.users | branchRoles editing |
| GET | /roles | admin.roles | |
| GET | /permissions | admin.roles | master list grouped by module |
| PUT | /roles/:id/permissions | admin.roles | `{ permissions: [] }`; Admin role cannot lose admin.roles (`422 LOCKOUT`) |

Swagger UI at `/api/docs`. Export the Postman collection to `/docs/postman_collection.json` with an environment variable for `baseUrl`, `token`, `branchId`.

### 14.1 Errors

Shape: `{ "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": { "lines.0.qty": "Must be greater than 0" } } }`. `fields` is `{}` when there are none.

| Status | Codes |
|---|---|
| 400 | VALIDATION_ERROR, BRANCH_REQUIRED |
| 401 | UNAUTHENTICATED, TOKEN_EXPIRED, INVALID_CREDENTIALS, REFRESH_INVALID |
| 403 | FORBIDDEN, BRANCH_FORBIDDEN, AUDIT_IMMUTABLE (SELF_APPROVAL is L3) |
| 404 | NOT_FOUND |
| 409 | INVALID_STATE, VERSION_CONFLICT, HAS_LINKED_RECEIPT, DUPLICATE |
| 422 | UNBALANCED, PERIOD_LOCKED, DATE_OUTSIDE_FY, FY_CHANGE_NOT_ALLOWED, CREDIT_LIMIT_EXCEEDED, OVER_ALLOCATED, BELOW_ALLOCATED, LOCKOUT |
| 428 | VERSION_REQUIRED |
| 429 | RATE_LIMITED |
| 500 | INTERNAL (never leak the stack in production) |

Zod → `VALIDATION_ERROR` with `fields` keyed by `issue.path.join('.')`. Mongo duplicate key 11000 → `409 DUPLICATE`.

---

## 15. Frontend specification

### 15.1 Routes

```
/login
/                         → redirect /vouchers
/vouchers                 console           voucher.view
/vouchers/new/:type       form              voucher.create
/vouchers/:id             view (+History)   voucher.view
/vouchers/:id/edit        form              voucher.create (draft) | voucher.edit (posted)
/vouchers/:id/print       print view        [L3 · built]
/masters/accounts|parties|items|taxes        master.view
/reports/statement|trial-balance|day-book|profit-loss|balance-sheet   report.view
/reports/ageing|vat       [L3 · built]
/admin/users|roles|period|settings           admin.*
/audit                    [L3 · built] (the per-voucher History tab is L2 and is built now)
```

A route without permission shows a 403 page; the menu item is hidden. Both use `usePermission`.

### 15.2 Auth and session

- The access token lives in memory (Zustand), **not** localStorage. On app load call `/auth/refresh` to get one (the cookie survives reloads).
- The axios interceptor adds `Authorization` and `X-Branch-Id`. On `401 TOKEN_EXPIRED`: one refresh call shared by all waiting requests, then retry once.
- **[L3 · built]** **If the refresh fails:** for now just go to `/login`. Later: save `location.pathname + search` to `sessionStorage.returnTo` → go to `/login` → after login go to `returnTo`. An unsaved form draft for the current voucher is kept in `sessionStorage` (`draft:<type>`) and restored.
- The selected branch is saved in localStorage (`branchId`). On switching branch: clear the React Query cache, refetch `/me` permissions, rebuild the menu, and go to `/vouchers` if the current page isn't allowed in the new branch.

### 15.3 Layout

- Top bar: company name, **BranchSwitcher** (only branches the user has a role in, showing the role), the active FY, the user menu (logout).
- Side menu built from a config array `{ label, to, perm }` filtered by `usePermission`.

### 15.4 Voucher form

- One component, `VoucherForm`, with a mode per type: `items` (SI/PI/CN/DN), `cash` (RV/PV), `journal` (JV).
- React Hook Form + zod; `useFieldArray` for the lines.
- **Live totals** with `lib/money.ts` (the same `lineCalc` as the server) on every change. Show the per-line net/vat/total and the footer totals.
- A Dr/Cr preview panel: call `POST /vouchers/preview` debounced 400 ms when the form is valid. Show the rows with Dr and Cr in separate right-aligned columns.
- Next-number preview in the header: "Next number (tentative): DXB-SI-2026-00043" for a new voucher. Drafts say "Number assigned when posted".
- Buttons: **Save draft**, **Save & post** (hidden without `voucher.post`), **Cancel**.
- **No double save:** disable the buttons while the mutation is pending, and also guard with a `useRef` flag (covers Ctrl+S pressed twice quickly).
- **Errors:** map the server `error.fields` → `setError(path)`; show the message under the field. A general message in a banner.
- Journal: show the live "Difference: 0.00" in red when not zero; Save disabled until it is 0.
- Receipt/payment (L2): after the party is chosen, an optional "Against invoice" picker lists that party's posted invoices (one only). **[L3 · built]** multi-invoice allocation table and auto-allocate.
- **[L3 · built]** Foreign party currency and exchange rate.

### 15.5 AmountInput (L2)

- Displays `1,234,567.89`. While typing, insert separators and keep the caret in the right place; allow only digits and one `.`, max 2 decimals (3 for qty).
- `onBlur` → format to 2 dp. The form value is the raw string `"1234567.89"` (never a float).
- Right-aligned, tabular numerals.

### 15.6 Keyboard (L2)

| Key | Action |
|---|---|
| Enter | move to the next input (in the grid: next cell, then the first cell of the next row; on the last row, add a line). Not in textareas |
| Insert | add a new line after the current one |
| Ctrl+S / Cmd+S | save (draft for a new voucher, or update); `preventDefault` |
| Esc | close the form → if `formState.isDirty`, show "Discard changes?" (styled dialog, not `window.confirm`) |
| Browser tab close | `beforeunload` warning when dirty |

### 15.7 Console (L1/L2)

- Columns: number (or "Draft"), date, type, party, amount (right-aligned), status badge, created by. Footer: count + total from the server `summary`.
- Filters: type, status, party, date from/to, search (number, party, narration). All in the URL query string (`useUrlState`), so reload and back keep them.
- Search debounced **300 ms**. Server pagination with page-size select.
- Loading skeleton, empty state ("No vouchers match these filters" + a clear-filters button), error state with Retry.
- **[L3 · built]** Row checkbox + "Post selected" bulk post.

### 15.8 Voucher view

- Header, lines, totals, **ledger rows** (Account, Party, Dr, Cr), status, version, the linked invoice or receipt.
- Buttons by permission and status: Edit, Post, Cancel (dialog with a required reason), Delete (draft). **[L3 · built]** Copy, Print.
- **History tab:** the audit rows; each shows who/when/action/IP and a table of `path: old → new`, with amounts formatted.

### 15.9 Reports UI

- One `ReportPage` layout: a filter bar (in the URL), the table, a server totals footer, an **Export** dropdown (CSV, Excel), and an "All branches" toggle for users with `report.allBranches` (shows a per-branch column or section + combined).
- Statement: account or party picker, from/to, opening row first, closing row last, running balance with a Dr/Cr suffix.
- TB: shows a "Balanced ✓" or a red difference.

### 15.10 Admin

- Users: list, create, edit, with a branch × role grid (one role per branch, or none).
- Roles: a **tick grid** with rows = permissions grouped by module and columns = roles; Save per role → `PUT /roles/:id/permissions`.
- Period: the FY and its lock date.
- Settings: total rounding, credit-limit mode.

### 15.11 Responsive **[L3 · built]**

Not required now; keep the layout from breaking, nothing more.

Test at **1366×768** and **768×1024**. At 768 the side menu collapses to a drawer, the grid scrolls sideways inside its own container, and the form header stacks to 2 columns.

---

## 16. Tests (server, Vitest + Supertest + MongoMemoryReplSet)

`tests/helpers/setup.js`: one `MongoMemoryReplSet({ replSet: { count: 1, storageEngine: 'wiredTiger' } })` per test file, `beforeEach` drops the DB and runs a **seed fixture** (the same as §6, without sample vouchers). Helper `login(email)` → `{ token, branchIds }`. Helper `api(token, branchId)` → a supertest agent with headers.

| ID | File | Steps | Must assert |
|---|---|---|---|
| T1 | numbering | `Promise.all` of 20 `POST /vouchers` (SI, post:true) for DXB | 20 × 201; the numbers are exactly `DXB-SI-2026-00001…00020` as a set; counter seq = 20; ledger has 20 × the row count |
| T2 | numbering | post a valid SI (→ 00001); post an unbalanced JV (422); post an SI | the second SI is `…00002`; the JV counter is unchanged |
| T2b | numbering | create a draft | number null; counter unchanged; then post it → `…00001` |
| T3 | posting | create one of each of the 7 types | for every voucher Σdebit = Σcredit; TB `balanced: true` and Σdr = Σcr |
| T4 | posting | the worked-example SI; then RV 1,000.00 allocated | totals `1492.22`, `74.61`, `1566.83`; ledger Dr Customers 1566.83, Cr Sales 1492.22, Cr VAT Output 74.61; party statement closing `566.83` Dr; invoice `paidCents` = 100000 |
| T5 | lifecycle | post an SI; `PUT` with qty changed and `If-Match: 1` | same number; version 2; the ledger row count equals the new rows only (3); the TB still balances; an old `If-Match: 1` again → 409 |
| T6 | lifecycle | post an SI; cancel with a reason | status cancelled; number kept; ledger has the original + reversal rows; Σ per account for that voucher = 0; cancel without a reason → 400; cancel again → 409 |
| T7 | lifecycle | delete a posted voucher; delete a draft | 409 INVALID_STATE; 200 and gone |
| T8 | isolation | create in AUH as admin; the accountant with DXB header GETs that id; the DXB-only clerk sends the AUH header; list masters from both branches | 404; 403 BRANCH_FORBIDDEN; same masters list |
| T9 | roles | Clerk: create draft ✓, post ✗ 403, report ✗ 403. Viewer: list ✓, create ✗, report ✓. Accountant DXB: post ✓; Accountant AUH: post ✗ 403, report ✓. Admin: roles grid ✓ | each status code |
| T10 | audit | edit a posted voucher | an audit row with `before.totals.total` ≠ `after.totals.total` and a diff entry for it; `AuditLog.updateOne(...)` throws; `deleteMany` throws; no `PUT/PATCH/DELETE /audit/*` route (404) |
| T11 | reports | 3 vouchers before `from`, 4 inside | `opening + Σ(dr − cr) = closing`; page 2 of the statement shows a balance continuing from page 1 |
| T12 | lifecycle | set lockDate 2026-06-30; post dated 2026-06-15; edit a voucher dated 2026-07-10 to 2026-06-20 | 422 PERIOD_LOCKED both |
| T13 | isolation | POST with `number`, `branchId`, `companyId`, `totals` in the body | 400 (strict) for unknown keys, or ignored and recomputed: the number comes from the server and the branch from the header |
| T14 | allocation | an SI + an RV allocated to it; cancel the SI; edit the RV to remove the allocation; cancel the SI | 409 HAS_LINKED_RECEIPT; then 200 |
| T15 | money | unit | `lineCalc` worked example; 0.125 → 0.13 half-up at the cent; `qty "0.001" × 0.01`; a large amount 9,999,999.99 × 1,000; `toCents("1.005") = 101` |
| T16 **[L3 · built]** | lifecycle | makerChecker on: Clerk creates a draft; Clerk posts → 403; Accountant posts → 200; Accountant creates with post:true → 403 SELF_APPROVAL | statuses |
| T17 **[L3 · built]** | allocation | two RVs in parallel each allocating the full outstanding of one SI | exactly one succeeds; `paidCents ≤ total` |
| T18 **[L3 · built]** | posting | a USD party SI with rate 3.6725 | local totals are per-line conversions; the voucher balances; party rows carry the fx fields |

The required tests from the brief are T1, T3, T4, T5+T6, T8, T9, T10, T11. List these in the README with the command `npm test`.

Client tests (if time): `lib/money.test.ts` (same cases as T15), `AmountInput.test.tsx` (typing `1234567.891` → shows `1,234,567.89`, value `"1234567.89"`).

---

## 17. Build phases (stop after each one for review)

| Phase | Contents | Exit criteria |
|---|---|---|
| **P0** Setup | §1–3, AGENTS.md/CLAUDE.md from §0.1, PROMPTS.md, AI-REVIEW.md, docker compose, ESLint/Prettier, empty apps run | Mongo `rs.status().ok == 1`; `GET /health` 200; Vite page loads; `npm test` runs (0 tests) |
| **P1** Auth + tenancy | §8, error handling §14.1, models Company/Branch/FY/Role/User/RefreshToken, seed users | login, refresh, logout, `/me` work via curl; T9 partially (auth-only routes) |
| **P2** Masters + seed | §5, §6 (minus sample vouchers), master routes, roles/users routes, Swagger stub | `npm run seed` OK; masters list per role |
| **P3** Engine | write T15, T4, T1, T2, T2b, T3 **first** → §4, §7, §9, create + preview + get + list | T1–T4, T15 green |
| **P4** Lifecycle + audit | write T5–T7, T10, T12–T14 **first** → §10, §11 (single link), §12 | all green; seed sample vouchers added |
| **P5** Reports | write T11 **first** → §13, exports | T11 green; TB/BS balanced on the seed data |
| **P6** Frontend core | §15.1–15.4, 15.7, 15.8 | the worked example entered in the UI gives 1,566.83; post/edit/cancel/delete from the UI |
| **P7** Frontend L2 | §15.5, 15.6, 15.9, 15.10 | manual checklist §18 passes |
| **P8** Finish | T8, T9 complete, Postman collection, AI-REVIEW.md (5+ entries), README draft | `npm test` all green; lint clean |

---

## 18. Manual acceptance checklist (UI, localhost)

1. Log in as each of the 4 users. The menu differs. Switch the accountant to AUH: no Post button, reports visible.
2. Clerk: new SI with the worked example → live totals 1,492.22 / 74.61 / 1,566.83 → Save draft → no number.
3. Accountant: post that draft → number `DXB-SI-2026-0000n`; ledger rows Dr 1,566.83 / Cr 1,492.22 / Cr 74.61.
4. RV 1,000.00 linked to it → party statement closing 566.83 Dr.
5. Try to cancel the SI → blocked (linked receipt). Edit the RV to remove the allocation → cancel the SI with a reason → reversal rows; number kept.
6. Edit a posted voucher → same number, version 2, History tab shows old → new.
7. Delete a draft ✓; the Delete button is absent on a posted voucher.
8. Set the lock date → posting before it shows the error under the date field.
9. JV with Dr ≠ Cr → Save disabled; difference shown.
10. Ctrl+S saves once even when pressed twice; Esc on a dirty form asks "Discard changes?".
11. Type `1234567.89` in an amount → shows `1,234,567.89`.
12. Console: search debounces; filters survive reload; empty/loading/error states.
13. Reports: TB balanced, P&L, BS balanced, Day Book, all-branches (Admin); CSV and Excel export open correctly.
14. Roles grid: untick `voucher.post` for Accountant → the Post button disappears and the API returns 403.
15. Set `ACCESS_TTL=30s`, wait, click → the refresh happens silently and the request succeeds.

---

## 19. Review gates (what the human/reviewer checks after each phase)

| Gate | Checks |
|---|---|
| P1 | tenant never reads the body; `permit` on every route; refresh rotation + reuse detection; the same error for a wrong email and a wrong password; secrets only in env |
| P3 | no float maths anywhere (`grep -rn "toFixed\|parseFloat\|Number(" server/src/services`); `takeNumber` only inside `withTransaction`; every write has `{ session }`; the transaction callback is re-runnable; `assertBalanced` is called on every path; the server recomputes totals |
| P4 | edit deletes + re-inserts ledger rows inside the same transaction; cancel inserts reversals (never deletes); version check is atomic (`findOneAndUpdate` with `version`); receipt link guarded update; at most 1 link per receipt; audit in the same session; audit hooks block update/delete |
| P5 | every total comes from aggregation; statement paginates after the window stage; BS includes current-year profit; branch filter on every pipeline unless allowed |
| P6–P7 | no float maths in the UI (`lib/money.ts` only); amounts stored as strings; X-Branch-Id on every request; menu and buttons via `usePermission`; double-save guard; filters in the URL |
| P8 | the required tests exist and assert the exact numbers; no skipped tests; README complete |

---

## 20. L3 backlog (built)

These were built after all L1 + L2 work passed §18 and the review gates in §19. Tests: T16 and T18 (`maker-checker.test.js` and `fx.test.js`), T17 (`allocation.test.js`), `copy-bulk.test.js`, `audit-report.test.js`, `ageing-vat.test.js`. The session-expiry draft is stored per user in `sessionStorage` under the form's key (`new:<type>` or `edit:<id>:v<version>`), not `draft:<type>`. Item 8 is `.claude/commands/new-report.md`, used for both ageing and VAT.

| # | L3 requirement (from the brief) | Designed in | Tests to add then |
|---|---|---|---|
| 1 | Multi-currency party (rate = local per 1 foreign unit) | §4.5, §5 (fx fields), §15.4 | T18 |
| 2 | Maker–checker: nobody approves their own voucher | §8.2 (`voucher.approve`, `SELF_APPROVAL`), `settings.makerChecker` | T16 |
| 3 | One receipt allocated across several invoices; Unpaid / Partly paid / Paid | §11 (lift `.max(1)`, add `paymentStatus`, open-invoices endpoint, allocation table UI) | T17 |
| 4 | Copy as a new draft, print / PDF, bulk post | §10.7, §15.7, §15.8 | — |
| 5 | Audit report with filters and export; logins and failed logins logged | §8.1, §12 (`GET /audit`, `auth.*` actions) | — |
| 6 | Party ageing (0–30, 31–60, 61–90, 90+) and a VAT report | §13.7, §13.8 | — |
| 7 | Works at 1366 px and 768 px; after session expiry, log in and return to the same page | §15.2, §15.11 | — |
| 8 | Reusable prompts / custom commands, one used twice | `.claude/commands/` in §3 | — |

**Already built in L1/L2 on purpose:** drafts have no number until posted (see "Scope" at the top).
