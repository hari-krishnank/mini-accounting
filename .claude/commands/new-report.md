---
description: Add a new report end to end (server aggregation, export, tests, client page, menu)
argument-hint: <report-slug> "<one line: what the report shows and its filters>"
---

Add a new report to the mini accounting system.

Report: **$1**
What it shows: $ARGUMENTS

Read AGENTS.md, SPEC.md §13 (the report rules) and the existing reports in
`src/services/report.service.js` before writing anything. Follow the existing reports exactly.
Do not invent a new pattern.

## Rules that must hold

- Every number comes from a MongoDB aggregation on the server. Never sum rows in JS from one page,
  and never on the client. Adding integer cents with `+` is allowed only on totals that the
  pipeline already returned.
- Money in the response is a decimal string made with `fromCents`. Cents stay integers.
- Scope: always start from `resolveScope(ctx, q)`. Its `match` is `{ companyId, branchId }`, or
  `{ companyId }` when `allBranches=true` (the service checks `report.allBranches`).
- Ledger reports read `LedgerEntry` with reversals included, so a cancelled voucher nets to zero.
- Find system accounts by `systemKey` (see `src/constants/systemAccounts.js`), never by name or code.
- Use `.lean()` and `.select()` on every plain read.

## Server, in this order

1. **Test first.** Create `tests/<slug>.test.js` using `useTestDb()`, `seedBase`, the helpers in
   `tests/helpers/factory.js`, and `login`/`as` from `tests/helpers/auth.js`. Cover:
   - exact expected numbers for a small known set of vouchers;
   - a cancelled voucher does not count;
   - Branch B's vouchers do not show in Branch A;
   - `allBranches=true` is 403 without `report.allBranches` and gives `byBranch` with it;
   - `format=csv` returns `text/csv` with the header row;
   - a Clerk (no `report.view`) gets 403.
   Run it and see it fail.
2. **Validator** in `src/validators/report.validators.js`: a `.strict()` Zod object with `...base`
   and the report's own filters. Dates use `dateString`.
3. **Service** in `src/services/report.service.js`:
   - `async function <name>For(match, ...)` does the aggregation for one scope;
   - `export async function <name>(ctx, q)` resolves the scope and defaults (dates default to the
     active FY start and today), then wraps the result with `addBranches(scope, report, computeFor, summarize)`;
   - add `tables.<name>` that turns the result into `{ filename, title, columns, rows }` for export.
4. **Controller** `src/controllers/report.controller.js`: `export const <name> = report(svc.<name>, svc.tables.<name>);`
5. **Route** `src/routes/report.routes.js`: `r.get('/<slug>', validate({ query: v.<name>Query }), h(c.<name>));`
   (`report.view` is already required for the whole router.)
6. **Swagger** in `src/docs/swagger.js`: add the path. `tests/docs.test.js` fails if a route is undocumented.
7. Run `npx vitest run` (Node 20). All tests must pass. Never weaken an existing test.

## Client (`../mini-accounting-client`)

1. `src/api/reports.ts`: add the slug to `ReportName` and a `type` for the response.
2. `src/features/reports/Reports.tsx`: add a `case` in `ReportsRoute` and a `<Name>Report` component:
   `useUrlState` for the filters (so they live in the URL), `useReport<T>(slug, params)`,
   wrapped in `<ReportShell>` (it gives Export CSV/Excel, the All-branches toggle and the
   loading / error states). Amounts use `formatMoney` and the `amount` class (right-aligned).
   Show `byBranch` with `<ByBranch>` when present.
3. `src/features/layout/menu.ts`: add `{ label, to: '/reports/<slug>', perm: 'report.view', icon }`
   to the Reports group. The page title must equal the menu label (the header icon is found by label).
4. Run `npx tsc -b` and `npm test` in the client.

## Finish

- Add the endpoint to README.md (API list) and remove the report from "What is missing" if it is there.
- Add one line to PROMPTS.md: `/new-report <slug> …` and why.
- Report back: files changed, test output, and anything you were unsure about.
