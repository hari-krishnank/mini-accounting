# PROMPTS.md

The main prompts used to build this project, in order. Each has one line on why it was asked.

## 18. L3 completion: multi-currency

**Prompt:** "need complete the L3 points one by one.,can you start"
**Why:** begin the bonus backlog in documented order, with the multi-currency party and voucher flow first; tests define the local-currency posting and FX audit data before implementation.

## 19. L3 completion: maker–checker

**Prompt:** "can complete the next"
**Why:** add an opt-in company setting that prevents an author from posting their own voucher, and require the seeded `voucher.approve` permission for the independent checker.

## 1. Understand the assignment

**Prompt:** "Understand the assignment" (with the brief .docx attached)
**Why:** to get a structured reading of the requirements, levels and deliverables before planning.

## 2. Plan

**Prompt:** "Create me a proper planning in an md file and also visualize the plan in an html view, detailed plan to complete this"
**Why:** PLAN.md had to exist before any code: modules, data models, API list and order of work.

## 3. Implementation spec

**Prompt:** "Give me a proper logic and all in the md, I will use that md in another AI … and you need to check the code and flow"
**Why:** to get one precise spec (SPEC.md) that any coding agent can follow, and that a reviewer can check the code against.

## 4. Narrow the scope

**Prompt:** "For now in the SPEC.md mention the L1 and L2 levels. L3 we can do later"
**Why:** to finish L1 + L2 properly within the time and keep L3 designed but deferred.

## 5. Phase P0: setup

**Prompt:** "So you can start it from the first point, can you do?"
**Why:** to scaffold the repo, rules file, server, client, tests and the database connection exactly as SPEC.md §1–§3.

## 6. Phase P1: auth, tenancy, permissions

**Prompt:** "So can we start the P1?" (scope: SPEC.md §5, §6, §8, §14.1; tests in tests/auth.test.js written first)
**Why:** login, refresh-token rotation, per-branch roles and the auth → tenant → permit chain are the base every later route depends on, so they had to be proven by tests before building masters and vouchers.

## 7. Phase P2: masters, admin, full seed

**Prompt:** "Yes, P2 contains what all points" (scope: SPEC.md §5, §6, §8.2, §14, §15.10; tests in masters.test.js and admin.test.js written first)
**Why:** vouchers need accounts, parties, items, taxes and counters; and the L2 permission tick grid and per-branch roles need admin APIs, so these come before the voucher engine.


## 8. Phase P3: voucher engine (create, post, preview, numbering, list)

**Prompt:** "Yes, P3 contains what all points. List me first" (scope: SPEC.md §7, §9, §10, §11; tests in money, numbering, posting and vouchers test files written first and run red: 52 failures before any engine code)
**Why:** this is the heart of the assignment: server-side line maths in integer cents, balanced double-entry rows for all 7 voucher types, gap-free numbering inside the same transaction as the voucher and its ledger rows, and FY, lock-date and credit-limit checks before anything is saved.

## 9. Phase P4: lifecycle, receipt link, audit

**Prompt:** "Yes, P4 contains what all points. List me first", then "yes start p4" (scope: SPEC.md §5.2, §10, §11 single link, §12; tests in lifecycle, allocation and audit test files written first and run red: 26 failures plus a missing-module failure before any P4 code)
**Why:** L2 needs posted vouchers to stay correctable without breaking the books: edits replace ledger rows atomically under a version check, cancels add reversals instead of deleting, an invoice with a linked receipt can't be cancelled, and every change leaves an audit row with a field diff that nobody can edit.

## 10. Phase P5: reports and export

**Prompt:** "P5 contains what all points. List me first", then "yes start p5" (scope: SPEC.md §13.1–§13.6 and export; tests in reports.test.js written first and run red: 16 failures before any report code)
**Why:** the brief's L1/L2 reports (statement with running balance, trial balance, day book, P&L, balance sheet, all-branches view, Excel/CSV export) must come from server-side aggregation over the ledger, so they stay correct across pages and with cancelled vouchers. Also changed the voucher list summary so cancelled vouchers no longer add to the total.

## 11. Backend wrap-up (P8, backend part)

