# AGENTS.md: rules for any AI agent working in this repo

Read **SPEC.md** before changing anything. SPEC.md is the source of truth; PLAN.md explains the reasons.
**Scope:** L1, L2 and L3 are built. Items marked `[L3 · built]` in SPEC.md are live code: keep their tests passing like any other.

## How to work

1. Work one phase at a time (SPEC.md §17). Stop at the end of each phase and report: files changed, `npm test` output, and any deviation from the spec.
2. For numbering, money, posting, edit/cancel, permissions and audit: write the tests first (SPEC.md §16), see them fail, then write the code.
3. Never weaken, skip or delete a test to make it pass. Fix the code.
4. If the spec does not cover something, ask. Do not invent behaviour.
5. Small commits, one per task: `feat(vouchers): edit posted voucher with version bump`.
6. Add each main prompt you receive to PROMPTS.md. When a mistake of yours is caught, add it to AI-REVIEW.md.

## Stack (fixed)

- **Server:** Node 20 (`nvm use 20`), ES modules, Express 4, Mongoose 8, Zod 3, jsonwebtoken, bcryptjs, decimal.js, cookie-parser, cors, helmet, express-rate-limit, pino, exceljs, swagger-ui-express. Tests: Vitest + Supertest + mongodb-memory-server (replica set).
- **Client:** React 19, Vite 8, TypeScript, react-router-dom 6, TanStack Query 5, TanStack Table 8, Zustand, React Hook Form + Zod, axios, Tailwind, decimal.js.
- **Database:** MongoDB replica set (Atlas in dev and prod). If `MONGO_URI` is empty outside production, the server starts an in-memory replica set.

## Folder structure

```
server/src/
  app.js server.js
  config/       env.js db.js
  constants/    permissions.js voucherTypes.js systemAccounts.js errorCodes.js
  routes/ → middleware/ → controllers/ → services/ → models/
  middleware/   auth.js tenant.js permit.js validate.js error.js notFound.js
  services/     ALL business logic (money, posting, numbering, voucher, audit, report, …)
  models/  validators/  utils/  docs/
server/seed/  server/tests/
client/src/
  api/ store/ hooks/ lib/ components/ features/{auth,layout,masters,vouchers,reports,admin}
```

Request flow: `route → auth → tenant → permit(perm) → validate(schema) → controller → service → model`. Controllers only parse the request, call a service and shape the response.

## Money rules

- Store money as **integer cents** in fields ending in `Cents`. The API sends and receives money as **decimal strings** (`"1566.83"`), never JSON numbers.
- All maths goes through `server/src/services/money.js` / `client/src/lib/money.ts` (decimal.js, `ROUND_HALF_UP`).
- Round **each line** to the cent (half-up), then sum the rounded lines. Adding integer cents with `+` is allowed; nothing else.
- The worked example must give net 1,492.22, VAT 74.61, total 1,566.83.

## Branch rules

- `companyId` comes from the JWT. `branchId` comes from the `X-Branch-Id` header and is checked against the user's branch roles.
- Masters are company-wide. Vouchers, ledger rows, counters and branch audit rows are always queried with `{ companyId, branchId }`.
- A record from another branch returns 404, never its data.

## Numbering rules

- Format `DXB-SI-2026-00001`; one counter per company + branch + type + financial year.
- The number is taken only when a voucher is first posted, with `$inc` on the counter **inside the same transaction** that writes the voucher, its ledger rows and its audit row.
- Drafts have `number: null`. Preview and next-number never increment. Edit and cancel keep the number.

## Never do

- Never use JavaScript floats for money: no `+ - * /` on decimal amounts, no `toFixed` on numbers, no `parseFloat`, no `Math.round` on money.
- Never read `companyId`, `branchId`, `number`, `version`, `status`, `createdBy`, `postedBy` or any total from the request body.
- Never increment a counter outside the voucher's transaction.
- Never update or delete ledger rows outside `voucher.service.js`. Never update or delete an audit row anywhere.
- Never put business logic in routes or controllers.
- Never run a write inside a transaction without `{ session }`.
- Never compute report totals on the client or from one page of results.
- Never check a permission only in the UI.
- Never commit `.env` or secrets, or paste connection strings into code, docs or chats.
- Never return a Mongoose document from a read endpoint: use `.lean()` and `.select()`.

## Error format

`{ "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": { "lines.0.qty": "…" } } }` with the status codes in SPEC.md §14.1.
