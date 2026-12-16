# AI-REVIEW.md

Mistakes the AI made that were caught in review. The brief asks for at least 5.

Each entry: what the AI wrote, why it was wrong, how it was fixed, and which test now protects it.

<!--
## n. Short title

- **What the AI wrote:**
- **Why it was wrong:**
- **Fix:**
- **Test that guards it:**
-->

## 1. Request logger wrote login tokens into the logs

- **What the AI wrote:** `pinoHttp({ logger })` with the default serializers (phase P0).
- **Why it was wrong:** the default request serializer logs every header, including `Authorization: Bearer <access token>` and `Cookie: rt=<refresh token>`. Anyone who can read the server logs (e.g. the Render dashboard) could take over a session.
- **Fix:** custom serializers that keep only method, URL and status code (`httpLogSerializers` in `server/src/utils/logger.js`).
- **Test that guards it:** `tests/smoke.test.js` → "request logs never include headers (tokens and cookies)".

## 2. Auth middleware on a root-mounted router turned every 404 into a 401

- **What the AI wrote:** `router.use(auth, tenant)` at the top of the masters and admin routers, both mounted at `/api/v1` (phase P2).
- **Why it was wrong:** router-level middleware runs for every request that enters the router, not only for its own routes. Any unknown URL (`/api/v1/nope`) would answer 401 "Please log in" instead of 404, and the docs or later routers mounted after it would demand a token.
- **Fix:** apply `auth, tenant` only to the router's own path prefixes: `r.use(['/accounts', '/parties', …], auth, tenant)`.
- **Test that guards it:** `tests/smoke.test.js` → "unknown routes return the standard error shape" (expects 404 `NOT_FOUND`).


## 3. Invalid calendar dates crashed with a 500

**Found by:** the P3 test `GET /vouchers rejects bad filters` (`from=2026-13-01`).
**Problem:** the `dateString` check called `new Date('2026-13-01T00:00:00Z').toISOString()`. An invalid date makes `toISOString()` throw a `RangeError` inside the Zod refine, so the request returned 500 INTERNAL instead of 400.
**Fix:** check `Number.isNaN(d.getTime())` before `toISOString()` in `validators/common.js`. Dates such as 2026-13-01 and 2026-02-30 now return 400 VALIDATION_ERROR.
**Guarded by:** tests/vouchers.test.js "rejects bad filters".

## 4. Calling the voucher service without the request schema

**Found by:** tests/seed.test.js, the first time the sample vouchers ran (`DecimalError: Invalid argument: undefined`).
**Problem:** the seed called `voucher.service.create()` directly with hand-written bodies. The service relies on the Zod schema for defaults (a journal line with only `debit` gets `credit: '0'`), so `toCents(undefined)` threw. Any future caller outside HTTP (a script, a job) would hit the same thing, or could skip validation entirely.
**Fix:** seed bodies go through `voucherBody.parse()` first, the same schema the route uses, so defaults and validation are identical to the API.
**Guarded by:** tests/seed.test.js (sample set posts, balances, has a draft, a cancel and 3 links).

## 5. Invisible byte-order marks in source

**Found by:** ESLint `no-irregular-whitespace` after P5 was written.
**Problem:** the CSV export and its test contained a literal U+FEFF character instead of the `\uFEFF` escape. It worked, but a reviewer can't see it, and an editor could strip or duplicate it without anyone noticing.
**Fix:** both now use the `\uFEFF` escape. The lint rule stays on as the guard.

## 6. CSV/Excel formula injection in exports

**Found by:** review while writing the export service (tested, not a reported bug).
**Problem:** narrations and names are user-entered. A narration like `=HYPERLINK("http://…")` would run as a formula when an exported CSV/XLSX is opened.
**Fix:** text cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading `'` in `export.service.js`. Money cells are numbers or decimal strings and are not touched.
**Guarded by:** tests/reports.test.js "CSV: attachment, header row, same totals as JSON, formulas neutralised".

## 7. Two tabs loading at once logged the user out everywhere