**Prompt:** "list me the backend wrap-up points first", then "yes start the backend wrap-up"
**Why:** finish what the brief asks of the backend before the frontend: the required T8 (branch isolation) and T9 (role × route matrix) tests, a Postman collection, `sort` on the voucher list (a gap found against SPEC.md §14), and the README sections for numbering, CN/DN postings, indexes and tests.
**Note:** the sort test was written first and failed. The T8/T9 tests passed on their first run because they add coverage for behaviour built in P1–P5. They were not written before that code.

## 12. Phase P6: frontend core

**Prompt:** "p6 contains what all points. list me first", then "yes start p6" (scope: SPEC.md §15.1–§15.8 and §18 items 1–7 and 9)
**Why:** the brief is a full-stack test, so the API needs a usable client. This phase covers sign-in with silent refresh, the branch switcher, menu and routes guarded by per-branch permissions, the voucher console, one form for all 7 voucher types with live totals from the same money code as the server and a Dr/Cr preview, the voucher page with post/cancel/delete and history, and the master screens. Reports and admin screens are P7.
**Note:** the client unit tests (money, form model) were written alongside the code, not run red first. The UI was checked with a scripted browser walk-through (27 checks against an in-memory API, including the 1,566.83 worked example, a double-click save, a version conflict across two tabs, and the clerk/viewer limits). That walk-through found the defects in AI-REVIEW #7–#9.

## 13. Phase P7: frontend L2

**Prompt:** "p7 contains what all points. list me first", then "yes start p7" (scope: SPEC.md §15.5, §15.6, §15.9, §15.10; §18 items 5, 8, 10, 11, 13, 14, 15)
**Why:** this phase covers the L2 items the brief checks in the UI:
- an amount input that formats `1,234,567.89` as you type and keeps the caret in place;
- keyboard use: Enter to move on and add lines, Insert, Ctrl+S, and Esc with a "Discard changes?" guard, plus the browser's leave-page warning;
- the five report screens, with the all-branches view and CSV/Excel export;
- the admin screens: users with a branch × role grid, the roles tick grid, the period lock and settings.

Report and admin pages load on first use, and library code is split into its own chunks, so no bundle is over 500 kB.
**Note:** the amount-input logic tests (17) were written with the code, not run red first. The screens were checked with a 35-step scripted browser walk-through against an in-memory API with `ACCESS_TTL=20s`, so the silent token refresh was exercised along the way. The P6 walk-through was re-run as a regression check. The walk-throughs found the bugs in AI-REVIEW #10 and #11.

## 14. UI refresh, step 1: shadcn/ui set-up and the login page

**Prompt:** "before for now i need to make the ui to a better way with some shadCN or any another packages", then "So first make ui better for the login page"
**Why:** the L1/L2 features worked but the screens looked plain. shadcn/ui fits the existing stack (Tailwind 4, React 19). Its components are copied into the repo (`src/components/shadcn/`), so there is no runtime library to lock into. The login page came first: a split layout with a brand panel, icons, show/hide password, a clearer error alert and one-click demo accounts.
**Note:** checked with screenshots at 1440 px and 390 px, then both browser walk-throughs (27 + 35 steps) as regression checks.

## 15. Login page: drop the sample posting, fix Back after sign-in

**Prompt:** "dont need this [the sample posting card], and also there are some bugs in the login like the jwt token handling is correct or is there any mistake? because when i click the arrow icon on browser to back screen after logging in it will back to the login screen without signout."
**Why:** the token handling was sound (memory-only access token, rotated httpOnly refresh cookie with reuse detection). The bug was in the login page, which never checked the refresh cookie on a fresh load: see AI-REVIEW #15. The sample posting card was removed from the brand panel.
**Note:** reproduced in headless Chrome before the fix and re-checked after it. Both walk-throughs (27 + 35 steps) still pass.

## 16. UI refresh, step 2: every other screen

**Prompt:** "now list me the all screens in the frontend", then "I need to make the ui better in all the rest of the screens"
**Why:** one look across the app. The shared building blocks (`components/ui.tsx`, page states, confirm dialog) were restyled on the shadcn/ui theme tokens, keeping their props, so every screen changed at once. Then:
- **App shell:** a navy sidebar with icons, the branch switcher and the financial year; a top bar with breadcrumbs and a user menu (shadcn dropdown); a slide-out menu on phones (shadcn sheet).
- **Each page:** icon headers, toolbar cards, one shared table style (`.data-table`), and status pills.

Native `<select>`s stay for keyboard use.
**Note:** checked with screenshots of all 19 screens at 1440 px, plus the console on a phone. A scripted check covered the phone menu and Sign out from the user menu. Both walk-throughs (27 + 35 steps) pass with no page errors. One P6 run lost the clerk's session once; see the note on refresh-token rotation in the reply to this prompt.

## 17. Styled dropdowns, a calendar date picker and pagination on every list

**Prompt:** "for every tables implement the pagination, with better ui, and the each dropdowns should be better, and also the calendar should be better ui, not the inbuilt ui"
**Why:**
- **Dropdowns:** `components/Select.tsx` replaces the native `<select>` look with a button and a listbox. It has a search box for long lists, typing to jump to a match, and arrow, Enter and Esc keys. A hidden native `<select>` stays the real form control, so `register()`, controlled values and the change events work unchanged.
- **Dates:** `components/DatePicker.tsx` does the same for `<input type="date">`. It has a month grid, a month picker, Today and Clear buttons, min/max, and keyboard use.
- **New voucher:** the "+ New voucher" picker became a menu button.
- **Pagination:** `components/Pagination.tsx` is one bar for every list: "Showing 21–40 of 57", rows per page, and numbered pages with first, previous, next and last. It is used in the voucher console, masters, users, statement, day book and trial balance.
  - The voucher console, masters, statement and day book page on the server.
  - Users and the trial balance page in the browser, and the trial balance total still covers all accounts.
  - The roles grid, P&L, balance sheet and voucher lines are not lists, so they are not paged.

**Note:** the voucher form's Enter, Insert and Esc keys were taught about the new controls. Checked with a 15-step browser script covering paging, keyboard use and saving a draft through the new controls. Both walk-throughs (27 + 35 steps) passed after their scripts were changed to use the new controls the way a person would. A unit test for the page numbers found AI-REVIEW #16, and the browser script found #17.

## 18. Finish the L3 points

**Prompt:** "can you complete the rest of the L3 points" (after "list me the pending points" and "how many points need to cover")
**Why:** 6 of the 9 L3 points in the brief were still open. They were built in this order, tests first for the risky parts (money and allocations):
- **Allocations:** one receipt or payment split across several invoices; `paymentStatus` Unpaid / Partly paid / Paid; `GET /parties/:id/open-invoices`; an allocation table with Auto-allocate in the form (T17 in `allocation.test.js`).
- **Copy, bulk post, print:** `POST /vouchers/:id/copy`, `POST /vouchers/bulk-post` with per-id results, and an A4 print view (`copy-bulk.test.js`).
- **Audit:** `GET /audit` with filters, paging and CSV/Excel export; logins, failed logins and logouts audited (`audit-report.test.js`).
- **Reports:** party ageing and VAT, both made with the `/new-report` command below.
- **Session expiry:** the app returns to the same page after signing in again, and restores an unsaved voucher form.
- **Screen sizes:** checked at 1366 px and 768 px.

**Note:** server 227 tests and client 36 tests pass. A scripted browser walk-through covered every flow above, including the expiry and form-restore path.

## 19. `/new-report ageing "…"` and `/new-report vat "…"`

**Prompt:** `/new-report ageing "Party ageing as of a date: outstanding per party in 0-30, 31-60, 61-90 and 90+ day buckets; customers or suppliers"`, then `/new-report vat "VAT report by month for a date range: output VAT, input VAT, taxable sales and purchases, net payable"`
**Why:** the brief asks for a reusable prompt used at least twice. `.claude/commands/new-report.md` holds the report rules (server aggregation only, cents, scope, export table, Swagger, client page and menu), so both reports came out in the same shape. `.claude/commands/new-voucher-type.md` does the same for a new voucher type.