**Found by:** the P6 browser walk-through (opening a voucher's edit page in a second tab).
**Problem:** the refresh cookie is rotated on every use, and the server treats a reused cookie as stolen and revokes the whole token family. Two tabs that load at the same moment both send the same cookie: one rotates it, the other "reuses" it, and both tabs are signed out.
**Fix:** `client/src/api/client.ts` serialises refreshes across tabs with the Web Locks API (`navigator.locks`). The second tab waits, then sends the new cookie. The server's reuse detection is unchanged.
**Guarded by:** the walk-through step "stale edit shows the version conflict", which opens two tabs at once.

## 8. Server field errors landed on the wrong line

**Found by:** review while writing the voucher form.
**Problem:** the form drops blank lines before sending, so the server's `lines.1.qty` can be the third row on screen. Mapping the index straight across would put the error under the wrong line.
**Fix:** `keptRows()` records which form rows were sent and `formPath()` maps server indexes back to them.
**Guarded by:** client/src/features/vouchers/voucherFormModel.test.ts "maps the server index (blank rows removed) back to the form row".

## 9. Smaller UI defects found in the walk-through

- The branch picker text was white on white: the shared `Select` sets `bg-white`, which won over the dark class. The top bar now uses its own `select`.
- Without a saved branch, the app opened the first branch in the list, which for the accountant was AUH, where they are only a Viewer. It now opens the branch where the user has the most permissions.
- After a draft was deleted, its cached detail query refetched into a 404, retried 3 times. Delete now drops that cache entry, and queries no longer retry 4xx answers.
- A voucher's "create" history entry listed every field, including ids. It now shows the headline fields only, and ids are hidden everywhere.

## 10. "Discard changes?" could not discard

**Found by:** the P7 browser walk-through (Esc on a dirty voucher form, then Discard).
**Problem:** two separate bugs.
1. The discard dialog was rendered inside the voucher `<form>`, so the dialog's own form was nested in it. That is invalid HTML, and the Discard click never reached its handler.
2. `ConfirmDialog` treated the native `close` event as a user action. That event fires later, as a separate task, even after the app closes the dialog itself. So it could arrive after a newer action (a second Esc, or Discard starting the navigation) and reset the navigation blocker, cancelling it.

**Fix:** the dialog now renders outside the form. `ConfirmDialog` reacts only to Esc (the `cancel` event) and its buttons; the parent's `open` prop is the only thing that closes it.
**Guarded by:** walk-through steps "Esc on dirty form", "Keep it stays on the form", "Discard leaves the form".

## 11. Success messages vanished after saving settings

**Found by:** the P7 walk-through ("Settings saved" never appeared on the second save).
**Problem:** the settings form and the lock-date card were keyed on the loaded data. Saving refetched the data, which remounted the component and dropped its "saved" message.
**Fix:** they are keyed on the record id only.
**Guarded by:** walk-through steps "settings saved" and "roles, lock and settings restored".

## 12. Export errors were unreadable

**Found by:** review while writing the export download.
**Problem:** exports are requested with `responseType: 'blob'`, so a 4xx JSON error body arrives as a Blob. The generic error parser could not read its message.
**Fix:** `downloadReport()` parses a Blob error body back into JSON before rethrowing it.

## 13. The shadcn CLI installed an unrelated npm package

**Found by:** reviewing `package.json` after `npx shadcn add`.
**Problem:** the CLI could not find `@/lib/utils`, which did not exist yet. So the generated components imported `cn` from `"cn"`, and the CLI installed an unrelated third-party npm package of that name. It also skipped the packages the components really need.
**Fix:** removed the `cn` package. Added the standard `src/lib/utils.ts` (`clsx` + `tailwind-merge`), pointed the components at it, and installed `class-variance-authority`, `lucide-react`, `tailwind-merge` and `tw-animate-css`.
**Lesson:** read the dependency diff after any code generator runs. It happened again on the next `shadcn add` (dropdown-menu, sheet, tooltip), even with `components.json` and `lib/utils.ts` in place, and was fixed the same way. Every `shadcn add` now needs this check. A third run (popover, calendar) did it again, and also stopped at an overwrite prompt for `button.tsx`; the calendar was written by hand instead.

## 14. Styled controls could lose their colours

**Found by:** a screenshot after the theme change (the "+ New voucher" picker turned white on white).
**Problem:** `components/ui.tsx` joined classes with plain `clsx`. When a page passed `bg-slate-900` over the default `bg-white`, the winner depended on the order of rules in the generated CSS, and new CSS imports changed that order. It is the same cause as the P6 branch-picker bug (AI-REVIEW #9).
**Fix:** `ui.tsx` merges classes with `cn()` (tailwind-merge), so a class passed by the page always wins.


## 15. /login showed the sign-in form to a signed-in user

**Found by:** the user, pressing the browser's Back button after signing in.
**Problem:** the access token lives in memory only, so a fresh page load starts without one. `RequireAuth` restores it from the refresh cookie, but the login page did not. Opening `/login` in a new page load (the address bar, or Back into an entry from an earlier page load) showed the form although the session was still valid. Sign-in itself already used `replace`, so Back never returned to the in-app login entry.
**Fix:** a shared `useBootstrap()` hook tries the refresh cookie once per page load. The login page waits for it, then sends a signed-in user to the app. After Sign out the cookie is gone, so the form shows and Back cannot get into the app.
**Guarded by:** a scripted browser check (fresh `/login` while signed in → `/vouchers`; after sign out → form shown, Back stays on `/login`), plus both walk-throughs.

## 16. Page numbers could hide a single page behind "…"

**Found by:** the unit test written with `pageList()` for the new pagination bar.
**Problem:** with 8 pages on page 4, the bar showed `1 … 3 4 5 … 8`. The "…" stood for page 2 alone, where showing "2" takes no more space.
**Fix:** a gap of exactly one page shows that page's number instead.
**Guarded by:** `client/src/lib/pageList.test.ts`.

## 17. Calendar keys did nothing on first open

**Found by:** a scripted keyboard check of the new date picker.
**Problem:** the picker focused the chosen day in a layout effect when it opened. Radix mounts the pop-up's portal one render later, so the day button was not in the page yet. Arrow keys and Enter went nowhere.
**Fix:** focus moves to the day in the pop-up's `onOpenAutoFocus`, which runs once it is in the page.
**Guarded by:** the check "date picker: arrows + Enter pick the next day".

## 18. Wrong expected numbers in the new ageing test

**Found by:** the first run of `ageing-vat.test.js`.
**Problem:** for the second as-of date (10 July) the test still expected the 10 April invoice in the 61–90 bucket. By then it is 91 days old, so it belongs in 90+. The 0–30 total was wrong too: it left out the 20 June and 5 July invoices. The code was right; the hand-worked expectation was not.
**Fix:** the expectation was corrected (90+ = 566.83, 0–30 = 3,133.66) after recounting the days by hand. The code was not changed to fit the test.

## 19. Test allocated more than the receipt

**Found by:** the open-invoices test in `allocation.test.js` failing with `422 OVER_ALLOCATED`.
**Problem:** the test allocated 1,566.83 from a 1,000.00 receipt. The server correctly refused it.
**Fix:** the test's receipt amount became 1,566.83. This confirmed the over-allocation guard works.

## 20. A literal BOM character in the CSV export code

**Found by:** ESLint (`no-irregular-whitespace`).
**Problem:** an edit made with a script wrote the byte-order mark as a raw invisible character instead of the `﻿` escape. It worked but could not be seen or reviewed.
**Fix:** replaced with the `﻿` escape.

## 21. New behaviour broke the expectations of existing tests

**Found by:** the full test run after logins were audited and list rows gained `paymentStatus`.
**Problem:** `audit.test.js` counted all audit rows, which now include the `auth.login` rows written when the test logs in. `vouchers.test.js` compared list rows exactly and did not know the new field. Separately, `masters.test.js` was already failing before this work because the maker–checker change added `makerChecker` to settings.
**Fix:** the audit test now counts only `entity: 'voucher'` rows, which is what it means to check; the list and settings expectations include the new fields. No assertion was dropped.

## 22. Allocation footer read as one muddled line

**Found by:** a screenshot from the browser walk-through.
**Problem:** the footer said "Allocated · on account 1,433.17" with 566.83 at the far right, so it was unclear which number was which.
**Fix:** two rows: "Allocated" and "Left on account" (or "Over-allocated by", in red).
